package server

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// inviteAs: owner makes an invite for tier, nb joins with it and approver
// lets the join in (the check number). Returns nb's tier afterwards.
func inviteAs(t *testing.T, owner, approver, nb *client, tier, name string) string {
	t.Helper()
	var link struct{ Token, Tier string }
	want(t, owner.do("POST", "/api/invites", map[string]string{"tier": tier}, &link), 200)
	if link.Tier != tier {
		t.Fatalf("invite tier = %q", link.Tier)
	}
	var info store.InviteInfo
	want(t, nb.do("GET", "/api/invites/"+link.Token, nil, &info), 200)
	if info.Tier != tier {
		t.Fatalf("invite lookup tier = %q", info.Tier)
	}
	p, path := requestJoin(t, approver, nb, link.Token, name)
	want(t, approver.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	want(t, nb.do("POST", "/api/claim", p, nil), 200)
	return tierOf(t, nb)
}

func tierOf(t *testing.T, c *client) string {
	t.Helper()
	var me struct{ Tier string }
	if code := c.do("GET", "/api/me", nil, &me); code != 200 {
		return ""
	}
	return me.Tier
}

// fourEyes: lid c switches "Een tweede lid keurt goed" on (immediate).
func fourEyes(t *testing.T, c *client) {
	t.Helper()
	var b store.Band
	want(t, c.do("PATCH", "/api/band", map[string]bool{"second_lid": true}, &b), 200)
	if !b.SecondLid {
		t.Fatalf("second_lid after switching on = %+v", b)
	}
}

func approvals(t *testing.T, c *client) []store.TierRequest {
	t.Helper()
	var v []store.TierRequest
	want(t, c.do("GET", "/api/approvals", nil, &v), 200)
	return v
}

// With "Een tweede lid keurt goed" on: inviting with a tier, the second
// lid's OK, rejecting, changing a tier, the one-lid band and the last lid.
func TestTierInvitesAndApprovals(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	fourEyes(t, a)

	// Aanhang: in at once, whoever lets the join in.
	x := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, x, "aanhang", "Xandra"); got != store.TierAanhang {
		t.Fatalf("aanhang invite = %q", got)
	}
	// Invaller, let in by the inviter: waits for Bas.
	y := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, y, "invaller", "Yuri"); got != store.TierWacht {
		t.Fatalf("invaller let in by the inviter = %q, want wacht", got)
	}
	want(t, y.do("GET", "/api/songs", nil, nil), 403)
	want(t, y.do("GET", "/api/members", nil, nil), 403)
	if v := approvals(t, y); len(v) != 1 || v[0].Tier != "invaller" || !v[0].Joining || v[0].CanDecide {
		t.Fatalf("Yuri's own request = %+v", v)
	}
	va := approvals(t, a)
	if len(va) != 1 || va[0].CanDecide || !va[0].Mine {
		t.Fatalf("Anna (asker) = %+v", va)
	}
	if v := approvals(t, b); len(v) != 1 || !v[0].CanDecide {
		t.Fatalf("Bas = %+v", v)
	}
	if n := notices(t, b, "approval"); len(n) != 1 {
		t.Fatalf("Bas' approval notice = %+v", n)
	}
	if n := notices(t, a, "approval"); len(n) != 0 {
		t.Fatal("the asker gets no notice of their own request")
	}
	path := "/api/approvals/" + itoa(va[0].ID)
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 403) // not the asker
	want(t, x.do("POST", path, map[string]bool{"approve": true}, nil), 403) // aanhang decides nothing
	want(t, b.do("POST", path, map[string]bool{"approve": true}, nil), 204)
	if got := tierOf(t, y); got != store.TierInvaller {
		t.Fatalf("Yuri after Bas' OK = %q", got)
	}
	want(t, y.do("GET", "/api/songs", nil, nil), 200)
	if n := notices(t, b, "approval"); len(n) != 0 {
		t.Fatal("a decided request leaves the bell")
	}

	// Lid, let in by another lid: that lid is the second OK.
	z := newClient(t, ts.URL)
	if got := inviteAs(t, a, b, z, "lid", "Zoë"); got != store.TierLid {
		t.Fatalf("lid let in by another lid = %q", got)
	}
	// Lid let in by the inviter, rejected by Bas: out of the band again.
	w := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, w, "lid", "Wim"); got != store.TierWacht {
		t.Fatalf("Wim = %q", got)
	}
	vb := approvals(t, b)
	want(t, b.do("POST", "/api/approvals/"+itoa(vb[0].ID), map[string]bool{"approve": false}, nil), 204)
	if code := w.do("GET", "/api/me", nil, nil); code == 200 {
		t.Fatal("a rejected joiner stays signed in to the band")
	}

	// Raising a tier waits for another lid; lowering is immediate.
	xid := memberID(t, x)
	var res struct{ Pending bool }
	want(t, a.do("PUT", "/api/members/"+itoa(xid)+"/tier", map[string]string{"tier": "invaller"}, &res), 202)
	if !res.Pending || tierOf(t, x) != store.TierAanhang {
		t.Fatalf("raise = %+v, tier %q", res, tierOf(t, x))
	}
	want(t, a.do("POST", "/api/approvals/"+itoa(approvals(t, a)[0].ID), map[string]bool{"approve": true}, nil), 403)
	want(t, b.do("POST", "/api/approvals/"+itoa(approvals(t, b)[0].ID), map[string]bool{"approve": true}, nil), 204)
	if got := tierOf(t, x); got != store.TierInvaller {
		t.Fatalf("Xandra after approval = %q", got)
	}
	want(t, a.do("PUT", "/api/members/"+itoa(memberID(t, y))+"/tier", map[string]string{"tier": "aanhang"}, nil), 200)
	if got := tierOf(t, y); got != store.TierAanhang {
		t.Fatalf("Yuri lowered = %q", got)
	}
	// The asker withdraws a raise.
	want(t, a.do("PUT", "/api/members/"+itoa(memberID(t, y))+"/tier", map[string]string{"tier": "lid"}, nil), 202)
	want(t, a.do("POST", "/api/approvals/"+itoa(approvals(t, a)[0].ID), map[string]bool{"approve": false}, nil), 204)
	if len(approvals(t, b)) != 0 || tierOf(t, y) != store.TierAanhang {
		t.Fatal("withdrawn raise")
	}
	// Band management is for lids.
	want(t, x.do("POST", "/api/invites", map[string]string{"tier": "aanhang"}, nil), 403)
	want(t, x.do("PUT", "/api/members/"+itoa(xid)+"/tier", map[string]string{"tier": "lid"}, nil), 403)
	want(t, x.do("DELETE", "/api/members/"+itoa(memberID(t, y)), nil, nil), 403)
	want(t, a.do("PUT", "/api/members/"+itoa(xid)+"/tier", map[string]string{"tier": "baas"}, nil), 400)
	var ms []store.Member
	a.do("GET", "/api/members", nil, &ms)
	tiers := map[string]string{}
	for _, m := range ms {
		tiers[m.DisplayName] = m.Tier
	}
	if tiers["Anna"] != "lid" || tiers["Xandra"] != "invaller" || tiers["Yuri"] != "aanhang" || tiers["Zoë"] != "lid" {
		t.Fatalf("member tiers = %v", tiers)
	}

	// A one-lid band: its lid decides alone (nobody else could), and keeps the band.
	ws2, _ := st.CreateWorkspace(ctx, "Solo")
	c := joined(t, ts, st, ws2, "Cor")
	fourEyes(t, c)
	d := newClient(t, ts.URL)
	if got := inviteAs(t, c, c, d, "lid", "Dirk"); got != store.TierLid {
		t.Fatalf("one-lid band invite = %q", got)
	}
	want(t, c.do("PUT", "/api/members/"+itoa(memberID(t, d))+"/tier", map[string]string{"tier": "aanhang"}, nil), 200)
	want(t, c.do("PUT", "/api/members/"+itoa(memberID(t, c))+"/tier", map[string]string{"tier": "invaller"}, nil), 409)
	want(t, c.do("DELETE", "/api/members/"+itoa(memberID(t, c)), nil, nil), 409)
	want(t, c.do("PUT", "/api/members/"+itoa(memberID(t, d))+"/tier", map[string]string{"tier": "lid"}, nil), 200)
}

