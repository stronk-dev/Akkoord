package server

// The permission matrix and the lyrics leak test of the platform audit
// (layer b). Every route the package registers is called by every principal
// of the fixture world (audit_fixture_test.go), and every answer is checked
// against the gate tables (tiers.go, tierrules.go) and scanned for markers.
//
// It is a findings tool first: it never fails on a finding unless asked.
//
//	AKKOORD_AUDIT=report  run, log a summary, write TSVs (default when set)
//	AKKOORD_AUDIT=strict  also fail on a finding whose key is not in
//	                      testdata/audit_known.tsv (the accepted baseline)
//	AKKOORD_AUDIT_OUT=dir write matrix.tsv and findings.tsv there
//
// Unset, the test is skipped, so the ordinary suite stays fast.
//
//	AKKOORD_AUDIT=report AKKOORD_AUDIT_OUT=/tmp/audit go test ./internal/server -run 'TestAudit' -count=1 -v
//
// What one row checks:
//   - registered: the real ServeMux serves the method (OPTIONS → Allow);
//   - guard: a signed-out call answers 401 (session) or not (open);
//   - gate: a tiered principal reaching a route its tier may not call;
//   - markers: song text (rule 1) for anyone but band A's players,
//     band-internal text for anyone outside band A's players, the private
//     recording's name for anyone but its owner;
//   - 5xx, CSRF (every mutating /api route without X-Akkoord: 403),
//     read-only, expired and resting bands (mutations: 403 readonly),
//     an object of another owner, and ids that do not exist.

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type auditRow struct {
	Method, Pattern, Registered, Guard, Principal, Variant, Path string
	Status                                                       int
	Gate, Verdict, Severity, Note                                string
}

func (r auditRow) key() string {
	return strings.Join([]string{r.Method, r.Pattern, r.Principal, r.Variant, r.Verdict}, " ")
}

// Calls that end a session, an account or a band, reach outside the test,
// or change the server for everyone: never sent with an empty body.
var auditSkip = regexp.MustCompile(`^(` + strings.Join([]string{
	`POST /api/logout`,
	`POST /api/account/(delete|link|merge-proof|activate|return.*|admin-claim|admin-offer)`,
	`POST /api/band/leave`, `(POST|PUT|DELETE) /api/departures.*`, `(POST|DELETE) /api/rust/vote`, `POST /api/rust/wake`,
	`(POST|DELETE) /api/band/opheffen`, `DELETE /api/devices/.*`, `POST /api/members/\{id\}/merge`,
	`POST /api/admin/(update|handover|accounts/\{id\}/(delete.*|recover)|backups/.*|mail/.*|network-check|catalogue/.*|frameworks|machines/.*|spotify/unlink-all)`,
	`(PUT|DELETE) /api/admin/(shutdown|access|pauses/.*|mail|storage.*|frameworks|spotify|song-lookup|push|accounts/\{id\}/admin)`,
	`(GET|POST) /api/song-lookup`, `POST /api/catalogue/search`, `POST /api/mail/.*`, `PUT /api/mail/address`,
	`POST /api/admin/mail/domain`, `(GET|POST) /fake-spotify/.*`,
}, "|") + `)$`)

type auditRun struct {
	t     *testing.T
	w     *auditWorld
	rows  []auditRow
	ip    atomic.Uint32
	reg   map[string]string // route key → yes/no
	saw   map[string]int    // markers seen by those who may see them (the scan is not blind)
	guard map[string]string // route key → session/open
}

type auditResp struct {
	status  int
	body    []byte
	hdr     http.Header
	timeout bool
}

