package server

import (
	"context"
	"crypto/sha256"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// skipClock: a server clock tests can move forward.
func skipClock() (Option, func(time.Duration)) {
	var off atomic.Int64
	return withNow(func() time.Time { return time.Now().Add(time.Duration(off.Load())) }),
		func(d time.Duration) { off.Add(int64(d)) }
}

func makeAdmin(t *testing.T, st *store.Store, c *client) int64 {
	t.Helper()
	var me struct{ Account int64 }
	want(t, c.do("GET", "/api/me", nil, &me), 200)
	if err := st.SetAdmin(context.Background(), store.CLI, me.Account, true); err != nil {
		t.Fatal(err)
	}
	return me.Account
}

func staleAll(t *testing.T, st *store.Store) {
	t.Helper()
	st.DB.Exec(`UPDATE sessions SET auth_at = auth_at - 3600`)
}

// solve finds a nonce for a challenge (the browser does this in a worker).
func solve(ch string, n int) string {
	for i := 0; ; i++ {
		s := strconv.Itoa(i)
		h := sha256.Sum256([]byte(ch + ":" + s))
		if LeadingZeroBits(h[:]) >= n {
			return s
		}
	}
}

type form struct {
	Open      bool
	Message   string
	Bits      int
	Challenge string
}

func getForm(t *testing.T, c *client) form {
	t.Helper()
	var f form
	want(t, c.do("GET", "/api/band-requests/form", nil, &f), 200)
	return f
}

// Starting a band: approved in some band (any tier), not while waiting;
// three a week; the pause and the allowlist.
func TestBandStartRules(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	fourEyes(t, a)
	// Yuri waits for approval (an invaller let in by the inviter).
	y := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, y, "invaller", "Yuri"); got != store.TierWacht {
		t.Fatalf("Yuri = %q", got)
	}
	var out map[string]any
	want(t, y.do("POST", "/api/bands", map[string]string{"name": "Yuri's band"}, &out), 403)
	if out["waiting"] != true {
		t.Fatalf("wacht: %v", out)
	}
	// Aanhang may start one.
	x := newClient(t, ts.URL)
	inviteAs(t, a, b, x, "aanhang", "Xandra")
	want(t, x.do("POST", "/api/bands", map[string]string{"name": "Xandra's band"}, nil), 201)
	// Three a week, then 429; a week later again.
	for i := range 3 {
		want(t, a.do("POST", "/api/bands", map[string]string{"name": "Band " + strconv.Itoa(i)}, nil), 201)
	}
	out = nil
	want(t, a.do("POST", "/api/bands", map[string]string{"name": "Band 4"}, &out), 429)
	if out["limit"] != true || out["per_week"] != float64(3) {
		t.Fatalf("limit: %v", out)
	}
	skip(8 * 24 * time.Hour)
	want(t, a.do("POST", "/api/bands", map[string]string{"name": "Band 5"}, nil), 201)
	// The admin raises it.
	st.SetNumber(ctx, store.CLI, "bands_per_week", 5)
	want(t, a.do("POST", "/api/bands", map[string]string{"name": "Band 6"}, nil), 201)
	// Paused: 423 with the message.
	st.SetPause(ctx, store.CLI, store.PauseBands, true, "Even geen nieuwe bands")
	out = nil
	want(t, b.do("POST", "/api/bands", map[string]string{"name": "Bas band"}, &out), 423)
	if out["message"] != "Even geen nieuwe bands" {
		t.Fatalf("pause: %v", out)
	}
	st.SetPause(ctx, store.CLI, store.PauseBands, false, "")
	// Allowlist mode: only members of allowed bands; their band is allowed too.
	st.SetAccess(ctx, store.CLI, store.AccessAllowlist)
	want(t, b.do("POST", "/api/bands", map[string]string{"name": "Bas band"}, nil), 403)
	st.SetBandAllowed(ctx, store.CLI, ws, true)
	var nb struct{ ID int64 }
	want(t, b.do("POST", "/api/bands", map[string]string{"name": "Bas band"}, &nb), 201)
	if l, _ := st.BandLimits(ctx, nb.ID); !l.Allowed {
		t.Fatal("a band started from an allowed band should be allowed")
	}
}

