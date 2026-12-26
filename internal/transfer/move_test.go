package transfer

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/server"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Moving a band between two isolated servers (V10, product/V09/design.md
// §13, DESIGN §9f "Moving a band"): each has its own database, folders,
// federation key and origin; nothing passes between them but the files the
// test copies, the way the admins carry them.

const (
	oldOrigin = "https://oud.example"
	newOrigin = "https://nieuw.example"
)

// side is one server of a move.
type side struct {
	root, origin string
	conn         *sql.DB
	st           *store.Store
	srv          *httptest.Server
	now          *time.Time
	kill         func(string) error
}

func newSide(t *testing.T, root, origin string, st *store.Store, now *time.Time) *side {
	t.Helper()
	sd := &side{root: root, origin: origin, conn: st.DB, st: st, now: now}
	h := server.New(st.DB, server.WithPublicURL(origin))
	sd.srv = httptest.NewServer(h)
	t.Cleanup(func() {
		sd.srv.Close()
		if c, ok := h.(interface{ Close() }); ok {
			c.Close()
		}
	})
	return sd
}

func (sd *side) clock() time.Time { return *sd.now }

// run runs `akkoord move-band cmd args…` on this server.
func (sd *side) run(t *testing.T, cmd string, args ...string) (moveReport, error) {
	t.Helper()
	full := append([]string{cmd, "-data", filepath.Join(sd.root, "akkoord.db")}, args...)
	if cmd != "release" && cmd != "settle" && cmd != "abort" && cmd != "status" {
		full = append(full[:3], append([]string{"-public-url", sd.origin}, full[3:]...)...)
	}
	var out bytes.Buffer
	err := moveBand(full, &out, sd.clock, sd.kill)
	var r moveReport
	check(t, json.Unmarshal(out.Bytes(), &r))
	if (err == nil) != (r.Status == "done") {
		t.Fatalf("status %q with error %v", r.Status, err)
	}
	for _, leak := range []string{"PRIVATE KEY", "ak_s", "recovery-secret"} {
		if strings.Contains(out.String(), leak) {
			t.Fatalf("the report leaks %q", leak)
		}
	}
	return r, err
}

func (sd *side) must(t *testing.T, cmd string, args ...string) moveReport {
	t.Helper()
	r, err := sd.run(t, cmd, args...)
	if err != nil {
		t.Fatalf("%s: %v", cmd, err)
	}
	return r
}

func (sd *side) refused(t *testing.T, want, cmd string, args ...string) {
	t.Helper()
	before := tableCounts(t, sd.conn)
	_, err := sd.run(t, cmd, args...)
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("%s: expected %q, got %v", cmd, want, err)
	}
	if d := diffCounts(before, tableCounts(t, sd.conn)); len(d) > 0 {
		t.Fatalf("%s refused but changed %v", cmd, d)
	}
}

// writable: the band takes changes on this server (active or grace).
func (sd *side) writable(ws int64) bool {
	var status string
	if sd.conn.QueryRow(`SELECT status FROM workspaces WHERE id = ?`, ws).Scan(&status) != nil {
		return false
	}
	return status != store.BandReadonly
}

// call sends one request as the holder of session (none: signed out).
func (sd *side) call(t *testing.T, method, path, session string, body any) (int, map[string]any, http.Header) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, sd.srv.URL+path, rd)
	check(t, err)
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("Accept", "application/json")
	if session != "" {
		req.AddCookie(&http.Cookie{Name: "ak_s", Value: session})
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	check(t, err)
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var v map[string]any
	json.Unmarshal(raw, &v)
	if v == nil {
		v = map[string]any{"_raw": string(raw)}
	}
	return res.StatusCode, v, res.Header
}

// carry copies the files of a step from one admin's folder to the other's.
func carry(t *testing.T, from, to string, names ...string) {
	t.Helper()
	for _, n := range names {
		b := readFile(t, filepath.Join(from, n))
		check(t, os.WriteFile(filepath.Join(to, n), b, 0600))
	}
}

// pair is a source band (the V08 fixture) and an empty target.
type pair struct {
	src           source
	old, new      *side
	ws            int64
	slug          string
	outA, outB    string
	now           time.Time
	share, invite string
	feed, lesson  string
	gig, plot     string
	watch         string
}

func newPair(t *testing.T) *pair {
	t.Helper()
	p := &pair{now: time.Unix(time.Now().Unix(), 0)} // the servers under test read the real clock
	p.src = newSource(t)
	p.ws = p.src.ws
	p.old = newSide(t, p.src.root, oldOrigin, &store.Store{DB: p.src.st.DB}, &p.now)
	root, st := instance(t)
	p.new = newSide(t, root, newOrigin, st, &p.now)
	p.outA, p.outB = t.TempDir(), t.TempDir()
	check(t, p.old.conn.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, p.ws).Scan(&p.slug))
	p.links(t)
	return p
}

