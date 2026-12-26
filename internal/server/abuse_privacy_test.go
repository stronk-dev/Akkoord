package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// doFrom sends a request for c as if it came from ip through the trusted
// proxy (AKKOORD_TRUSTED_PROXY=127.0.0.1 in the test).
func doFrom(c *client, ip, method, path string, body, out any) int {
	c.t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, c.url+path, bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("X-Real-IP", ip)
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

// One family of public routes cannot lock out another, and a handful of
// addresses failing on purpose cannot lock out everyone else: R5 opens the
// brief in the car park while someone hammers the sign-in.
func TestAttemptFamiliesAndCeiling(t *testing.T) {
	a := attempts{proxy: netip.MustParseAddr("192.0.2.1")}
	fail := a.limit(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(404) })
	send := func(path, real string) int {
		r := httptest.NewRequest("POST", path, nil)
		r.RemoteAddr = "192.0.2.1:80"
		r.Header.Set("X-Real-IP", real)
		w := httptest.NewRecorder()
		fail(w, r)
		return w.Code
	}
	// 40 addresses fail fifteen times each on the sign-in.
	for i := range 40 {
		for range perIP {
			want(t, send("/api/login", fmt.Sprintf("198.51.100.%d", i)), 404)
		}
	}
	want(t, send("/api/login", "198.51.100.1"), 429) // the guesser waits
	// Everyone else still signs in, joins and opens briefs and lesbriefs.
	want(t, send("/api/login", "203.0.113.9"), 404)
	want(t, send("/optreden/x", "203.0.113.10"), 404)
	want(t, send("/lesbrief/x", "203.0.113.11"), 404)
	want(t, send("/api/join", "203.0.113.12"), 404)
	want(t, send("/api/recover", "203.0.113.13"), 404)
	// The guesser's own budget on another family is untouched.
	want(t, send("/optreden/x", "198.51.100.1"), 404)
	// One IPv6 /48 cannot pose as thousands of clients.
	for i := range perNet {
		want(t, send("/optreden/y", fmt.Sprintf("2001:db8:1:%x::1", i)), 404)
	}
	want(t, send("/optreden/y", "2001:db8:1:ffff::1"), 429)
	want(t, send("/optreden/y", "2001:db8:2::1"), 404)
	a.minute--
	want(t, send("/optreden/y", "2001:db8:1:ffff::1"), 404)
}

// The public page budget: successes of many visitors never fill the
// server's ceiling (R9: a release going round a group chat).
func TestPublicSuccessesDoNotFillTheCeiling(t *testing.T) {
	l := &rateLimit{proxy: netip.MustParseAddr("192.0.2.1"), perIP: publicPerIP, global: publicGlobal}
	ok := l.wrap(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	miss := l.wrap(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(404) })
	send := func(h http.HandlerFunc, real string) int {
		r := httptest.NewRequest("GET", "/p/band", nil)
		r.RemoteAddr = "192.0.2.1:80"
		r.Header.Set("X-Real-IP", real)
		w := httptest.NewRecorder()
		h(w, r)
		return w.Code
	}
	for i := range publicGlobal + 50 {
		want(t, send(ok, fmt.Sprintf("10.%d.%d.1", i/250, i%250)), 200)
	}
	want(t, send(ok, "203.0.113.1"), 200)
	// Per visitor every request still counts.
	for range publicPerIP - 1 {
		send(ok, "203.0.113.1")
	}
	want(t, send(ok, "203.0.113.1"), 429)
	// Misses fill the ceiling: then whoever missed this minute waits
	// (guessing slugs stays bounded), everyone else is still served.
	for i := range publicGlobal {
		send(miss, fmt.Sprintf("172.16.%d.%d", i/250, i%250))
	}
	want(t, send(ok, "172.16.0.1"), 429)
	want(t, send(ok, "203.0.113.3"), 200)
	want(t, send(miss, "203.0.113.4"), 404)
	want(t, send(ok, "203.0.113.4"), 429)
}

// A stranger who knows a username cannot keep its owner out: the owner
// signs in from their own address while the stranger is slowed down.
func TestPasswordLockoutPerAddress(t *testing.T) {
	t.Setenv("AKKOORD_TRUSTED_PROXY", "127.0.0.1")
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 200)
	n := newClient(t, ts.URL)
	for range 8 {
		doFrom(n, "198.51.100.7", "POST", "/api/login", map[string]string{"username": "anna", "password": "verkeerd verkeerd"}, nil)
	}
	want(t, doFrom(n, "198.51.100.7", "POST", "/api/login", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 429)
	owner := newClient(t, ts.URL)
	want(t, doFrom(owner, "203.0.113.5", "POST", "/api/login", map[string]string{"username": "anna", "password": "lang genoeg wachtwoord"}, nil), 200)

	// Many addresses together still slow the account down, but only for a short while.
	var b backoff
	for range freePerAccount + 30 {
		b.failCap("acct:x", freePerAccount, accountBackoffMax)
	}
	if w := b.wait("acct:x"); w <= 0 || w > accountBackoffMax {
		t.Fatalf("account wait %v", w)
	}
}

