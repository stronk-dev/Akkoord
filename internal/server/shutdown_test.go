package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A guided shutdown: the notice reaches every band and account at once; on
// the read-only date every band refuses changes while reading and both
// exports keep working; the reminders go once per stage; after the last day
// sign-ins and the API are refused and pages show the closing page. Until
// then the admin can cancel it and every band is as it was.
func TestShutdownReadonlyKeepsExports(t *testing.T) {
	var now atomic.Int64
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.Local)
	now.Store(start.Unix())
	var srv *server
	ts, st := setupWith(t, withNow(func() time.Time { return time.Unix(now.Load(), 0) }), func(s *server) { srv = s })
	st.Now = srv.st.Now
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	aAcct, bAcct := makeAdmin(t, st, a), meAccount(t, b)
	// A band the admin had already paused stays paused after a cancel.
	other, _ := st.CreateWorkspace(ctx, "Stil")
	st.SetBandStatus(ctx, store.CLI, other, store.BandStatus{State: store.BandReadonly, Note: "even rust"})
	var song struct{ ID int64 }
	want(t, b.do("POST", "/api/songs", map[string]any{"body": "Title: Haven\nKey: C\n\n[Couplet]\nC\nla la\n"}, &song), 201)

	// Not a plan: an empty notice, a read-only date in the past, a last day before it.
	for _, bad := range []map[string]string{
		{"notice": "", "readonly": "2027-02-01", "final": "2027-04-30"},
		{"notice": "Stop", "readonly": "2027-01-03", "final": "2027-04-30"},
		{"notice": "Stop", "readonly": "2027-02-01", "final": "2027-01-31"},
		{"notice": "Stop", "readonly": "2027-02-30", "final": "2027-04-30"},
	} {
		want(t, a.do("PUT", "/api/admin/shutdown", bad, nil), 400)
	}
	want(t, b.do("PUT", "/api/admin/shutdown", map[string]string{"notice": "x", "readonly": "2027-02-01", "final": "2027-04-30"}, nil), 404)
	want(t, a.do("DELETE", "/api/admin/shutdown", nil, nil), 404)

	// ---- announced ----
	notice := "Ik stop met deze server. Vraag gerust hoe je verder kunt."
	want(t, a.do("PUT", "/api/admin/shutdown", map[string]string{"notice": notice, "readonly": "2027-02-01", "final": "2027-04-30"}, nil), 204)
	var status struct{ Shutdown *store.Shutdown }
	want(t, newClient(t, ts.URL).do("GET", "/api/status", nil, &status), 200)
	if sd := status.Shutdown; sd == nil || sd.Phase != store.ShutdownAnnounced || sd.Notice != notice || sd.Final != "2027-04-30" {
		t.Fatalf("status shutdown = %+v", status.Shutdown)
	}
	alerts := func(acct int64) []string {
		t.Helper()
		rows, err := st.DB.Query(`SELECT detail FROM account_alerts WHERE account_id = ? AND kind = ? ORDER BY id`, acct, store.ShutdownAlert)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var d string
			rows.Scan(&d)
			out = append(out, d)
		}
		return out
	}
	if got := alerts(bAcct); len(got) != 1 || !strings.Contains(got[0], "1 februari 2027") || !strings.Contains(got[0], "30 april 2027") || !strings.Contains(got[0], notice) {
		t.Fatalf("announcement = %q", got)
	}
	if got, _, _ := st.ShutdownSweep(ctx); got != "" {
		t.Fatalf("the announcement went twice: %q", got)
	}
	// Still writable; nobody starts a band or asks for one.
	want(t, b.do("POST", "/api/songs", map[string]any{"body": "Title: Nog open\n\n[Couplet]\nC\nla\n"}, nil), 201)
	var locked map[string]any
	want(t, b.do("POST", "/api/bands", map[string]string{"name": "Nieuw"}, &locked), 423)
	if locked["message"] != notice {
		t.Fatalf("start band refused with %v", locked)
	}

	// ---- read-only ----
	now.Store(time.Date(2027, 2, 1, 0, 0, 1, 0, time.Local).Unix())
	var refused map[string]any
	want(t, b.do("POST", "/api/songs", map[string]any{"body": "Title: Nieuw\n\n[Couplet]\nC\nla\n"}, &refused), 403)
	if refused["readonly"] != true || refused["reason"] != store.ReasonShutdown || refused["message"] != notice {
		t.Fatalf("write refused with %v", refused)
	}
	var me struct {
		BandStatus *store.BandStatus `json:"band_status"`
	}
	want(t, b.do("GET", "/api/me", nil, &me), 200)
	if me.BandStatus == nil || me.BandStatus.Reason != store.ReasonShutdown {
		t.Fatalf("band status = %+v", me.BandStatus)
	}
	want(t, b.do("GET", "/api/songs/"+itoa(song.ID), nil, nil), 200)
	for _, c := range []*client{a, b} {
		for _, p := range []string{"/api/band/export", "/api/account/export"} {
			code, body, _ := c.raw("GET", p, nil, nil)
			if code != 200 || len(body) < 4 || string(body[:2]) != "PK" {
				t.Fatalf("%s while read-only = %d", p, code)
			}
		}
	}
	if got, _, _ := st.ShutdownSweep(ctx); got != "readonly" {
		t.Fatalf("read-only reminder = %q", got)
	}
	now.Store(time.Date(2027, 4, 24, 9, 0, 0, 0, time.Local).Unix())
	if got, _, _ := st.ShutdownSweep(ctx); got != "week" {
		t.Fatalf("week reminder = %q", got)
	}
	if got, _, _ := st.ShutdownSweep(ctx); got != "" {
		t.Fatalf("a reminder went twice: %q", got)
	}
	if got := alerts(aAcct); len(got) != 3 {
		t.Fatalf("Anna's reminders = %q", got)
	}

	// ---- cancelled before the end: every band as it was ----
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)
	want(t, a.do("DELETE", "/api/admin/shutdown", nil, nil), 204)
	want(t, b.do("POST", "/api/songs", map[string]any{"body": "Title: Weer open\n\n[Couplet]\nC\nla\n"}, nil), 201)
	if got := alerts(bAcct); len(got) != 4 || !strings.Contains(got[3], "stopt toch niet") {
		t.Fatalf("after cancel = %q", got)
	}
	if bs := st.BandStatusOf(ctx, other); bs.State != store.BandReadonly || bs.Reason != store.ReasonAdmin || bs.Note != "even rust" {
		t.Fatalf("the paused band = %+v", bs)
	}

	// ---- closed after the last day ----
	want(t, a.do("PUT", "/api/admin/shutdown", map[string]string{"notice": notice, "readonly": "2027-04-26", "final": "2027-04-30"}, nil), 204)
	now.Store(time.Date(2027, 4, 30, 23, 59, 0, 0, time.Local).Unix())
	want(t, b.do("GET", "/api/band/export", nil, nil), 200) // the whole last day
	now.Store(time.Date(2027, 5, 1, 0, 0, 1, 0, time.Local).Unix())
	var gone map[string]any
	want(t, b.do("GET", "/api/me", nil, &gone), 410)
	if gone["closed"] != true {
		t.Fatalf("closed answer = %v", gone)
	}
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "anna", "password": "x"}, nil), 410)
	want(t, newClient(t, ts.URL).do("POST", "/api/passkey/options", map[string]string{}, nil), 410)
	want(t, b.do("GET", "/api/band/export", nil, nil), 410)
	want(t, a.do("DELETE", "/api/admin/shutdown", nil, nil), 410) // too late from the web
	for _, p := range []string{"/", "/liedjes", "/b/wolven/band"} {
		code, body, _ := newClient(t, ts.URL).raw("GET", p, nil, nil)
		if code != http.StatusGone || !strings.Contains(string(body), "Deze server is gestopt") || !strings.Contains(string(body), "30 april 2027") || !strings.Contains(string(body), "Vraag gerust") {
			t.Fatalf("%s = %d %.200s", p, code, body)
		}
	}
	want(t, newClient(t, ts.URL).do("GET", "/api/status", nil, &status), 200)
	if status.Shutdown == nil || status.Shutdown.Phase != store.ShutdownClosed {
		t.Fatalf("closed status = %+v", status.Shutdown)
	}
	want(t, newClient(t, ts.URL).do("GET", "/healthz", nil, nil), 200)
	if err := st.CancelShutdown(ctx, store.CLI, false); !errors.Is(err, store.ErrShutdownOver) {
		t.Fatalf("cancel after the end = %v", err)
	}
	if err := st.CancelShutdown(ctx, store.CLI, true); err != nil { // the CLI's -force reopens
		t.Fatal(err)
	}
	want(t, b.do("GET", "/api/me", nil, nil), 200)
}

