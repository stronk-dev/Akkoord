package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/abuse"
	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

// abuseEnvT: a server with mail, a public band page that may be followed
// and asked, an admin (Anna, whose requests come from 127.0.0.1), and a
// trusted proxy on 127.0.0.1 so that anonymous visitors can be told apart
// by X-Real-IP.
type abuseEnvT struct {
	*mailEnvT
	anna *client
	ws   int64
	slug string
}

func abuseEnv(t *testing.T) *abuseEnvT {
	t.Helper()
	e := setupMail(t, nil, nil)
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "De Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	makeAdmin(t, e.st, anna)
	e.st.DB.Exec("UPDATE accounts SET probation_off=unixepoch() WHERE id=?", account(anna))
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, anna.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "bio": true, "ask": true}}, &page), 200)
	var st struct{ Rev int64 }
	want(t, anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "fans": true}, nil), 200)
	e.srv.limits.proxy = netip.MustParseAddr("127.0.0.1")
	old := followMinAge
	followMinAge = 0
	t.Cleanup(func() { followMinAge = old })
	return &abuseEnvT{mailEnvT: e, anna: anna, ws: ws, slug: page.Public.Slug}
}

// anon: one request as a visitor without an account from ip.
func (e *abuseEnvT) anon(t *testing.T, method, path string, form url.Values, ip string) (int, string, string) {
	t.Helper()
	var body io.Reader
	if form != nil {
		body = strings.NewReader(form.Encode())
	}
	req, _ := http.NewRequest(method, e.ts.URL+path, body)
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("Accept-Language", "nl")
	req.Header.Set("X-Real-IP", ip)
	req.Header.Set("X-Akkoord", "1")
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(b)
}

// follow posts the follow form from ip through the gate; it returns where
// the browser goes next.
func (e *abuseEnvT) follow(t *testing.T, address, ip string) string {
	t.Helper()
	path := "/p/" + e.slug + "/volgen"
	code, loc, page := e.anon(t, "POST", path, url.Values{"address": {address}}, ip)
	if code != 200 {
		return loc
	}
	ch, bits := gateChallenge(t, page)
	_, loc, _ = e.anon(t, "POST", path, url.Values{"address": {address}, "challenge": {ch}, "nonce": {solveWork(ch, bits)}}, ip)
	return loc
}

func (e *abuseEnvT) follows() (n int) {
	e.st.DB.QueryRow(`SELECT count(*) FROM mail_follows WHERE workspace_id = ?`, e.ws).Scan(&n)
	return n
}