// links plants every kind of secret link the band can have, before the
// fence: after the move each answers the moved page and grants nothing.
func (p *pair) links(t *testing.T) {
	t.Helper()
	ctx := t.Context()
	st, ws := p.src.st, p.ws
	me, err := st.SessionMember(ctx, p.src.session)
	check(t, err)
	link, err := st.CreateShareLink(ctx, store.ShareLink{WorkspaceID: ws, Kind: "song", TargetID: songOf(t, p.old.conn, ws, "Warm"), Rights: "public-scat"}, me.ID)
	check(t, err)
	p.share = link.Token
	in, err := st.CreateInvite(ctx, ws, me.ID, time.Hour, store.TierLid)
	check(t, err)
	p.invite = in.Token
	p.feed, err = st.NewFeed(ctx, me)
	check(t, err)
	ev, err := st.CreateEvent(ctx, me, store.Event{Day: "2027-03-01", Part: "avond", Kind: "optreden", State: "bevestigd", Place: "De Kelder"})
	check(t, err)
	var set int64
	check(t, p.old.conn.QueryRow(`SELECT id FROM setlists WHERE workspace_id = ?`, ws).Scan(&set))
	mk := func() (string, []byte) { tok, h := store.NewToken(); return tok, h }
	var h []byte
	p.lesson, h = mk()
	_, err = p.old.conn.Exec(`INSERT INTO lesson_brief_links(token_hash, ref, workspace_id, setlist_id, report_id, expires_at) VALUES (?, 'les1', ?, ?, 'rep1', ?)`, h, ws, set, p.now.Unix()+86400*30)
	check(t, err)
	p.gig, h = mk()
	_, err = p.old.conn.Exec(`INSERT INTO event_brief_links(token_hash, ref, workspace_id, event_id) VALUES (?, 'gig1', ?, ?)`, h, ws, ev.ID)
	check(t, err)
	p.plot, h = mk()
	_, err = p.old.conn.Exec(`INSERT INTO stage_plot_links(token_hash, ref, workspace_id) VALUES (?, 'plot1', ?)`, h, ws)
	check(t, err)
	p.watch = "0123456789abcdef0123456789abcdef"
	_, err = p.old.conn.Exec(`INSERT INTO watch_links(key, event_id) VALUES (?, ?)`, p.watch, ev.ID)
	check(t, err)
	// An event is not part of the bundle yet (V13): it must not block it.
}

func songOf(t *testing.T, conn *sql.DB, ws int64, title string) int64 {
	t.Helper()
	var id int64
	check(t, conn.QueryRow(`SELECT id FROM songs WHERE workspace_id = ? AND title = ? AND deleted_at IS NULL AND version_of IS NULL`, ws, title).Scan(&id))
	return id
}

func (p *pair) offer(t *testing.T, extra ...string) moveReport {
	t.Helper()
	r := p.old.must(t, "offer", append([]string{"-workspace-id", fmt.Sprint(p.ws), "-target", newOrigin, "-out", p.outA}, extra...)...)
	carry(t, p.outA, p.outB, "bundle.zip", "verhuisbrief.json")
	return r
}

func (p *pair) receive(t *testing.T, code string) moveReport {
	t.Helper()
	return p.new.must(t, "receive", "-offer", filepath.Join(p.outB, "verhuisbrief.json"), "-code", code, filepath.Join(p.outB, "bundle.zip"))
}

func (p *pair) accept(t *testing.T, move string) moveReport {
	t.Helper()
	r := p.new.must(t, "accept", "-move", move, "-out", p.outB)
	carry(t, p.outB, p.outA, "ontvangstbewijs.json")
	return r
}

func (p *pair) release(t *testing.T, code string) moveReport {
	t.Helper()
	r := p.old.must(t, "release", "-receipt", filepath.Join(p.outA, "ontvangstbewijs.json"), "-code", code, "-out", p.outA)
	carry(t, p.outA, p.outB, "vrijgave.json")
	return r
}

func (p *pair) settle(t *testing.T) moveReport {
	t.Helper()
	return p.new.must(t, "settle", "-release", filepath.Join(p.outB, "vrijgave.json"))
}

// homes counts the copies of the band that take changes.
func (p *pair) homes(t *testing.T, target int64) int {
	t.Helper()
	n := 0
	if p.old.writable(p.ws) {
		n++
	}
	if target != 0 && p.new.writable(target) {
		n++
	}
	return n
}

// joinAs gives someone an account and a session on a server and puts it on
// seat (until V12's claim lands: the same binding a claim makes).
func joinAs(t *testing.T, sd *side, seat int64, name string) string {
	t.Helper()
	ctx := t.Context()
	other, err := sd.st.CreateWorkspace(ctx, "Elders "+name)
	check(t, err)
	tok, err := sd.st.CreateSetup(ctx, other, time.Hour)
	check(t, err)
	session, _, _, err := sd.st.Join(ctx, tok, name, 0, true)
	check(t, err)
	me, err := sd.st.SessionMember(ctx, session)
	check(t, err)
	if seat != 0 {
		_, err = sd.conn.Exec(`UPDATE members SET account_id = ? WHERE id = ?`, me.Account, seat)
		check(t, err)
	}
	return session
}