// The nudge, the checks and the hand-over: the overview counts the admins;
// the checks name what a next operator needs; the settings export carries
// no secrets; handing over makes the other account admin and the caller no
// longer, never leaving the server without one.
func TestHandover(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	aAcct, bAcct := makeAdmin(t, st, a), meAccount(t, b)
	var ov struct{ Admins int }
	want(t, a.do("GET", "/api/admin", nil, &ov), 200)
	if ov.Admins != 1 {
		t.Fatalf("admins = %d", ov.Admins)
	}
	var lc struct {
		Checks []store.HandoverCheck
		Others []store.AdminRef
	}
	want(t, a.do("GET", "/api/admin/lifecycle", nil, &lc), 200)
	checks := map[string]bool{}
	for _, c := range lc.Checks {
		checks[c.Key] = c.OK
	}
	if len(checks) != 7 || checks["sheet"] || checks["second_admin"] || checks["operator"] || checks["privacy"] || checks["card"] || len(lc.Others) != 0 {
		t.Fatalf("checks = %+v, others = %+v", lc.Checks, lc.Others)
	}

	// Secrets stay out of the export; their names are listed.
	if _, err := st.DB.Exec(`INSERT INTO server_settings(key, value) VALUES ('mail_secret', 'GEHEIM-1'), ('song_lookup', '{"spotify_secret":"GEHEIM-2"}'), ('operator_name', 'Anna')`); err != nil {
		t.Fatal(err)
	}
	code, body, hdr := a.raw("GET", "/api/admin/settings-export", nil, nil)
	if code != 200 || !strings.Contains(hdr.Get("Content-Disposition"), "attachment") {
		t.Fatalf("export = %d %q", code, hdr.Get("Content-Disposition"))
	}
	if strings.Contains(string(body), "GEHEIM") || strings.Contains(string(body), "request_secret\":\"") {
		t.Fatalf("a secret in the export: %s", body)
	}
	var e store.SettingsExport
	if err := json.Unmarshal(body, &e); err != nil || e.Format != "akkoord-settings/1" || e.About.OperatorName != "Anna" || len(e.Plans) == 0 {
		t.Fatalf("export = %+v (%v)", e, err)
	}
	names := strings.Join(e.NotExported, ",")
	if !strings.Contains(names, "mail_secret") || !strings.Contains(names, "song_lookup") {
		t.Fatalf("not exported = %q", names)
	}
	// Only admins.
	want(t, b.do("GET", "/api/admin/settings-export", nil, nil), 404)

	// Hand over: not to oneself; then Bram is admin and Anna is not.
	want(t, a.do("POST", "/api/admin/handover", map[string]int64{"to": aAcct}, nil), 400)
	want(t, a.do("POST", "/api/admin/handover", map[string]int64{"to": 999999}, nil), 404)
	want(t, a.do("POST", "/api/admin/handover", map[string]int64{"to": bAcct}, nil), 204)
	if st.IsAdmin(ctx, aAcct) || !st.IsAdmin(ctx, bAcct) {
		t.Fatal("the hand-over did not move admin")
	}
	want(t, a.do("GET", "/api/admin", nil, nil), 404)
	log, _ := st.AdminLog(ctx, 5)
	if len(log) == 0 || log[0].Action != "admin_handover" {
		t.Fatalf("log = %+v", log)
	}
}