func secondLidOn(t *testing.T, c *client) bool {
	t.Helper()
	var b store.Band
	want(t, c.do("GET", "/api/band", nil, &b), 200)
	return b.SecondLid
}

// The approval setting (Bandinstellingen → "Nieuwe leden en invallers"): off
// by default (one lid decides: invites admit and raises apply at once); on is
// immediate; off again needs a second lid (notice, Intrekken, Goedkeuren),
// approves what was waiting, and a one-lid band switches alone.
func TestSecondLidSetting(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	if secondLidOn(t, a) {
		t.Fatal("a new band starts with a second lid's OK")
	}
	// One lid decides: an invaller or lid invite let in by the inviter admits at once.
	y := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, y, "invaller", "Yuri"); got != store.TierInvaller {
		t.Fatalf("invaller with one lid deciding = %q", got)
	}
	x := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, x, "aanhang", "Xandra"); got != store.TierAanhang {
		t.Fatalf("aanhang = %q", got)
	}
	// Raising is immediate; the last-lid rule holds as before.
	want(t, a.do("PUT", "/api/members/"+itoa(memberID(t, x))+"/tier", map[string]string{"tier": "lid"}, nil), 200)
	if got := tierOf(t, x); got != store.TierLid {
		t.Fatalf("raise with one lid deciding = %q", got)
	}
	if len(approvals(t, b)) != 0 || len(notices(t, b, "approval")) != 0 {
		t.Fatal("one lid deciding asks nobody")
	}
	want(t, x.do("PUT", "/api/members/"+itoa(memberID(t, x))+"/tier", map[string]string{"tier": "aanhang"}, nil), 200)
	want(t, y.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, nil), 403) // an invaller changes no settings

	// Switching on is immediate; then a raise waits.
	fourEyes(t, a)
	if !secondLidOn(t, b) {
		t.Fatal("the setting is the band's")
	}
	want(t, a.do("PUT", "/api/members/"+itoa(memberID(t, x))+"/tier", map[string]string{"tier": "invaller"}, nil), 202)
	w := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, w, "lid", "Wim"); got != store.TierWacht {
		t.Fatalf("Wim with four eyes = %q", got)
	}

	// Switching off needs a second lid: Anna asks, Bas is told.
	var res struct{ Pending bool }
	want(t, a.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, &res), 202)
	if !res.Pending || !secondLidOn(t, a) {
		t.Fatalf("switch off by one lid = %+v, on %v", res, secondLidOn(t, a))
	}
	var req store.TierRequest
	for _, q := range approvals(t, a) {
		if q.Kind == "one_lid" {
			req = q
		}
	}
	if req.ID == 0 || req.CanDecide || !req.Mine {
		t.Fatalf("Anna's switch-off request = %+v", approvals(t, a))
	}
	if n := notices(t, b, "approval"); len(n) != 3 { // Xandra's raise, Wim's join, the switch-off
		t.Fatalf("Bas' approval notices = %+v", n)
	}
	path := "/api/approvals/" + itoa(req.ID)
	want(t, a.do("POST", path, map[string]bool{"approve": true}, nil), 403) // not the asker
	// Intrekken: the asker withdraws; the setting stays on.
	want(t, a.do("POST", path, map[string]bool{"approve": false}, nil), 204)
	if !secondLidOn(t, a) || len(approvals(t, b)) != 2 {
		t.Fatal("withdrawn switch-off")
	}
	// Asked again; Bas approves: off, and what was waiting is approved.
	want(t, a.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, nil), 202)
	for _, q := range approvals(t, b) {
		if q.Kind == "one_lid" {
			want(t, b.do("POST", "/api/approvals/"+itoa(q.ID), map[string]bool{"approve": true}, nil), 204)
		}
	}
	if secondLidOn(t, a) {
		t.Fatal("Bas' OK switches it off")
	}
	if tierOf(t, x) != store.TierInvaller || tierOf(t, w) != store.TierLid || len(approvals(t, a)) != 0 {
		t.Fatalf("pending on switch-off: Xandra %q, Wim %q, open %+v", tierOf(t, x), tierOf(t, w), approvals(t, a))
	}

	// Two lids asking for it: the second ask is the first one's OK.
	fourEyes(t, a)
	want(t, a.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, nil), 202)
	var band store.Band
	want(t, b.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, &band), 200)
	if band.SecondLid || len(approvals(t, a)) != 0 {
		t.Fatalf("second lid asking = %+v %+v", band, approvals(t, a))
	}
	// Switching on again drops an open switch-off.
	want(t, a.do("PATCH", "/api/band", map[string]bool{"second_lid": true}, nil), 200)
	want(t, a.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, nil), 202)
	fourEyes(t, b)
	if len(approvals(t, a)) != 0 {
		t.Fatal("switching on drops the open switch-off")
	}

	// A one-lid band: on and off alone.
	ws2, _ := st.CreateWorkspace(ctx, "Solo")
	c := joined(t, ts, st, ws2, "Cor")
	fourEyes(t, c)
	want(t, c.do("PATCH", "/api/band", map[string]bool{"second_lid": false}, &band), 200)
	if band.SecondLid {
		t.Fatal("a one-lid band switches off alone")
	}
}

