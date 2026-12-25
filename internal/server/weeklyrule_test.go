package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A standing weekly rehearsal (M25, leader 25 Dec 2026: "Vaste regel, geen
// einde"): Elke donderdag is one rule without an end date whose dates are
// there as far ahead as the planner looks; Alleen deze makes a date an
// exception, Deze en de volgende changes this date and the later ones that
// are no exception (also to another weekday), a date removed or cancelled by
// hand never comes back, Verwijderen with Deze en de volgende stops the rule,
// and a finite series becomes a rule only when edited with Deze en de volgende.
func TestStandingWeeklyRule(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Noord")
	noor := joined(t, ts, st, ws, "Noor")
	sam := joined(t, ts, st, ws, "Sam")
	start := time.Now().AddDate(0, 0, 3)
	day := func(n int) string { return start.AddDate(0, 0, n).Format(time.DateOnly) }
	events := func(c *client, to string) []store.Event {
		// Browse the planner month by month up to `to`, as a lid looking ahead does.
		for from := 0; day(from) <= to; from += 35 {
			want(t, c.do("GET", "/api/planner?from="+day(from)+"&to="+day(from+41), nil, nil), 200)
		}
		var p store.Planner
		want(t, c.do("GET", "/api/planner?from="+day(0)+"&to="+to, nil, &p), 200)
		var out []store.Event
		for _, e := range p.Events {
			if e.Kind == "repetitie" {
				out = append(out, e)
			}
		}
		return out
	}
	var first struct {
		store.Event
		Count int
		Open  bool
	}
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"kind": "repetitie", "part": "avond", "day": day(0), "start": "19:30", "place": "Oefenhok", "weekly": true}, &first), 201)
	if !first.Open || first.Count < 12 || first.WeeklySeries == 0 || first.Day != day(0) {
		t.Fatalf("create: %+v", first)
	}
	// Sam sees no burst of changes: one rehearsal was planned, the rule made the rest quietly.
	var ch store.Planner
	want(t, sam.do("GET", "/api/planner?from="+day(0)+"&to="+day(30), nil, &ch), 200)
	if n := len(ch.Changes); n != 1 {
		t.Fatalf("changes for the rule: %d %+v", n, ch.Changes)
	}
	// Without anyone looking, twelve weeks ahead; a year's read does not stretch it.
	var year store.Planner
	want(t, sam.do("GET", "/api/planner?from="+day(0)+"&to="+day(360), nil, &year), 200)
	if n := len(year.Events); n < 12 || n > 14 {
		t.Fatalf("a year's read: %d dates", n)
	}
	// Browsing 30 weeks ahead: a date every week, all of them the rule's.
	far := events(noor, day(7*30))
	if len(far) != 31 {
		t.Fatalf("30 weeks ahead: %d dates", len(far))
	}
	for i, e := range far {
		if e.Day != day(7*i) || e.Start != "19:30" || e.Place != "Oefenhok" || e.WeeklySeries != first.WeeklySeries {
			t.Fatalf("date %d: %+v", i, e)
		}
	}
	// Alleen deze: the third date at 20:00, an exception.
	third := far[2]
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(third.ID), map[string]any{"kind": "repetitie", "part": "avond", "day": third.Day, "start": "20:00", "place": "Oefenhok", "rev": third.Rev}, nil), 200)
	var info store.SeriesInfo
	want(t, noor.do("GET", "/api/planner/events/"+itoa(far[1].ID)+"/series", nil, &info), 200)
	if !info.Open || info.Following < 20 || info.Exception || info.Last != "" {
		t.Fatalf("series info: %+v", info)
	}
	// Cancel the fifth, remove the fourth: both stay so.
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(far[4].ID)+"/state", map[string]any{"state": "geschrapt", "rev": far[4].Rev}, nil), 200)
	want(t, noor.do("DELETE", "/api/planner/events/"+itoa(far[3].ID)+"?rev="+itoa(far[3].Rev), nil, nil), 204)
	// Deze en de volgende from the second date: Wednesdays in Zaal B.
	second := far[1]
	var moved struct {
		store.Event
		Following int
	}
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(second.ID), map[string]any{"kind": "repetitie", "part": "avond", "day": day(6), "start": "19:30", "place": "Zaal B", "rev": second.Rev, "scope": "following"}, &moved), 200)
	if moved.Day != day(6) || moved.Place != "Zaal B" || moved.Following < 20 {
		t.Fatalf("following: %+v", moved)
	}
	got := map[string]store.Event{}
	for _, e := range events(noor, day(7*40)) {
		got[e.Day] = e
	}
	if e, ok := got[third.Day]; !ok || e.Start != "20:00" || e.Place != "Oefenhok" {
		t.Fatalf("the exception moved along: %+v", e)
	}
	if e, ok := got[day(28)]; !ok || e.State != "geschrapt" || e.Place != "Oefenhok" {
		t.Fatalf("the cancelled date: %+v %v", e, ok)
	}
	if _, ok := got[day(21)]; ok {
		t.Fatal("a removed date came back")
	}
	if _, ok := got[day(20)]; ok {
		t.Fatal("a removed date came back as a Wednesday")
	}
	for _, n := range []int{6, 34, 41, 7*30 - 1, 7*40 - 1} {
		if e, ok := got[day(n)]; !ok || e.Place != "Zaal B" {
			t.Fatalf("Wednesday %d: %+v %v", n, e, ok)
		}
	}
	if _, ok := got[day(35)]; ok {
		t.Fatal("a Thursday after the move")
	}
	// Verwijderen, Deze en de volgende: the rule stops from that date on.
	stop := got[day(7*10-1)]
	var gone struct{ Deleted int }
	want(t, noor.do("DELETE", "/api/planner/events/"+itoa(stop.ID)+"?rev="+itoa(stop.Rev)+"&scope=following", nil, &gone), 200)
	after := events(noor, day(7*50))
	last := after[len(after)-1]
	if gone.Deleted < 30 || last.Day >= stop.Day {
		t.Fatalf("stopped: %d deleted, last %s (stop %s)", gone.Deleted, last.Day, stop.Day)
	}

	// A finite series becomes a standing rule only through Deze en de volgende.
	var fin struct {
		store.Event
		Count int
	}
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"kind": "repetitie", "part": "middag", "day": day(1), "repeat_until": day(15)}, &fin), 201)
	want(t, noor.do("GET", "/api/planner/events/"+itoa(fin.ID)+"/series", nil, &info), 200)
	if info.Open || info.Last != day(15) || info.Following != 2 {
		t.Fatalf("finite info: %+v", info)
	}
	middag := func() (n int) {
		var p store.Planner
		want(t, noor.do("GET", "/api/planner?from="+day(0)+"&to="+day(7*20), nil, &p), 200)
		for _, e := range p.Events {
			if e.Part == "middag" {
				n++
			}
		}
		return
	}
	if n := middag(); n != 3 {
		t.Fatalf("a finite series grew by itself: %d", n)
	}
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(fin.ID), map[string]any{"kind": "repetitie", "part": "middag", "day": day(1), "start": "14:00", "rev": fin.Rev, "scope": "following"}, nil), 200)
	if n := middag(); n < 10 {
		t.Fatalf("Deze en de volgende did not make it a rule: %d", n)
	}
	// Not a series date: no scope.
	gig := mkEvent(t, noor, day(2), "avond", "optreden")
	if code := noor.do("PUT", "/api/planner/events/"+itoa(gig.ID), map[string]any{"kind": "optreden", "part": "avond", "day": day(2), "rev": gig.Rev, "scope": "following"}, nil); code < 400 {
		t.Fatalf("following on a single date: %d", code)
	}
	if code := noor.do("GET", "/api/planner/events/"+itoa(gig.ID)+"/series", nil, nil); code != 404 {
		t.Fatalf("series of a single date: %d", code)
	}
}