// Layer 1: a disposable address is refused openly on the follow form, on
// linking an address and (with the MX check on) by its mail server; the
// admin's allowed domains win.
func TestAbuseDisposableAddresses(t *testing.T) {
	e := abuseEnv(t)
	const ip = "198.51.100.10"
	loc := e.follow(t, "iemand@mailinator.com", ip)
	if !strings.Contains(loc, "volgen=tijdelijk") || e.follows() != 0 {
		t.Fatalf("a disposable address: %q, follows %d", loc, e.follows())
	}
	_, page, _ := pubGet(t, e.ts.URL+"/p/"+e.slug+"?volgen=tijdelijk", map[string]string{"Accept-Language": "nl"})
	if !strings.Contains(page, `id="volgErr"`) || !strings.Contains(page, "Gebruik een vast e-mailadres; tijdelijke adressen werken hier niet.") {
		t.Fatal("the page does not say why")
	}
	_, page, _ = pubGet(t, e.ts.URL+"/p/"+e.slug+"?volgen=tijdelijk", map[string]string{"Accept-Language": "en"})
	if !strings.Contains(page, "Use a permanent email address") {
		t.Fatal("the refusal is not in the visitor's language")
	}

	// Linking an address in Ik → Account.
	var res map[string]any
	if code := e.anna.do("PUT", "/api/mail/address", map[string]any{"address": "anna@yopmail.com"}, &res); code != 400 || res["refused"] != "disposable" {
		t.Fatalf("linking a disposable address = %d %v", code, res)
	}

	// The MX check: off by default (no lookup at all), on refuses a new domain.
	asked := 0
	e.srv.abuse.mx = func(_ context.Context, name string) ([]*net.MX, error) {
		asked++
		if name == "vers-wegwerp.example." {
			return []*net.MX{{Host: "smtp.yopmail.com."}}, nil
		}
		return nil, &net.DNSError{Err: "no such host", Name: name, IsNotFound: true}
	}
	if loc := e.follow(t, "fan@vers-wegwerp.example", ip); !strings.Contains(loc, "verstuurd") || asked != 0 {
		t.Fatalf("MX check off: %q, %d lookups", loc, asked)
	}
	want(t, e.anna.do("PUT", "/api/admin/abuse", map[string]any{"mx": true}, nil), 200)
	if loc := e.follow(t, "nog@vers-wegwerp.example", "198.51.100.11"); !strings.Contains(loc, "volgen=tijdelijk") || asked != 1 {
		t.Fatalf("MX check on: %q, %d lookups", loc, asked)
	}
	// An ordinary domain passes; a failed lookup refuses nobody.
	if loc := e.follow(t, "fan@gewoon.example", "198.51.100.11"); !strings.Contains(loc, "verstuurd") {
		t.Fatalf("an ordinary domain: %q", loc)
	}

	// The admin allows a domain: it passes the list and the MX check.
	want(t, e.anna.do("PUT", "/api/admin/abuse", map[string]any{"allow": []string{" @Mailinator.COM ", "vers-wegwerp.example"}}, nil), 200)
	before := asked
	if loc := e.follow(t, "iemand@mailinator.com", "198.51.100.12"); !strings.Contains(loc, "verstuurd") {
		t.Fatalf("an allowed domain: %q", loc)
	}
	if loc := e.follow(t, "x@vers-wegwerp.example", "198.51.100.12"); !strings.Contains(loc, "verstuurd") || asked != before {
		t.Fatalf("an allowed domain is looked up or refused: %q", loc)
	}
	if code := e.anna.do("PUT", "/api/admin/abuse", map[string]any{"allow": []string{"geen domein"}}, nil); code != 400 {
		t.Fatalf("a bad allowed domain = %d", code)
	}
	var v struct {
		Counts map[string]abuse.Tally
		Allow  []string
	}
	want(t, e.anna.do("GET", "/api/admin/abuse", nil, &v), 200)
	if v.Counts["disposable"].Day != 2 || v.Counts["mx"].Day != 1 || strings.Join(v.Allow, ",") != "mailinator.com,vers-wegwerp.example" {
		t.Fatalf("view %+v", v)
	}
}

// Layer 2: sends per client and form family. The follow form answers its
// usual page and sends nothing; /melden and Vraag het de band say so
// honestly and keep what was typed.
func TestAbuseSendsPerClient(t *testing.T) {
	e := abuseEnv(t)
	const ip = "198.51.100.20"
	for i := range abuse.SendsPerHour {
		if loc := e.follow(t, "fan"+itoa(int64(i))+"@example.org", ip); !strings.Contains(loc, "verstuurd") {
			t.Fatalf("send %d: %q", i+1, loc)
		}
	}
	if e.follows() != abuse.SendsPerHour {
		t.Fatalf("%d follows", e.follows())
	}
	if loc := e.follow(t, "zesde@example.org", ip); !strings.Contains(loc, "verstuurd") || e.follows() != abuse.SendsPerHour {
		t.Fatalf("over the limit: %q, follows %d (the page must look the same, nothing stored)", loc, e.follows())
	}
	if loc := e.follow(t, "ander@example.org", "198.51.100.21"); !strings.Contains(loc, "verstuurd") || e.follows() != abuse.SendsPerHour+1 {
		t.Fatal("another client shares the limit")
	}

	// Vraag het de band: the limit of its own family, the text kept.
	secret := e.st.RequestSecret(context.Background())
	ask := func(name string) url.Values {
		return url.Values{"t": {askFormToken(secret, time.Now().Add(-10*time.Second).Unix())}, "name": {name}, "contact": {"0612345678"},
			"period": {"voorjaar"}, "body": {"Spelen jullie op ons feest? VRAAGTEKST"}}
	}
	for i := range abuse.SendsPerHour {
		e.srv.askGuard = noticeGuard{} // its own per-day cap is stricter; this is about the shared layer
		if code, _, _ := e.anon(t, "POST", "/p/"+e.slug+"/vraag", ask("Kees "+itoa(int64(i))), ip); code != 303 {
			t.Fatalf("question %d = %d", i+1, code)
		}
	}
	e.srv.askGuard = noticeGuard{}
	code, _, page := e.anon(t, "POST", "/p/"+e.slug+"/vraag", ask("Kees Laatst"), ip)
	if code != 429 || !strings.Contains(page, "Probeer het over een uur opnieuw") || !strings.Contains(page, "VRAAGTEKST") || !strings.Contains(page, "Kees Laatst") {
		t.Fatalf("question over the limit = %d, text kept: %v", code, strings.Contains(page, "VRAAGTEKST"))
	}
}

