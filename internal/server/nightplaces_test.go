package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The jam board (nightplaces.go): the host moves a player into a round by
// tap (a sign-up or a walk-in, on their own instrument), leaves a place
// open for the house band, or gives it back to the rotation. Only the
// night's hosts see or set places; a player who signs off or a walk-in
// taken off the list leaves their places; places go with the night.

type placesPage struct {
	Places  []store.NightPlace `json:"places"`
	Walkins []store.WalkIn     `json:"walkins"`
	RSVPs   []store.RSVP       `json:"rsvps"`
}

func placesOf(t *testing.T, c *client, id int64) (placesPage, string) {
	t.Helper()
	var raw json.RawMessage
	want(t, c.do("GET", "/api/scene/events/"+itoa(id), nil, &raw), 200)
	var p placesPage
	json.Unmarshal(raw, &p)
	return p, string(raw)
}

func TestNightPlaces(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	maan, _ := st.CreateWorkspace(ctx, "De Maan")
	zon, _ := st.CreateWorkspace(ctx, "De Zon")
	ster, _ := st.CreateWorkspace(ctx, "De Ster")
	iris := joined(t, ts, st, maan, "Iris") // the host
	bo := joined(t, ts, st, zon, "Bo")      // signed up on gitaar
	cas := joined(t, ts, st, ster, "Cas")   // signed up on drums
	trusted(t, st, bo)
	trusted(t, st, cas)
	today := time.Now().Format(time.DateOnly)
	var ev store.Event
	if code := iris.do("POST", "/api/planner/events", map[string]any{"kind": "optreden", "part": "avond", "day": today, "start": "20:00"}, &ev); code != 201 {
		t.Fatal(code)
	}
	path := "/api/scene/events/" + itoa(ev.ID)
	if code := iris.do("PUT", path, map[string]any{"visibility": "hub", "kind": "jam", "instruments": map[string]int{"gitaar": 0, "drums": 0},
		"rev": ev.Rev, "scene_rev": 0}, nil); code != 200 {
		t.Fatalf("jam = %d", code)
	}
	want(t, bo.do("PUT", path+"/rsvp", map[string]any{"category": "meespelen", "instrument": "gitaar", "show_name": true, "rules": true}, nil), 200)
	want(t, cas.do("PUT", path+"/rsvp", map[string]any{"category": "meespelen", "instrument": "drums", "show_name": true, "rules": true}, nil), 200)
	var femke store.WalkIn
	want(t, iris.do("POST", path+"/walkins", map[string]any{"name": "Femke", "instrument": "gitaar"}, &femke), 200)
	p, _ := placesOf(t, iris, ev.ID)
	var boID, casID int64
	for _, r := range p.RSVPs {
		switch r.Name {
		case "Bo":
			boID = r.ID
		case "Cas":
			casID = r.ID
		}
	}
	if boID == 0 || casID == 0 || p.Places == nil || len(p.Places) != 0 {
		t.Fatalf("host page before any place: rsvps %+v places %+v", p.RSVPs, p.Places)
	}

	// Femke (a walk-in) goes first on guitar, before Bo.
	put := func(c *client, body map[string]any) int { return c.do("PUT", path+"/places", body, nil) }
	want(t, put(iris, map[string]any{"step": "r0", "instrument": "gitaar", "player": -femke.ID}), 200)
	// Round 1: the drums stay open for the house band.
	want(t, put(iris, map[string]any{"step": "r1", "instrument": "drums", "player": 0}), 200)
	// Moving again replaces the place.
	want(t, put(iris, map[string]any{"step": "r1", "instrument": "gitaar", "player": -femke.ID}), 200)
	want(t, put(iris, map[string]any{"step": "r1", "instrument": "gitaar", "player": boID}), 200)
	p, _ = placesOf(t, iris, ev.ID)
	got := map[string]int64{}
	for _, x := range p.Places {
		got[x.Step+"/"+x.Instrument] = x.Player
	}
	if len(got) != 3 || got["r0/gitaar"] != -femke.ID || got["r1/drums"] != 0 || got["r1/gitaar"] != boID {
		t.Fatalf("places = %+v", p.Places)
	}

	// Only on their own instrument, only people of this night, a known step.
	want(t, put(iris, map[string]any{"step": "r2", "instrument": "drums", "player": boID}), 400)
	want(t, put(iris, map[string]any{"step": "r2", "instrument": "drums", "player": -femke.ID}), 400)
	want(t, put(iris, map[string]any{"step": "r2", "instrument": "gitaar", "player": 999999}), 400)
	want(t, put(iris, map[string]any{"step": "x2", "instrument": "gitaar", "player": boID}), 400)
	want(t, put(iris, map[string]any{"step": "r-1", "instrument": "gitaar", "player": boID}), 400)
	want(t, put(iris, map[string]any{"step": "s999999", "instrument": "gitaar", "player": boID}), 400)
	want(t, put(iris, map[string]any{"step": "r2", "instrument": "", "player": 0}), 400)

	// A song of the pool is a step too.
	var pool struct {
		ID int64 `json:"id"`
	}
	want(t, iris.do("POST", path+"/pool", map[string]any{"title": "Stormy Monday"}, &pool), 201)
	want(t, put(iris, map[string]any{"step": "s" + itoa(pool.ID), "instrument": "drums", "player": casID}), 200)

	// Only the host: a player can neither set nor read places.
	want(t, put(bo, map[string]any{"step": "r3", "instrument": "gitaar", "player": boID}), 403)
	want(t, bo.do("DELETE", path+"/places?step=r0&instrument=gitaar", nil, nil), 403)
	_, raw := placesOf(t, bo, ev.ID)
	if strings.Contains(raw, `"places"`) || strings.Contains(raw, "Femke") {
		t.Fatalf("a player sees the board: %s", raw)
	}

	// Automatisch: the place goes back to the rotation.
	want(t, iris.do("DELETE", path+"/places?step=r1&instrument=drums", nil, nil), 204)
	want(t, iris.do("DELETE", path+"/places?step=r1&instrument=drums", nil, nil), 204)
	p, _ = placesOf(t, iris, ev.ID)
	if len(p.Places) != 3 {
		t.Fatalf("after Automatisch = %+v", p.Places)
	}

	// Bo signs off: his places go with him, without anyone cleaning up.
	want(t, bo.do("DELETE", path+"/rsvp", nil, nil), 204)
	p, _ = placesOf(t, iris, ev.ID)
	for _, x := range p.Places {
		if x.Player == boID {
			t.Fatalf("a signed-off player keeps a place: %+v", p.Places)
		}
	}
	// The host takes Cas off (status removed): his place is no longer shown.
	st.DB.Exec(`UPDATE event_rsvps SET status = 'removed' WHERE id = ?`, casID)
	p, _ = placesOf(t, iris, ev.ID)
	if len(p.Places) != 1 || p.Places[0].Player != -femke.ID {
		t.Fatalf("after Cas was taken off = %+v", p.Places)
	}
	// Femke taken off the list: her places go too.
	want(t, iris.do("DELETE", path+"/walkins/"+itoa(femke.ID), nil, nil), 204)
	p, _ = placesOf(t, iris, ev.ID)
	if len(p.Places) != 0 {
		t.Fatalf("a walk-in off the list keeps a place: %+v", p.Places)
	}
	// Places go with the night's walk-ins, 30 days after it.
	want(t, put(iris, map[string]any{"step": "r4", "instrument": "drums", "player": 0}), 200)
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, time.Now().AddDate(0, 0, -store.WalkInKeepDays-1).Format(time.DateOnly), ev.ID)
	st.PurgeWalkIns(ctx)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM event_places`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d places outlived their night", n)
	}
}