// An invaller: lyrics, setlists, planner and practice; never the "Alleen leden" talk.
func TestTierInvaller(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera") // one lid: in at once
	var intern store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Bestuur", "audience": "internal"}, &intern), 201)
	song, _ := mkSong(t, a, "Title: Lied\n\n[Couplet]\nla la\n")
	var drop store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "drop", "title": "Eruit?", "song": song}, &drop), 201)
	var cs []store.Conv
	want(t, v.do("GET", "/api/convs?kind=channel", nil, &cs), 200)
	names := []string{}
	for _, c := range cs {
		names = append(names, c.Title)
	}
	if !slices.Contains(names, "Algemeen") || !slices.Contains(names, "Aanhang") || slices.Contains(names, "Bestuur") {
		t.Fatalf("invaller channels = %v", names)
	}
	want(t, v.do("GET", "/api/convs/"+itoa(intern.ID), nil, nil), 404)
	want(t, v.do("GET", "/api/convs/"+itoa(drop.ID), nil, nil), 404)
	want(t, v.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Stiekem", "audience": "internal"}, nil), 403)
	want(t, v.do("POST", "/api/convs", map[string]any{"kind": "add", "title": "Nieuw lied"}, nil), 403)
	want(t, v.do("GET", "/api/songs/"+itoa(song), nil, nil), 200)
	want(t, v.do("GET", "/api/practice", nil, nil), 200)
	// Archiving a session is a lid's call: an invaller is refused before the handler runs.
	want(t, v.do("PUT", "/api/recordings/archive", map[string]any{"night": "n2026-12-12_avond_0", "archived": true}, nil), 403)
	want(t, v.do("GET", "/api/planner?from=2026-01-01&to=2026-01-31", nil, nil), 200)
	want(t, v.do("PATCH", "/api/band", map[string]string{"name": "Overgenomen"}, nil), 403)
}