func TestMoveBand(t *testing.T) {
	p := newPair(t)
	ctx := t.Context()
	robin := p.src.session
	warm := songOf(t, p.old.conn, p.ws, "Warm")
	doc, err := p.src.st.Song(ctx, p.ws, warm)
	check(t, err)
	songPath := fmt.Sprintf("/api/b/%s/songs/%d", p.slug, warm)

	// Offer: fenced, the bundle and the verhuisbrief written, the code shown.
	off := p.offer(t)
	if off.Code == "" || off.CodeKind != "verhuiscode" || !validMoveID(off.Move) || off.State != store.MoveFenced {
		t.Fatalf("offer %+v", off)
	}
	if info, err := os.Stat(filepath.Join(p.outA, "bundle.zip")); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatal("the bundle holds the band's lyrics: mode 0600")
	}
	bundleA := readFile(t, filepath.Join(p.outA, "bundle.zip"))
	offerA := readFile(t, filepath.Join(p.outA, "verhuisbrief.json"))
	for _, secret := range []string{robin, p.share, p.invite, p.feed, p.lesson, "recovery-secret-of-robin"} {
		if bytes.Contains(offerA, []byte(secret)) || bytes.Contains(bundleA, []byte(secret)) {
			t.Fatal("a secret travels")
		}
	}
	// The same move id and the same frozen band give the same bytes.
	again := p.old.must(t, "offer", "-workspace-id", fmt.Sprint(p.ws), "-target", newOrigin, "-out", p.outA)
	if again.Move != off.Move || again.Code != off.Code || !bytes.Equal(readFile(t, filepath.Join(p.outA, "bundle.zip")), bundleA) ||
		!bytes.Equal(readFile(t, filepath.Join(p.outA, "verhuisbrief.json")), offerA) {
		t.Fatal("a rerun of offer must give the same move and bytes")
	}

	// Fenced: reads work, every change is 403 readonly move.
	if code, _, _ := p.old.call(t, "GET", songPath, robin, nil); code != 200 {
		t.Fatalf("reading a fenced band: %d", code)
	}
	code, body, _ := p.old.call(t, "PUT", songPath, robin, map[string]any{"body": "Title: Warm\n\n[Refrein]\nC\nanders\n", "base": doc.Rev})
	if code != 403 || body["reason"] != "move" || body["readonly"] != true {
		t.Fatalf("saving on a fenced band: %d %v", code, body)
	}
	if code, body, _ := p.old.call(t, "POST", fmt.Sprintf("/api/b/%s/songs", p.slug), robin, map[string]any{"body": "Title: Nieuw\n"}); code != 403 || body["reason"] != "move" {
		t.Fatalf("a new song on a fenced band: %d %v", code, body)
	}
	if p.homes(t, 0) != 0 {
		t.Fatal("a fenced band is writable")
	}

	// Receive with the verhuiscode: a hidden, read-only band.
	rec := p.receive(t, off.Code)
	target := rec.Workspace
	if rec.State != store.MoveReceived || target == 0 || rec.Move != off.Move {
		t.Fatalf("receive %+v", rec)
	}
	again2 := p.receive(t, off.Code)
	if again2.Workspace != target || again2.State != store.MoveReceived {
		t.Fatal("a rerun of receive must say already received")
	}
	if p.homes(t, target) != 0 {
		t.Fatal("between fence and release no copy may be writable")
	}
	var tslug string
	check(t, p.new.conn.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, target).Scan(&tslug))
	var public int
	p.new.conn.QueryRow(`SELECT count(*) FROM band_pages WHERE workspace_id = ? AND public_on = 1`, target).Scan(&public)
	if public != 0 {
		t.Fatal("a received band is hidden: no public page")
	}
	// V08 manifests of source and target are equal after normalisation, as
	// received: what members do on the new home afterwards (a seat claimed,
	// which hands a lid's band gear back to the band; the start-up sweeps
	// once the band is writable) is the new home's own life, not the move.
	_, _, filesA := unzip(t, bundleA)
	mA, _, _ := unzip(t, bundleA)
	bundleB, _, _ := exportBand(t, p.new.root, target, "")
	mB, _, filesB := unzip(t, bundleB)
	if !bytes.Equal(normalized(t, mA), normalized(t, mB)) {
		t.Fatalf("manifests differ after the move:\n%s\n%s", normalized(t, mA), normalized(t, mB))
	}
	if len(filesA) != len(filesB) {
		t.Fatal("blob count differs")
	}
	// The band lead claims their seat (V12's binding) and reads; writes wait.
	robinSeat := p.new.st.MoveMapped(ctx, off.Move, "person", p.old.st.MoveBundleID(ctx, off.Move, "person", memberOf(t, p.old, robin)))
	ruben := joinAs(t, p.new, robinSeat, "Robin")
	twarm := songOf(t, p.new.conn, target, "Warm")
	tpath := fmt.Sprintf("/api/b/%s/songs/%d", tslug, twarm)
	if code, _, _ := p.new.call(t, "GET", tpath, ruben, nil); code != 200 {
		t.Fatalf("reading the received band: %d", code)
	}
	tdoc, err := p.new.st.Song(ctx, target, twarm)
	check(t, err)
	if code, body, _ := p.new.call(t, "PUT", tpath, ruben, map[string]any{"body": "Title: Warm\n", "base": tdoc.Rev}); code != 403 || body["reason"] != "move" {
		t.Fatalf("the target refuses writes until settle: %d %v", code, body)
	}
	me := map[string]any{}
	_, me, _ = p.new.call(t, "GET", "/api/b/"+tslug+"/me", ruben, nil)
	if bs, _ := me["band_status"].(map[string]any); bs == nil || bs["reason"] != "move" {
		t.Fatalf("the bar names the move: %v", me["band_status"])
	}

	// Accept (Klopt), release with the ontvangstcode, settle.
	acc := p.accept(t, off.Move)
	if acc.Code == "" || acc.CodeKind != "ontvangstcode" || acc.State != store.MoveAccepted {
		t.Fatalf("accept %+v", acc)
	}
	receiptA := readFile(t, filepath.Join(p.outB, "ontvangstbewijs.json"))
	if again := p.accept(t, off.Move); again.Code != acc.Code || !bytes.Equal(readFile(t, filepath.Join(p.outB, "ontvangstbewijs.json")), receiptA) {
		t.Fatal("a rerun of accept writes the stored receipt again")
	}
	rel := p.release(t, acc.Code)
	if rel.State != store.MoveReleased {
		t.Fatalf("release %+v", rel)
	}
	if p.homes(t, target) != 0 {
		t.Fatal("released but not settled: no copy writable yet")
	}
	set := p.settle(t)
	if set.State != store.MoveHome || p.homes(t, target) != 1 || !p.new.writable(target) || p.old.writable(p.ws) {
		t.Fatalf("settle %+v: one writable home on the target", set)
	}

	// Old server, after the release: a former member gets 410 with where
	// the band went and the bundle ids of the song and base they sent.
	code, body, hdr := p.old.call(t, "PUT", songPath, robin, map[string]any{"body": "Title: Warm\n\n[Refrein]\nC\nmijn trein-versie\n", "base": doc.Rev})
	mv, _ := body["moved"].(map[string]any)
	if code != 410 || mv == nil || mv["band"] != "River" || mv["target"] != newOrigin || mv["move"] != off.Move || mv["resolver"] != "/verhuisd/"+off.Move || hdr.Get("X-Akkoord-Band") != "moved" {
		t.Fatalf("a former member's save after the release: %d %v", code, body)
	}
	songB, baseB := int64(mv["song"].(float64)), int64(mv["base"].(float64))
	if songB == 0 || baseB == 0 {
		t.Fatalf("the 410 carries the bundle ids: %v", mv)
	}
	if code, _, _ := p.old.call(t, "GET", "/api/b/"+p.slug+"/songs", robin, nil); code != 410 {
		t.Fatalf("every band call of a former member is 410: %d", code)
	}
	// Anyone else: the ordinary 404, never where the band went.
	stranger := joinAs(t, p.old, 0, "Vreemde")
	if code, body, _ := p.old.call(t, "GET", "/api/b/"+p.slug+"/songs", stranger, nil); code != 404 || body["moved"] != nil {
		t.Fatalf("a stranger learns nothing: %d %v", code, body)
	}
	if code, _, _ := p.old.call(t, "GET", "/api/b/"+p.slug+"/songs", "", nil); code != 401 {
		t.Fatalf("signed out: %d", code)
	}
	// The member's account still works without the band (no default 410).
	if code, _, _ := p.old.call(t, "GET", "/api/account", robin, nil); code == 410 {
		t.Fatal("account-wide paths stay open")
	}

	// Old secret links answer the moved page and grant nothing; the target
	// is never named (no public redirect).
	for name, path := range map[string]string{
		"share": "/api/s/" + p.share, "invite": "/api/invites/" + p.invite, "lesbrief": "/lesbrief/" + p.lesson,
		"optreden": "/optreden/" + p.gig, "podiumplan": "/podiumplan/" + p.plot, "kijken": "/kijken/" + p.watch,
	} {
		code, body, _ := p.old.call(t, "GET", path, "", nil)
		raw := fmt.Sprint(body)
		if code != 410 || strings.Contains(raw, "nieuw.example") || strings.Contains(raw, "Warm") || strings.Contains(raw, "Light") {
			t.Fatalf("%s after the move: %d %v", name, code, body)
		}
	}
	// A members' own link (the calendar feed) explains where the band went
	// (the band leader's decision of 25 Dec 2026, "links uitleggen"): one
	// note naming the new server, no band events.
	code, cal, hdr := p.old.call(t, "GET", "/cal/"+p.feed+".ics", "", nil)
	if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "text/calendar") || strings.Count(fmt.Sprint(cal["_raw"]), "BEGIN:VEVENT") != 1 ||
		strings.Contains(fmt.Sprint(cal["_raw"]), "De Kelder") || !strings.Contains(fmt.Sprint(cal["_raw"]), "nieuw.example") {
		t.Fatalf("the member calendar: one note naming the new server, no band events: %d %v", code, cal)
	}
	// Tokens grant nothing on the target either.
	for _, path := range []string{"/api/s/" + p.share, "/api/invites/" + p.invite, "/lesbrief/" + p.lesson, "/cal/" + p.feed + ".ics"} {
		if code, _, _ := p.new.call(t, "GET", path, "", nil); code != 404 {
			t.Fatalf("an old token on the target %s: %d", path, code)
		}
	}

	// New server: the pending edit made on the old base reaches the editor.
	resolve := fmt.Sprintf("/api/verhuisd/%s/song/%d?base=%d", off.Move, songB, baseB)
	code, res, _ := p.new.call(t, "GET", resolve, ruben, nil)
	if code != 200 || int64(res["id"].(float64)) != twarm || res["stale"] == true || res["slug"] != tslug {
		t.Fatalf("resolve the pending edit: %d %v", code, res)
	}
	base := int64(res["base"].(float64))
	if base != tdoc.Rev {
		t.Fatalf("the old base maps to the head here: %d %d", base, tdoc.Rev)
	}
	code, saved, _ := p.new.call(t, "PUT", tpath, ruben, map[string]any{"body": "Title: Warm\n\n[Refrein]\nC F\nwarm, mijn versie\n", "base": base})
	if code != 200 {
		t.Fatalf("a clean save when the base is the head: %d %v", code, saved)
	}
	// A second device with an edit on the same old base: someone saved
	// since, so it reaches the line comparison, never a silent save.
	code, res, _ = p.new.call(t, "GET", resolve, ruben, nil)
	if code != 200 || res["stale"] != true {
		t.Fatalf("the old base is stale now: %v", res)
	}
	code, conflict, _ := p.new.call(t, "PUT", tpath, ruben, map[string]any{"body": "Title: Warm\n\n[Refrein]\nC\ntablet-versie\n", "base": int64(res["base"].(float64))})
	if code != 409 || conflict["current"] == nil {
		t.Fatalf("a stale base gets the line comparison: %d %v", code, conflict)
	}
	after, err := p.new.st.Song(ctx, target, twarm)
	check(t, err)
	if !strings.Contains(after.Body, "mijn versie") {
		t.Fatal("the stale edit overwrote newer work")
	}

	// Deep links open only what the viewer may see here.
	page := fmt.Sprintf("/verhuisd/%s/song/%d", off.Move, songB)
	if code, _, hdr := p.new.call(t, "GET", page, "", nil); code != 302 || hdr.Get("Location") != "/" {
		t.Fatalf("signed out: sign in first: %d %s", code, hdr.Get("Location"))
	}
	if code, _, hdr := p.new.call(t, "GET", page+"?concept=1&next=https://evil.example", ruben, nil); code != 302 || hdr.Get("Location") != fmt.Sprintf("/b/%s/liedjes/%d?concept=1", tslug, twarm) {
		t.Fatalf("a member: the song here, no other passthrough: %d %s", code, hdr.Get("Location"))
	}
	outsider := joinAs(t, p.new, 0, "Buiten")
	code404, _, _ := p.new.call(t, "GET", fmt.Sprintf("/verhuisd/%s/song/%d", off.Move, 999999), ruben, nil)
	if code, _, _ := p.new.call(t, "GET", page, outsider, nil); code != 404 || code404 != 404 {
		t.Fatalf("a non-member and a missing object get the same 404: %d %d", code, code404)
	}
	if code, _, _ := p.new.call(t, "GET", "/verhuisd/"+strings.Repeat("0", 32)+"/song/1", ruben, nil); code != 404 {
		t.Fatal("an unknown move: 404")
	}
	if code, body, _ := p.new.call(t, "GET", "/verhuisd/"+off.Move+"/page/0", "", nil); code != 200 || !strings.Contains(fmt.Sprint(body["_raw"]), "openbaar") {
		t.Fatalf("the public page is off here: %d %v", code, body)
	}
	// The band switches its page on there, through the new server's own API.
	if code, body, _ := p.new.call(t, "PUT", "/api/b/"+tslug+"/band/page", ruben, publicPageOn); code != 200 && code != 204 {
		t.Fatalf("the band switches its page on there: %d %v", code, body)
	}
	var pslug string
	check(t, p.new.conn.QueryRow(`SELECT public_slug FROM band_pages WHERE workspace_id = ? AND public_on = 1`, target).Scan(&pslug))
	if code, _, hdr := p.new.call(t, "GET", "/verhuisd/"+off.Move+"/page/0", "", nil); code != 302 || hdr.Get("Location") != "/p/"+pslug {
		t.Fatalf("public here now: %d %s", code, hdr.Get("Location"))
	}

	// No server-to-server request: the two test servers saw only the test's own calls.
	// (Each side runs behind httptest; neither has the other's address.)
}

