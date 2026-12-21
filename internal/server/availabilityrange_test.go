package server

import (
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestAvailabilityRange(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Duinen")
	a, b := joined(t, ts, st, ws, "Aaf"), joined(t, ts, st, ws, "Bo")
	const path = "/api/planner/availability"
	get := func() []store.Availability {
		var p plan
		want(t, a.do("GET", dec, nil, &p), 200)
		return p.Availability
	}
	blank := []store.AvailabilityBase{{Day: "2026-12-01", Part: "middag"}, {Day: "2026-12-01", Part: "avond"}}
	put := func(batch []store.AvailabilityBase, code int) string {
		t.Helper()
		var reply struct{ Undo string }
		want(t, a.do("PUT", path, map[string]any{"batch": batch, "answer": "kan"}, &reply), code)
		return reply.Undo
	}
	put(blank[:0], 400)
	put([]store.AvailabilityBase{blank[0], blank[0]}, 400)
	put([]store.AvailabilityBase{{Day: "2026-12-01", Part: "nacht"}}, 400)
	put([]store.AvailabilityBase{blank[0], {Day: "2028-02-01", Part: "avond"}}, 400)
	single := func(ans string) {
		want(t, a.do("PUT", path, map[string]string{"day": "2026-12-01", "part": "avond", "answer": ans}, nil), 204)
	}
	single("niet")
	put(blank, 409)
	before := get()
	if len(before) != 1 || before[0].Answer != "niet" {
		t.Fatalf("partial save: %+v", before)
	}
	blank[1].Answer = "niet"
	blank[1].Updated, blank[1].Confirmed = before[0].Updated, before[0].Confirmed
	undo := map[string]string{"undo": put(blank, 200)}
	if got := get(); len(got) != 2 || got[0].Answer != "kan" || got[1].Answer != "kan" {
		t.Fatalf("save: %+v", got)
	}
	want(t, b.do("PUT", path, undo, nil), 409)
	want(t, a.do("PUT", path, undo, nil), 204)
	want(t, a.do("PUT", path, undo, nil), 409)
	if got := get(); len(got) != 1 || got[0].Answer != "niet" || got[0].Confirmed != before[0].Confirmed {
		t.Fatalf("undo: %+v", got)
	}
	undo["undo"] = put(blank, 200)
	single("misschien")
	want(t, a.do("PUT", path, undo, nil), 409)
	if got := get(); len(got) != 2 || got[0].Answer != "misschien" || got[1].Answer != "kan" {
		t.Fatalf("partial undo: %+v", got)
	}
}

func TestAvailabilityRangeRestoresCurrentWeeklyAnswer(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Zee")
	a := joined(t, ts, st, ws, "Ies")
	const path = "/api/planner/availability"
	day := time.Now().AddDate(0, 0, 14).Format(time.DateOnly)
	weekly := func(ans string) {
		want(t, a.do("PUT", path, map[string]any{"day": day, "part": "avond", "answer": ans, "weekly": true}, nil), 204)
	}
	weekly("kan")
	want(t, a.do("POST", "/api/planner/events", map[string]string{"day": day, "part": "avond", "kind": "repetitie"}, nil), 201)
	get := func() store.Availability {
		var p plan
		want(t, a.do("GET", "/api/planner?from="+day+"&to="+day, nil, &p), 200)
		if len(p.Availability) != 1 {
			t.Fatalf("expected a rehearsal answer: %+v", p.Availability)
		}
		return p.Availability[0]
	}
	old := get()
	base := store.AvailabilityBase{Day: day, Part: "avond", Weekly: true, Answer: "kan", Updated: old.Updated, Confirmed: old.Confirmed}
	var reply struct{ Undo string }
	want(t, a.do("PUT", path, map[string]any{"batch": []store.AvailabilityBase{base}, "answer": "niet"}, &reply), 200)
	weekly("misschien")
	if got := get(); got.Answer != "niet" || got.Weekly || !got.Exception {
		t.Fatalf("exception: %+v", got)
	}
	want(t, a.do("PUT", path, map[string]string{"undo": reply.Undo}, nil), 204)
	if got := get(); got.Answer != "misschien" || !got.Weekly || got.Exception {
		t.Fatalf("restore: %+v", got)
	}
}

func TestAvailabilityRangeRejectsNewBooking(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Zee")
	other, _ := st.CreateWorkspace(t.Context(), "Zand")
	a := joined(t, ts, st, ws, "Mies")
	want(t, joinWith(t, a, st, other, "Mies"), 200)
	const day = "2027-03-14"
	want(t, a.do("POST", "/api/b/"+slugOf(t, st, other)+"/planner/events", map[string]string{"day": day, "part": "avond", "kind": "optreden"}, nil), 201)
	slug := slugOf(t, st, ws)
	batch := []store.AvailabilityBase{{Day: day, Part: "middag"}, {Day: day, Part: "avond"}}
	want(t, a.do("PUT", "/api/b/"+slug+"/planner/availability", map[string]any{"batch": batch, "answer": "kan"}, nil), 409)
	if got := planIn(t, a, slug).Availability; len(got) != 1 || !got[0].Auto {
		t.Fatalf("expected just the booking: %+v", got)
	}
}