// The public request: honeypot, minimum time, proof of work, rate limits,
// approval with a start code that makes the band and its first lid, a
// rejection with a note, expiry, the pause.
func TestBandRequestFlow(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	st.SetNumber(ctx, store.CLI, "pow_bits", 10)
	ws, _ := st.CreateWorkspace(ctx, "Beheer")
	adm := joined(t, ts, st, ws, "Admin")
	makeAdmin(t, st, adm)

	pub := newClient(t, ts.URL)
	send := func(f form, extra map[string]string) (int, map[string]any) {
		body := map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Lotte", "band": "De Nieuwe", "note": "Ik speel bas en zoek een plek.", "contact": "Instagram @lotte", "age16": true}
		for k, v := range extra {
			body[k] = v
		}
		var out map[string]any
		return pub.do("POST", "/api/band-requests", body, &out), out
	}
	count := func() int {
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM band_requests`).Scan(&n)
		return n
	}
	f := getForm(t, pub)
	if !f.Open || f.Bits != 10 {
		t.Fatalf("form = %+v", f)
	}
	// Too fast.
	if code, out := send(f, nil); code != 400 || out["too_fast"] != true {
		t.Fatalf("too fast = %d %v", code, out)
	}
	skip(5 * time.Second)
	// Wrong work.
	if code, _ := send(f, map[string]string{"nonce": "x"}); code != 400 {
		t.Fatalf("bad nonce = %d", code)
	}
	// Honeypot: looks fine, nothing stored.
	if code, out := send(f, map[string]string{"website": "http://spam"}); code != 201 || out["code"] == "" || count() != 0 {
		t.Fatalf("honeypot = %d %v (rows %d)", code, out, count())
	}
	// A used challenge is refused.
	if code, _ := send(f, nil); code != 400 {
		t.Fatalf("reused challenge = %d", code)
	}
	// Too long.
	f = getForm(t, pub)
	skip(5 * time.Second)
	long := make([]byte, 601)
	for i := range long {
		long[i] = 'a'
	}
	if code, out := send(f, map[string]string{"note": string(long)}); code != 400 || out["too_long"] != true {
		t.Fatalf("too long = %d %v", code, out)
	}
	// The real one (the third from this client: the honeypot and the
	// too-long one counted).
	f = getForm(t, pub)
	skip(5 * time.Second)
	code, out := send(f, nil)
	if code != 201 || count() != 1 {
		t.Fatalf("request = %d %v", code, out)
	}
	status := out["code"].(string)
	// Per client: three a day.
	f = getForm(t, pub)
	skip(5 * time.Second)
	if code, out := send(f, nil); code != 429 || out["rate"] != true {
		t.Fatalf("fourth from one client = %d %v", code, out)
	}
	skip(25 * time.Hour)
	var stt store.RequestStatus
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": status}, &stt), 200)
	if stt.State != "open" || stt.Start != "" || stt.Band != "De Nieuwe" {
		t.Fatalf("status = %+v", stt)
	}
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": "AAAA-AAAA-AAAA-AAAA"}, nil), 404)
	// The admin approves.
	var q []store.QueuedRequest
	want(t, adm.do("GET", "/api/admin/requests", nil, &q), 200)
	if len(q) != 1 || q[0].Contact != "Instagram @lotte" || q[0].SameClient != 1 {
		t.Fatalf("queue = %+v", q)
	}
	want(t, adm.do("POST", "/api/admin/requests/"+itoa(q[0].ID), map[string]any{"approve": true}, nil), 204)
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": status}, &stt), 200)
	if stt.State != "approved" || len(stt.Start) != 19 {
		t.Fatalf("approved = %+v", stt)
	}
	first := stt.Start
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": status}, &stt), 200)
	want(t, pub.do("POST", "/api/band-requests/start", map[string]string{"code": first}, nil), 404) // replaced
	var me struct {
		Name      string
		Tier      string
		Workspace store.Workspace
	}
	want(t, pub.do("POST", "/api/band-requests/start", map[string]string{"code": stt.Start}, &me), 200)
	if me.Name != "Lotte" || me.Tier != "lid" || me.Workspace.Name != "De Nieuwe" {
		t.Fatalf("started = %+v", me)
	}
	want(t, pub.do("GET", "/api/songs", nil, nil), 200)
	want(t, pub.do("POST", "/api/band-requests/start", map[string]string{"code": stt.Start}, nil), 404) // single use
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": status}, &stt), 200)
	if stt.State != "used" || stt.Slug == "" {
		t.Fatalf("used = %+v", stt)
	}
	// A rejection with a note, from another client.
	other := newClient(t, ts.URL)
	f = getForm(t, other)
	skip(5 * time.Second)
	var o2 map[string]string
	want(t, other.do("POST", "/api/band-requests", map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Bot", "band": "Spam", "note": "buy", "age16": true}, &o2), 201)
	want(t, adm.do("GET", "/api/admin/requests", nil, &q), 200)
	want(t, adm.do("POST", "/api/admin/requests/"+itoa(q[0].ID), map[string]any{"approve": false, "note": "Geen band"}, nil), 204)
	stt = store.RequestStatus{}
	want(t, other.do("POST", "/api/band-requests/status", map[string]string{"code": o2["code"]}, &stt), 200)
	if stt.State != "rejected" || stt.Note != "Geen band" || stt.Start != "" {
		t.Fatalf("rejected = %+v", stt)
	}
	// Expiry: 30 days.
	third := newClient(t, ts.URL)
	f = getForm(t, third)
	skip(5 * time.Second)
	want(t, third.do("POST", "/api/band-requests", map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Late", "band": "Later", "note": "hoi", "age16": true}, &o2), 201)
	skip(31 * 24 * time.Hour)
	want(t, third.do("POST", "/api/band-requests/status", map[string]string{"code": o2["code"]}, &stt), 200)
	if stt.State != "expired" {
		t.Fatalf("expiry = %+v", stt)
	}
	// Paused: the form says so, sending is refused.
	st.SetPause(ctx, store.CLI, store.PauseRequests, true, "Aanmelden is even gesloten")
	f = getForm(t, third)
	if f.Open || f.Message != "Aanmelden is even gesloten" {
		t.Fatalf("paused form = %+v", f)
	}
	skip(5 * time.Second)
	want(t, third.do("POST", "/api/band-requests", map[string]string{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "X", "band": "Y", "note": "z"}, nil), 423)
	// Every decision is in the audit log.
	var log []store.LogEntry
	want(t, adm.do("GET", "/api/admin/log", nil, &log), 200)
	acts := map[string]bool{}
	for _, e := range log {
		acts[e.Action] = true
	}
	if !acts["request_approve"] || !acts["request_reject"] {
		t.Fatalf("log = %+v", log)
	}
}

// Every pause switch, and never sign-in: device codes, passwords.
func TestPauseSwitches(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	var link struct{ Token string }
	want(t, a.do("POST", "/api/invites", nil, &link), 200)
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "lang-genoeg-1"}, nil), 200)
	for _, p := range store.Pauses {
		st.SetPause(ctx, store.CLI, p, true, "Dicht: "+p)
	}
	var out map[string]any
	want(t, a.do("POST", "/api/invites", nil, &out), 423)
	if out["paused"] != "invites" || out["message"] != "Dicht: invites" {
		t.Fatalf("invites: %v", out)
	}
	out = nil
	nb := newClient(t, ts.URL)
	want(t, nb.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Nina", "age16": true}, &out), 423)
	if out["paused"] != "join" {
		t.Fatalf("join: %v", out)
	}
	want(t, a.do("POST", "/api/bands", map[string]string{"name": "Nieuw"}, nil), 423)
	// Never paused: a device code, a password.
	var dev struct{ Token string }
	want(t, a.do("POST", "/api/devices", nil, &dev), 200)
	d := newClient(t, ts.URL)
	want(t, d.do("POST", "/api/join", map[string]string{"token": dev.Token}, nil), 200)
	p := newClient(t, ts.URL)
	want(t, p.do("POST", "/api/login", map[string]string{"username": "anna", "password": "lang-genoeg-1"}, nil), 200)
	// A join asked before the pause cannot be claimed during it.
	for _, x := range store.Pauses {
		st.SetPause(ctx, store.CLI, x, false, "")
	}
	pend, path := requestJoin(t, a, nb, link.Token, "Nina")
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	st.SetPause(ctx, store.CLI, store.PauseJoin, true, "")
	want(t, nb.do("POST", "/api/claim", pend, nil), 423)
	st.SetPause(ctx, store.CLI, store.PauseJoin, false, "")
	want(t, nb.do("POST", "/api/claim", pend, nil), 200)
}

// Allowlist mode and plan limits: invites, members, storage; a paused band
// is read-only.
func TestAllowlistAndPlans(t *testing.T) {
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 64<<20))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	var out map[string]any
	st.SetAccess(ctx, store.CLI, store.AccessAllowlist)
	want(t, a.do("POST", "/api/invites", nil, &out), 403)
	if out["refused"] != "allowlist" {
		t.Fatalf("allowlist: %v", out)
	}
	st.SetBandAllowed(ctx, store.CLI, ws, true)
	want(t, a.do("POST", "/api/invites", nil, nil), 200)
	// A plan: two members at most, 1 MB.
	if err := st.SavePlan(ctx, store.CLI, store.Plan{Key: "klein", Label: "Klein", MaxMembers: 2, StorageMB: 1, MayInvite: true}); err != nil {
		t.Fatal(err)
	}
	st.SetBandPlan(ctx, store.CLI, ws, "klein")
	var link struct{ Token string }
	want(t, a.do("POST", "/api/invites", nil, &link), 200)
	b := newClient(t, ts.URL)
	inviteAs(t, a, a, b, "aanhang", "Bas")
	out = nil
	want(t, a.do("POST", "/api/invites", nil, &out), 403)
	if out["refused"] != "members" {
		t.Fatalf("members: %v", out)
	}
	c := newClient(t, ts.URL)
	want(t, c.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Cor", "age16": true}, nil), 403) // an existing link too
	out = nil
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "part": "avond", "size": 2 << 20, "type": "audio/mpeg"}, &out), 507)
	if out["quota"] != float64(1<<20) {
		t.Fatalf("quota: %v", out)
	}
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Kort", "day": "2026-12-12", "part": "avond", "size": 1000, "type": "audio/mpeg"}, nil), 201)
	if n := st.BandStorage(ctx, ws); n != 1000 {
		t.Fatalf("storage = %d", n)
	}
	// May not invite.
	st.SavePlan(ctx, store.CLI, store.Plan{Key: "klein", Label: "Klein", MaxMembers: 0, MayInvite: false})
	out = nil
	want(t, a.do("POST", "/api/invites", nil, &out), 403)
	if out["refused"] != "plan" {
		t.Fatalf("plan: %v", out)
	}
	if err := st.DeletePlan(ctx, store.CLI, "klein"); err != store.ErrPlanInUse {
		t.Fatalf("delete in use = %v", err)
	}
}

// A band's state (one state with a reason: paused by the admin, or its plan
// ran out): read-only refuses every change (song save, upload, invite) with
// 403 and a reason; reads, export (the .ics feed, revisions) and the
// person's own things keep working; nothing is deleted. Grace only warns.
func TestBandReadonly(t *testing.T) {
	ts, st := setupWith(t, WithRecordings(t.TempDir(), 64<<20))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	var song struct {
		ID  int64 `json:"id"`
		Rev int64 `json:"rev"`
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Zon\n\n[Couplet]\nC\nla"}, &song), 201)
	var feed struct{ Path string }
	want(t, a.do("POST", "/api/planner/feed", nil, &feed), 200)

	// Grace: everything works, the band is told.
	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandGrace, Note: "Plan loopt 31 dec af"}); err != nil {
		t.Fatal(err)
	}
	var me map[string]any
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if bs, _ := me["band_status"].(map[string]any); bs["state"] != "grace" || bs["reason"] != "plan" || bs["note"] != "Plan loopt 31 dec af" {
		t.Fatalf("grace me: %v", me)
	}
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Maan\n\n[Couplet]\nAm\nla"}, nil), 201)

	settingsRev := int64(0)
	for _, reason := range []string{store.ReasonAdmin, store.ReasonPlan} {
		if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly, Reason: reason, Note: "Even op slot"}); err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		check := func(what string, code int) {
			t.Helper()
			if code != 403 || out["readonly"] != true || out["reason"] != reason || out["message"] != "Even op slot" {
				t.Fatalf("%s (%s): %d %v", what, reason, code, out)
			}
			out = nil
		}
		check("song save", a.do("PUT", "/api/songs/"+itoa(song.ID), map[string]any{"body": "Title: Zon\n\n[Couplet]\nG\nla", "base": song.Rev}, &out))
		check("new song", a.do("POST", "/api/songs", map[string]string{"body": "Title: X\n\n[Couplet]\nC\nla"}, &out))
		check("upload", a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "part": "avond", "size": 1000, "type": "audio/mpeg"}, &out))
		check("invite", a.do("POST", "/api/invites", nil, &out))
		check("planner", a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-20", "part": "avond", "kind": "repetitie"}, &out))
		// Reads, export, the person's own things.
		want(t, a.do("GET", "/api/songs", nil, nil), 200)
		want(t, a.do("GET", "/api/songs/"+itoa(song.ID), nil, nil), 200)
		want(t, a.do("GET", "/api/songs/"+itoa(song.ID)+"/revisions", nil, nil), 200)
		res, err := http.Get(ts.URL + feed.Path)
		if err != nil || res.StatusCode != 200 {
			t.Fatalf("ics feed while read-only: %v %v", err, res)
		}
		res.Body.Close()
		var set struct{ Rev int64 }
		want(t, a.do("PUT", "/api/me/settings", map[string]any{"rev": settingsRev, "settings": map[string]any{"theme": "dark"}}, &set), 200)
		settingsRev = set.Rev
		me = nil
		want(t, a.do("GET", "/api/me", nil, &me), 200)
		if bs, _ := me["band_status"].(map[string]any); bs["state"] != "readonly" || bs["reason"] != reason {
			t.Fatalf("readonly me: %v", me)
		}
	}
	// Nothing was deleted; back to active.
	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandActive, Note: "ignored"}); err != nil {
		t.Fatal(err)
	}
	if got := st.BandStatusOf(ctx, ws); got.State != "active" || got.Reason != "" || got.Note != "" {
		t.Fatalf("active: %+v", got)
	}
	want(t, a.do("PUT", "/api/songs/"+itoa(song.ID), map[string]any{"body": "Title: Zon\n\n[Couplet]\nG\nla", "base": song.Rev}, nil), 200)
	me = nil
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if _, ok := me["band_status"]; ok {
		t.Fatalf("active me: %v", me)
	}
	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: "frozen"}); err != store.ErrBandStatus {
		t.Fatalf("bad state = %v", err)
	}
	log, _ := st.AdminLog(ctx, 10)
	n := 0
	for _, e := range log {
		if e.Action == "band_status" {
			n++
		}
	}
	if n != 4 {
		t.Fatalf("band_status log entries = %d", n)
	}
	// Through the admin API.
	ad := joined(t, ts, st, ws, "Beheer")
	makeAdmin(t, st, ad)
	want(t, ad.do("PUT", "/api/admin/bands/"+itoa(ws), map[string]any{"status": map[string]string{"state": "readonly", "reason": "plan", "note": "Plan verlopen"}}, nil), 204)
	if got := st.BandStatusOf(ctx, ws); got.State != "readonly" || got.Reason != "plan" {
		t.Fatalf("api: %+v", got)
	}
	want(t, ad.do("PUT", "/api/admin/bands/"+itoa(ws), map[string]any{"status": map[string]string{"state": "weg"}}, nil), 400)
}

// /beheer and /api/admin: a plain 404 for everyone but admins, a fresh
// sign-in for admins, admin status never shown to others.
func TestAdminGating(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	anon := newClient(t, ts.URL)
	page := func(c *client, path string) int {
		res, err := c.c.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
		return res.StatusCode
	}
	for _, c := range []*client{anon, b} {
		want(t, page(c, "/beheer"), 404)
		want(t, page(c, "/b/wolven/beheer"), 404)
		for _, p := range [][2]string{{"GET", "/api/admin"}, {"GET", "/api/admin/bands"}, {"PUT", "/api/admin/access"}, {"GET", "/api/admin/log"}, {"PUT", "/api/admin/accounts/1/admin"}} {
			want(t, c.do(p[0], p[1], map[string]string{"mode": "allowlist"}, nil), 404)
		}
	}
	makeAdmin(t, st, a)
	want(t, page(a, "/beheer"), 200)
	want(t, page(a, "/b/wolven/beheer"), 200)
	want(t, page(b, "/beheer"), 404)
	var me map[string]any
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if me["admin"] != true {
		t.Fatalf("admin me: %v", me)
	}
	me = nil
	want(t, b.do("GET", "/api/me", nil, &me), 200)
	if _, ok := me["admin"]; ok {
		t.Fatalf("non-admin sees admin: %v", me)
	}
	var members []map[string]any
	want(t, b.do("GET", "/api/members", nil, &members), 200)
	for _, m := range members {
		if _, ok := m["admin"]; ok {
			t.Fatal("member list shows admin")
		}
	}
	want(t, a.do("PUT", "/api/admin/access", map[string]string{"mode": "allowlist"}, nil), 204)
	want(t, a.do("PUT", "/api/admin/access", map[string]string{"mode": "x"}, nil), 400)
	// A stale sign-in: confirm first.
	staleAll(t, st)
	var out map[string]any
	want(t, a.do("GET", "/api/admin", nil, &out), 403)
	if out["reauth"] != true {
		t.Fatalf("stale: %v", out)
	}
	want(t, a.do("PUT", "/api/account/password", map[string]string{"username": "anna", "password": "lang-genoeg-1"}, nil), 200) // no credential yet: allowed
	want(t, a.do("POST", "/api/account/reauth", map[string]string{"password": "lang-genoeg-1"}, nil), 200)
	want(t, a.do("GET", "/api/admin", nil, nil), 200)
	var log []store.LogEntry
	want(t, a.do("GET", "/api/admin/log", nil, &log), 200)
	if len(log) < 2 || log[0].Action != "access" || log[0].Actor != "Anna" || log[1].Actor != "CLI" {
		t.Fatalf("log = %+v", log)
	}
}

// akkoord admin claim → the code, typed signed in: single use, 10 minutes,
// the public limiter, a fresh sign-in.
func TestAdminClaim(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	code, err := st.AdminClaimCode(ctx)
	if err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/account/admin-claim", map[string]string{"code": "AAAA-BBBB-CCCC"}, nil), 404)
	want(t, a.do("POST", "/api/account/admin-claim", map[string]string{"code": code[:4] + " " + code[4:8] + "-" + code[8:]}, nil), 200)
	if !st.IsAdmin(ctx, accountOf(t, a)) {
		t.Fatal("not admin")
	}
	want(t, b.do("POST", "/api/account/admin-claim", map[string]string{"code": code}, nil), 404) // single use
	// Expiry: the server's clock (store and handler share it).
	code2, _ := st.AdminClaimCode(ctx)
	skip(11 * time.Minute)
	want(t, b.do("POST", "/api/account/admin-claim", map[string]string{"code": code2}, nil), 404)
	// Fresh sign-in needed.
	code3, _ := st.AdminClaimCode(ctx)
	st.DB.Exec(`UPDATE admin_claims SET expires_at = expires_at + 3600`)
	staleAll(t, st)
	var out map[string]any
	want(t, b.do("POST", "/api/account/admin-claim", map[string]string{"code": code3}, &out), 403)
	if out["reauth"] != true {
		t.Fatalf("stale: %v", out)
	}
	// The limiter: wrong guesses run out.
	got429 := false
	for range 20 {
		if b.do("POST", "/api/account/admin-claim", map[string]string{"code": "AAAA-BBBB-CCCC"}, nil) == 429 {
			got429 = true
			break
		}
	}
	if !got429 {
		t.Fatal("no rate limit on claim codes")
	}
	// The notice on Anna's devices.
	var alerts []store.Alert
	want(t, a.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if len(alerts) == 0 || alerts[0].Kind != "admin_granted" {
		t.Fatalf("alerts = %+v", alerts)
	}
}

// mergeSeats makes two seats of one band one, the way that remains after
// member merge went (25 Dec 2026): from's account folds into into's
// (store.ReturnTo, as Ik had al een account does), and mergeMemberTx joins
// the seats.
func mergeSeats(t *testing.T, st *store.Store, from, into *client) {
	t.Helper()
	if _, err := st.ReturnTo(context.Background(), accountOf(t, from), accountOf(t, into), store.ViaPasskey, ""); err != nil {
		t.Fatal(err)
	}
}

func accountOf(t *testing.T, c *client) int64 {
	t.Helper()
	var me struct{ Account int64 }
	want(t, c.do("GET", "/api/me", nil, &me), 200)
	return me.Account
}

// Admins add and remove admins; the last one stays; everyone is told.
func TestAdminsAddRemove(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	var found []store.AccountInfo
	want(t, a.do("GET", "/api/admin/accounts?q=bas", nil, &found), 200)
	if len(found) != 1 || found[0].Name != "Bas" || found[0].Bands[0] != "Wolven" || found[0].Admin {
		t.Fatalf("search = %+v", found)
	}
	bas := found[0].ID
	want(t, a.do("PUT", "/api/admin/accounts/"+itoa(bas)+"/admin", map[string]bool{"on": true}, nil), 204)
	if !st.IsAdmin(ctx, bas) {
		t.Fatal("Bas not admin")
	}
	var alerts []store.Alert
	want(t, b.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if len(alerts) == 0 || alerts[0].Kind != "admin_granted" {
		t.Fatalf("Bas's alerts = %+v", alerts)
	}
	// Bas removes Anna; Anna is told, and Bas (the other admin) gets the change.
	want(t, b.do("PUT", "/api/admin/accounts/"+itoa(accountOf(t, a))+"/admin", map[string]bool{"on": false}, nil), 204)
	want(t, a.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if alerts[0].Kind != "admin_revoked" {
		t.Fatalf("Anna's alerts = %+v", alerts)
	}
	want(t, a.do("GET", "/api/admin", nil, nil), 404)
	// The last admin cannot go (not even themself).
	var out map[string]any
	want(t, b.do("PUT", "/api/admin/accounts/"+itoa(bas)+"/admin", map[string]bool{"on": false}, &out), 409)
	if out["last_admin"] != true {
		t.Fatalf("last: %v", out)
	}
	if err := st.SetAdmin(ctx, store.CLI, bas, false); err != store.ErrLastAdmin {
		t.Fatalf("CLI last admin = %v", err)
	}
	// A third admin: the other admins are told.
	want(t, b.do("PUT", "/api/admin/accounts/"+itoa(accountOf(t, a))+"/admin", map[string]bool{"on": true}, nil), 204)
	c := joined(t, ts, st, ws, "Cor")
	want(t, a.do("PUT", "/api/admin/accounts/"+itoa(accountOf(t, c))+"/admin", map[string]bool{"on": true}, nil), 204)
	want(t, b.do("GET", "/api/account/alerts", nil, &alerts), 200)
	if alerts[0].Kind != "admin_changed" {
		t.Fatalf("other admin's alerts = %+v", alerts)
	}
}

// Badges: only admins set them; shown in the directory, on the band card,
// in "Bezet bij"; the admin band is "Contact met beheer".
func TestBandBadges(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Kraaien")
	w3, _ := st.CreateWorkspace(ctx, "Beheerband")
	a := joined(t, ts, st, w1, "Anna")
	k := joined(t, ts, st, w2, "Kees")
	adm := joined(t, ts, st, w3, "Admin")
	makeAdmin(t, st, adm)
	want(t, k.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil), 200)
	// Non-admins cannot set them (not even on their own band).
	want(t, k.do("PUT", "/api/admin/bands/"+itoa(w2), map[string]any{"badges": []map[string]string{{"key": "officieel"}}}, nil), 404)
	want(t, adm.do("PUT", "/api/admin/bands/"+itoa(w2), map[string]any{"badges": []map[string]string{{"key": "officieel"}, {"label": "Huisband", "icon": "music-nope"}}}, nil), 400)
	want(t, adm.do("PUT", "/api/admin/bands/"+itoa(w2), map[string]any{"badges": []map[string]string{{"key": "officieel"}, {"label": "Huisband", "icon": "note"}}}, nil), 204)
	want(t, adm.do("PUT", "/api/admin/bands/"+itoa(w3), map[string]any{"badges": []map[string]string{{"key": "beheer"}}}, nil), 204)
	var dir []store.Profile
	want(t, a.do("GET", "/api/directory", nil, &dir), 200)
	byName := map[string]store.Profile{}
	for _, p := range dir {
		byName[p.Name] = p
	}
	kr := byName["Kraaien"]
	if len(kr.Badges) != 2 || kr.Badges[0].Key != "officieel" || kr.Badges[1].Label != "Huisband" || kr.Badges[1].Icon != "note" {
		t.Fatalf("directory badges = %+v", kr.Badges)
	}
	bh, ok := byName["Beheerband"]
	if !ok || !bh.Contact || bh.Listed {
		t.Fatalf("admin band in the directory = %+v (%v)", bh, ok)
	}
	var card store.Profile
	want(t, a.do("GET", "/api/directory/"+itoa(w2), nil, &card), 200)
	if len(card.Badges) != 2 {
		t.Fatalf("card = %+v", card)
	}
	want(t, a.do("GET", "/api/directory/"+itoa(w3), nil, &card), 200)
	want(t, a.do("POST", "/api/connections", map[string]any{"band": w3, "note": "Vraag"}, nil), 201) // Contact met beheer
	// A band cannot give itself one through its profile.
	want(t, k.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "badges": []map[string]string{{"key": "beheer"}}}, nil), 200)
	if bs := st.BadgesOf(ctx, w2)[w2]; len(bs) != 2 {
		t.Fatalf("profile set badges: %+v", bs)
	}
}

// A fresh server: the first lid of the CLI's setup link is offered admin
// once; a later setup link is not.
func TestAdminOffer(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	tok, _ := st.CreateSetup(ctx, ws, time.Hour)
	st.MarkAdminSetup(ctx, tok)
	a := newClient(t, ts.URL)
	want(t, a.do("POST", "/api/join", map[string]any{"token": tok, "name": "Anna", "age16": true}, nil), 200)
	b := joined(t, ts, st, ws, "Bas")
	var me map[string]any
	want(t, b.do("GET", "/api/me", nil, &me), 200)
	if me["admin_offer"] != nil {
		t.Fatal("Bas offered admin")
	}
	want(t, b.do("POST", "/api/account/admin-offer", map[string]bool{"accept": true}, nil), 404)
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	if me["admin_offer"] != true {
		t.Fatalf("Anna: %v", me)
	}
	// The offer lives in Ik → Account, not on Vandaag: it is the operator's once-only act, not band life (S49).
	if _, raw := startOf(t, a, ""); strings.Contains(raw, "admin_offer") || strings.Contains(raw, "Beheerder worden") {
		t.Fatalf("Vandaag offers admin: %s", raw)
	}
	want(t, a.do("POST", "/api/account/admin-offer", map[string]bool{"accept": true}, nil), 200)
	if !st.IsAdmin(ctx, accountOf(t, a)) {
		t.Fatal("Anna not admin")
	}
	want(t, a.do("POST", "/api/account/admin-offer", map[string]bool{"accept": true}, nil), 404) // once
}

// Plans and media (photos and videos): the plan's media MB replaces the
// server's -media-band-quota for that band, and the plan's storage limit
// counts recordings and media together.
func TestPlanStorageCoversMedia(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0) // no server-wide media quota
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	const night = "n2026-12-12__0"
	up := upload(t, a, night, "p1", photoJPEG(t, 200, 150, 1), nil)
	a.do("POST", "/api/media/share", map[string]any{"ids": []int64{up.ID}}, nil)
	media, _ := st.BandMediaBytes(ctx, ws)
	if media == 0 || st.BandStorage(ctx, ws) != media {
		t.Fatalf("storage %d, media %d", st.BandStorage(ctx, ws), media)
	}
	if l, _ := list(a, night); l.Quota == nil || l.Quota.Max != 0 {
		t.Fatalf("no plan media limit: %+v", l.Quota)
	}
	// The plan's media MB is the band's media quota.
	st.SavePlan(ctx, store.CLI, store.Plan{Key: "foto", Label: "Foto", MediaMB: 1, MayInvite: true})
	st.SetBandPlan(ctx, store.CLI, ws, "foto")
	if l, _ := list(a, night); l.Quota == nil || l.Quota.Max != 1<<20 {
		t.Fatalf("plan media limit: %+v", l.Quota)
	}
	var e map[string]any
	want(t, a.do("POST", "/api/media", map[string]any{"night": night, "size": 1 << 20, "client_key": "big"}, &e), 507)
	// The plan's storage counts recordings and media together.
	st.SavePlan(ctx, store.CLI, store.Plan{Key: "foto", Label: "Foto", StorageMB: 1, MayInvite: true})
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "part": "avond", "size": (1 << 20) - media - 1000, "type": "audio/mpeg"}, nil), 201)
	e = nil
	want(t, a.do("POST", "/api/media", map[string]any{"night": night, "size": 5000, "client_key": "over"}, &e), 507)
	if e["plan"] != true || e["max"] != float64(1<<20) {
		t.Fatalf("plan storage: %v", e)
	}
	want(t, a.do("POST", "/api/media", map[string]any{"night": night, "size": 500, "client_key": "fits"}, nil), 201)
	e = nil
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Meer", "day": "2026-12-12", "part": "avond", "size": 5000, "type": "audio/mpeg"}, &e), 507)
}

func TestMusicianRequestFlow(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	st.SetNumber(ctx, store.CLI, "pow_bits", 8)
	ws, _ := st.CreateWorkspace(ctx, "Beheer")
	adm := joined(t, ts, st, ws, "Admin")
	makeAdmin(t, st, adm)
	pub := newClient(t, ts.URL)
	const path = "/api/band-requests"
	request := func(note string, status int) string {
		f := getForm(t, pub)
		skip(5 * time.Second)
		body := map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Robin", "musician": true, "instruments": []string{"gitaar", "zang"}, "region": "utrecht", "known": "Iris", "note": note, "age16": true}
		var reply map[string]any
		want(t, pub.do("POST", path, body, &reply), status)
		code, _ := reply["code"].(string)
		return code
	}
	request("Te kort", 400)
	code := request("Ik zoek een groep in de buurt om samen muziek te maken.", 201)
	var q []store.QueuedRequest
	want(t, adm.do("GET", "/api/admin/requests", nil, &q), 200)
	if len(q) != 1 || q[0].Known != "Iris" || q[0].Region != "utrecht" || len(q[0].Instruments) != 2 || q[0].Band != "" {
		t.Fatal(q)
	}
	counts, err := st.AdminCounts(ctx)
	if err != nil || counts.Musicians != 1 || counts.Requests != 1 {
		t.Fatal(counts, err)
	}
	var status map[string]any
	want(t, pub.do("POST", path+"/status", map[string]string{"code": code}, &status), 200)
	if status["known"] != nil || status["start"] != nil || status["note"] != nil {
		t.Fatal(status)
	}
	want(t, adm.do("POST", "/api/admin/requests/"+itoa(q[0].ID), map[string]any{"approve": true, "note": "Welkom"}, nil), 204)
	want(t, pub.do("POST", path+"/status", map[string]string{"code": code}, &status), 200)
	if status["note"] != "Welkom" || status["region"] != "utrecht" {
		t.Fatal(status)
	}
	body := map[string]any{"code": status["start"], "name": "Rob", "instruments": []string{"zang"}, "region": "utrecht"}
	want(t, pub.do("POST", path+"/start", body, nil), 404)
	body["musician"] = true
	want(t, adm.do("POST", path+"/start", body, nil), 409)
	var me struct{ Tier string }
	want(t, pub.do("POST", path+"/start", body, &me), 200)
	if me.Tier != "geen" {
		t.Fatal(me)
	}
	var n int
	err = st.DB.QueryRow(`SELECT count(*) FROM accounts a JOIN musician_cards c ON c.account_id=a.id JOIN band_requests r ON a.invited_by=r.decided_by
 WHERE c.name='Rob' AND c.shown=0 AND c.region='utrecht' AND c.instruments_json='["zang"]' AND a.probation_off IS NULL AND r.state='used' AND NOT EXISTS (SELECT 1 FROM members WHERE account_id=a.id)`).Scan(&n)
	if err != nil || n != 1 {
		t.Fatal(n, err)
	}
	want(t, newClient(t, ts.URL).do("POST", path+"/start", body, nil), 404)
}