// publicPageOn is the band page form with the public page switched on.
var publicPageOn = map[string]any{"region": "", "genres": []string{}, "links": map[string]string{},
	"public": map[string]any{"on": true, "bio": true, "links": true, "logo": true, "gigs": true, "takes": true, "ask": true, "follow": true, "photos": true}}

func memberOf(t *testing.T, sd *side, session string) int64 {
	t.Helper()
	m, err := sd.st.SessionMember(t.Context(), session)
	check(t, err)
	return m.ID
}

// Expiries run on the injected clock: public redirects stop at
// public_until, members' answers at members_until, the band's rows go
// 30 days after the release, and the slug is free after slug_until.
func TestMoveExpiry(t *testing.T) {
	p := newPair(t)
	ctx := t.Context()
	_, err := p.old.conn.Exec(`INSERT INTO band_pages(workspace_id, public_on, public_slug, updated_at) VALUES (?, 1, 'rivier', 1)
		ON CONFLICT(workspace_id) DO UPDATE SET public_on = 1, public_slug = 'rivier'`, p.ws)
	check(t, err)
	off := p.offer(t, "-public-redirect")
	rec := p.receive(t, off.Code)
	// The bundle brings the band page switched off (V13): the receipt says
	// so, and the old server keeps the new address all the same.
	acc := p.accept(t, off.Move)
	p.release(t, acc.Code)
	p.settle(t)
	robin := p.src.session
	var acct int64
	check(t, p.old.conn.QueryRow(`SELECT account_id FROM sessions WHERE token_hash = ?`, store.HashToken(robin)).Scan(&acct))
	clock := &store.Store{DB: p.old.conn, Now: func() time.Time { return p.now }}

	// The public page redirects to the resolver, which says the page is
	// not public there yet; deep links keep their kind.
	resolver := newOrigin + "/verhuisd/" + off.Move
	code, _, hdr := p.old.call(t, "GET", "/p/rivier", "", nil)
	if code != 302 || hdr.Get("Location") != resolver+"/page/0" || hdr.Get("Cache-Control") != "max-age=3600" {
		t.Fatalf("public redirect: %d %s", code, hdr.Get("Location"))
	}
	if code, _, hdr := p.old.call(t, "GET", "/p/rivier/feed.rss", "", nil); code != 302 || hdr.Get("Location") != resolver+"/feed/0" {
		t.Fatalf("the feed keeps its kind: %d %s", code, hdr.Get("Location"))
	}
	// An old gig brief names the band page through the resolver; a lesbrief never.
	if code, body, _ := p.old.call(t, "GET", "/optreden/"+p.gig, "", nil); code != 410 || !strings.Contains(fmt.Sprint(body["_raw"]), resolver+"/page/0") {
		t.Fatalf("a gig brief names the band page there: %d %v", code, body)
	}
	if code, body, _ := p.old.call(t, "GET", "/lesbrief/"+p.lesson, "", nil); code != 410 || strings.Contains(fmt.Sprint(body["_raw"]), "nieuw.example") {
		t.Fatalf("a lesbrief never names the new server: %d %v", code, body)
	}
	if code, body, _ := p.new.call(t, "GET", "/verhuisd/"+off.Move+"/page/0", "", nil); code != 200 || !strings.Contains(fmt.Sprint(body["_raw"]), "openbaar") {
		t.Fatalf("not public there yet: %d %v", code, body)
	}
	if code, body, hdr := p.new.call(t, "GET", "/verhuisd/"+off.Move+"/feed/0", "", nil); code != 200 || !strings.Contains(hdr.Get("Content-Type"), "xml") || strings.Count(fmt.Sprint(body["_raw"]), "<item>") != 1 {
		t.Fatalf("a feed reader gets a feed, not a page: %d %v", code, body)
	}
	// A lid claims their seat there, and the band switches its page on
	// (the new server's own rules, through its own API).
	var oldSeat int64
	check(t, p.old.conn.QueryRow(`SELECT id FROM members WHERE workspace_id = ? AND account_id = ?`, p.ws, acct).Scan(&oldSeat))
	robinSeat := p.new.st.MoveMapped(ctx, off.Move, "person", p.old.st.MoveBundleID(ctx, off.Move, "person", oldSeat))
	lid := joinAs(t, p.new, robinSeat, "Robin")
	var tslug string
	check(t, p.new.conn.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, rec.Workspace).Scan(&tslug))
	if code, body, _ := p.new.call(t, "PUT", "/api/b/"+tslug+"/band/page", lid, publicPageOn); code != 200 && code != 204 {
		t.Fatalf("the band switches its page on there: %d %v", code, body)
	}
	var newSlug string // the new server picks the slug by its own rules
	check(t, p.new.conn.QueryRow(`SELECT public_slug FROM band_pages WHERE workspace_id = ? AND public_on = 1`, rec.Workspace).Scan(&newSlug))
	if code, _, hdr := p.new.call(t, "GET", "/verhuisd/"+off.Move+"/page/0", "", nil); code != 302 || hdr.Get("Location") != "/p/"+newSlug {
		t.Fatalf("public there now: %d %s", code, hdr.Get("Location"))
	}
	for kind, to := range map[string]string{"feed": "/p/" + newSlug + "/feed.rss", "agenda": "/p/" + newSlug + "/agenda.ics", "perskit": "/p/" + newSlug + "/perskit"} {
		if code, _, hdr := p.new.call(t, "GET", "/verhuisd/"+off.Move+"/"+kind+"/0", "", nil); code != 302 || hdr.Get("Location") != to {
			t.Fatalf("%s: %d %s", kind, code, hdr.Get("Location"))
		}
	}
	if mv, ok := clock.MovedPublic(ctx, "rivier"); !ok || mv.Target != newOrigin {
		t.Fatal("public redirect on day one")
	}
	p.now = p.now.Add(store.MovePublicFor + time.Hour)
	if _, ok := clock.MovedPublic(ctx, "rivier"); ok {
		t.Fatal("public redirects stop at public_until")
	}
	if _, ok := clock.MovedFor(ctx, p.slug, acct); !ok {
		t.Fatal("former members are still told after 90 days")
	}
	// The sweep wipes the band's rows after 30 days; the tombstone and the
	// map stay, so a device that comes back is still led to its draft.
	wipe, _, err := clock.DueMoves(ctx)
	check(t, err)
	if len(wipe) != 1 {
		t.Fatalf("due wipes %v", wipe)
	}
	if _, err := clock.WipeMovedBand(ctx, wipe[0]); err != nil {
		t.Fatal(err)
	}
	var n int
	p.old.conn.QueryRow(`SELECT count(*) FROM songs WHERE workspace_id = ?`, p.ws).Scan(&n)
	if n != 0 {
		t.Fatal("the band's rows stay after 30 days")
	}
	if mv, ok := clock.MovedFor(ctx, p.slug, acct); !ok || mv.Target != newOrigin {
		t.Fatal("after the wipe a former member is still told where the band went")
	}
	p.old.conn.QueryRow(`SELECT count(*) FROM band_move_map WHERE move = ? AND kind = 'song'`, off.Move).Scan(&n)
	if n == 0 {
		t.Fatal("the id map outlives the wipe")
	}
	p.now = p.now.Add(store.MoveMembersFor)
	if _, ok := clock.MovedFor(ctx, p.slug, acct); ok {
		t.Fatal("member answers stop at members_until")
	}
	check(t, clock.SweepMoveTombstones(ctx))
	p.old.conn.QueryRow(`SELECT count(*) FROM band_tombstones`).Scan(&n)
	if n != 0 {
		t.Fatal("the tombstone ends after slug_until")
	}
	// The settle deadline on the target: an accepted copy without a release is dropped.
	q := newPair(t)
	qoff := q.offer(t)
	qrec := q.receive(t, qoff.Code)
	q.accept(t, qoff.Move)
	qclock := &store.Store{DB: q.new.conn, Now: func() time.Time { return q.now }}
	if _, drop, _ := qclock.DueMoves(ctx); len(drop) != 0 {
		t.Fatal("dropped before the deadline")
	}
	q.now = q.now.Add(store.MoveSettleFor + time.Minute)
	_, drop, _ := qclock.DueMoves(ctx)
	if len(drop) != 1 {
		t.Fatal("not due after the settle deadline")
	}
	if _, _, err := qclock.EndReceivedMove(ctx, drop[0], store.MoveDropped, "", ""); err != nil {
		t.Fatal(err)
	}
	if q.new.writable(qrec.Workspace) {
		t.Fatal("a dropped copy is gone")
	}
}