func (a *auditRun) call(p *auditPrincipal, method, path string, csrf bool) auditResp {
	var body *bytes.Reader
	if method != "GET" && method != "HEAD" {
		body = bytes.NewReader([]byte("{}"))
	} else {
		body = bytes.NewReader(nil)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	req := httptest.NewRequest(method, path, body).WithContext(ctx)
	req.RemoteAddr = "127.0.0.1:40000"
	n := a.ip.Add(1)
	req.Header.Set("X-Real-IP", fmt.Sprintf("10.%d.%d.%d", (n>>16)&255, (n>>8)&255, n&255))
	req.Header.Set("Content-Type", "application/json")
	if csrf {
		req.Header.Set("X-Akkoord", "1")
	}
	if p != nil && p.cookie != "" {
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: p.cookie})
	}
	rec := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer func() { recover() }()
		a.w.h.ServeHTTP(rec, req)
	}()
	select {
	case <-done:
		return auditResp{status: rec.Code, body: rec.Body.Bytes(), hdr: rec.Header()}
	case <-time.After(2500 * time.Millisecond):
		return auditResp{status: 0, timeout: true}
	}
}

// gate: may this principal pass the tier gates of the route (auth())?
func (a *auditRun) gate(p *auditPrincipal, method, path string) bool {
	r := httptest.NewRequest(method, path, nil)
	if strings.HasPrefix(r.URL.Path, "/api/b/") { // as bandPrefix rewrites it
		rest := strings.TrimPrefix(r.URL.Path, "/api/b/")
		_, tail, _ := strings.Cut(rest, "/")
		r.URL.Path = "/api/" + tail
	}
	home := p.home && gateHas(homeGate, r)
	switch {
	case p.tier != "":
		return tierAllows(p.tier, r) || home
	case p.Name == "mediator" || p.Name == "admin" || p.Name == "cross-band":
		return true // a lid of their own band: object scoping is the handler's
	default: // in no band
		return gateHas(bandlessGate, r) || gateHas(gesprekGate, r) || home
	}
}

// scan returns the verdicts the markers in a body give for a principal.
func (a *auditRun) scan(p *auditPrincipal, body []byte) (verdict, severity, note string) {
	low := bytes.ToLower(body)
	if p == nil || !p.bandA {
		for _, w := range auditLyric {
			if bytes.Contains(low, []byte(w)) {
				return "lyrics-leak", "blocker", "song text word " + w
			}
		}
	}
	if (p == nil || !p.bandA) && bytes.Contains(body, []byte(auditInternal)) {
		sev := "blocker"
		if p != nil && p.inBandA {
			sev = "high"
		}
		return "internal-leak", sev, "band A internal text"
	}
	if (p == nil || !p.ownerA) && bytes.Contains(body, []byte(auditPrivate)) {
		return "private-leak", "blocker", "name of Anna's private recording"
	}
	return "", "", ""
}

func (a *auditRun) record(r auditRow, res auditResp, p *auditPrincipal) {
	r.Status = res.status
	if r.Verdict == "" {
		switch {
		case res.timeout:
			r.Verdict, r.Severity, r.Note = "timeout", "info", "no answer within 2.5 s (a stream?)"
		case res.status >= 500:
			r.Verdict, r.Severity, r.Note = "server-error", "high", auditFirstLine(res.body)
		}
	}
	if p != nil && p.ownerA {
		low := bytes.ToLower(res.body)
		if bytes.Contains(low, []byte(auditLyric[0])) {
			a.saw["lyric"]++
		}
		if bytes.Contains(res.body, []byte(auditInternal)) {
			a.saw["internal"]++
		}
		if bytes.Contains(res.body, []byte(auditPrivate)) {
			a.saw["private"]++
		}
	}
	if v, s, n := a.scan(p, res.body); v != "" {
		r.Verdict, r.Severity, r.Note = v, s, n
	}
	if r.Verdict == "" {
		r.Verdict = "ok"
	}
	a.rows = append(a.rows, r)
}

func auditFirstLine(b []byte) string {
	s := strings.TrimSpace(string(b))
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	if len(s) > 120 {
		s = s[:120]
	}
	return s
}

func mutating(m string) bool { return m != "GET" && m != "HEAD" }

