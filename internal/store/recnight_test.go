package store

import (
	"testing"
	"time"
)

func TestPickEventTonight(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.Parse("2006-01-02T15:04", s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	evs := []Event{
		{ID: 1, Day: "2026-12-16", Part: "middag", Start: "14:00", State: "bevestigd"},
		{ID: 2, Day: "2026-12-16", Part: "avond", Start: "20:00", State: "optie"},
		{ID: 3, Day: "2026-12-16", Part: "avond", Start: "21:30", State: "geschrapt"},
		{ID: 4, Day: "2026-12-16", Part: "avond", Start: "22:00", State: "voorstel"},
		{ID: 5, Day: "2026-12-17", Part: "avond", Start: "20:00", State: "bevestigd"},
	}
	for _, c := range []struct {
		now  string
		want int64
	}{
		{"2026-12-16T13:00", 1},
		{"2026-12-16T19:45", 2},
		{"2026-12-16T22:30", 2}, // geschrapt and voorstel do not count
		{"2026-12-17T00:30", 2}, // after midnight: still the evening's event
		{"2026-12-17T03:59", 2},
		{"2026-12-17T04:00", 5}, // the next day
		{"2026-12-18T21:00", 0},
	} {
		e, ok := PickEvent(evs, at(c.now))
		if c.want == 0 && ok || c.want != 0 && e.ID != c.want {
			t.Errorf("%s: got %d (%v), want %d", c.now, e.ID, ok, c.want)
		}
	}
	if d := SessionDay(at("2026-12-17T00:30")); d != "2026-12-16" {
		t.Errorf("session day after midnight = %s", d)
	}
	// No start time: the part's usual time decides.
	noStart := []Event{{ID: 7, Day: "2026-12-16", Part: "middag", State: "bevestigd"}, {ID: 8, Day: "2026-12-16", Part: "avond", State: "bevestigd"}}
	if e, _ := PickEvent(noStart, at("2026-12-16T15:00")); e.ID != 7 {
		t.Errorf("afternoon = %d", e.ID)
	}
	if e, _ := PickEvent(noStart, at("2026-12-17T01:00")); e.ID != 8 {
		t.Errorf("after midnight = %d", e.ID)
	}
}