// Every forged, replayed, expired, wrong-target or self-signed offer, a
// wrong code, a receipt that does not check out and a late release is
// refused with zero changes.
func TestMoveRefusals(t *testing.T) {
	p := newPair(t)
	off := p.offer(t)
	offerPath := filepath.Join(p.outB, "verhuisbrief.json")
	bundle := filepath.Join(p.outB, "bundle.zip")
	raw := readFile(t, offerPath)
	write := func(name string, b []byte) string {
		path := filepath.Join(t.TempDir(), name)
		check(t, os.WriteFile(path, b, 0600))
		return path
	}

	// A wrong code.
	p.new.refused(t, "verhuiscode does not match", "receive", "-offer", offerPath, "-code", "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF", bundle)
	// A forged offer: changed bytes keep the old signature.
	var f statementFile
	check(t, json.Unmarshal(raw, &f))
	stmt, _ := base64.StdEncoding.DecodeString(f.Statement)
	forged := bytes.Replace(stmt, []byte(`"accept_until":`), []byte(`"accept_until":9`), 1)
	f2 := f
	f2.Statement = base64.StdEncoding.EncodeToString(forged)
	fb, _ := json.Marshal(f2)
	p.new.refused(t, "verhuiscode does not match", "receive", "-offer", write("forged.json", fb), "-code", off.Code, bundle)
	p.new.refused(t, "signature", "receive", "-offer", write("forged.json", fb), "-code", statementCode(forged), bundle)
	// A key that is not the one the offer names.
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	other := &fed.ServerKey{ID: fed.KeyID(pub), Public: pub, Private: priv}
	var o offerStatement
	check(t, json.Unmarshal(stmt, &o))
	resigned, _ := sign(other, o)
	rp, _ := parseStatement(resigned, kindOffer)
	p.new.refused(t, "signature", "receive", "-offer", write("resigned.json", resigned), "-code", rp.code(), bundle)
	// Self-signed: an offer signed with the receiving server's own key (a
	// restored copy of this server elsewhere carries the same key).
	own, err := (&fed.Keys{DB: p.new.conn}).Current(t.Context())
	check(t, err)
	self := o
	self.Source = party{Origin: oldOrigin, Key: own.ID, Pub: base64.StdEncoding.EncodeToString(own.Public)}
	selfFile, _ := sign(own, self)
	sp, _ := parseStatement(selfFile, kindOffer)
	p.new.refused(t, "own key", "receive", "-offer", write("self.json", selfFile), "-code", sp.code(), bundle)
	// Wrong target: the same offer at a third server.
	root3, st3 := instance(t)
	third := newSide(t, root3, "https://derde.example", st3, &p.now)
	third.refused(t, "another server", "receive", "-offer", offerPath, "-code", off.Code, bundle)
	// Expired: past accept_until on the injected clock.
	saved := p.now
	p.now = time.Unix(o.AcceptUntil+1, 0)
	p.new.refused(t, "expired", "receive", "-offer", offerPath, "-code", off.Code, bundle)
	p.now = saved
	// A bundle that is not the one the offer names.
	other2 := newPair(t)
	// Its own band, so the bundle differs even when both pairs were made
	// within the same second (the bundles would otherwise be byte-identical).
	_, err = other2.old.conn.Exec(`UPDATE workspaces SET name = name || ' Twee' WHERE id = ?`, other2.ws)
	check(t, err)
	other2.offer(t)
	p.new.refused(t, "", "receive", "-offer", offerPath, "-code", off.Code, filepath.Join(other2.outB, "bundle.zip"))

	// Received; a replay of the same offer after a decline is refused.
	rec := p.receive(t, off.Code)
	dec := p.new.must(t, "decline", "-move", off.Move, "-reason", "incomplete", "-out", p.outB)
	if dec.Code == "" || p.new.writable(rec.Workspace) {
		t.Fatalf("decline %+v", dec)
	}
	var gone int
	p.new.conn.QueryRow(`SELECT count(*) FROM workspaces WHERE id = ?`, rec.Workspace).Scan(&gone)
	if gone != 0 {
		t.Fatal("a declined copy is deleted")
	}
	p.new.refused(t, "already handled", "receive", "-offer", offerPath, "-code", off.Code, bundle)

	// A receipt that does not check out, and one for a stopped move.
	q := newPair(t)
	qoff := q.offer(t)
	q.receive(t, qoff.Code)
	qacc := q.accept(t, qoff.Move)
	receiptPath := filepath.Join(q.outA, "ontvangstbewijs.json")
	q.old.refused(t, "ontvangstcode does not match", "release", "-receipt", receiptPath, "-code", qoff.Code, "-out", q.outA)
	rraw := readFile(t, receiptPath)
	rpar, _ := parseStatement(rraw, kindReceipt)
	var rc receiptStatement
	check(t, rpar.decode(&rc))
	// Signed by a key other than the one it names.
	bad, _ := sign(other, rc)
	bp, _ := parseStatement(bad, kindReceipt)
	q.old.refused(t, "signature", "release", "-receipt", write("r.json", bad), "-code", bp.code(), "-out", q.outA)
	// Self-consistent but for another offer.
	rc2 := rc
	rc2.Offer = strings.Repeat("0", 64)
	rc2.Target = party{Origin: newOrigin, Key: other.ID, Pub: base64.StdEncoding.EncodeToString(other.Public)}
	wrongOffer, _ := sign(other, rc2)
	wp, _ := parseStatement(wrongOffer, kindReceipt)
	q.old.refused(t, "another offer", "release", "-receipt", write("r2.json", wrongOffer), "-code", wp.code(), "-out", q.outA)
	// A release that comes after the settle deadline.
	rel := q.release(t, qacc.Code)
	_ = rel
	q.now = q.now.Add(store.MoveSettleFor + time.Hour)
	q.new.refused(t, "settle deadline", "settle", "-release", filepath.Join(q.outB, "vrijgave.json"))
	// A release signed by another key than the pinned source key.
	q.now = q.now.Add(-store.MoveSettleFor - time.Hour)
	lp, _ := parseStatement(readFile(t, filepath.Join(q.outB, "vrijgave.json")), kindRelease)
	var rs releaseStatement
	check(t, lp.decode(&rs))
	forgedRel, _ := sign(other, rs)
	q.new.refused(t, "signature", "settle", "-release", write("v.json", forgedRel))
	// A receipt for a move that was stopped.
	s := newPair(t)
	soff := s.offer(t)
	s.receive(t, soff.Code)
	sacc := s.accept(t, soff.Move)
	s.old.must(t, "abort", "-move", soff.Move, "-out", s.outA)
	s.old.refused(t, "stopped", "release", "-receipt", filepath.Join(s.outA, "ontvangstbewijs.json"), "-code", sacc.Code, "-out", s.outA)
}

