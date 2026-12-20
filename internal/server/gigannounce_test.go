package server

import (
	"context"
	"github.com/stronk-dev/akkoord/internal/store"
	"strings"
	"testing"
	"time"
)

func TestAnnounceGig(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	other, _ := st.CreateWorkspace(ctx, "De Brug")
	a := joined(t, ts, st, ws, "Mira")
	b := joined(t, ts, st, other, "Rik")
	makeAdmin(t, st, a)
	p := seedPlein(t, a, "Gitaar", "onderwerp", "", "muzikanten")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	want(t, b.do("PUT", "/api/scene/follow/"+itoa(ws), map[string]bool{"on": true}, nil), 200)
	plan := func(day int) store.Event {
		var ev store.Event
		want(t, a.do("POST", "/api/planner/events", map[string]string{"day": time.Now().AddDate(0, 0, day).Format(time.DateOnly), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Privéplek"}, &ev), 201)
		return ev
	}
	ev := plan(3)
	path := "/api/scene/events/" + itoa(ev.ID)
	req := map[string]any{"scene": true, "followers": true, "public": true, "region": "utrecht", "plein": p.ID, "rev": ev.Rev, "blurb": "Dansavond"}
	want(t, b.do("PUT", path+"/announce", req, nil), 404)
	var shown store.SceneEvent
	want(t, a.do("PUT", path+"/announce", req, &shown), 200)
	want(t, a.do("PUT", path+"/announce", req, nil), 409)
	if !shown.Public || shown.Visibility != "hub" {
		t.Fatal(shown)
	}
	if code, body := raw(t, b, path); code != 200 || strings.Contains(body, "Privéplek") || strings.Contains(body, "announcement") {
		t.Fatal("private details in scene", code)
	}
	gigs, err := st.PageGigs(ctx, ws, true, true)
	if err != nil || len(gigs) != 1 || gigs[0].Place != "" {
		t.Fatal(gigs, err)
	}
	var notices int
	if err := st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE event_id=? AND what='announced'", ev.ID).Scan(&notices); err != nil || notices != 1 {
		t.Fatal(notices, err)
	}
	checkBell := func(show bool) {
		t.Helper()
		var ns []store.Notice
		want(t, b.do("GET", "/api/notices", nil, &ns), 200)
		var alerts int
		for _, n := range ns {
			if n.Kind == "scene-event" && n.What == "announced" && n.Event == ev.ID {
				alerts++
			}
		}
		if (show && alerts != 1) || (!show && alerts != 0) {
			t.Fatalf("announcements in bell: %d, want visible %t", alerts, show)
		}
	}
	checkBell(true)
	next := plan(7)
	if code, body := raw(t, a, "/api/scene/events/"+itoa(next.ID)); code != 200 || !strings.Contains(body, `"last_announcement":{"scene":true,"public":true,"followers":true,"plein":`+itoa(p.ID)) {
		t.Fatal(body)
	}
	req["rev"] = next.Rev
	want(t, a.do("PUT", "/api/scene/events/"+itoa(next.ID)+"/announce", req, nil), 429)
	if e, _ := st.SceneEvent(ctx, next.ID); e.Public || e.Visibility == "hub" {
		t.Fatal("rejected promo also published", e)
	}
	// A repeat save never sends a second alert. Withdrawing the gig removes
	// the original from the same feed used for the bell, mail and push.
	req["rev"] = ev.Rev
	req["scene_rev"] = shown.SceneRev
	req["plein"] = 0
	want(t, a.do("PUT", path+"/announce", req, &shown), 200)
	checkBell(true)
	req["scene_rev"] = shown.SceneRev
	req["followers"], req["scene"], req["public"] = false, false, false
	want(t, a.do("PUT", path+"/announce", req, nil), 200)
	checkBell(false)
	if gigs, err := st.PageGigs(ctx, ws, true, true); err != nil || len(gigs) != 0 {
		t.Fatal(gigs, err)
	}
}
