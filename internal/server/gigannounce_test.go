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
	var refusal struct{ Code, Error string }
	want(t, a.do("PUT", path+"/announce", req, &refusal), 409)
	if refusal.Code != "gig_stale" || !strings.Contains(refusal.Error, "gewijzigd") {
		t.Fatal(refusal)
	}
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
	want(t, a.do("PUT", "/api/scene/events/"+itoa(next.ID)+"/announce", req, &refusal), 429)
	if refusal.Code != "gig_promo" || !strings.Contains(refusal.Error, "promo") {
		t.Fatal(refusal)
	}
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

func TestSpelenSupport(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	other, _ := st.CreateWorkspace(ctx, "De Brug")
	host := joined(t, ts, st, ws, "Mira")
	player := joined(t, ts, st, other, "Rik")
	sub := joined(t, ts, st, other, "Jasmijn")
	setTierDB(t, st, sub, store.TierInvaller)
	aged(t, st, ws)
	trusted(t, st, host, sub)
	plan := func(offset int) store.Event {
		var e store.Event
		want(t, host.do("POST", "/api/planner/events", map[string]string{"day": time.Now().AddDate(0, 0, offset).Format(time.DateOnly), "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Priveplek", "note": "Eigen notitie"}, &e), 201)
		return e
	}
	event := plan(3)
	path := "/api/scene/events/" + itoa(event.ID)
	data := map[string]any{"support": true, "support_text": "Een opener voor de avond", "rev": event.Rev, "region": "utrecht", "blurb": "Afgeschermde tekst"}
	var shown store.SceneEvent
	want(t, host.do("PUT", path+"/announce", data, &shown), 200)
	want(t, player.do("GET", path, nil, nil), 404)
	list := board(t, player, "?section=support")
	if len(list.Posts) != 1 {
		t.Fatalf("support: %+v", list)
	}
	post := list.Posts[0]
	if post.Text != "Een opener voor de avond" || post.Band != ws || post.Region != "utrecht" || onBoard(board(t, player, "?section=prikbord"), post.ID) {
		t.Fatal(post)
	}
	if code, body := raw(t, player, "/api/prikbord/"+itoa(post.ID)); code != 200 || strings.Contains(body, "Priveplek") || strings.Contains(body, "Afgeschermde") || strings.Contains(body, "Eigen notitie") {
		t.Fatal("private gig leaked", code, body)
	}
	data["scene_rev"] = shown.SceneRev
	want(t, host.do("PUT", path+"/announce", data, &shown), 200)
	if ps := board(t, player, "?section=support").Posts; len(ps) != 1 || ps[0].ID != post.ID {
		t.Fatal("repeat announcement created a duplicate")
	}
	another := plan(5)
	want(t, host.do("PUT", "/api/scene/events/"+itoa(another.ID)+"/announce", map[string]any{"rev": another.Rev, "support": true, "scene": true}, nil), 409)
	if e, _ := st.SceneEvent(ctx, another.ID); e.Visibility == "hub" {
		t.Fatal("failed support request also published the gig")
	}
	url := "/api/prikbord/" + itoa(post.ID)
	reply := map[string]string{"text": "Wij spelen een korte set."}
	want(t, sub.do("POST", url+"/react", reply, nil), 403)
	want(t, player.do("POST", url+"/react", reply, nil), 403)
	trusted(t, st, player)
	listBand(t, player, slugOfMember(t, st, player))
	want(t, player.do("POST", url+"/react", reply, nil), 201)
	second := joined(t, ts, st, other, "Roos")
	trusted(t, st, second)
	want(t, second.do("POST", url+"/react", reply, nil), 409)
	var page struct{ Reactions []store.PostReaction }
	want(t, host.do("GET", url, nil, &page), 200)
	if len(page.Reactions) != 1 || page.Reactions[0].Band != other || page.Reactions[0].Who != "De Brug" || page.Reactions[0].Knows != nil {
		t.Fatalf("not sent as band: %+v", page)
	}
	var pair store.Pair
	want(t, host.do("POST", url+"/reactions/"+itoa(page.Reactions[0].ID), map[string]string{"action": "accept", "mode": "bands"}, &pair), 200)
	if pair.Space == 0 {
		t.Fatal("missing shared space")
	}
	data["support"], data["scene_rev"] = false, shown.SceneRev
	want(t, host.do("PUT", path+"/announce", data, &shown), 200)
	if len(board(t, player, "?section=support").Posts) != 0 {
		t.Fatal("withdrawn request")
	}
	data["support"], data["scene_rev"] = true, shown.SceneRev
	want(t, host.do("PUT", path+"/announce", data, &shown), 200)
	want(t, host.do("PUT", path, map[string]any{"kind": "gig", "visibility": "band", "day": another.Day}, nil), 200)
	if len(board(t, player, "?section=support").Posts) != 0 {
		t.Fatal("old date still advertised")
	}
}

func TestSpelenAvailability(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	other, _ := st.CreateWorkspace(ctx, "De Brug")
	host := joined(t, ts, st, ws, "Mira")
	player := joined(t, ts, st, other, "Rik")
	setTierDB(t, st, player, store.TierInvaller)
	cardOn(t, player, "Rik")
	data := beschikbaar("gitaar")
	data["commitments"] = []string{"jammen", "sessie"}
	var post store.Post
	want(t, player.do("POST", "/api/prikbord", data, &post), 201)
	if onBoard(board(t, host, "?section=prikbord"), post.ID) || !onBoard(board(t, host, "?section=wil-spelen&commitment=sessie"), post.ID) {
		t.Fatal("wrong section")
	}
	if code, body := raw(t, host, "/api/prikbord?section=wil-spelen"); code != 200 || strings.Contains(body, "Rik") || strings.Contains(body, "De Brug") {
		t.Fatal("name before mutual interest", body)
	}
	data["commitments"] = []string{"vast", "jammen"}
	want(t, player.do("PUT", "/api/prikbord/"+itoa(post.ID), data, nil), 200)
	if !onBoard(board(t, host, "?section=prikbord"), post.ID) || !onBoard(board(t, host, "?section=wil-spelen"), post.ID) {
		t.Fatal("mixed availability lost")
	}
}
