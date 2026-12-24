package server

import (
	"context"
	"testing"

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
