package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestSceneForYou(t *testing.T) {
	now := time.Now()
	monday := now.AddDate(0, 0, (8-int(now.Weekday()))%7)
	ts, st := setupWith(t, withNow(func() time.Time { return monday }))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	other, _ := st.CreateWorkspace(ctx, "De Brug")
	a := joined(t, ts, st, ws, "Mira")
	b := joined(t, ts, st, other, "Rik")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	aged(t, st, ws)
	cardOn(t, b, "Rik")
	var post store.Post
	want(t, a.do("POST", "/api/prikbord", gezocht("basgitaar"), &post), 201)
	const path = "/api/scene/voorjou"
	var result struct {
		Week, Calls []sceneStep
		Extra       []sceneWeekStep `json:"more_evenings"`
	}
	want(t, a.do("GET", path, nil, &result), 200)
	if len(result.Calls) != 1 || len(result.Week) != 0 {
		t.Fatal(result)
	}
	want(t, b.do("GET", path, nil, &result), 200)
	if len(result.Week) != 1 || len(result.Calls) != 0 {
		t.Fatal(result)
	}
	for i := range 7 {
		var ev store.Event
		want(t, a.do("POST", "/api/planner/events", map[string]string{"day": monday.AddDate(0, 0, i).Format(time.DateOnly), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Privéplek"}, &ev), 201)
		want(t, a.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]string{"visibility": "hub", "kind": "open", "region": "amsterdam", "address": "Geheim adres"}, nil), 200)
	}
	want(t, b.do("GET", path, nil, &result), 200)
	if len(result.Week) != 1 {
		t.Fatal(result.Week)
	}
	want(t, b.do("GET", path+"?overal=1", nil, &result), 200)
	if len(result.Week) != 5 || len(result.Extra) != 2 || !strings.Contains(result.Week[0].Title, "repetitie") {
		t.Fatal(result.Week)
	}
	if _, body := raw(t, b, path+"?overal=1"); strings.Contains(body, "Geheim adres") || strings.Contains(body, "Privéplek") {
		t.Fatal(body)
	}
}

func TestSceneEveningWeeks(t *testing.T) {
	now := time.Now()
	monday := now.AddDate(0, 0, (8-int(now.Weekday()))%7)
	ts, st := setupWith(t, withNow(func() time.Time { return monday.AddDate(0, 0, 3) }))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	other, _ := st.CreateWorkspace(ctx, "De Brug")
	host, player := joined(t, ts, st, ws, "Mira"), joined(t, ts, st, other, "Rik")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	aged(t, st, ws)
	cardOn(t, player, "Rik")
	cardOn(t, host, "Mira")
	for _, d := range []int{6, 7, 8, 9, 13, 14} {
		var ev store.Event
		want(t, host.do("POST", "/api/planner/events", map[string]string{"day": monday.AddDate(0, 0, d).Format(time.DateOnly), "part": "avond", "kind": "optreden", "state": "bevestigd"}, &ev), 201)
		visibility, region := "hub", "utrecht"
		if d == 8 {
			visibility = "aanhang"
		}
		if d == 9 {
			region = "amsterdam"
		}
		want(t, host.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]any{"visibility": visibility, "region": region, "kind": "jam", "instruments": map[string]int{"bas": 2}, "address": "Privéstraat 5"}, nil), 200)
		if d == 13 {
			want(t, player.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "meespelen", "instrument": "bas", "rules": true}, nil), 200)
		}
	}
	var gig store.Event
	want(t, host.do("POST", "/api/planner/events", map[string]string{"day": monday.AddDate(0, 0, 4).Format(time.DateOnly), "part": "middag", "kind": "optreden", "state": "bevestigd"}, &gig), 201)
	want(t, host.do("PUT", "/api/scene/events/"+itoa(gig.ID), map[string]string{"visibility": "hub", "region": "utrecht", "kind": "gig"}, nil), 200)
	var result struct {
		Week []sceneWeekStep
		Next []sceneWeekStep `json:"next_week"`
	}
	want(t, host.do("GET", "/api/scene/voorjou", nil, &result), 200)
	if len(result.Week) != 2 || result.Week[0].Kind != "optreden" || !result.Week[0].Host || !result.Week[1].Host || result.Week[1].Spot || strings.Contains(result.Week[1].Hint, "plek voor") {
		t.Fatalf("expected own gig and jam without an invitation: %+v", result.Week)
	}
	result.Week, result.Next = nil, nil
	want(t, player.do("GET", "/api/scene/voorjou", nil, &result), 200)
	if len(result.Week) != 1 || len(result.Next) != 2 {
		t.Fatalf("unexpected evenings: %+v", result)
	}
	for i, r := range append(result.Week, result.Next...) {
		day := monday.AddDate(0, 0, []int{6, 7, 13}[i]).Format(time.DateOnly)
		if r.Day != day || r.Kind != "jam" || r.Going != (i == 2) || r.Spot != (i != 2) || strings.Contains(r.Hint, "Privéstraat") {
			t.Errorf("day %s: %+v", day, r)
		}
	}
	want(t, player.do("GET", "/api/scene/voorjou?overal=1", nil, &result), 200)
	if len(result.Next) != 3 {
		t.Fatalf("widening the region must preserve audience limits: %+v", result.Next)
	}
}