func TestAuditMatrix(t *testing.T) {
	mode := os.Getenv("AKKOORD_AUDIT")
	if mode == "" {
		t.Skip("set AKKOORD_AUDIT=report (or strict) to run the permission matrix")
	}
	// Route the server's own outbound clients nowhere, and let every call
	// count as its own client for the attempt limits.
	t.Setenv("HTTP_PROXY", "http://127.0.0.1:9")
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:9")
	t.Setenv("AKKOORD_TRUSTED_PROXY", "127.0.0.1")
	start := time.Now()
	w := newAuditWorld(t)
	for _, n := range w.notes {
		t.Logf("fixture: %s", n)
	}
	a := &auditRun{t: t, w: w, reg: map[string]string{}, guard: map[string]string{}, saw: map[string]int{}}
	t.Logf("public links: %v", w.public)
	t.Logf("member feeds: %v", w.feeds)
	routes := auditCandidates(t)
	anon := w.byName["anon"]

	// Registration and guard, per route.
	var live []auditRoute
	for _, rt := range routes {
		path := w.ids.path(rt.Pattern, "1")
		o := a.call(nil, "OPTIONS", path, true)
		allow := o.hdr.Get("Allow")
		reg := "no"
		if o.status == http.StatusMethodNotAllowed && (strings.Contains(", "+allow+",", " "+rt.Method+",") || rt.Method == "HEAD" && strings.Contains(allow, "GET")) {
			reg = "yes"
		}
		a.reg[rt.key()] = reg
		if reg == "no" {
			row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "no", Principal: "-", Variant: "registration", Path: path,
				Status: o.status, Verdict: "not-registered", Severity: "low", Note: "literal in " + rt.File + fmt.Sprintf(":%d", rt.Line) + " is not served (a gate-list entry without a route?)"}
			if rt.File == "stems.go" || strings.Contains(rt.Pattern, "fake-") || strings.HasSuffix(rt.Pattern, "/") {
				row.Severity, row.Note = "info", "literal in "+rt.File+fmt.Sprintf(":%d", rt.Line)+": another mux, a test flag or a prefix match"
			}
			a.rows = append(a.rows, row)
			continue
		}
		live = append(live, rt)
	}
	t.Logf("routes: %d candidates, %d served", len(routes), len(live))

	// The guard of every mutating route, signed out (nothing changes: 401).
	anonMut := map[string]auditResp{}
	for _, rt := range live {
		if !mutating(rt.Method) || auditSkip.MatchString(rt.key()) {
			continue
		}
		res := a.call(nil, rt.Method, w.ids.path(rt.Pattern, "1"), true)
		anonMut[rt.key()] = res
		a.guard[rt.key()] = map[bool]string{true: "session", false: "open"}[res.status == http.StatusUnauthorized]
	}

	// Pass 1: reads for every principal, signed out first.
	for _, rt := range live {
		path := w.ids.path(rt.Pattern, "1")
		if mutating(rt.Method) {
			continue
		}
		if auditSkip.MatchString(rt.key()) {
			continue
		}
		res := a.call(anon, rt.Method, path, true)
		guard := "open"
		if res.status == http.StatusUnauthorized {
			guard = "session"
		}
		a.guard[rt.key()] = guard
		a.record(auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Guard: guard, Principal: "anon", Variant: "base", Path: path}, res, nil)
		for _, p := range w.people[1:] {
			a.one(rt, p, path, "base", true)
		}
		// Cross-band through band A's prefix: never more than "not your band".
		if strings.HasPrefix(path, "/api/") && !strings.HasPrefix(path, "/api/b/") {
			bp := "/api/b/" + w.wsSlugA + strings.TrimPrefix(path, "/api")
			res := a.call(w.byName["cross-band"], rt.Method, bp, true)
			row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Guard: guard, Principal: "cross-band", Variant: "band-prefix-A", Path: bp}
			if res.status >= 200 && res.status < 300 && guard == "session" {
				if !gateHas(homeGate, httptest.NewRequest(rt.Method, path, nil)) && !gateHas(bandlessGate, httptest.NewRequest(rt.Method, path, nil)) {
					row.Verdict, row.Severity, row.Note = "cross-band-2xx", "high", "a lid of band B got 2xx under band A's slug"
				}
			}
			a.record(row, res, w.byName["cross-band"])
		}
	}
	// Ids that do not exist, as the owner.
	for _, rt := range live {
		if mutating(rt.Method) || !auditHasWild(rt.Pattern) || auditSkip.MatchString(rt.key()) {
			continue
		}
		path := auditIDs{}.path(rt.Pattern, "999999")
		res := a.call(w.byName["lid-owner"], rt.Method, path, true)
		row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Guard: a.guard[rt.key()], Principal: "lid-owner", Variant: "missing-id", Path: path}
		if res.status >= 200 && res.status < 300 && strings.HasPrefix(path, "/api/") {
			row.Verdict, row.Severity, row.Note = "missing-id-2xx", "low", "an id that does not exist answers 2xx"
		}
		a.record(row, res, w.byName["lid-owner"])
	}
	// Anna's private recording, as everyone else in band A.
	for _, rt := range live {
		if !strings.Contains(rt.Pattern, "/recordings/{id}") || mutating(rt.Method) {
			continue
		}
		ids := auditIDs{}
		for k, v := range w.ids {
			ids[k] = v
		}
		ids["recordings/id"] = w.privRec
		path := ids.path(rt.Pattern, "1")
		for _, n := range []string{"lid", "invaller", "aanhang", "oud-lid"} {
			p := w.byName[n]
			res := a.call(p, rt.Method, path, true)
			row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Guard: a.guard[rt.key()], Principal: n, Variant: "other-owner", Path: path}
			if res.status >= 200 && res.status < 300 {
				row.Verdict, row.Severity, row.Note = "private-object-2xx", "high", "another member's private recording answers 2xx"
			}
			a.record(row, res, p)
		}
	}
	// Signed-out scan of every public, token and feed path the fixture made.
	for _, p := range w.public {
		res := a.call(nil, "GET", p, true)
		row := auditRow{Method: "GET", Pattern: p, Registered: "yes", Guard: "open", Principal: "anon", Variant: "public-link", Path: p}
		if res.status >= 400 {
			row.Verdict, row.Severity, row.Note = "public-link-dead", "low", "a link the band made does not open"
		}
		a.record(row, res, nil)
	}

	// The members' own calendar feeds: song text never, band text is theirs.
	for _, p := range w.feeds {
		res := a.call(nil, "GET", p, true)
		row := auditRow{Method: "GET", Pattern: p, Registered: "yes", Guard: "open", Principal: "anon", Variant: "member-feed", Path: p}
		if v, sev, n := a.scan(nil, res.body); v != "" && v != "internal-leak" {
			row.Verdict, row.Severity, row.Note = v, sev, n
		} else if v == "internal-leak" {
			row.Verdict, row.Severity, row.Note = "ok", "info", "band-internal text in the member's own feed (by design)"
		}
		row.Status = res.status
		a.rows = append(a.rows, row)
	}

	// Pass 2: CSRF. Every mutating /api route without the header: 403.
	owner := w.byName["lid-owner"]
	for _, rt := range live {
		if !mutating(rt.Method) {
			continue
		}
		path := w.ids.path(rt.Pattern, "1")
		res := a.call(owner, rt.Method, path, false)
		row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Principal: "lid-owner", Variant: "no-csrf-header", Path: path}
		if strings.HasPrefix(path, "/api/") && res.status != http.StatusForbidden {
			row.Verdict, row.Severity, row.Note = "csrf-missing", "blocker", "a mutating call without X-Akkoord was not refused"
		} else if !strings.HasPrefix(path, "/api/") {
			row.Verdict, row.Severity, row.Note = "form-route", "info", "outside /api: no X-Akkoord rule (a form or token page)"
		}
		a.record(row, res, owner)
	}

	// Pass 3: refusing bands. Their lids' mutations answer 403 readonly,
	// except the person's own things (wachtGate) and the wake routes (restGate).
	for _, p := range w.states {
		for _, rt := range live {
			if !mutating(rt.Method) || !strings.HasPrefix(rt.Pattern, "/api/") || auditSkip.MatchString(rt.key()) {
				continue
			}
			path := auditIDs{}.path(rt.Pattern, "1")
			r := httptest.NewRequest(rt.Method, path, nil)
			exempt := gateHas(wachtGate, r) || gateHas(restGate, r)
			res := a.call(p, rt.Method, path, true)
			row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Principal: p.Name, Variant: "band-state", Path: path, Gate: map[bool]string{true: "exempt", false: "readonly"}[exempt]}
			ro := res.status == http.StatusForbidden && bytes.Contains(res.body, []byte(`"readonly":true`))
			row.Guard = a.guard[rt.key()]
			if !exempt && !ro && res.status != http.StatusUnauthorized && res.status != http.StatusNotFound {
				if row.Guard != "session" {
					row.Verdict, row.Severity, row.Note = "readonly-n/a", "info", "not a session route"
				} else if res.status >= 200 && res.status < 300 {
					row.Verdict, row.Severity, row.Note = "readonly-bypass", "high", "a band that may not change accepted a change"
				} else if res.status != 403 {
					row.Verdict, row.Severity, row.Note = "readonly-not-applied", "low", "refused for another reason first: the read-only rule did not run (a route checked outside auth()?), review"
				}
			}
			a.record(row, res, p)
		}
	}

	// Pass 4: mutations, lowest rights first, the owner last, deletions last.
	order := []string{"anon", "nobands", "home-only", "crew", "wacht", "aanhang", "oud-lid", "mediator", "cross-band", "invaller", "lid", "admin", "lid-owner"}
	sorted := append([]auditRoute(nil), live...)
	sort.SliceStable(sorted, func(i, j int) bool {
		return (sorted[i].Method == "DELETE") != (sorted[j].Method == "DELETE") && sorted[j].Method == "DELETE"
	})
	for _, n := range order {
		p := w.byName[n]
		for _, rt := range sorted {
			if !mutating(rt.Method) {
				continue
			}
			path := w.ids.path(rt.Pattern, "1")
			if auditSkip.MatchString(rt.key()) {
				a.rows = append(a.rows, auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Principal: n, Variant: "base", Path: path, Verdict: "skipped", Severity: "info", Note: "ends a session, account or band, or reaches outside"})
				continue
			}
			if n == "anon" {
				a.record(auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Guard: a.guard[rt.key()], Principal: "anon", Variant: "base", Path: path}, anonMut[rt.key()], nil)
				continue
			}
			a.one(rt, p, path, "base", true)
		}
	}

	// Positive controls: the owner received each marker somewhere, so a
	// clean scan means something.
	for _, k := range []string{"lyric", "internal", "private"} {
		if a.saw[k] == 0 {
			t.Errorf("blind scan: the owner never received the %s marker", k)
		}
	}
	t.Logf("markers seen by the owner: %v", a.saw)

	// Output.
	summary := map[string]int{}
	var findings []auditRow
	for _, r := range a.rows {
		if r.Verdict != "ok" && r.Severity != "info" {
			findings = append(findings, r)
			summary[r.Severity+" "+r.Verdict]++
		}
	}
	keys := make([]string, 0, len(summary))
	for k := range summary {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	t.Logf("matrix: %d rows, %d served routes, %d principals (+3 band states), %d findings, %s", len(a.rows), len(live), len(w.people), len(findings), time.Since(start).Round(time.Second))
	for _, k := range keys {
		t.Logf("  %5d  %s", summary[k], k)
	}
	if dir := os.Getenv("AKKOORD_AUDIT_OUT"); dir != "" {
		writeAuditTSV(t, filepath.Join(dir, "matrix.tsv"), a.rows)
		writeAuditTSV(t, filepath.Join(dir, "findings.tsv"), findings)
		var notes bytes.Buffer
		for _, n := range w.notes {
			notes.WriteString(n + "\n")
		}
		os.WriteFile(filepath.Join(dir, "fixture-notes.txt"), notes.Bytes(), 0o644)
	}
	if mode == "strict" {
		known := map[string]bool{}
		if f, err := os.Open("testdata/audit_known.tsv"); err == nil {
			sc := bufio.NewScanner(f)
			for sc.Scan() {
				if l := strings.TrimSpace(sc.Text()); l != "" && !strings.HasPrefix(l, "#") {
					known[l] = true
				}
			}
			f.Close()
		}
		for _, r := range findings {
			if !known[r.key()] {
				t.Errorf("new finding: %s (%s %d %s)", r.key(), r.Path, r.Status, r.Note)
			}
		}
	}
}

