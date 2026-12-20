package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestWeeklyRehearsals(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Noord")
	a := joined(t, ts, st, ws, "Noor")
	b := joined(t, ts, st, ws, "Sam")
	xws, _ := st.CreateWorkspace(context.Background(), "West")
	x := joined(t, ts, st, xws, "Isa")
	aid := meID(a)
	start := time.Now().AddDate(0, 0, 14)
	day := func(n int) string { return start.AddDate(0, 0, n).Format(time.DateOnly) }
	path := "/api/planner?from=" + day(0) + "&to=" + day(24)
	get := func(c *client) store.Planner {
		var p store.Planner
		if code := c.do("GET", path, nil, &p); code != 200 {
			t.Fatalf("planner %d", code)
		}
		return p
	}
	set := func(c *client, n int, answer string, weekly bool) {
		if code := c.do("PUT", "/api/planner/availability", map[string]any{"day": day(n), "part": "avond", "answer": answer, "weekly": weekly}, nil); code != 204 {
			t.Fatalf("answer %d", code)
		}
	}
	set(a, 7, "niet", false)
	set(a, 0, "kan", true)
	set(x, 0, "kan", true)
	if p := get(b); len(p.Weekly) > 0 || len(p.Availability) != 1 {
		t.Fatalf("outside rehearsal slots: %+v %+v", p.Weekly, p.Availability)
	}
	if p := get(a); len(p.Weekly) != 1 || p.Weekly[0].Weekday != int(start.Weekday()) {
		t.Fatalf("my rule: %+v", p.Weekly)
	}
	var preview []store.WeeklyCount
	if code := b.do("GET", path+"&preview=avond", nil, &preview); code != 200 || len(preview) != 4 {
		t.Fatalf("preview %d %+v", code, preview)
	}
	for i, c := range preview {
		if c.Day != day(i*7) || c.Total != 2 || c.Can != []int{1, 0, 1, 1}[i] {
			t.Fatalf("preview %+v", preview)
		}
	}
	const events = "/api/planner/events"
	for _, q := range []map[string]any{
		{"kind": "optreden", "repeat_until": day(7)}, {"kind": "repetitie", "repeat_until": day(6)}, {"kind": "repetitie", "repeat_until": day(365)},
	} {
		q["day"], q["part"] = day(0), "avond"
		if code := b.do("POST", events, q, nil); code != 400 {
			t.Fatalf("invalid repeat %v: %d", q, code)
		}
	}
	var first struct {
		store.Event
		Count int
	}
	if code := b.do("POST", events, map[string]any{"kind": "repetitie", "part": "avond", "day": day(0), "repeat_until": day(24)}, &first); code != 201 || first.WeeklySeries == 0 || first.Count != 4 {
		t.Fatalf("create %d %+v", code, first)
	}
	p := get(b)
	if len(p.Events) != 4 || len(p.Availability) != 4 || len(get(x).Availability) != 0 {
		t.Fatalf("events %d, answers %+v", len(p.Events), p.Availability)
	}
	for i, e := range p.Events {
		got := p.Availability[i]
		if e.WeeklySeries != first.WeeklySeries || e.Rev != 1 || e.Day != day(i*7) || got.Day != e.Day || got.Member != aid || got.Exception != (i == 1) || got.Weekly != (i != 1) {
			t.Fatalf("event %+v answer %+v", e, got)
		}
	}
	set(a, 14, "misschien", false)
	set(a, 0, "niet", true)
	if got := get(a).Availability; got[0].Answer != "niet" || got[1].Weekly || got[2].Answer != "misschien" || !got[2].Exception {
		t.Fatalf("preserve dates %+v", got)
	}
	set(a, 14, "", false)
	if got := get(a).Availability[2]; got.Answer != "niet" || !got.Weekly || got.Exception {
		t.Fatalf("restore %+v", got)
	}
	if code := b.do("PUT", events+"/"+itoa(first.ID), map[string]any{"kind": "repetitie", "part": "avond", "day": day(1), "rev": 1}, nil); code != 200 {
		t.Fatalf("move %d", code)
	}
	if got := get(a); len(got.Availability) != 3 || got.Events[1].Rev != 1 || got.Events[0].Rev != 2 {
		t.Fatalf("move %+v", got.Availability)
	}
	if code := b.do("DELETE", events+"/"+itoa(p.Events[2].ID), nil, nil); code != 204 {
		t.Fatalf("delete %d", code)
	}
	if got := get(a).Availability; len(got) != 2 {
		t.Fatalf("delete %+v", got)
	}
	set(a, 0, "", true)
	if got := get(a); len(got.Weekly) != 0 || len(got.Availability) != 1 || got.Availability[0].Day != day(7) {
		t.Fatalf("remove rule %+v", got.Availability)
	}
}