// The invaller's gig sheet (U49): an invaller reads the gig, answers and
// opens the session. Editing, moving (Schrappen, Terug naar optie) and
// deleting someone else's event, Zichtbaarheid and Invaller zoeken are a
// lid's, so the hidden buttons are refused here too; an event the invaller
// planned is theirs to edit, move and delete.
func TestTierInvallerGigSheet(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`) // both may ask, trust-wise
	aged(t, st, ws)
	gig := mkEvent(t, a, "2099-06-20", "avond", "optreden")
	ev := "/api/planner/events/" + itoa(gig.ID)

	var p store.Planner
	want(t, v.do("GET", "/api/planner?from=2099-06-01&to=2099-06-30", nil, &p), 200)
	if len(p.Events) != 1 || p.Events[0].ID != gig.ID {
		t.Fatalf("invaller's planner = %+v", p.Events)
	}
	want(t, v.do("PUT", "/api/planner/availability", map[string]any{"day": "2099-06-20", "part": "avond", "answer": "kan"}, nil), 204)
	want(t, v.do("PUT", ev, map[string]any{"day": "2099-06-20", "part": "avond", "kind": "optreden", "place": "Elders", "rev": gig.Rev}, nil), 403)
	want(t, v.do("PUT", ev+"/state", map[string]any{"state": "geschrapt", "rev": gig.Rev}, nil), 403)
	want(t, v.do("PUT", ev+"/state", map[string]any{"state": "optie", "rev": gig.Rev}, nil), 403)
	want(t, v.do("DELETE", ev, nil, nil), 403)
	want(t, v.do("PUT", "/api/scene/events/"+itoa(gig.ID), map[string]any{"visibility": "aanhang", "rev": gig.Rev}, nil), 403)
	var inval struct {
		Can struct{ OK bool } `json:"can"`
	}
	want(t, v.do("GET", ev+"/invaller", nil, &inval), 200)
	if inval.Can.OK {
		t.Fatal("an invaller may ask for an invaller")
	}
	want(t, v.do("POST", ev+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 403)

	// Her own proposal: she edits, moves and deletes it; it starts as the
	// band's (no visibility of its own) and she cannot share it either.
	var own store.Event
	want(t, v.do("POST", "/api/planner/events", map[string]any{"day": "2099-06-11", "part": "avond", "kind": "repetitie", "state": "voorstel"}, &own), 201)
	if own.Creator == 0 {
		t.Fatalf("no creator on %+v", own)
	}
	oe := "/api/planner/events/" + itoa(own.ID)
	want(t, v.do("PUT", oe, map[string]any{"day": "2099-06-11", "part": "avond", "kind": "repetitie", "place": "Oefenhok", "rev": own.Rev}, &own), 200)
	want(t, v.do("PUT", oe+"/state", map[string]any{"state": "optie", "rev": own.Rev}, &own), 200)
	var sc struct{ Event struct{ Visibility string } }
	want(t, a.do("GET", "/api/scene/events/"+itoa(own.ID), nil, &sc), 200)
	if sc.Event.Visibility != "band" {
		t.Fatalf("new event visibility = %q", sc.Event.Visibility)
	}
	want(t, v.do("PUT", "/api/scene/events/"+itoa(own.ID), map[string]any{"visibility": "aanhang", "rev": own.Rev}, nil), 403)
	want(t, v.do("DELETE", oe+"?rev="+itoa(own.Rev), nil, nil), 204)

	// The lid still does all of it.
	want(t, a.do("GET", ev+"/invaller", nil, &inval), 200)
	if !inval.Can.OK {
		t.Fatal("the lid may not ask for an invaller")
	}
	var cur store.Event
	want(t, a.do("PUT", ev+"/state", map[string]any{"state": "optie", "rev": gig.Rev}, &cur), 200)
	want(t, a.do("DELETE", ev+"?rev="+itoa(cur.Rev), nil, nil), 204)
}

// Aanhang in the planner: gigs only, with setlist titles, no notes; the grid
// (for everyone) holds only lid and invaller.
func TestTierPlanner(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Groupie")
	song, _ := mkSong(t, a, "Title: Nachtbus\n\n[Couplet]\nde laatste bus rijdt door de regen\n")
	var sl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Zomer", "items": []any{map[string]any{"song": song, "note": "capo 2"}}}, &sl)
	var gig store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": "2026-06-20", "part": "avond", "kind": "optreden", "place": "Paradiso", "note": "gage 300", "setlist": sl.ID}, &gig), 201)
	mkEvent(t, a, "2026-06-18", "avond", "repetitie")
	a.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-06-18", "part": "avond", "answer": "kan"}, nil)

	var p store.Planner
	want(t, g.do("GET", "/api/planner?from=2026-06-01&to=2026-06-30", nil, &p), 200)
	if len(p.Events) != 1 || p.Events[0].Kind != "optreden" || p.Events[0].Note != "" || p.Events[0].Place != "Paradiso" {
		t.Fatalf("aanhang events = %+v", p.Events)
	}
	if !slices.Equal(p.Events[0].SetlistTitles, []string{"Nachtbus"}) || p.Events[0].SetlistName != "Zomer" {
		t.Fatalf("setlist titles = %+v", p.Events[0])
	}
	if len(p.Members) != 0 || len(p.Availability) != 0 {
		t.Fatalf("aanhang sees the grid: %+v %+v", p.Members, p.Availability)
	}
	var pa store.Planner
	a.do("GET", "/api/planner?from=2026-06-01&to=2026-06-30", nil, &pa)
	if len(pa.Members) != 1 || pa.Members[0].Name != "Anna" || len(pa.Events) != 2 {
		t.Fatalf("lid's planner: members %+v, events %d", pa.Members, len(pa.Events))
	}
	want(t, g.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-06-18", "part": "avond", "answer": "kan"}, nil), 403)
	want(t, g.do("GET", "/api/setlists/"+itoa(sl.ID), nil, nil), 403)
	var ag []store.MyEvent
	want(t, g.do("GET", "/api/me/agenda?from=2026-06-01&to=2026-06-30", nil, &ag), 200)
	if len(ag) != 1 || ag[0].Kind != "optreden" {
		t.Fatalf("aanhang's own agenda = %+v", ag)
	}
}

// Takes for aanhang: none until the uploader or a lid marks one "Voor aanhang".
func TestTierRecordings(t *testing.T) {
	f := newTakeFixture(t)
	f.publish(t)
	var takes []store.Recording
	f.b.do("GET", "/api/recordings", nil, &takes)
	var take store.Recording
	for _, r := range takes {
		if r.Take {
			take = r
		}
	}
	if take.ID == 0 {
		t.Fatal("no take published")
	}
	g := newClient(t, f.ts.URL)
	inviteAs(t, f.a, f.b, g, "aanhang", "Groupie")
	v := newClient(t, f.ts.URL)
	inviteAs(t, f.a, f.b, v, "invaller", "Vera")
	tp := "/api/recordings/" + itoa(take.ID)
	var list []store.Recording
	want(t, g.do("GET", "/api/recordings", nil, &list), 200)
	if len(list) != 0 {
		t.Fatalf("aanhang sees %d recordings before any is marked", len(list))
	}
	want(t, g.do("GET", tp, nil, nil), 404)
	want(t, v.do("PUT", tp+"/aanhang", map[string]bool{"on": true}, nil), 403)       // not the uploader, not a lid
	want(t, f.a.do("PUT", f.path+"/aanhang", map[string]bool{"on": true}, nil), 400) // a source, not a take
	want(t, f.b.do("PUT", tp+"/aanhang", map[string]bool{"on": true}, nil), 200)     // a lid
	want(t, g.do("GET", "/api/recordings", nil, &list), 200)
	if len(list) != 1 || list[0].ID != take.ID {
		t.Fatalf("aanhang list = %+v", list)
	}
	want(t, g.do("GET", tp, nil, nil), 200)
	if code, _, _ := g.raw("GET", tp+"/audio", nil, nil); code != 200 && code != 206 {
		t.Fatalf("aanhang audio = %d", code)
	}
	want(t, g.do("GET", f.path, nil, nil), 404) // never the source
	want(t, g.do("GET", tp+"/comments", nil, nil), 403)
	d, _ := lib(t, g, "")
	if !slices.Equal(ids(d), []int64{take.ID}) {
		t.Fatalf("aanhang library = %v", ids(d))
	}
	want(t, f.a.do("PUT", tp+"/aanhang", map[string]bool{"on": false}, nil), 200) // the uploader
	want(t, g.do("GET", tp, nil, nil), 404)
}

// lyric is the text of a seeded song that must never reach aanhang.
var secretWords = []string{"vlinderkoorts", "maanlichtdans", "zilverspoor"}

func leaks(b []byte) string {
	low := bytes.ToLower(b)
	for _, w := range secretWords {
		if bytes.Contains(low, []byte(w)) {
			return w
		}
	}
	return ""
}

var routeRe = regexp.MustCompile(`mux\.Handle(?:Func)?\("([A-Z]+) (/api/[^"]+)",(.*)`)