// Decline and abort leave the source writable with its earlier status and
// the target without the band.
func TestMoveRollback(t *testing.T) {
	// Decline (Klopt niet): the weigering, loaded by the old admin.
	p := newPair(t)
	_, err := p.old.conn.Exec(`UPDATE workspaces SET status = 'grace', status_reason = 'plan' WHERE id = ?`, p.ws)
	check(t, err)
	off := p.offer(t)
	rec := p.receive(t, off.Code)
	dec := p.new.must(t, "decline", "-move", off.Move, "-out", p.outB)
	carry(t, p.outB, p.outA, "weigering.json")
	p.old.refused(t, "code does not match", "abort", "-move", off.Move, "-decline", filepath.Join(p.outA, "weigering.json"), "-code", off.Code, "-out", p.outA)
	back := p.old.must(t, "abort", "-move", off.Move, "-decline", filepath.Join(p.outA, "weigering.json"), "-code", dec.Code, "-out", p.outA)
	var status, reason string
	check(t, p.old.conn.QueryRow(`SELECT status, status_reason FROM workspaces WHERE id = ?`, p.ws).Scan(&status, &reason))
	if back.State != store.MoveActive || status != "grace" || reason != "plan" || p.homes(t, rec.Workspace) != 1 {
		t.Fatalf("after a decline the source is back as it was: %+v %s %s", back, status, reason)
	}
	// Writable again through the app.
	warm := songOf(t, p.old.conn, p.ws, "Warm")
	doc, _ := p.src.st.Song(t.Context(), p.ws, warm)
	if code, _, _ := p.old.call(t, "PUT", fmt.Sprintf("/api/b/%s/songs/%d", p.slug, warm), p.src.session, map[string]any{"body": "Title: Warm\n\n[R]\nC\nweer hier\n", "base": doc.Rev}); code != 200 {
		t.Fatalf("saving after the rollback: %d", code)
	}

	// Abort by the old server: the afbreking drops the target's copy.
	q := newPair(t)
	qoff := q.offer(t)
	qrec := q.receive(t, qoff.Code)
	q.accept(t, qoff.Move)
	ab := q.old.must(t, "abort", "-move", qoff.Move, "-out", q.outA)
	if ab.State != store.MoveActive || !q.old.writable(q.ws) {
		t.Fatalf("abort %+v", ab)
	}
	carry(t, q.outA, q.outB, "afbreking.json")
	// The release can no longer be signed for an aborted move.
	q.old.refused(t, "stopped", "release", "-receipt", filepath.Join(q.outA, "ontvangstbewijs.json"), "-code", statementCodeOf(t, filepath.Join(q.outA, "ontvangstbewijs.json"), kindReceipt), "-out", q.outA)
	dr := q.new.must(t, "settle", "-abort", filepath.Join(q.outB, "afbreking.json"))
	if dr.State != store.MoveDropped || q.homes(t, qrec.Workspace) != 1 {
		t.Fatalf("dropped %+v", dr)
	}
	var n int
	q.new.conn.QueryRow(`SELECT count(*) FROM workspaces WHERE id = ?`, qrec.Workspace).Scan(&n)
	if n != 0 {
		t.Fatal("the dropped copy is deleted")
	}
	// A release cannot be undone by an abort, and a released band does not come back by abort.
	r := newPair(t)
	roff := r.offer(t)
	r.receive(t, roff.Code)
	racc := r.accept(t, roff.Move)
	r.release(t, racc.Code)
	r.old.refused(t, "released", "abort", "-move", roff.Move, "-out", r.outA)
}