// Layer 3: trap paths answer a cheap 404 and two of them ban the client
// from the forms and sign-in for an hour; reading goes on, signed-in
// sessions and the admin's address are never affected, and Opheffen lifts it.
func TestAbuseTrapsBan(t *testing.T) {
	e := abuseEnv(t)
	const ip = "203.0.113.50"
	code, _, body := e.anon(t, "GET", "/.env", nil, ip)
	if code != 404 || body != "404 page not found\n" {
		t.Fatalf("trap = %d %q", code, body)
	}
	if _, banned := e.srv.abuse.guard.Banned(netip.MustParseAddr(ip), time.Now()); banned {
		t.Fatal("one trap path banned")
	}
	e.anon(t, "POST", "/wp-login.php", url.Values{"log": {"admin"}}, ip)
	if _, banned := e.srv.abuse.guard.Banned(netip.MustParseAddr(ip), time.Now()); !banned {
		t.Fatal("two trap paths did not ban")
	}
	// Reading the band page goes on.
	if code, _, page := e.anon(t, "GET", "/p/"+e.slug, nil, ip); code != 200 || !strings.Contains(page, "De Wolven") {
		t.Fatalf("reading during a ban = %d", code)
	}
	// Writing is refused honestly.
	if loc := e.follow(t, "fan@example.org", ip); !strings.Contains(loc, "volgen=bezet") || e.follows() != 0 {
		t.Fatalf("follow during a ban: %q", loc)
	}
	_, page, _ := pubGet(t, e.ts.URL+"/p/"+e.slug+"?volgen=bezet", nil)
	if !strings.Contains(page, "Probeer het over een uur opnieuw") {
		t.Fatal("the busy line is missing")
	}
	if code, _, _ := e.anon(t, "POST", "/api/login", nil, ip); code != 429 {
		t.Fatalf("sign-in during a ban = %d", code)
	}
	// Another client is not affected; a /64 is the widest a ban reaches.
	if loc := e.follow(t, "fan@example.org", "203.0.113.51"); !strings.Contains(loc, "verstuurd") {
		t.Fatalf("a neighbour is banned: %q", loc)
	}
	// The admin's address (127.0.0.1, Anna's session) is never banned.
	e.anon(t, "GET", "/.git/config", nil, "127.0.0.1")
	e.anon(t, "GET", "/phpmyadmin/", nil, "127.0.0.1")
	want(t, e.anna.do("GET", "/api/admin/abuse", nil, nil), 200)
	if _, banned := e.srv.abuse.guard.Banned(netip.MustParseAddr("127.0.0.1"), time.Now()); banned {
		t.Fatal("the admin's address is banned")
	}

	// Beheer: the ban with its address and end; nobody else sees the view.
	var v struct {
		Bans []abuse.Ban
	}
	want(t, e.anna.do("GET", "/api/admin/abuse", nil, &v), 200)
	if len(v.Bans) != 1 || v.Bans[0].Key != ip || v.Bans[0].Reason != "trap" || v.Bans[0].Until-v.Bans[0].Since != 3600 {
		t.Fatalf("bans %+v", v.Bans)
	}
	bas := joined(t, e.ts, e.st, e.ws, "Bas")
	want(t, bas.do("GET", "/api/admin/abuse", nil, nil), 404)
	want(t, newClient(t, e.ts.URL).do("GET", "/api/admin/abuse", nil, nil), 404)
	want(t, e.anna.do("POST", "/api/admin/abuse/lift", map[string]any{"key": ip}, &v), 200)
	if len(v.Bans) != 0 {
		t.Fatal("Opheffen did not lift")
	}
	want(t, e.anna.do("POST", "/api/admin/abuse/lift", map[string]any{"key": ip}, nil), 404)
	if loc := e.follow(t, "weer@example.org", ip); !strings.Contains(loc, "verstuurd") {
		t.Fatalf("after Opheffen: %q", loc)
	}
	// The audit log names the action, never the address.
	var n int
	e.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action = 'abuse_lift' AND target = 'trap' AND detail NOT LIKE '%203.0.113%'`).Scan(&n)
	var leak int
	e.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE target LIKE '%203.0.113%' OR detail LIKE '%203.0.113%'`).Scan(&leak)
	if n != 1 || leak != 0 {
		t.Fatalf("audit: %d lift rows, %d with the address", n, leak)
	}
}