// apiRoutes reads every API route this package registers: method, pattern,
// and "auth" for member routes ("" for the public ones: invites, shares).
func apiRoutes(t *testing.T) [][3]string {
	t.Helper()
	files, _ := os.ReadDir(".")
	var out [][3]string
	for _, f := range files {
		if !strings.HasSuffix(f.Name(), ".go") || strings.HasSuffix(f.Name(), "_test.go") {
			continue
		}
		b, err := os.ReadFile(f.Name())
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range routeRe.FindAllStringSubmatch(string(b), -1) {
			auth := ""
			if strings.Contains(m[3], "s.auth(") {
				auth = "auth"
			}
			out = append(out, [3]string{m[1], m[2], auth})
		}
	}
	if len(out) < 150 {
		t.Fatalf("found only %d routes", len(out))
	}
	return out
}

var placeholder = regexp.MustCompile(`\{[a-z]+(\.\.\.)?\}`)

// Hard rule 1: an aanhang member walks every API route (every id of the
// small seeded band) and never receives lyric text. Routes outside the
// aanhang list answer 403.
func TestAanhangNeverGetsLyrics(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	lyric := "Title: Nachtvlucht\nArtist: De Wolven\n\n[Couplet]\nC         G\nvlinderkoorts in de stille straat\nAm        F\nmaanlichtdans tot de ochtend gaat\n\n[Refrein]\nzilverspoor\n"
	song, rev := mkSong(t, a, lyric)
	a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": lyric + "\nzilverspoor nog eens\n", "base_rev": rev}, nil)
	var sl struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Zomer", "items": []any{map[string]any{"song": song, "note": "vlinderkoorts intro"}}}, &sl)
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-06-20", "part": "avond", "kind": "optreden", "place": "Paradiso", "note": "maanlichtdans als toegift", "setlist": sl.ID}, nil)
	a.do("POST", "/api/planner/events", map[string]any{"day": "2026-06-18", "part": "avond", "kind": "repetitie", "note": "zilverspoor oefenen"}, nil)
	alg := channel(t, a, "Algemeen")
	post(t, a, alg.ID, map[string]any{"text": "de tekst: vlinderkoorts in de stille straat"})
	post(t, a, alg.ID, map[string]any{"card": map[string]any{"kind": "song", "id": song}})
	a.do("POST", "/api/convs", map[string]any{"title": "Refrein", "song": song, "section": "Refrein", "text": "maanlichtdans te hoog"}, nil)
	a.do("POST", "/api/sheets", map[string]any{"name": "zilverspoor grepen", "grips": []any{grip("C")}}, nil)
	a.do("POST", "/api/songs/"+itoa(song)+"/share", map[string]any{"scat": true}, nil)
	f.publish(t)

	// The seed is there for the band (the walk below could find it).
	for _, p := range []string{"/api/songs/" + itoa(song), "/api/convs/" + itoa(alg.ID) + "/messages", "/api/search?q=vlinder", "/api/setlists/" + itoa(sl.ID), "/api/planner?from=2026-06-01&to=2026-06-30"} {
		if _, got, _ := a.raw("GET", p, nil, nil); leaks(got) == "" {
			t.Fatalf("seed missing for the lid at %s: %.200s", p, got)
		}
	}
	g := newClient(t, f.ts.URL)
	inviteAs(t, a, b, g, "aanhang", "Groupie")
	gid := memberID(t, g)
	// A private conversation with Groupie, a song card in it, and a marked take.
	var priv store.Conv
	want(t, a.do("POST", "/api/convs", map[string]any{"kind": "channel", "title": "Gastenlijst", "people": []int64{gid}}, &priv), 201)
	post(t, a, priv.ID, map[string]any{"card": map[string]any{"kind": "song", "id": song}})
	if code, _ := post(t, a, priv.ID, map[string]any{"text": "zie je zaterdag"}); code != 201 {
		t.Fatalf("post = %d", code)
	}
	var recs []store.Recording
	a.do("GET", "/api/recordings", nil, &recs)
	for _, r := range recs {
		if r.Take {
			want(t, a.do("PUT", "/api/recordings/"+itoa(r.ID)+"/aanhang", map[string]bool{"on": true}, nil), 200)
		}
	}

	// Live: what Groupie's stream hears while the band works on the song.
	ch, stop := stream(t, g, "groupie")
	defer stop()
	next(t, ch, "presence")
	var cur struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(song), nil, &cur)
	a.do("PUT", "/api/songs/"+itoa(song), map[string]any{"body": lyric + "\nvlinderkoorts slot\n", "base_rev": cur.Rev}, nil)
	a.do("POST", "/api/live", map[string]any{"data": map[string]any{"follow": "vlinderkoorts in de stille straat"}}, nil)

	skip := map[string]bool{"POST /api/logout": true, "DELETE /api/devices/{ref}": true, "POST /api/account/activate": true,
		"POST /api/account/link": true, "GET /api/live": true, "POST /api/bands": true, "POST /api/band/leave": true}
	n := 0
	for _, rt := range apiRoutes(t) {
		method, pattern := rt[0], rt[1]
		if skip[method+" "+pattern] {
			continue
		}
		vals := []string{"1", "2", "3", "4", "5", "6", "7", "8", "x"}
		if !placeholder.MatchString(pattern) {
			vals = []string{""}
		}
		for _, v := range vals {
			path := placeholder.ReplaceAllString(pattern, v)
			if strings.HasPrefix(path, "/api/planner") || strings.HasPrefix(path, "/api/me/agenda") {
				path += "?from=2026-01-01&to=2026-12-31"
			}
			if path == "/api/search" {
				path += "?q=vlinder" // part of a lyric word: the answer echoes q
			}
			var body []byte
			if method != "GET" && method != "DELETE" {
				body = []byte("{}")
			}
			code, got, _ := g.raw(method, path, body, map[string]string{"Content-Type": "application/json"})
			n++
			if w := leaks(got); w != "" {
				t.Errorf("%s %s (%d) leaks %q: %.200s", method, path, code, w, got)
			}
			req, _ := http.NewRequest(method, path, nil)
			if rt[2] == "auth" && !tierAllows(store.TierAanhang, req) && !gateHas(homeGate, req) && code != 403 { // home: the person's (home_test.go)
				t.Errorf("%s %s = %d, want 403 for aanhang", method, path, code)
			}
		}
	}
	// Search by the lyric, and the conversations Groupie may open.
	code, got, _ := g.raw("GET", "/api/search?q=maanlicht", nil, nil)
	if code != 200 || leaks(got) != "" || bytes.Contains(got, []byte(`"song"`)) {
		t.Errorf("search = %d %s", code, got)
	}
	_, got, _ = g.raw("GET", "/api/convs/"+itoa(priv.ID)+"/messages", nil, nil)
	if !bytes.Contains(got, []byte("zie je zaterdag")) || !bytes.Contains(got, []byte(`"gone":true`)) {
		t.Errorf("private conversation: the message shows, the song card is gone: %s", got)
	}
	_, got, _ = g.raw("GET", "/api/planner?from=2026-06-01&to=2026-06-30", nil, nil)
	if !bytes.Contains(got, []byte("Nachtvlucht")) || bytes.Contains(got, []byte("repetitie")) {
		t.Errorf("planner: the gig with its setlist title, no rehearsal: %s", got)
	}
	// Nothing lyrical on the live stream either.
	end := time.After(800 * time.Millisecond)
	for done := false; !done; {
		select {
		case ev, ok := <-ch:
			if !ok {
				done = true
				break
			}
			if ev.Type == "relay" || ev.Topic == "songs" {
				t.Errorf("aanhang hears %s %s", ev.Type, ev.Topic)
			}
			if w := leaks(ev.Data); w != "" {
				t.Errorf("live event leaks %q", w)
			}
		case <-end:
			done = true
		}
	}
	t.Logf("%d requests walked", n)
	_ = io.EOF
}

