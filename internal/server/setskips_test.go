package server

import (
	"context"
	"testing"
)

// A song skipped tonight on Podium (Overslaan, E90/S43) reaches the server
// with the stage run (S55): the set itself does not change, the skip is
// remembered for that set on that day, an undo takes it back, and a gig
// whose set held the song no longer makes it Klaar when it was skipped there.
func TestSetSkipsTonight(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var s1, s2, s3, other songRef
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Havenlicht\n"}, &s1)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Slotlied\n"}, &s2)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Toegift\n"}, &s3)
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Niet op de set\n"}, &other)
	var sl struct {
		ID  int64
		Rev int64
	}
	a.do("POST", "/api/setlists", map[string]any{"name": "Kroeg", "items": []map[string]any{{"song": s1.ID}, {"song": s2.ID}, {"break": true}, {"song": s3.ID}}}, &sl)
	day := "2026-11-07"
	var ev struct{ ID int64 }
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "place": "Kroeg", "setlist": sl.ID}, &ev); code != 201 && code != 200 {
		t.Fatalf("event = %d", code)
	}
	path := "/api/setlists/" + itoa(sl.ID) + "/skips"
	type skips struct {
		Day   string  `json:"day"`
		Songs []int64 `json:"songs"`
	}
	get := func(c *client, d string) (int, skips) {
		var out skips
		code := c.do("GET", path+"?day="+d, nil, &out)
		return code, out
	}

	// Nothing skipped yet.
	if code, got := get(b, day); code != 200 || len(got.Songs) != 0 {
		t.Fatalf("before = %d %+v", code, got)
	}
	// Overslaan Slotlied and Toegift; undo Toegift.
	if code := a.do("POST", path, map[string]any{"day": day, "skip": []int64{s2.ID}}, nil); code != 204 {
		t.Fatalf("skip = %d", code)
	}
	a.do("POST", path, map[string]any{"day": day, "skip": []int64{s3.ID}}, nil)
	if code := a.do("POST", path, map[string]any{"day": day, "unskip": []int64{s3.ID}}, nil); code != 204 {
		t.Fatalf("unskip = %d", code)
	}
	if code, got := get(b, day); code != 200 || len(got.Songs) != 1 || got.Songs[0] != s2.ID || got.Day != day {
		t.Fatalf("another member sees tonight's skips = %d %+v", code, got)
	}
	// Another day is another night.
	if _, got := get(b, "2026-11-08"); len(got.Songs) != 0 {
		t.Fatalf("other day = %+v", got)
	}
	// The set is untouched: no revision.
	var cur struct{ Rev int64 }
	a.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &cur)
	if cur.Rev != sl.Rev {
		t.Fatalf("a skip saved a revision: %d → %d", sl.Rev, cur.Rev)
	}
	// Only songs on the set, a real day, and only the band's own set.
	if code := a.do("POST", path, map[string]any{"day": day, "skip": []int64{other.ID}}, nil); code != 400 {
		t.Fatalf("song not on the set = %d", code)
	}
	if code := a.do("POST", path, map[string]any{"day": "gisteren", "skip": []int64{s1.ID}}, nil); code != 400 {
		t.Fatalf("bad day = %d", code)
	}
	if code := x.do("POST", path, map[string]any{"day": day, "skip": []int64{s1.ID}}, nil); code != 404 {
		t.Fatalf("other band = %d", code)
	}
	if code, _ := get(x, day); code != 404 {
		t.Fatalf("other band reads = %d", code)
	}

	// The confirmed gig in the past has no Gespeeld entry: its set counts as
	// played, except the song skipped there.
	var list []struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
	}
	a.do("GET", "/api/songs", nil, &list)
	status := map[int64]string{}
	for _, s := range list {
		status[s.ID] = s.Status
	}
	if status[s1.ID] != "klaar" || status[s3.ID] != "klaar" || status[s2.ID] == "klaar" {
		t.Fatalf("statuses after the gig: Havenlicht %q, Slotlied (skipped) %q, Toegift %q", status[s1.ID], status[s2.ID], status[s3.ID])
	}
	_ = ev
}
