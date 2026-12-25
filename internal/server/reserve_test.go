package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Achter de hand (W74): one reserve list per band, with who put each song
// there; a set's own adds and leave-outs are saved with the set (a new
// revision) and kept by a save that does not name them; another band and
// aanhang reach none of it.
func TestBandReserve(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	other, _ := st.CreateWorkspace(ctx, "Other")
	noor := joined(t, ts, st, ws, "Noor")
	sanne := joined(t, ts, st, ws, "Sanne")
	liz := joined(t, ts, st, other, "Liz")
	song := func(c *client, title string) int64 {
		t.Helper()
		var s struct{ ID int64 }
		if c.do("POST", "/api/songs", map[string]string{"body": "Title: " + title + "\n[Verse]\nla"}, &s) != 201 {
			t.Fatal("song")
		}
		return s.ID
	}
	zout, avond, eigen := song(noor, "Zoutwater"), song(noor, "Avondrood"), song(noor, "Eigen")
	foreign := song(liz, "Cloud")

	type list struct {
		Songs []store.ReserveSong `json:"songs"`
	}
	read := func(c *client) list {
		t.Helper()
		var l list
		want(t, c.do("GET", "/api/setlists/reserve", nil, &l), 200)
		return l
	}
	if l := read(noor); len(l.Songs) != 0 {
		t.Fatalf("empty band: %+v", l)
	}
	want(t, sanne.do("PUT", "/api/setlists/reserve/"+itoa(zout), nil, nil), 204)
	want(t, noor.do("PUT", "/api/setlists/reserve/"+itoa(zout), nil, nil), 204) // twice keeps the first name
	want(t, noor.do("PUT", "/api/setlists/reserve/"+itoa(avond), nil, nil), 204)
	want(t, noor.do("PUT", "/api/setlists/reserve/"+itoa(foreign), nil, nil), 404)
	want(t, liz.do("PUT", "/api/setlists/reserve/"+itoa(zout), nil, nil), 404)
	l := read(noor)
	if len(l.Songs) != 2 || l.Songs[0].Song != zout || l.Songs[0].By != "Sanne" || l.Songs[0].At == 0 || l.Songs[1].Song != avond || l.Songs[1].By != "Noor" {
		t.Fatalf("band list with names: %+v", l)
	}
	if len(read(liz).Songs) != 0 {
		t.Fatal("another band sees the list")
	}
	want(t, noor.do("DELETE", "/api/setlists/reserve/"+itoa(avond), nil, nil), 204)
	if l := read(sanne); len(l.Songs) != 1 || l.Songs[0].Song != zout {
		t.Fatalf("after taking one off: %+v", l)
	}

	// The evening's own adds and leave-outs belong to the set and its revisions.
	var set struct {
		ID, Rev int64
		Reserve *setReserve
	}
	want(t, noor.do("POST", "/api/setlists", map[string]any{"name": "Zaterdag", "items": []SetItem{{Song: avond}}, "reserve": map[string]any{"add": []int64{eigen, eigen, -1}, "skip": []int64{zout, eigen}}}, &set), 201)
	if set.Reserve == nil || len(set.Reserve.Add) != 1 || set.Reserve.Add[0] != eigen || len(set.Reserve.Skip) != 1 || set.Reserve.Skip[0] != zout {
		t.Fatalf("cleaned reserve: %+v", set.Reserve)
	}
	// A save that does not name the reserve keeps it.
	var put struct {
		Rev     int64
		Reserve *setReserve
	}
	want(t, noor.do("PUT", "/api/setlists/"+itoa(set.ID), map[string]any{"name": "Zaterdag", "items": []SetItem{{Song: avond}, {Song: zout}}, "rev": set.Rev}, &put), 200)
	if put.Rev != set.Rev+1 || put.Reserve == nil || put.Reserve.Add[0] != eigen {
		t.Fatalf("kept by a save without it: %+v", put)
	}
	// Clearing it is a change of the set: a new revision; a stale base is refused.
	base := put.Rev
	put.Reserve = nil
	want(t, noor.do("PUT", "/api/setlists/"+itoa(set.ID), map[string]any{"name": "Zaterdag", "items": []SetItem{{Song: avond}}, "reserve": map[string]any{}, "rev": base}, &put), 200)
	var again struct{ Reserve *setReserve }
	want(t, noor.do("GET", "/api/setlists/"+itoa(set.ID), nil, &again), 200)
	if put.Reserve != nil || again.Reserve != nil || put.Rev != base+1 {
		t.Fatalf("cleared: %+v %+v", put, again.Reserve)
	}
	want(t, sanne.do("PUT", "/api/setlists/"+itoa(set.ID), map[string]any{"name": "Zaterdag", "items": []SetItem{}, "reserve": map[string]any{"skip": []int64{zout}}, "rev": set.Rev}, nil), 409)

	// Aanhang reaches no setlist route.
	setTierDB(t, st, sanne, store.TierAanhang)
	want(t, sanne.do("GET", "/api/setlists/reserve", nil, nil), 403)
	want(t, sanne.do("PUT", "/api/setlists/reserve/"+itoa(avond), nil, nil), 403)
}

// On a sub night (M44, A2 BC-9; I15 risk 5) Podium marks the reserve songs
// an invaller does not have on their werklijst: the route names each invaller
// on the set's gig line-up with the songs of their werklijst. A lid only; a
// set without a gig or without an invaller gives none.
func TestReserveSubWorklists(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	a := joined(t, ts, st, ws, "Bram")
	inv := newClient(t, ts.URL)
	inviteAs(t, a, a, inv, "invaller", "Vera Voorbeeld")
	var v store.Member
	want(t, inv.do("GET", "/api/me", nil, &v), 200)
	song := func(title string) int64 {
		var s struct{ ID int64 }
		want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: " + title + "\n[Verse]\nla"}, &s), 201)
		return s.ID
	}
	zout, avond := song("Zoutwater"), song("Avondrood")
	var set struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Zaterdag", "items": []SetItem{{Song: avond}}}, &set), 201)
	type subs struct {
		Subs []struct {
			Name  string  `json:"name"`
			Songs []int64 `json:"songs"`
		} `json:"subs"`
	}
	read := func(c *client) (subs, int) {
		var s subs
		code := c.do("GET", "/api/setlists/"+itoa(set.ID)+"/reserve-subs", nil, &s)
		return s, code
	}
	if s, code := read(a); code != 200 || len(s.Subs) != 0 {
		t.Fatalf("a set without a gig: %d %+v", code, s)
	}
	day := time.Now().AddDate(0, 0, 3).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd", "setlist": set.ID}, &ev), 201)
	if s, _ := read(a); len(s.Subs) != 0 {
		t.Fatalf("no invaller on the gig: %+v", s)
	}
	if err := st.SaveLineup(ctx, store.Member{Workspace: store.Workspace{ID: ws}}, ev.ID, []store.LineupSlot{{Member: v.ID, Role: "bas"}}, nil); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/leerlijsten", map[string]any{"member": v.ID, "song": avond}, nil), 204)
	s, code := read(a)
	if code != 200 || len(s.Subs) != 1 || s.Subs[0].Name != "Vera" || len(s.Subs[0].Songs) != 1 || s.Subs[0].Songs[0] != avond {
		t.Fatalf("the invaller's werklijst: %d %+v", code, s)
	}
	_ = zout
	if _, code := read(inv); code != 403 {
		t.Fatalf("an invaller reads another's werklijst: %d", code)
	}
}