func statementCodeOf(t *testing.T, path, kind string) string {
	p, err := parseStatement(readFile(t, path), kind)
	check(t, err)
	return p.code()
}

// A kill at each step of the move, followed by a rerun of that step, ends
// in exactly one writable home, and never two at any moment.
func TestMoveKillRerun(t *testing.T) {
	steps := []struct{ cmd, step string }{
		{"offer", "fence"}, {"offer", "export"}, {"offer", "pack"},
		{"receive", "import"}, {"accept", "accept"},
		{"release", "release-check"}, {"release", "release"}, {"settle", "settle"},
	}
	for _, s := range steps {
		t.Run(s.cmd+"/"+s.step, func(t *testing.T) {
			p := newPair(t)
			killed := errors.New("killed")
			armed := func(sd *side) {
				sd.kill = func(step string) error {
					if step == s.step {
						sd.kill = nil
						return killed
					}
					return nil
				}
			}
			var target int64
			var off, acc moveReport
			check1 := func() {
				t.Helper()
				if p.homes(t, target) > 1 {
					t.Fatal("two writable homes")
				}
			}
			runStep := func(sd *side, cmd string, do func()) {
				t.Helper()
				if cmd == s.cmd {
					armed(sd)
					_, err := sd.run(t, cmd, stepArgs(p, cmd, off, acc)...)
					if !errors.Is(err, killed) && (err == nil || !strings.Contains(err.Error(), "killed") && !strings.Contains(err.Error(), "rolled back")) {
						t.Fatalf("%s: expected the kill, got %v", cmd, err)
					}
					check1()
				}
				do()
				check1()
			}
			runStep(p.old, "offer", func() { off = p.offer(t) })
			runStep(p.new, "receive", func() { target = p.receive(t, off.Code).Workspace })
			runStep(p.new, "accept", func() { acc = p.accept(t, off.Move) })
			runStep(p.old, "release", func() { p.release(t, acc.Code) })
			runStep(p.new, "settle", func() { p.settle(t) })
			if p.homes(t, target) != 1 || !p.new.writable(target) || p.old.writable(p.ws) {
				t.Fatal("one writable home on the target")
			}
			var bands int
			p.new.conn.QueryRow(`SELECT count(*) FROM band_moves WHERE role = 'target'`).Scan(&bands)
			if bands != 1 {
				t.Fatalf("%d target moves: a rerun made a second band", bands)
			}
			if left, _ := filepath.Glob(filepath.Join(p.outA, ".*")); len(left) != 0 {
				t.Fatalf("temporary files left: %v", left)
			}
		})
	}
}