// Aanhang get confirmed gigs only: an optie or voorstel gig never reaches
// them through the planner, its changes and badge, Ik → Agenda or search.
func TestTierConfirmedGigsOnly(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	g := newClient(t, ts.URL)
	inviteAs(t, a, a, g, "aanhang", "Groupie")
	for _, e := range []map[string]any{
		{"day": "2026-06-20", "part": "avond", "kind": "optreden", "place": "Paradiso Zaal", "state": "bevestigd"},
		{"day": "2026-06-21", "part": "avond", "kind": "optreden", "place": "Optie Zaal", "state": "optie"},
		{"day": "2026-06-22", "part": "avond", "kind": "optreden", "place": "Voorstel Zaal", "state": "voorstel"},
	} {
		want(t, a.do("POST", "/api/planner/events", e, nil), 201)
	}
	var p store.Planner
	want(t, g.do("GET", "/api/planner?from=2026-06-01&to=2026-06-30", nil, &p), 200)
	if len(p.Events) != 1 || p.Events[0].Place != "Paradiso Zaal" {
		t.Fatalf("aanhang planner events = %+v", p.Events)
	}
	for _, c := range p.Changes {
		if c.Day != "2026-06-20" {
			t.Fatalf("aanhang sees a change of an optie or voorstel: %+v", p.Changes)
		}
	}
	var un struct{ Count int }
	want(t, g.do("GET", "/api/planner/unseen", nil, &un), 200)
	if un.Count != 1 {
		t.Fatalf("aanhang unseen = %d, want 1 (the confirmed gig)", un.Count)
	}
	var ag []store.MyEvent
	want(t, g.do("GET", "/api/me/agenda?from=2026-06-01&to=2026-06-30", nil, &ag), 200)
	if len(ag) != 1 || ag[0].Place != "Paradiso Zaal" {
		t.Fatalf("aanhang's own agenda = %+v", ag)
	}
	_, raw, _ := g.raw("GET", "/api/search?q=zaal", nil, nil)
	if !strings.Contains(string(raw), "Paradiso") || strings.Contains(string(raw), "Optie Zaal") || strings.Contains(string(raw), "Voorstel Zaal") {
		t.Fatalf("aanhang search = %s", raw)
	}
	// Confirming the optie brings it in.
	a.do("GET", "/api/planner?from=2026-06-01&to=2026-06-30", nil, &p)
	for _, e := range p.Events {
		if e.State == "optie" {
			want(t, a.do("PUT", "/api/planner/events/"+itoa(e.ID)+"/state", map[string]any{"state": "bevestigd", "rev": e.Rev}, nil), 200)
		}
	}
	ag = nil
	g.do("GET", "/api/me/agenda?from=2026-06-01&to=2026-06-30", nil, &ag)
	if len(ag) != 2 {
		t.Fatalf("after confirming: %+v", ag)
	}
}