// A signed-in session is never banned or limited, even from a banned address.
func TestAbuseSignedInUnaffected(t *testing.T) {
	e := abuseEnv(t)
	const ip = "203.0.113.60"
	e.srv.abuse.guard.Trap(netip.MustParseAddr(ip), "/.env", time.Now())
	e.srv.abuse.guard.Trap(netip.MustParseAddr(ip), "/pma", time.Now())
	req := httptest.NewRequest("POST", "/melden", nil)
	req.RemoteAddr, req.Header["X-Real-Ip"] = "127.0.0.1:1234", []string{ip}
	if why := e.srv.writeRefusal(req); why != refuseBusy {
		t.Fatalf("the banned address without a session: %q", why)
	}
	u, _ := url.Parse(e.ts.URL)
	for _, c := range e.anna.c.Jar.Cookies(u) {
		req.AddCookie(c)
	}
	if why := e.srv.writeRefusal(req); why != "" {
		t.Fatalf("a signed-in session was refused: %q", why)
	}
	for range abuse.SendsPerHour + 1 {
		if !e.srv.admitSend(req, famNotice) {
			t.Fatal("a signed-in session was limited")
		}
	}
}

// Lockouts: tripping the sign-in limit three times within an hour bans.
func TestAbuseLockouts(t *testing.T) {
	e := abuseEnv(t)
	const ip = "198.51.100.30"
	for range perIP + 2 {
		e.anon(t, "POST", "/api/login", nil, ip)
	}
	addr := netip.MustParseAddr(ip)
	if _, banned := e.srv.abuse.guard.Banned(addr, time.Now()); banned {
		t.Fatal("one lockout banned")
	}
	e.srv.abuseLockout(addr)
	e.srv.abuseLockout(addr) // the second and third, as in later minutes
	b, banned := e.srv.abuse.guard.Banned(addr, time.Now())
	if !banned || b.Reason != "lockout" {
		t.Fatalf("three lockouts: %+v %v", b, banned)
	}
}

