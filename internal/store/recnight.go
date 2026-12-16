package store

import (
	"context"
	"strconv"
	"time"
)

// A recording started now in the browser belongs to tonight's planner event
// (DESIGN §9, "Recording in the browser"). The night runs until 04:00, as for
// the camera (web/src/app/mediapure.ts sessionDay).

// nightEnds: before this hour it is still the evening before.
const nightEnds = 4

// SessionDay is the day a session belongs to at wall-clock time now: until
// 04:00 it is still the day before.
func SessionDay(now time.Time) string {
	if now.Hour() < nightEnds {
		now = now.AddDate(0, 0, -1)
	}
	return now.Format("2006-01-02")
}

// minutesOf is an event's start in minutes from its day's midnight: its start
// time (before 04:00 counts as after midnight), else its part's usual time.
func minutesOf(e Event) int {
	if len(e.Start) == 5 {
		h, err1 := strconv.Atoi(e.Start[:2])
		m, err2 := strconv.Atoi(e.Start[3:])
		if err1 == nil && err2 == nil {
			if h < nightEnds {
				h += 24
			}
			return h*60 + m
		}
	}
	if e.Part == "middag" {
		return 14 * 60
	}
	return 20 * 60
}

// PickEvent is the planner event a recording started at wall-clock time now
// belongs to: one on the session day that is planned (optie or bevestigd),
// the one whose start is nearest when there are several.
func PickEvent(evs []Event, now time.Time) (Event, bool) {
	day := SessionDay(now)
	at := now.Hour()*60 + now.Minute()
	if day != now.Format("2006-01-02") {
		at += 24 * 60
	}
	var best Event
	found, gap := false, 0
	for _, e := range evs {
		if e.Day != day || (e.State != "optie" && e.State != "bevestigd") {
			continue
		}
		d := minutesOf(e) - at
		if d < 0 {
			d = -d
		}
		if !found || d < gap {
			best, found, gap = e, true, d
		}
	}
	return best, found
}

// EventAt is band ws's event for a recording started at wall-clock time now (PickEvent).
func (s *Store) EventAt(ctx context.Context, ws int64, now time.Time) (Event, bool, error) {
	evs, err := s.events(ctx, `e.workspace_id = ? AND e.day = ?`, ws, SessionDay(now))
	if err != nil {
		return Event{}, false, err
	}
	e, ok := PickEvent(evs, now)
	return e, ok, nil
}