// An invaller who joined for one gig does not change the band's setup
// (PERSONAS R5): the required roles, the Podiumplan and its public links
// are a lid's. She still reads the plan and fills in her own roles.
func TestTierInvallerKeepsOffTheSetup(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	plot := map[string]any{"body": map[string]any{"items": []map[string]any{{"k": "zang", "x": 50, "y": 50}}}, "rev": 0}
	want(t, a.do("PUT", "/api/stageplot", plot, nil), 200)
	var link struct{ Ref string }
	want(t, a.do("POST", "/api/stageplot/links", nil, &link), 201)

	want(t, v.do("PUT", "/api/planner/required", map[string]any{"roles": []string{"drums"}}, nil), 403)
	want(t, v.do("PUT", "/api/stageplot", map[string]any{"body": plot["body"], "rev": 1}, nil), 403)
	want(t, v.do("POST", "/api/stageplot/links", nil, nil), 403)
	want(t, v.do("DELETE", "/api/stageplot/links/"+link.Ref, nil, nil), 403)
	want(t, v.do("GET", "/api/stageplot", nil, nil), 200)
	want(t, v.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil), 200)
	want(t, a.do("PUT", "/api/planner/required", map[string]any{"roles": []string{"drums"}}, nil), 200)
	want(t, a.do("DELETE", "/api/stageplot/links/"+link.Ref, nil, nil), 204)
}