// Presence never tells a bandmate about a recording they may not open: a
// private round shows only as "in Opnames", without what the person does.
func TestPresenceKeepsPrivateRecordingsCoarse(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	k := joined(t, ts, st, ws, "Kees")
	priv := uploadRec(t, a, "Eigen ronde", false)
	shared := uploadRec(t, a, "Van de band", true)

	kch, kclose := stream(t, k, "pageK")
	defer kclose()
	ach, aclose := stream(t, a, "pageA")
	defer aclose()
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/opnames/" + itoa(priv), "doing": "listen"}), 204)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "/opnames" }); !ok || p.Doing != "" {
		t.Fatalf("Kees sees a private round: %+v", p)
	}
	if p, ok := presenceOf(t, ach, "Anna", func(p livePresence) bool { return p.Where == "/opnames/"+itoa(priv) }); !ok || p.Doing != "listen" {
		t.Fatalf("Anna's own page: %+v", p)
	}
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/opnames/" + itoa(shared) + "/bewerken", "doing": "edit"}), 204)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "/opnames/"+itoa(shared)+"/bewerken" }); !ok || p.Doing != "edit" {
		t.Fatalf("a band recording: %+v", p)
	}
	// A conversation is named only to those in it; an unknown kind of page only by its area.
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/overleg/999"}), 204)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return !strings.Contains(p.Where, "999") }); !ok || p.Where != "/overleg" {
		t.Fatalf("a conversation Kees is not in: %+v", p)
	}
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/iets/nieuws/12"}), 204)
	if p, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return !strings.Contains(p.Where, "12") }); !ok || p.Where != "/iets" {
		t.Fatalf("an unknown page: %+v", p)
	}
	// Songs and sets stay named for every full member.
	want(t, postWhere(t, a, "pageA", map[string]any{"where": "/liedjes/7", "doing": "edit"}), 204)
	if _, ok := presenceOf(t, kch, "Anna", func(p livePresence) bool { return p.Where == "/liedjes/7" && p.Doing == "edit" }); !ok {
		t.Fatal("songs lost their detail")
	}
}

// Search and the Opnames library filter follow the same rule as the
// recording itself: a release master is a lid's, not an invaller's.
func TestSearchHidesReleaseMastersFromInvallers(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	v := joined(t, ts, st, ws, "Vera")
	setTierDB(t, st, v, "invaller")
	id := uploadRec(t, a, "Studiomaster zomer", true)
	if _, err := st.DB.Exec(`UPDATE recordings SET release_master=1 WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	if res, _ := searchFor(t, a, "Studiomaster"); res.kinds("recording") != 1 {
		t.Fatalf("the lid finds the master: %+v", res)
	}
	if res, body := searchFor(t, v, "Studiomaster"); res.kinds("recording") != 0 || strings.Contains(body, "Studiomaster") {
		t.Fatalf("the invaller finds the master: %s", body)
	}
	_, body, _ := v.raw("GET", "/api/recordings/library?kind=alles&q=Studiomaster", nil, nil)
	if strings.Contains(string(body), "Studiomaster") || strings.Contains(string(body), fmt.Sprintf(`"id":%d`, id)) {
		t.Fatalf("library filter shows the master to the invaller: %s", body)
	}
	// The write paths answer as if it does not exist.
	var e struct{ Error string }
	v.do("PUT", "/api/recordings/takes", map[string]any{"song": 1, "recording": id, "chapter": "c1"}, &e)
	if e.Error != "unknown recording" {
		t.Fatalf("a take from a master: %q", e.Error)
	}
	e.Error = ""
	v.do("POST", "/api/recordings", map[string]any{"name": "kort", "parent": id, "cuts": []any{}, "duration": 1, "size": 10, "type": "audio/mpeg"}, &e)
	if e.Error != "unknown recording" {
		t.Fatalf("a condensed version of a master: %q", e.Error)
	}
}

// Aanhang hear about recordings only when a take was marked for them; the
// server filters, not their browser.
func TestLiveRecordingsSkipAanhang(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	k := joined(t, ts, st, ws, "Kees")
	f := joined(t, ts, st, ws, "Fenna")
	setTierDB(t, st, f, "aanhang")
	fch, fclose := stream(t, f, "pageF")
	defer fclose()
	kch, kclose := stream(t, k, "pageK")
	defer kclose()
	id := uploadRec(t, a, "Repetitie", true)
	if ev, ok := next(t, kch, "changed"); !ok || ev.Topic != "recordings" {
		t.Fatalf("Kees hears nothing: %+v", ev)
	}
	want(t, a.do("POST", "/api/recordings/"+itoa(id)+"/complete", nil, nil), 200)
	end := time.After(time.Second)
	for {
		select {
		case ev := <-fch:
			if ev.Topic == "recordings" {
				t.Fatalf("aanhang got %+v", ev)
			}
			continue
		case <-end:
		}
		break
	}
}

// A fresh server's restore code never reaches the log: it goes to a file
// next to the database (and to the terminal when there is one).
func TestFirstStartCodeStaysOutOfTheLog(t *testing.T) {
	ctx := context.Background()
	logs := &lockedBuf{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })
	root := t.TempDir()
	dbPath := filepath.Join(root, "akkoord.db")
	conn, err := dbtest.Open(ctx, dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn, WithFirstStart(func(func() error) {})).(Handler)
	t.Cleanup(h.Close)
	b, err := os.ReadFile(filepath.Join(root, firstStartCodeFile))
	if err != nil {
		t.Fatalf("no code file: %v\n%s", err, logs.String())
	}
	code := strings.TrimSpace(string(b))
	if len(code) != 9 || strings.Contains(logs.String(), code) {
		t.Fatalf("code %q in the log:\n%s", code, logs.String())
	}
	if !strings.Contains(logs.String(), firstStartCodeFile) {
		t.Fatalf("the log does not say where the code is:\n%s", logs.String())
	}
	if fi, _ := os.Stat(filepath.Join(root, firstStartCodeFile)); fi.Mode().Perm() != 0o600 {
		t.Fatalf("code file mode %v", fi.Mode())
	}
}