func stepArgs(p *pair, cmd string, off, acc moveReport) []string {
	switch cmd {
	case "offer":
		return []string{"-workspace-id", fmt.Sprint(p.ws), "-target", newOrigin, "-out", p.outA}
	case "receive":
		return []string{"-offer", filepath.Join(p.outB, "verhuisbrief.json"), "-code", off.Code, filepath.Join(p.outB, "bundle.zip")}
	case "accept":
		return []string{"-move", off.Move, "-out", p.outB}
	case "release":
		return []string{"-receipt", filepath.Join(p.outA, "ontvangstbewijs.json"), "-code", acc.Code, "-out", p.outA}
	default:
		return []string{"-release", filepath.Join(p.outB, "vrijgave.json")}
	}
}

// The command line never prints a name, song text, path, token or key.
func TestMoveReportsCarryNoContent(t *testing.T) {
	p := newPair(t)
	var out bytes.Buffer
	err := moveBand([]string{"offer", "-data", filepath.Join(p.old.root, "akkoord.db"), "-public-url", oldOrigin, "-workspace-id", fmt.Sprint(p.ws),
		"-target", newOrigin, "-out", p.outA}, &out, p.old.clock, nil)
	check(t, err)
	for _, leak := range append(slices.Clone(p.src.planted), "River", "Robin", "Light", p.outA, p.old.root) {
		if strings.Contains(out.String(), leak) {
			t.Fatalf("the offer report shows %q", leak)
		}
	}
}
