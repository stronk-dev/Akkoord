package server

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A band of one, and a duo (E95). Band aanvragen offers Solo/duo; the
// choice travels with the request to the admin and to the band it starts,
// and stays changeable in Band → Instellingen. Every count rule follows the
// number of lids, not the kind.
func TestSoloDuoRequestKind(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	adm := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, adm)

	pub := newClient(t, ts.URL)
	send := func(kind string) (int, map[string]any) {
		f := getForm(t, pub)
		skip(5 * time.Second)
		body := map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Lotte", "band": "Lotte Zingt", "note": "Ik speel alleen, soms met een gitarist.", "age16": true, "kind": kind}
		var out map[string]any
		return pub.do("POST", "/api/band-requests", body, &out), out
	}
	if code, out := send("trio"); code != 400 {
		t.Fatalf("unknown kind = %d %v", code, out)
	}
	code, out := send("solo")
	if code != 201 {
		t.Fatalf("solo request = %d %v", code, out)
	}
	status := out["code"].(string)
	var q []store.QueuedRequest
	want(t, adm.do("GET", "/api/admin/requests", nil, &q), 200)
	if len(q) != 1 || q[0].Kind != "solo" {
		t.Fatalf("the admin sees the kind: %+v", q)
	}
	want(t, adm.do("POST", "/api/admin/requests/"+itoa(q[0].ID), map[string]any{"approve": true}, nil), 204)
	var stt store.RequestStatus
	want(t, pub.do("POST", "/api/band-requests/status", map[string]string{"code": status}, &stt), 200)
	if stt.Kind != "solo" {
		t.Fatalf("status kind = %+v", stt)
	}
	var me struct {
		Tier      string
		BandKind  string `json:"band_kind"`
		BandLids  int    `json:"band_lids"`
		Workspace store.Workspace
	}
	want(t, pub.do("POST", "/api/band-requests/start", map[string]string{"code": stt.Start}, nil), 200)
	want(t, pub.do("GET", "/api/me", nil, &me), 200)
	if me.Tier != "lid" || me.BandKind != "solo" || me.BandLids != 1 {
		t.Fatalf("started solo: %+v", me)
	}
	var b store.Band
	want(t, pub.do("GET", "/api/band", nil, &b), 200)
	if b.Kind != "solo" || b.Lids != 1 {
		t.Fatalf("band = %+v", b)
	}
	want(t, pub.do("PATCH", "/api/band", map[string]string{"kind": "kwartet"}, nil), 400)
	want(t, pub.do("PATCH", "/api/band", map[string]string{"kind": "band"}, &b), 200)
	if b.Kind != "band" {
		t.Fatalf("kind back to band = %+v", b)
	}
	// An old client without the field asks for a band.
	code, _ = send("")
	if code != 201 {
		t.Fatalf("request without kind = %d", code)
	}
	want(t, adm.do("GET", "/api/admin/requests", nil, &q), 200)
	if q[0].Kind != "band" {
		t.Fatalf("default kind = %+v", q[0])
	}
}

// Starting a band directly (route direct) also takes the kind.
func TestDirectBandKind(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	var r struct{ Slug string }
	want(t, a.do("POST", "/api/bands", map[string]string{"name": "Anna en Bas", "kind": "solo"}, &r), 201)
	var kind string
	st.DB.QueryRow(`SELECT kind FROM workspaces WHERE slug = ?`, r.Slug).Scan(&kind)
	if kind != "solo" {
		t.Fatalf("direct start kind = %q", kind)
	}
	if code := a.do("POST", "/api/bands", map[string]string{"name": "Ander", "kind": "nonet"}, nil); code != 400 {
		t.Fatalf("unknown kind on direct start = %d", code)
	}
}

// Kom je? (askOpen, the one rule) steps aside for a band's only lid: she is
// the band. A hired invaller in the gig's line-up is still asked; once a second lid joins (a
// duo), both lids are asked again.
func TestSoleLidNotAsked(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Lotte Zingt")
	a := joined(t, ts, st, ws, "Lotte")
	open := func(c *client) int {
		var u struct{ Count int }
		want(t, c.do("GET", "/api/planner/open?today=2026-12-19", nil, &u), 200)
		return u.Count
	}
	var gig store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-27", "part": "avond", "kind": "optreden"}, &gig), 201)
	if n := open(a); n != 0 {
		t.Fatalf("a solo is asked about her own gig: %d", n)
	}
	f, err := st.Begin(ctx, ws, meID(a), 0, "2026-12-19")
	if err != nil || f.Ask != nil {
		t.Fatalf("Begin hier asks the solo: %+v %v", f.Ask, err)
	}
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	// An invaller is asked only for the dates she is booked for (G26 Q4).
	if n := open(v); n != 0 {
		t.Fatalf("an invaller outside the gig's line-up is asked: %d", n)
	}
	want(t, a.do("PUT", fmt.Sprintf("/api/planner/events/%d/lineup", gig.ID), map[string]any{"slots": []map[string]any{{"role": "zang", "member": meID(a)}, {"role": "piano", "member": meID(v)}}}, nil), 200)
	if n := open(v); n != 1 {
		t.Fatalf("the hired invaller is asked: %d", n)
	}
	if n := open(a); n != 0 {
		t.Fatalf("an invaller does not make the solo a duo: %d", n)
	}
	b := joined(t, ts, st, ws, "Bas")
	if n := open(a); n != 1 {
		t.Fatalf("a duo: the first lid is asked again: %d", n)
	}
	if n := open(b); n != 1 {
		t.Fatalf("a duo: the second lid is asked: %d", n)
	}
}

// The count rules at one and two lids: Bandafspraken and Rusten. One lid
// decides alone; two lids need both. The rest state says how many lids
// there are, so the words can say "alleen" or "allebei".
func TestRulesAtOneAndTwoLids(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Lotte Zingt")
	a := joined(t, ts, st, ws, "Lotte")
	var ag store.Agreements
	want(t, a.do("PUT", "/api/afspraken", map[string]any{"base": 0, "body": "Gage: voor mij."}, &ag), 200)
	if ag.Current == nil || ag.Current.Version != 1 || ag.Lids != 1 {
		t.Fatalf("one lid: her version holds at once = %+v", ag)
	}
	var rs store.RestState
	want(t, a.do("GET", "/api/rust", nil, &rs), 200)
	if rs.Need != 1 || rs.Lids != 1 {
		t.Fatalf("one lid rests alone = %+v", rs)
	}
	b := joined(t, ts, st, ws, "Bas")
	want(t, b.do("PUT", "/api/afspraken", map[string]any{"base": 1, "body": "Gage: half om half."}, &ag), 200)
	if ag.Current.Version != 1 || ag.Draft == nil || ag.Draft.Result != store.ResultOpen || ag.Lids != 2 {
		t.Fatalf("a duo: the proposer alone is not enough = %+v", ag)
	}
	want(t, a.do("POST", "/api/afspraken/"+itoa(ag.Draft.ID)+"/vote", map[string]string{"choice": "ja"}, &ag), 200)
	if ag.Current == nil || ag.Current.Version != 2 {
		t.Fatalf("a duo: both say yes = %+v", ag)
	}
	want(t, a.do("GET", "/api/rust", nil, &rs), 200)
	if rs.Need != 2 || rs.Lids != 2 {
		t.Fatalf("a duo rests when both want it = %+v", rs)
	}
	want(t, a.do("POST", "/api/rust/vote", nil, nil), 200)
	want(t, a.do("GET", "/api/rust", nil, &rs), 200)
	if rs.Resting {
		t.Fatalf("one of a duo cannot rest the act alone = %+v", rs)
	}
}
