package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Own regular sub first (M37, A2 BC-4, A1 F6): when a part falls open the
// band's own invaller who plays it is asked before the scene ("Vraag Vera");
// putting someone on a date asks them once, the way a new date asks; and a
// moved or cancelled date reaches only who that date asks, never every
// invaller of the band.
func TestOwnRegularSubFirst(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	vera := joined(t, ts, st, ws, "Vera")
	kees := joined(t, ts, st, ws, "Kees")
	ivo := joined(t, ts, st, ws, "Ivo")
	nid, bid, vid, kid, iid := meID(noor), meID(bram), meID(vera), meID(kees), meID(ivo)
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id IN (?, ?, ?)`, vid, kid, iid)
	noor.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil)
	bram.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"drums"}}, nil)
	vera.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"drums"}}, nil)
	kees.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"gitaar"}}, nil)
	ivo.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"drums"}}, nil)
	want(t, noor.do("PUT", "/api/planner/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "zang", Member: nid, OwnPart: true}, {Role: "drums", Member: bid}}}, nil), 200)
	day := time.Now().AddDate(0, 0, 10).Format(time.DateOnly)
	var ev store.Event
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "21:00"}, &ev), 201)
	asks := func(id int64) int {
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM notices WHERE member_id = ? AND kind = 'reminder' AND event_id = ?`, id, ev.ID).Scan(&n)
		return n
	}
	// The new date asked the lids, not the invallers nobody put on it.
	if asks(bid) != 1 || asks(vid) != 0 || asks(iid) != 0 {
		t.Fatalf("new date asks: bram %d vera %d ivo %d", asks(bid), asks(vid), asks(iid))
	}
	want(t, bram.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "niet"}, nil), 204)

	ask := "/api/planner/events/" + itoa(ev.ID) + "/lineup/ask"
	// Only who may manage the date asks; only someone of the band who plays the part.
	want(t, vera.do("POST", ask, map[string]any{"role": "drums", "member": vid}, nil), 403)
	want(t, noor.do("POST", ask, map[string]any{"role": "drums", "member": kid}, nil), 400)
	// Vraag Vera: she takes the drums on this date and is asked once.
	var res struct {
		Lineup []store.LineupSlot
	}
	want(t, noor.do("POST", ask, map[string]any{"role": "drums", "member": vid}, &res), 200)
	onDrums := false
	for _, sl := range res.Lineup {
		onDrums = onDrums || sl.Role == "drums" && sl.Member == vid
	}
	if !onDrums || asks(vid) != 1 {
		t.Fatalf("Vraag Vera: lineup %+v asks %d", res.Lineup, asks(vid))
	}
	// Vera finds the question in her bell.
	var bell []store.Notice
	want(t, vera.do("GET", "/api/notices", nil, &bell), 200)
	inBell := false
	for _, n := range bell {
		inBell = inBell || n.Kind == "reminder" && n.Event == ev.ID
	}
	if !inBell {
		t.Fatalf("Vera's bell: %+v", bell)
	}
	// The part is no longer open: a second ask is refused, and nothing rings twice.
	want(t, noor.do("POST", ask, map[string]any{"role": "drums", "member": iid}, nil), 409)
	// Putting Kees on the date through the line-up asks him once; saving again asks nobody again.
	slots := append(res.Lineup, store.LineupSlot{Role: "gitaar", Member: kid})
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": slots}, nil), 200)
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": slots}, nil), 200)
	if asks(kid) != 1 || asks(vid) != 1 {
		t.Fatalf("line-up save asks: kees %d vera %d", asks(kid), asks(vid))
	}
	// A moved date reaches who it asks: Bram (lid), Vera and Kees (on it); never Ivo.
	var cur store.Event
	want(t, noor.do("GET", "/api/planner/events/"+itoa(ev.ID), nil, &cur), 200)
	moved := time.Now().AddDate(0, 0, 11).Format(time.DateOnly)
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(ev.ID), map[string]any{"rev": cur.Rev, "day": moved, "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "21:00"}, nil), 200)
	told := func(id int64) bool {
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM notices WHERE member_id = ? AND kind = 'event' AND what LIKE 'moved:%'`, id).Scan(&n)
		return n > 0
	}
	if !told(bid) || !told(vid) || !told(kid) || told(iid) || told(nid) {
		t.Fatalf("moved told: bram %v vera %v kees %v ivo %v noor %v", told(bid), told(vid), told(kid), told(iid), told(nid))
	}
	// Deleting it: the same people, not Ivo.
	want(t, noor.do("GET", "/api/planner/events/"+itoa(ev.ID), nil, &cur), 200)
	want(t, noor.do("DELETE", "/api/planner/events/"+itoa(ev.ID)+"?rev="+itoa(cur.Rev), nil, nil), 204)
	gone := func(id int64) bool {
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM notices WHERE member_id = ? AND kind = 'event' AND what LIKE 'cancelled:%'`, id).Scan(&n)
		return n > 0
	}
	if !gone(bid) || !gone(vid) || gone(iid) {
		t.Fatalf("cancelled told: bram %v vera %v ivo %v", gone(bid), gone(vid), gone(iid))
	}
}