// Every shutdown notice also goes by push to every device with push on and,
// with e-mail on, to every confirmed address, whatever kinds the person
// chose (band leader's decision, 18 Dec 2026): announced and cancelled here.
func TestShutdownMailAndPush(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	e := &mailEnvT{box: &mailBox{}, clock: &atomic.Int64{}}
	e.clock.Store(time.Now().UnixMilli())
	h := New(conn, withMailTest(e.box.send, nil, func() time.Time { return time.UnixMilli(e.clock.Load()) }), WithPublicURL("https://akkoord.example"),
		withPush(func(u *url.URL) bool { return u.Scheme == "http" && u.Hostname() == "127.0.0.1" }, time.Millisecond, time.Millisecond)).(Handler)
	e.ts = httptest.NewServer(h)
	t.Cleanup(func() { e.ts.Close(); h.Close() })
	e.st, e.m = &store.Store{DB: conn}, h.jobs.s.mail
	ctx := context.Background()
	ws, _ := e.st.CreateWorkspace(ctx, "Wolven")
	anna := joined(t, e.ts, e.st, ws, "Anna")
	bas := joined(t, e.ts, e.st, ws, "Bas")
	cor := joined(t, e.ts, e.st, ws, "Cor")
	makeAdmin(t, e.st, anna)
	e.relayOn(t, anna, "smtp.example.org", 587, "starttls")
	e.confirm(t, bas, "bas@example.org")
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{}, "digest": false}, nil), 200)
	fp := newFakePush(t)
	if code := fp.subscribe(cor, "/cor", "talk"); code != 200 { // a kind that has nothing to do with it
		t.Fatalf("subscribe = %d", code)
	}

	n := len(e.box.all())
	day := func(d int) string { return time.Now().AddDate(0, 0, d).Format(time.DateOnly) }
	want(t, anna.do("PUT", "/api/admin/shutdown", map[string]string{"notice": "Ik stop ermee.", "readonly": day(30), "final": day(120)}, nil), 204)
	ms := e.box.wait(t, n+1)
	m := ms[n].msg
	if m.To != "bas@example.org" || m.Subject != "Akkoord: deze server stopt" || m.Unsubscribe != "" || m.Page == nil || !m.Page.Security ||
		!strings.Contains(m.Body, "Ik stop ermee.") || !strings.Contains(m.Body, "https://akkoord.example/ik/account") {
		t.Fatalf("announcement mail = %+v", m)
	}
	if got := fp.waitFor(t, "/cor", 1); !strings.Contains(got[0].Body, "Deze server stopt") || got[0].Path != "/ik/account" || strings.Contains(got[0].Body, "Ik stop ermee") {
		t.Fatalf("announcement push = %+v", got)
	}

	want(t, anna.do("DELETE", "/api/admin/shutdown", nil, nil), 204)
	ms = e.box.wait(t, n+2)
	if m := ms[n+1].msg; m.To != "bas@example.org" || m.Subject != "Akkoord: de server stopt toch niet" || !strings.Contains(m.Body, "stopt toch niet") {
		t.Fatalf("cancel mail = %+v", m)
	}
	if got := fp.waitFor(t, "/cor", 2); !strings.Contains(got[1].Body, "stopt toch niet") {
		t.Fatalf("cancel push = %+v", got)
	}
	time.Sleep(200 * time.Millisecond)
	if all := e.box.all(); len(all) != n+2 {
		t.Fatalf("mails = %d, want %d (only Bas has an address)", len(all), n+2)
	}
}
