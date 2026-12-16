package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// withNow moves the server's clock (the reclaim wait) in tests.
func withNow(f func() time.Time) Option { return func(s *server) { s.st.Now = f } }

func reclaimAlert(t *testing.T, c *client, kind string) *store.Alert {
	t.Helper()
	var as []store.Alert
	want(t, c.do("GET", "/api/account/alerts", nil, &as), 200)
	for i := range as {
		if as[i].Kind == kind {
			return &as[i]
		}
	}
	return nil
}

func TestReclaim(t *testing.T) {
	var skip time.Duration
	ts, st := setupWith(t, withNow(func() time.Time { return time.Now().Add(skip) }))
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Koperkapel")
	s1, s2 := slugOf(t, st, w1), slugOf(t, st, w2)
	a := joined(t, ts, st, w1, "Anna")
	b := joined(t, ts, st, w1, "Bas")
	c := joined(t, ts, st, w1, "Cor")
	tess := joined(t, ts, st, w1, "Tessa") // a lid: needs two other lids
	want(t, joinWith(t, tess, st, w2, "Tessa (gitaar)"), 200)
	p := joined(t, ts, st, w2, "Piet") // a lid in Tessa's other band
	v := joined(t, ts, st, w1, "Vera")
	tid, vid := meIDin(tess, s1), meIDin(v, s1)
	want(t, a.do("PUT", "/api/members/"+itoa(vid)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	// Tessa's old account has a password and other things that must stay.
	want(t, tess.do("PUT", "/api/account/password", map[string]string{"username": "tessa", "password": "tessa haar wachtwoord"}, nil), 200)

	// Only a lid starts or approves; nobody reclaims themselves.
	want(t, v.do("POST", "/api/members/"+itoa(tid)+"/reclaim", nil, nil), 403)
	want(t, a.do("POST", "/api/members/"+itoa(meIDin(a, s1))+"/reclaim", nil, nil), 403)

	start := func(starter, approver *client) string {
		t.Helper()
		var info store.ReclaimInfo
		want(t, starter.do("POST", "/api/members/"+itoa(tid)+"/reclaim", nil, &info), 200)
		if info.State != "approving" || info.Need != 2 || info.Code != "" {
			t.Fatalf("start %+v", info)
		}
		want(t, starter.do("POST", "/api/members/"+itoa(tid)+"/reclaim", nil, nil), 409) // one open reclaim per member
		want(t, starter.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, nil), 409)
		want(t, tess.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, nil), 403) // the member concerned
		want(t, v.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, nil), 403)    // an invaller
		if reclaimAlert(t, approver, "reclaim_ask") == nil {
			t.Fatal("no approval notice")
		}
		want(t, approver.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, &info), 200)
		if info.State != "code" || len(info.Code) != 14 {
			t.Fatalf("approved %+v", info)
		}
		return info.Code
	}
	redeem := func(n *client, code string) (string, store.ReclaimInfo) {
		t.Helper()
		var r struct {
			Ticket  string
			Reclaim store.ReclaimInfo
		}
		want(t, n.do("POST", "/api/reclaim/redeem", map[string]string{"code": code}, &r), 200)
		want(t, newClient(t, ts.URL).do("POST", "/api/reclaim/redeem", map[string]string{"code": code}, nil), 404) // single use
		return r.Ticket, r.Reclaim
	}

	// ---- run 1: Piet (Tessa's other band) stops it ----
	code := start(a, b)
	want(t, tess.do("POST", "/api/reclaim/redeem", map[string]string{"code": code}, nil), 409) // still signed in as the old account
	n1 := newClient(t, ts.URL)
	ticket, info := redeem(n1, code)
	if info.State != "waiting" || info.Due-info.Redeemed != store.ReclaimWait || info.Band != "De Wolven" {
		t.Fatalf("waiting %+v", info)
	}
	old := reclaimAlert(t, tess, "reclaim_target")
	if old == nil || old.Reclaim == nil || !old.Reclaim.CanCancel || old.Reclaim.Band != "De Wolven" {
		t.Fatalf("old account notice %+v", old)
	}
	peer := reclaimAlert(t, p, "reclaim_peer")
	if peer == nil || peer.Reclaim == nil || !peer.Reclaim.CanCancel || peer.Reclaim.MemberName != "Tessa (gitaar)" || peer.Reclaim.Band != "" {
		t.Fatalf("peer notice %+v", peer.Reclaim)
	}
	want(t, v.do("POST", "/api/reclaims/"+itoa(info.ID)+"/cancel", nil, nil), 404) // an invaller of the band may not
	want(t, p.do("POST", "/api/reclaims/"+itoa(info.ID)+"/cancel", nil, nil), 204)
	var stat store.ReclaimInfo
	want(t, n1.do("POST", "/api/reclaim/status", map[string]string{"ticket": ticket}, &stat), 404) // the ticket is void

	// ---- run 2: the old device says "Dit ben ik niet" ----
	code = start(b, c)
	ticket, info = redeem(newClient(t, ts.URL), code)
	want(t, tess.do("POST", "/api/reclaims/"+itoa(info.ID)+"/cancel", nil, nil), 204)
	want(t, tess.do("POST", "/api/reclaims/"+itoa(info.ID)+"/cancel", nil, nil), 409)

	// ---- run 3: nobody stops it; after 72 hours only that member moves ----
	code = start(c, a)
	// Rate limit: three reclaims a week per band.
	want(t, a.do("POST", "/api/members/"+itoa(vid)+"/reclaim", nil, nil), 429)
	n3 := newClient(t, ts.URL)
	ticket, info = redeem(n3, code)
	want(t, n3.do("POST", "/api/reclaim/claim", map[string]string{"ticket": ticket}, nil), 404) // not before the wait
	skip = 71 * time.Hour
	want(t, n3.do("POST", "/api/reclaim/status", map[string]string{"ticket": ticket}, &stat), 200)
	if stat.State != "waiting" {
		t.Fatalf("early %+v", stat)
	}
	skip = 73 * time.Hour
	want(t, n3.do("POST", "/api/reclaim/status", map[string]string{"ticket": ticket}, &stat), 200)
	if stat.State != "done" {
		t.Fatalf("not done %+v", stat)
	}
	var me struct {
		ID    int64
		Name  string
		Bands []store.MyBand
	}
	want(t, n3.do("POST", "/api/reclaim/claim", map[string]string{"ticket": ticket}, &me), 200)
	if me.ID != tid || me.Name != "Tessa" || len(me.Bands) != 1 || me.Bands[0].Slug != s1 || me.Bands[0].Tier != "lid" {
		t.Fatalf("new account %+v", me)
	}
	want(t, newClient(t, ts.URL).do("POST", "/api/reclaim/claim", map[string]string{"ticket": ticket}, nil), 404) // once
	// The old account lost De Wolven and nothing else.
	want(t, tess.do("GET", "/api/b/"+s1+"/me", nil, nil), 404)
	want(t, tess.do("GET", "/api/b/"+s2+"/me", nil, nil), 200)
	var acc store.Account
	want(t, tess.do("GET", "/api/account", nil, &acc), 200)
	if acc.Username != "tessa" {
		t.Fatal("the old account's password went along")
	}
	var oldMe map[string]any
	want(t, newClient(t, ts.URL).do("POST", "/api/login", map[string]string{"username": "tessa", "password": "tessa haar wachtwoord"}, &oldMe), 200)
	if bs := oldMe["bands"].([]any); len(bs) != 1 {
		t.Fatalf("old account bands %v", bs)
	}
	var acc3 store.Account
	want(t, n3.do("GET", "/api/account", nil, &acc3), 200)
	if acc3.Username != "" || acc3.Recovery || !acc3.First {
		t.Fatalf("new account carries credentials: %+v", acc3)
	}
	if reclaimAlert(t, tess, "reclaim_done") == nil || reclaimAlert(t, n3, "reclaim_done") == nil {
		t.Fatal("done notices")
	}

	// The audit trail in Leden: who started, who approved, when, the outcome.
	var list []store.ReclaimInfo
	want(t, a.do("GET", "/api/reclaims", nil, &list), 200)
	if len(list) != 3 {
		t.Fatalf("audit %+v", list)
	}
	how := map[string]string{}
	for _, r := range list {
		how[r.StartedBy] = r.State + "/" + r.EndedHow
		if len(r.Approvals) != 2 || r.Ended == 0 {
			t.Fatalf("audit row %+v", r)
		}
	}
	if how["Anna"] != "cancelled/other_band" || how["Bas"] != "cancelled/old_account" || how["Cor"] != "done/moved" {
		t.Fatalf("outcomes %v", how)
	}
	want(t, v.do("GET", "/api/reclaims", nil, nil), 403) // lids only
}