// Layer 4: with the Tor list on, a Tor exit reads but does not write; a
// list older than a week refuses nobody. The list is fetched from its one
// fixed URL, with nothing but a fixed User-Agent, only while switched on.
func TestAbuseTorAndLists(t *testing.T) {
	e := abuseEnv(t)
	var asked []string
	e.srv.abuse.http = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		asked = append(asked, r.URL.String()+" "+r.Header.Get("User-Agent")+" "+r.Header.Get("Cookie"))
		return fakeAbuseLists{}.RoundTrip(r)
	})}
	const exit = "192.0.2.7"
	if loc := e.follow(t, "fan@example.org", exit); !strings.Contains(loc, "verstuurd") || len(asked) != 0 {
		t.Fatalf("Tor list off: %q, %d downloads", loc, len(asked))
	}
	e.srv.listsDue(context.Background())
	if len(asked) != 0 {
		t.Fatal("a list was fetched while switched off")
	}
	want(t, e.anna.do("PUT", "/api/admin/abuse", map[string]any{"tor_fetch": true}, nil), 200)
	if len(asked) != 1 || asked[0] != abuse.TorListURL+" Akkoord " {
		t.Fatalf("downloads %q", asked)
	}
	if loc := e.follow(t, "tweede@example.org", exit); !strings.Contains(loc, "volgen=tor") {
		t.Fatalf("follow from a Tor exit: %q", loc)
	}
	_, page, _ := pubGet(t, e.ts.URL+"/p/"+e.slug+"?volgen=tor", nil)
	if !strings.Contains(page, "Via Tor kun je hier lezen, maar dit formulier niet versturen.") {
		t.Fatal("the Tor line is missing")
	}
	if code, _, _ := e.anon(t, "GET", "/p/"+e.slug, nil, exit); code != 200 {
		t.Fatalf("reading from Tor = %d", code)
	}
	// New accounts (a band request) are refused with the JSON the app reads.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/band-requests", nil)
	req.RemoteAddr, req.Header["X-Real-Ip"] = "127.0.0.1:1", []string{exit}
	if _, ok := e.srv.admitRequest(rec, req, &e.srv.reqGuard, "ch"); ok || rec.Code != 403 || !strings.Contains(rec.Body.String(), `"refused":"tor"`) {
		t.Fatalf("band request from Tor = %d %s", rec.Code, rec.Body)
	}
	// Not due again within the day; a stale list refuses nobody.
	e.srv.listsDue(context.Background())
	if len(asked) != 1 {
		t.Fatal("fetched again within a day")
	}
	e.srv.st.Now = func() time.Time { return time.Now().Add(abuse.TorMaxAge + time.Hour) }
	if why := e.srv.writeRefusal(req); why != "" {
		t.Fatalf("a week-old list still refuses: %q", why)
	}
	e.srv.listsDue(context.Background())
	if len(asked) != 2 {
		t.Fatal("not fetched again after a day")
	}
	e.srv.st.Now = nil

	// A failure keeps the last good list and retries within the hour.
	e.srv.abuse.http = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		asked = append(asked, r.URL.String())
		return &http.Response{StatusCode: 503, Body: http.NoBody, Request: r}, nil
	})}
	want(t, e.anna.do("PUT", "/api/admin/abuse", map[string]any{"disposable_fetch": true}, nil), 200)
	var v struct {
		Disposable abuseListView
		Tor        abuseListView
	}
	want(t, e.anna.do("GET", "/api/admin/abuse", nil, &v), 200)
	if v.Disposable.Cause != "http" || v.Disposable.Fetched != 0 || !v.Tor.On || v.Tor.Size != 200 || v.Tor.Fetched == 0 {
		t.Fatalf("view %+v", v)
	}
	e.srv.st.Now = func() time.Time { return time.Now().Add(abuseRetry + time.Minute) }
	n := len(asked)
	e.srv.listsDue(context.Background())
	if len(asked) == n {
		t.Fatal("no retry an hour after a failure")
	}
	e.srv.st.Now = nil
	// Switched off: the list is forgotten at once.
	v.Tor = abuseListView{}
	want(t, e.anna.do("PUT", "/api/admin/abuse", map[string]any{"tor_fetch": false}, &v), 200)
	if v.Tor.Size != 0 || v.Tor.Fetched != 0 {
		t.Fatalf("Tor list kept after switching off: %+v", v.Tor)
	}
	if loc := e.follow(t, "derde@example.org", exit); !strings.Contains(loc, "verstuurd") {
		t.Fatalf("Tor list off again: %q", loc)
	}
}

