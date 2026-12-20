package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type lineupPlan struct {
	Lineup    []store.LineupSlot
	LineupSet bool `json:"lineup_set"`
	Events    []store.Event
}

// The line-up (K47 step 2): the standing one is automatic until a lid saves
// one; a date follows it until it gets its own copy; only who may manage the
// event changes that copy; aanhang never see who plays.
func TestEventLineup(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	vera := joined(t, ts, st, ws, "Vera")
	nid, bid, vid := meID(noor), meID(bram), meID(vera)
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE id = ?`, vid)
	noor.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"zang"}}, nil)
	bram.do("PUT", "/api/planner/roles", map[string]any{"roles": []string{"bas"}}, nil)

	var p lineupPlan
	noor.do("GET", dec, nil, &p)
	if p.LineupSet || len(p.Lineup) != 2 || p.Lineup[0] != (store.LineupSlot{Role: "zang", Member: nid}) || p.Lineup[1] != (store.LineupSlot{Role: "bas", Member: bid}) {
		t.Fatalf("automatic line-up = %+v set=%v", p.Lineup, p.LineupSet)
	}
	var ev store.Event
	if code := noor.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-19", "part": "avond", "kind": "optreden"}, &ev); code != 201 {
		t.Fatalf("event = %d", code)
	}
	// The standing line-up: a lid saves it; an invaller may not.
	band := []store.LineupSlot{{Role: "zang", Member: nid}, {Role: "bas", Member: bid}, {Role: "drums"}}
	if code := vera.do("PUT", "/api/planner/lineup", map[string]any{"slots": band}, nil); code != 403 {
		t.Fatalf("invaller saves the band line-up = %d", code)
	}
	if code := noor.do("PUT", "/api/planner/lineup", map[string]any{"slots": band}, nil); code != 200 {
		t.Fatalf("band line-up = %d", code)
	}
	noor.do("GET", dec, nil, &p)
	if !p.LineupSet || len(p.Lineup) != 3 || len(p.Events) != 1 || len(p.Events[0].Lineup) != 3 || p.Events[0].LineupOwn {
		t.Fatalf("saved line-up = %+v, event follows = %+v", p.Lineup, p.Events)
	}
	// One date: Vera on bass, no drums (an acoustic set). Someone outside the band is refused.
	date := []store.LineupSlot{{Role: "zang", Member: nid}, {Role: "bas", Member: vid}}
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: 99999}}}, nil); code != 400 {
		t.Fatalf("a stranger in the line-up = %d", code)
	}
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{}}, nil); code != 400 {
		t.Fatalf("an empty line-up = %d", code)
	}
	if code := vera.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": date}, nil); code != 403 {
		t.Fatalf("an invaller changes a date she did not plan = %d", code)
	}
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": date}, nil); code != 200 {
		t.Fatalf("date line-up = %d", code)
	}
	noor.do("GET", dec, nil, &p)
	if e := p.Events[0]; !e.LineupOwn || len(e.Lineup) != 2 || e.Lineup[1].Member != vid || len(p.Lineup) != 3 {
		t.Fatalf("own copy = %+v, standing = %+v", e, p.Lineup)
	}
	// Readiness reads it: Vera has not answered, so bas is not played yet.
	noor.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-12-19", "part": "avond", "answer": "kan"}, nil)
	r, err := st.Readiness(ctx, mustMember(t, st, ws, nid), "2026-12-01")
	if err != nil || r == nil || r.Lineup.Complete || r.Lineup.Parts != 2 || len(r.Lineup.Missing) != 1 || r.Lineup.Missing[0] != "bas" {
		t.Fatalf("readiness line-up = %+v %v", r, err)
	}
	vera.do("PUT", "/api/planner/availability", map[string]any{"day": "2026-12-19", "part": "avond", "answer": "kan"}, nil)
	if r, _ = st.Readiness(ctx, mustMember(t, st, ws, nid), "2026-12-01"); !r.Lineup.Complete {
		t.Fatalf("with Vera's kan the date is complete: %+v", r.Lineup)
	}
	// Back to the standing line-up.
	if code := noor.do("PUT", "/api/planner/events/"+itoa(ev.ID)+"/lineup", map[string]any{"slots": nil}, nil); code != 200 {
		t.Fatalf("reset = %d", code)
	}
	p = lineupPlan{}
	noor.do("GET", dec, nil, &p)
	if p.Events[0].LineupOwn || len(p.Events[0].Lineup) != 3 {
		t.Fatalf("after reset = %+v", p.Events[0])
	}
	// The former Vereist API writes the standing line-up; none goes back to automatic.
	noor.do("PUT", "/api/planner/required", map[string]any{"roles": []string{}}, nil)
	p = lineupPlan{}
	noor.do("GET", dec, nil, &p)
	if p.LineupSet || len(p.Lineup) != 2 {
		t.Fatalf("back to automatic = %+v", p)
	}
}

func mustMember(t *testing.T, st *store.Store, ws, id int64) store.Member {
	t.Helper()
	m, err := st.MemberByID(context.Background(), ws, id)
	if err != nil {
		t.Fatal(err)
	}
	return m
}
