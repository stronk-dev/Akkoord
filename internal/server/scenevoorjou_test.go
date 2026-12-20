package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestSceneForYou(t *testing.T) {
	ts, st := setup(t)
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
	var result struct{ Week, Calls []sceneStep }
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
		want(t, a.do("POST", "/api/planner/events", map[string]string{"day": time.Now().AddDate(0, 0, i).Format(time.DateOnly), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Privéplek"}, &ev), 201)
		want(t, a.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]string{"visibility": "hub", "kind": "open", "region": "amsterdam", "address": "Geheim adres"}, nil), 200)
	}
	want(t, b.do("GET", path, nil, &result), 200)
	if len(result.Week) != 1 {
		t.Fatal(result.Week)
	}
	want(t, b.do("GET", path+"?overal=1", nil, &result), 200)
	if len(result.Week) != 5 || !strings.Contains(result.Week[0].Title, "repetitie") {
		t.Fatal(result.Week)
	}
	if _, body := raw(t, b, path+"?overal=1"); strings.Contains(body, "Geheim adres") || strings.Contains(body, "Privéplek") {
		t.Fatal(body)
	}
}