// The invaller rule as one list (band leader's decision, 20 Dec 2026;
// tierrules.go): every route of a rule an invaller has passes the gate for
// an invaller, every route of a lid-only rule is refused to an invaller and
// open to a lid, no route is in two rules, every route is registered, and
// /api/me tells the client which rules the member has.
func TestTierRulesOneList(t *testing.T) {
	registered := map[string]bool{}
	files, _ := filepath.Glob("*.go")
	re := regexp.MustCompile(`mux\.Handle(?:Func)?\("([A-Z]+ /api/[^"]+)"`)
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		b, _ := os.ReadFile(f)
		for _, m := range re.FindAllStringSubmatch(string(b), -1) {
			registered[m[1]] = true
		}
	}
	param := regexp.MustCompile(`\{[^}]+\}`)
	seen := map[string]string{}
	keys := map[string]bool{}
	for _, rule := range tierRules {
		if keys[rule.Key] || rule.Dutch == "" {
			t.Fatalf("rule %q: duplicate or without a Dutch line", rule.Key)
		}
		keys[rule.Key] = true
		for _, rt := range rule.Routes {
			if other, ok := seen[rt]; ok {
				t.Fatalf("%s is in %s and %s", rt, other, rule.Key)
			}
			seen[rt] = rule.Key
			if !registered[rt] {
				t.Fatalf("rule %s names %q, which is no route", rule.Key, rt)
			}
			method, path, _ := strings.Cut(rt, " ")
			req := httptest.NewRequest(method, param.ReplaceAllString(path, "1"), nil)
			if got := tierAllows(store.TierInvaller, req); got != rule.Invaller {
				t.Errorf("invaller %s (%s): allowed %v, the rule says %v", rt, rule.Key, got, rule.Invaller)
			}
			if !tierAllows(store.TierLid, req) {
				t.Errorf("lid refused %s", rt)
			}
			if tierMay(store.TierInvaller, rule.Key) != rule.Invaller || !tierMay(store.TierLid, rule.Key) || tierMay(store.TierAanhang, rule.Key) {
				t.Errorf("tierMay disagrees with rule %s", rule.Key)
			}
		}
	}
	for _, k := range []string{ruleMuziek, ruleStemmen, ruleGeld, ruleBezetting, ruleOefenruimte, ruleLesbrief, ruleBandnaam, ruleBandagenda, ruleBeheer} {
		if !keys[k] {
			t.Fatalf("no rule %s", k)
		}
	}

	// In the running app: Vera, invaller, books the rehearsal room for
	// Thursday night; the rent and shares stay with the lids; the band name,
	// the band's calendar feed and the rest of band management are refused.
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Een")
	a := joined(t, ts, st, ws, "Anna")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	var me, meLid struct{ May []string }
	want(t, v.do("GET", "/api/me", nil, &me), 200)
	want(t, a.do("GET", "/api/me", nil, &meLid), 200)
	if strings.Join(me.May, ",") != "muziek,stemmen,geld,bezetting,oefenruimte" || strings.Join(meLid.May, ",") != "muziek,stemmen,geld,bezetting,oefenruimte,lesbrief,bandnaam,bandagenda,beheer" {
		t.Fatalf("/api/me may: invaller %v, lid %v", me.May, meLid.May)
	}
	var room store.Room
	want(t, a.do("POST", "/api/rooms", map[string]any{"name": "De Kelder", "rent": 30000}, &room), 201)
	var rooms []store.Room
	want(t, v.do("GET", "/api/rooms", nil, &rooms), 200)
	if len(rooms) != 1 || rooms[0].Rent != 0 || rooms[0].Bands[0].Share != 0 {
		t.Fatalf("invaller's rooms: %+v", rooms)
	}
	thursday := time.Now().AddDate(0, 0, (11-int(time.Now().Weekday()))%7+1).Format(time.DateOnly)
	var bk store.Booking
	want(t, v.do("POST", "/api/rooms/"+itoa(room.ID)+"/bookings", map[string]any{"day": thursday, "start": "19:30", "until": "22:00", "note": "Oefenen voor zaterdag"}, &bk), 201)
	var got store.Room
	want(t, v.do("GET", "/api/rooms/"+itoa(room.ID)+"?from="+thursday+"&to="+thursday, nil, &got), 200)
	if len(got.Bookings) != 1 || got.Bookings[0].Start != "19:30" || got.Rent != 0 {
		t.Fatalf("invaller's room: %+v", got)
	}
	want(t, a.do("GET", "/api/rooms/"+itoa(room.ID), nil, &got), 200)
	if got.Rent != 30000 {
		t.Fatalf("the lid sees the rent: %+v", got)
	}
	want(t, v.do("DELETE", "/api/rooms/"+itoa(room.ID)+"/bookings/"+itoa(bk.ID), nil, nil), 204)
	for _, c := range []struct {
		method, path string
		body         any
	}{
		{"PATCH", "/api/band", map[string]string{"name": "Overgenomen"}},
		{"POST", "/api/planner/feed", nil},
		{"DELETE", "/api/planner/feed", nil},
		{"POST", "/api/rooms", map[string]any{"name": "Eigen hok"}},
		{"PUT", "/api/rooms/" + itoa(room.ID), map[string]any{"name": "De Kelder", "rent": 1}},
		{"POST", "/api/rooms/" + itoa(room.ID) + "/code", nil},
		{"POST", "/api/invites", map[string]string{"tier": "lid"}},
		{"POST", "/api/invaller/verzoeken/1/close", nil},
		{"POST", "/api/invaller/verzoeken/1/prikbord", nil},
	} {
		want(t, v.do(c.method, c.path, c.body, nil), 403)
	}
	want(t, a.do("POST", "/api/planner/feed", nil, nil), 200)
}