// The hourly caps on mail strangers can cause: defaults as before, set by
// the admin within bounds, and deliver follows them.
func TestAbuseMailCaps(t *testing.T) {
	e := abuseEnv(t)
	var v struct {
		PublicHourly int `json:"public_hourly"`
		WorkedHourly int `json:"worked_hourly"`
	}
	want(t, e.anna.do("GET", "/api/admin/abuse", nil, &v), 200)
	if v.PublicHourly != publicMailHourly || v.WorkedHourly != workedMailHourly {
		t.Fatalf("defaults %+v", v)
	}
	for _, bad := range []map[string]any{{"public_hourly": 1}, {"public_hourly": 100000}, {"worked_hourly": 0}} {
		if code := e.anna.do("PUT", "/api/admin/abuse", bad, nil); code != 400 {
			t.Errorf("%v = %d", bad, code)
		}
	}
	want(t, e.anna.do("PUT", "/api/admin/abuse", map[string]any{"public_hourly": 6, "worked_hourly": 12}, &v), 200)
	if p, w := e.st.MailCaps(context.Background()); p != 6 || w != 12 {
		t.Fatalf("caps %d %d", p, w)
	}
	ctx := context.Background()
	st, _ := e.m.ready(ctx)
	at := e.m.now().Unix() - 60
	for range 6 {
		e.st.DB.Exec(`INSERT INTO mail_sent(kind, outcome, at) VALUES ('melden', 'sent', ?)`, at)
	}
	if err := e.m.deliver(ctx, st, 0, "melden", "x@example.org", mail.Message{Subject: "x", Body: "x"}); err != errMailLimit {
		t.Fatalf("the admin's public cap is not the fuse: %v", err)
	}
	var log int
	e.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action IN ('mail_public_hourly','mail_worked_hourly')`).Scan(&log)
	if log != 2 {
		t.Fatalf("%d audit rows for the caps", log)
	}
}

// The trap paths are paths Akkoord never serves: no route, app page or
// documented path starts with one.
func TestTrapPaths(t *testing.T) {
	for _, p := range []string{"/.env", "/.env.bak", "/.git/config", "/wp-admin/", "/wp-login.php", "/xmlrpc.php", "/phpmyadmin", "/PMA/index",
		"/cgi-bin/luci", "/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php", "/actuator/health", "/boaform/admin/formLogin", "/index.php", "/p/x/a.PHP"} {
		if !trapPath(p) {
			t.Errorf("%s is no trap", p)
		}
	}
	for _, p := range []string{"/", "/p/wolven", "/.well-known/akkoord", "/.well-known/security.txt", "/pmas", "/environment", "/api/admin", "/actuators"} {
		if trapPath(p) {
			t.Errorf("%s is a trap", p)
		}
	}
	for _, p := range appPagePatterns {
		if trapPath(p) {
			t.Errorf("app page %s is a trap", p)
		}
	}
	route := regexp.MustCompile(`"(?:(?:GET|POST|PUT|DELETE|PATCH|HEAD) )?(/[^" ]*)"`)
	files, _ := filepath.Glob("*.go")
	docs, _ := filepath.Glob("../../docs/*.md")
	for _, f := range append(files, docs...) {
		if strings.HasSuffix(f, "_test.go") || f == "abuse.go" {
			continue
		}
		b, _ := os.ReadFile(f)
		for _, m := range route.FindAllStringSubmatch(string(b), -1) {
			if trapPath(m[1]) {
				t.Errorf("%s: %s is a trap path", f, m[1])
			}
		}
	}
}

// The privacy template has the removable line, and /licenties credits the list.
func TestAbusePrivacyAndLicence(t *testing.T) {
	e := abuseEnv(t)
	if !strings.Contains(privacyTemplate, "{{abuse}}") {
		t.Fatal("no placeholder in the privacy template")
	}
	found := false
	for _, m := range e.srv.privacyModules(context.Background()) {
		found = found || m.Key == "abuse" && m.Active && strings.Contains(m.Body, "zolang de blokkade duurt")
	}
	if !found {
		t.Fatal("no abuse line in the privacy modules")
	}
	_, body, _ := pubGet(t, e.ts.URL+"/licenties", nil)
	if !strings.Contains(body, "disposable-email-domains") || !strings.Contains(body, "CC0") {
		t.Fatal("/licenties does not credit the disposable list")
	}
	var _ = store.MailPublicMin
}

