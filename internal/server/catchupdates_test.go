package server

import (
	"context"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Gemist shows date changes and a missed evening's band notes (M40, A2
// BC-24, A1 F8): one quiet line per changed date that asks me (the latest
// change of that date part, not my own), and "Repetitie: 3 bandnotities"
// for an evening I did not come to. Pull only: nothing is sent; Gezien
// clears them like any other row.
func TestCatchupDatesAndMissedNotes(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram, kees := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, noor, noor, bram, "lid", "Bram")
	inviteAs(t, noor, noor, kees, "lid", "Kees")
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	get := func(c *client) store.Catchup {
		t.Helper()
		var out store.Catchup
		want(t, c.do("GET", "/api/catchup", nil, &out), 200)
		return out
	}
	of := func(c store.Catchup, kind string) []store.BandChange {
		var out []store.BandChange
		for _, it := range c.Items {
			if it.Kind == kind {
				out = append(out, it)
			}
		}
		return out
	}
	// A missed evening: yesterday's rehearsal; Bram could not, Kees came.
	var past store.Event
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day(-1), "part": "avond", "kind": "repetitie", "start": "20:00"}, &past), 201)
	if _, err := st.DB.Exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, set_ms)
		SELECT workspace_id, id, ?, 'avond', CASE display_name WHEN 'Bram' THEN 'niet' ELSE 'kan' END, 1, 1, 1 FROM members WHERE workspace_id = ? AND display_name IN ('Bram','Kees')`, day(-1), ws); err != nil {
		t.Fatal(err)
	}
	night := "/api/pad/night/" + store.NightKey(day(-1), "avond", past.ID)
	for i, body := range []string{"intro twee keer", "brug langzamer", "nieuwe set volgende week"} {
		want(t, noor.do("POST", night, map[string]any{"scope": "band", "body": body, "client": "b" + itoa(int64(i))}, nil), 201)
	}
	want(t, noor.do("POST", night, map[string]any{"scope": "me", "body": "alleen voor mij", "client": "m1"}, nil), 201)
	// A date ahead: planned, then cancelled; one line with the latest change.
	var next store.Event
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day(3), "part": "avond", "kind": "repetitie", "start": "19:30"}, &next), 201)
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(next.ID)+"/state", map[string]any{"state": "geschrapt", "rev": next.Rev}, nil), 200)
	// A date only planned is no change: it waits for an answer elsewhere on the card.
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day(5), "part": "avond", "kind": "optreden", "start": "21:00"}, nil), 201)

	b := get(bram)
	notes := of(b, "notes")
	if len(notes) != 1 || notes[0].N != 3 || notes[0].Day != day(-1) || notes[0].Event != past.ID || notes[0].Label != "repetitie" {
		t.Fatalf("Bram's missed evening: %+v", notes)
	}
	dates := of(b, "date")
	if len(dates) != 1 || dates[0].Day != day(3) || dates[0].Title != "geschrapt" || dates[0].Label != "repetitie" || dates[0].By != "Noor" || dates[0].Event != next.ID {
		t.Fatalf("Bram's date lines: %+v (all %+v)", dates, b.Items)
	}
	// Kees came to the evening: no notes line; Noor made the changes: nothing of her own.
	if k := get(kees); len(of(k, "notes")) != 0 || len(of(k, "date")) != 1 {
		t.Fatalf("Kees: %+v", k.Items)
	}
	if n := get(noor); len(of(n, "notes")) != 0 || len(of(n, "date")) != 0 {
		t.Fatalf("Noor: %+v", n.Items)
	}
	// Gezien clears them.
	want(t, bram.do("POST", "/api/catchup", map[string]string{"receipt": b.Receipt}, nil), 200)
	if b := get(bram); len(of(b, "notes")) != 0 || len(of(b, "date")) != 0 {
		t.Fatalf("after Gezien: %+v", b.Items)
	}
}