func TestReclaimSmallBands(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	// One lid and an invaller: the lid's own OK gives the code.
	w1, _ := st.CreateWorkspace(ctx, "Duo")
	a := joined(t, ts, st, w1, "Anna")
	m := joined(t, ts, st, w1, "Mo")
	mid := meID(m)
	want(t, a.do("PUT", "/api/members/"+itoa(mid)+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	var info store.ReclaimInfo
	want(t, a.do("POST", "/api/members/"+itoa(mid)+"/reclaim", nil, &info), 200)
	if info.State != "code" || info.Need != 1 || info.Code == "" {
		t.Fatalf("one-lid band %+v", info)
	}
	// A new code replaces the old one.
	var again store.ReclaimInfo
	want(t, a.do("POST", "/api/reclaims/"+itoa(info.ID)+"/code", nil, &again), 200)
	want(t, newClient(t, ts.URL).do("POST", "/api/reclaim/redeem", map[string]string{"code": info.Code}, nil), 404)
	var r struct{ Ticket string }
	want(t, newClient(t, ts.URL).do("POST", "/api/reclaim/redeem", map[string]string{"code": again.Code}, &r), 200)
	// A lid of the band stops it.
	want(t, a.do("POST", "/api/reclaims/"+itoa(info.ID)+"/cancel", nil, nil), 204)

	// Two lids: reclaiming one of them needs the only other lid.
	w2, _ := st.CreateWorkspace(ctx, "Twee")
	x := joined(t, ts, st, w2, "Xan")
	y := joined(t, ts, st, w2, "Yp")
	want(t, x.do("POST", "/api/members/"+itoa(meID(y))+"/reclaim", nil, &info), 200)
	if info.State != "code" || info.Need != 1 {
		t.Fatalf("two-lid band %+v", info)
	}
	// Three lids: reclaiming a lid needs both others.
	z := joined(t, ts, st, w2, "Zo")
	want(t, z.do("POST", "/api/members/"+itoa(meID(x))+"/reclaim", nil, &info), 200)
	if info.State != "approving" || info.Need != 2 {
		t.Fatalf("three-lid band %+v", info)
	}
	// The second of them approves: the code.
	want(t, y.do("POST", "/api/reclaims/"+itoa(info.ID)+"/approve", nil, &info), 200)
	if info.State != "code" {
		t.Fatalf("approved %+v", info)
	}
}
