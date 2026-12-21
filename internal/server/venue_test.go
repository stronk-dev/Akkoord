package server

import (
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestVenueHandoff(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(t.Context(), "Studio")
	a := joined(t, ts, st, ws, "Ari")
	b := joined(t, ts, st, ws, "Bo")
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	create := func(part string) store.Event {
		var e store.Event
		want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": part, "kind": "repetitie", "start": "19:00", "place": "Park"}, &e), 201)
		return e
	}
	e, f := create("avond"), create("middag")
	path := func(e store.Event) string { return "/api/planner/events/" + itoa(e.ID) + "/venue" }
	q := map[string]any{"event_rev": e.Rev, "rev": 0, "phase": "confirmed", "day": day, "room": "B", "start": "19:00", "until": "22:00", "amount": 4500}
	want(t, a.do("PUT", path(e), q, nil), 409)
	if _, err := st.DB.Exec("INSERT INTO venue_pilot VALUES(?)", ws); err != nil {
		t.Fatal(err)
	}
	var cur store.Event
	want(t, a.do("PUT", path(e), q, &cur), 200)
	if cur.ID != e.ID || cur.Place != "Studio Demo · Zaal B" || cur.Rev != e.Rev+1 {
		t.Fatal("appointment not updated in place")
	}
	want(t, b.do("PUT", path(e), q, nil), 409)
	q["event_rev"], q["start"], q["until"] = f.Rev, "18:00", "20:00"
	want(t, b.do("PUT", path(f), q, nil), 409)
	q["until"] = "00:00"
	want(t, b.do("PUT", path(f), q, nil), 400)
	q["until"] = "19:00"
	want(t, b.do("PUT", path(f), q, nil), 200)
	costs := "/api/wbw/events/" + itoa(e.ID)
	var page struct {
		Venue *store.VenueChoice `json:"venue"`
	}
	want(t, a.do("GET", costs, nil, &page), 200)
	if page.Venue == nil || page.Venue.Amount != 4500 {
		t.Fatal("no approved price")
	}
	payer := memberID(t, a)
	charge := map[string]any{"venue_rev": 1, "description": "Studio", "payer": payer, "amount": 4500, "pot": true}
	want(t, a.do("POST", costs+"/expenses", charge, nil), 201)
	charge["pot"] = false
	charge["parts"] = []map[string]any{{"member": payer, "weight": 2}, {"member": memberID(t, b), "weight": 2}}
	want(t, b.do("POST", costs+"/expenses", charge, nil), 409)
	var n int
	if err := st.DB.QueryRow("SELECT count(*) FROM wbw_expenses WHERE event_id=?", e.ID).Scan(&n); err != nil || n != 0 {
		t.Fatal("duplicate expense")
	}
	if _, err := st.DB.Exec("UPDATE events SET start='20:00',place='Park',rev=rev+1 WHERE id=?", e.ID); err != nil {
		t.Fatal(err)
	}
	var got struct {
		Choice store.VenueChoice `json:"choice"`
	}
	want(t, b.do("GET", path(e), nil, &got), 200)
	if !got.Choice.Review || !got.Choice.Paid {
		t.Fatal("changed time needs review, keep payment")
	}
	want(t, b.do("PUT", path(e), map[string]any{"event_rev": cur.Rev + 1, "rev": got.Choice.Rev, "phase": "lost"}, &cur), 200)
	if cur.Place != "Park" || cur.State == "geschrapt" {
		t.Fatal("lost room removed newer place or cancelled rehearsal")
	}
}