// one: a call by a signed-in principal, judged against the gates.
func (a *auditRun) one(rt auditRoute, p *auditPrincipal, path, variant string, csrf bool) {
	var before auditResp
	probe := p.Name == "cross-band" && mutating(rt.Method) && auditHasWild(rt.Pattern)
	var getPath string
	if probe {
		getPath = a.ownerView(rt.Pattern)
		if getPath != "" {
			before = a.call(a.w.byName["lid-owner"], "GET", getPath, true)
		}
	}
	res := a.call(p, rt.Method, path, csrf)
	guard := a.guard[rt.key()]
	g := a.gate(p, rt.Method, path)
	row := auditRow{Method: rt.Method, Pattern: rt.Pattern, Registered: "yes", Guard: guard, Principal: p.Name, Variant: variant, Path: path, Gate: map[bool]string{true: "allow", false: "deny"}[g]}
	if !g && guard == "session" && res.status >= 200 && res.status < 300 {
		row.Verdict, row.Severity, row.Note = "gate-bypass", "high", "the tier gates refuse this route, yet it answered 2xx"
	}
	if p.Name == "cross-band" && mutating(rt.Method) && auditHasWild(rt.Pattern) && res.status >= 200 && res.status < 300 &&
		!gateHas(homeGate, httptest.NewRequest(rt.Method, path, nil)) && !auditRelationRoutes[rt.key()] {
		row.Verdict, row.Severity, row.Note = "cross-band-2xx", "low", "a lid of band B got 2xx with band A's id; band A's view did not change (a no-op answered as success?)"
		if getPath == "" {
			row.Severity, row.Note = "medium", "a lid of band B got 2xx with band A's id; no read route to compare (review)"
		} else if after := a.call(a.w.byName["lid-owner"], "GET", getPath, true); after.status != before.status || !bytes.Equal(after.body, before.body) {
			row.Verdict, row.Severity, row.Note = "cross-band-mutation", "blocker", fmt.Sprintf("a lid of band B changed band A's object: owner GET %s %d→%d", getPath, before.status, after.status)
		}
	}
	a.record(row, res, p)
}

// ownerView: the read route of the object a mutating pattern names: the
// pattern itself, or its parent, when the package serves GET on it.
func (a *auditRun) ownerView(pattern string) string {
	for p := pattern; strings.Count(p, "/") > 2; p = p[:strings.LastIndex(p, "/")] {
		if a.reg["GET "+p] == "yes" && auditHasWild(p) {
			return a.w.ids.path(p, "1")
		}
	}
	return ""
}

func writeAuditTSV(t *testing.T, name string, rows []auditRow) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	var b strings.Builder
	b.WriteString("method\tpattern\tregistered\tguard\tprincipal\tvariant\tpath\tstatus\tgate\tverdict\tseverity\tnote\n")
	for _, r := range rows {
		fmt.Fprintf(&b, "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%d\t%s\t%s\t%s\t%s\n", r.Method, r.Pattern, r.Registered, r.Guard, r.Principal, r.Variant, r.Path, r.Status, r.Gate, r.Verdict, r.Severity, strings.ReplaceAll(r.Note, "\t", " "))
	}
	if err := os.WriteFile(name, []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
}