// A refused follow keeps what was typed: the address comes back in the
// form on the page the browser is sent to, never in its address (a
// one-time draft on the server behind an opaque cookie).
func TestFollowRefusalKeepsTheAddress(t *testing.T) {
	e := abuseEnv(t)
	jar, _ := cookiejar.New(nil)
	c := &http.Client{Jar: jar}
	post := func(address string) (string, string) {
		req, _ := http.NewRequest("POST", e.ts.URL+"/p/"+e.slug+"/volgen", strings.NewReader(url.Values{"address": {address}}.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		req.Header.Set("Accept-Language", "nl")
		req.Header.Set("X-Real-IP", "198.51.100.40")
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.Request.URL.String(), string(b)
	}
	at, page := post("fan@mailinator.com")
	if strings.Contains(at, "mailinator") || !strings.Contains(at, "volgen=tijdelijk") {
		t.Fatalf("landed on %q", at)
	}
	if !strings.Contains(page, `id="volgAddr" name="address" type="email" value="fan@mailinator.com"`) {
		t.Fatal("the refused address is not back in the form")
	}
	// Once: a reload shows the empty form.
	res, err := c.Get(at)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if strings.Contains(string(b), "fan@mailinator.com") {
		t.Fatal("the draft outlived its one render")
	}
	// Not valid either: kept as typed.
	if _, page = post("geen adres"); !strings.Contains(page, `value="geen adres"`) {
		t.Fatal("an invalid address is not kept")
	}
	// Another visitor never sees it.
	_, other, _ := pubGet(t, at, map[string]string{"Accept-Language": "nl"})
	if strings.Contains(other, "mailinator") {
		t.Fatal("the draft leaked")
	}
}

// An organiser's address (the evening request's news consent and the later
// subscribe) is refused openly when disposable.
func TestAbuseOrganiserAddresses(t *testing.T) {
	e := abuseEnv(t)
	ctx := context.Background()
	var st struct{ Rev int64 }
	want(t, e.anna.do("GET", "/api/admin/mail", nil, &st), 200)
	want(t, e.anna.do("PUT", "/api/admin/mail", map[string]any{"rev": st.Rev, "organisers": true}, nil), 200)
	c := newClient(t, e.ts.URL)
	code, id := testEvening(t, e.st, "")
	var res map[string]any
	if n := c.do("POST", "/api/avond/mail", map[string]any{"code": code, "request": id, "email": "club@mailinator.com", "consent": true}, &res); n != 400 || res["refused"] != "disposable" {
		t.Fatalf("subscribe with a disposable address = %d %v", n, res)
	}
	want(t, c.do("POST", "/api/avond/mail", map[string]any{"code": code, "request": id, "email": "club@example.org", "consent": true}, nil), 200)

	standingMediator(t, e.st)
	e.st.SetNumber(ctx, store.CLI, "pow_bits", 8)
	var f struct {
		Bits      int
		Challenge string
	}
	want(t, c.do("GET", "/api/avond/form", nil, &f), 200)
	time.Sleep(powMinAge + 200*time.Millisecond) // the form's minimum age
	res = nil
	n := c.do("POST", "/api/avond", map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "kind": "feest",
		"day": time.Now().AddDate(0, 0, 40).Format(time.DateOnly), "start": "20:00", "end": "01:00", "town": "Houten", "region": "utrecht",
		"bands": 1, "name": "Olga Organisator", "phone": "06 1234 5678", "adult": true, "consent": true, "email": "olga@yopmail.com"}, &res)
	if n != 400 || res["refused"] != "disposable" || res["field"] != "email" {
		t.Fatalf("an evening request with a disposable address = %d %v", n, res)
	}
}

// New accounts through an invite (a band invite, a musician invite) are
// refused to a banned address and a Tor exit; a pairing code for an
// existing account and a signed-in session are not.
func TestAbuseJoinNewAccounts(t *testing.T) {
	e := abuseEnv(t)
	ctx := context.Background()
	const banned = "203.0.113.70"
	e.srv.abuse.guard.Trap(netip.MustParseAddr(banned), "/.env", time.Now())
	e.srv.abuse.guard.Trap(netip.MustParseAddr(banned), "/pma", time.Now())
	join := func(body map[string]any, ip string) (int, string) {
		b, _ := json.Marshal(body)
		req, _ := http.NewRequest("POST", e.ts.URL+"/api/join", bytes.NewReader(b))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Akkoord", "1")
		req.Header.Set("X-Real-IP", ip)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		out, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(out)
	}
	link, err := e.st.CreateInvite(ctx, e.ws, 0, time.Hour, store.TierLid)
	if err != nil {
		t.Fatal(err)
	}
	tok := link.Token
	if n, body := join(map[string]any{"token": tok, "name": "Bram", "age16": true}, banned); n != 429 || !strings.Contains(body, `"refused":"busy"`) {
		t.Fatalf("a band invite from a banned address = %d %s", n, body)
	}
	mcode, _, err := e.st.CreateAccountInvite(ctx, account(e.anna), "")
	if err != nil {
		t.Fatal(err)
	}
	if n, body := join(map[string]any{"token": mcode, "name": "Robin", "age16": true}, banned); n != 429 || !strings.Contains(body, `"refused":"busy"`) {
		t.Fatalf("a musician invite from a banned address = %d %s", n, body)
	}
	// From an ordinary address the band invite works as before.
	if n, body := join(map[string]any{"token": tok, "name": "Bram", "age16": true}, "198.51.100.70"); n/100 != 2 {
		t.Fatalf("a band invite from an ordinary address = %d %s", n, body)
	}
	// A pairing code for Anna's own account still signs a device in.
	var dev struct{ Token string }
	want(t, e.anna.do("POST", "/api/devices", nil, &dev), 200)
	if n, body := join(map[string]any{"token": dev.Token}, banned); n != 200 {
		t.Fatalf("a device link for an existing account = %d %s", n, body)
	}
}
