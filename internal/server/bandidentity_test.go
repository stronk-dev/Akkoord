package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestBandIdentity(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Kreek")
	other, _ := st.CreateWorkspace(ctx, "De Gracht")
	a := joined(t, ts, st, ws, "Adel")
	b := joined(t, ts, st, other, "Luuk")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	// Existing directory and booking values were never approved for /p/.
	want(t, a.do("PUT", "/api/directory/profile", map[string]any{"city": "Oudeplaats", "style": "Oude stijl", "listed": true, "about": "Alleen in de gids"}, nil), 200)
	offer := map[string]any{"on": true, "region": "utrecht", "kinds": []string{"feest"}}
	want(t, a.do("PUT", "/api/band/boekbaar", offer, nil), 200)
	rev := func() int64 {
		var page struct {
			Rev int64 `json:"profile_rev"`
		}
		want(t, a.do("GET", "/api/band/page", nil, &page), 200)
		return page.Rev
	}
	base := rev()
	pub := map[string]bool{"on": true, "bio": false}
	form := map[string]any{"profile_rev": base, "bio": "Bandtekst", "city": "Gidsplaats", "genres": []string{"folk", "soul"}, "region": "amsterdam", "public": pub}
	var page store.BandPage
	want(t, a.do("PUT", "/api/band/page", form, &page), 200)
	want(t, a.do("PUT", "/api/band/page", map[string]any{"profile_rev": base, "bio": "Verouderd", "city": "Fout"}, nil), 409)
	directory := func() store.Profile {
		var rows []store.Profile
		want(t, b.do("GET", "/api/directory", nil, &rows), 200)
		if len(rows) != 1 {
			t.Fatalf("directory: %+v", rows)
		}
		return rows[0]
	}
	if p := directory(); p.About != "Alleen in de gids" || p.Style != "Oude stijl" || p.City != "Gidsplaats" {
		t.Fatal(p)
	}
	if bk := st.BoekbaarOf(ctx, ws); bk.Region != "utrecht" || !bk.On {
		t.Fatal(bk)
	}
	public := func() string {
		code, body, _ := pubGet(t, ts.URL+"/p/"+page.Public.Slug, nil)
		if code != 200 || strings.Contains(body, "Gidsplaats") || strings.Contains(body, "Alleen in de gids") || strings.Contains(body, "Oude stijl") {
			t.Fatal("guide information on public page", code)
		}
		return body
	}
	if html := public(); strings.Contains(html, "Bandtekst") || !strings.Contains(html, "folk") {
		t.Fatal("wrong public fields")
	}
	want(t, a.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "use_profile": true, "city": "Vervalst", "about": "Vervalst"}, nil), 200)
	if p := directory(); p.Style != "folk, soul" || p.About != "Bandtekst" || p.City != "Gidsplaats" {
		t.Fatal(p)
	}
	offer["use_profile"] = true
	want(t, a.do("PUT", "/api/band/boekbaar", offer, nil), 409)
	offer["region"] = "amsterdam"
	want(t, a.do("PUT", "/api/band/boekbaar", offer, nil), 200)
	form["profile_rev"] = rev()
	form["bio"] = "Samen spelen"
	form["region"] = ""
	pub["bio"] = true
	want(t, a.do("PUT", "/api/band/page", form, nil), 400)
	if directory().About != "Bandtekst" {
		t.Fatal("invalid region committed the bio")
	}
	form["region"] = "utrecht"
	want(t, a.do("PUT", "/api/band/page", form, nil), 200)
	if p := directory(); p.About != "Samen spelen" || st.BoekbaarOf(ctx, ws).Region != "utrecht" || !strings.Contains(public(), "Samen spelen") {
		t.Fatal("profile edit did not reach all enabled destinations", p)
	}
	want(t, a.do("PUT", "/api/directory/profile", map[string]any{"listed": false, "use_profile": true}, nil), 200)
	var rows []store.Profile
	want(t, b.do("GET", "/api/directory", nil, &rows), 200)
	if len(rows) != 0 || !st.BoekbaarOf(ctx, ws).On || !strings.Contains(public(), "Samen spelen") {
		t.Fatal("listing switch affected another audience")
	}
	want(t, b.do("GET", "/api/directory/"+itoa(ws), nil, nil), 404)
}

func TestGigAudienceRetiresPageMark(t *testing.T) {
	ctx := context.Background()
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(ctx, "De Kreek")
	a := joined(t, ts, st, ws, "Mira")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	var event store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]string{"day": "2099-03-14", "part": "avond", "kind": "optreden", "state": "bevestigd", "place": "Priveadres", "note": "Speelplan", "start": "20:30"}, &event), 201)
	id := itoa(event.ID)
	path := "/api/scene/events/" + id + "/announce"
	pagePath := "/api/band/page/gigs/" + id
	want(t, a.do("PUT", pagePath, map[string]bool{"public": true}, nil), 204)
	// The old public mark is dormant while the page is off.
	req := map[string]any{"rev": event.Rev, "aanhang": true}
	var gig store.SceneEvent
	want(t, a.do("PUT", path, req, &gig), 200)
	want(t, a.do("PUT", pagePath, map[string]bool{"public": true}, nil), 409)
	var page store.BandPage
	want(t, a.do("PUT", "/api/band/page", map[string]any{"public": map[string]bool{"on": true, "gigs": true}}, &page), 200)
	check := func(shared, public bool) {
		t.Helper()
		list, err := st.PageGigs(ctx, ws, true, false)
		if err != nil || (len(list) > 0) != shared || len(list) > 0 && list[0].Place != "" {
			t.Fatal(list, err)
		}
		code, ics, _ := pubGet(t, ts.URL+"/p/"+page.Public.Slug+"/agenda.ics", nil)
		if code != 200 || strings.Contains(ics, "BEGIN:VEVENT") != public || strings.Contains(ics, "Priveadres") || strings.Contains(ics, "Speelplan") {
			t.Fatal(code, ics)
		}
	}
	check(false, false)
	req["scene_rev"], req["aanhang"], req["scene"] = gig.SceneRev, false, true
	want(t, a.do("PUT", path, req, &gig), 200)
	check(true, false)
	req["scene_rev"], req["public"] = gig.SceneRev, true
	want(t, a.do("PUT", path, req, &gig), 200)
	check(true, true)
	req["scene_rev"], req["scene"], req["public"] = gig.SceneRev, false, false
	want(t, a.do("PUT", path, req, &gig), 200)
	check(false, false)
}
