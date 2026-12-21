package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestUpcomingAudienceAndReminders(t *testing.T) {
	f := newReleaseFixture(t)
	type item = map[string]any
	at := time.Now().Add(72 * time.Hour).UnixMilli()
	code, r := f.release(item{"recording": f.take, "release_at": at, "title": "Witte rozen", "note": "Withheld note", "audience": "aanhang"})
	want(t, code, 201)
	if r["announce"] != true {
		t.Fatal("new schedule should be announced")
	}
	id := relID(r)
	path := "/api/releases/" + id
	edit := "/api/band/releases/" + id
	teaser := path + "/upcoming"
	reminder := path + "/reminder"
	var v item
	want(t, f.fan.do("GET", teaser, nil, &v), 200)
	if v["title"] != "Witte rozen" || v["release_at"] != float64(at) {
		t.Fatal(v)
	}
	for _, k := range []string{"audio", "video", "note", "recording", "download", "take_name", "members", "credits", "links", "told_count", "listeners", "own_work", "created_by"} {
		if _, ok := v[k]; ok {
			t.Fatal("leaked", k)
		}
	}
	for _, s := range []string{"", "/audio", "/download", "/comments", "/chat", "/video"} {
		want(t, f.fan.do("GET", path+s, nil, nil), 404)
	}
	for _, c := range []*client{f.banned, f.personal, f.other} {
		want(t, c.do("GET", teaser, nil, nil), 404)
		want(t, c.do("PUT", reminder, item{"on": true}, nil), 404)
	}
	pages := []string{"/api/scene/luisteren?part=binnenkort", "/api/directory/" + itoa(f.ws) + "/channel"}
	checkList := func(show bool) {
		for _, url := range pages {
			var result json.RawMessage
			want(t, f.fan.do("GET", url, nil, &result), 200)
			body := string(result)
			if strings.Contains(body, "Witte rozen") != show || strings.Contains(body, "Withheld note") || strings.Contains(body, "/audio") {
				t.Fatal(url, body)
			}
		}
	}
	checkList(true)
	want(t, f.fan.do("PUT", reminder, item{"on": true}, nil), 200)
	want(t, f.a.do("PUT", edit, item{"announce": false}, nil), 200)
	want(t, f.fan.do("GET", teaser, nil, nil), 404)
	checkList(false)
	want(t, f.a.do("PUT", edit, item{"announce": true, "audience": "scene"}, nil), 200)
	checkList(true)
	for _, c := range []*client{f.fan, f.other} {
		for _, on := range []bool{true, false, true, true} {
			want(t, c.do("PUT", reminder, item{"on": on}, nil), 200)
			var view item
			want(t, c.do("GET", teaser, nil, &view), 200)
			if view["reminded"] != on {
				t.Fatal(view)
			}
		}
		if len(followNotices(t, c)) != 0 {
			t.Fatal("early notice")
		}
	}
	if _, err := f.st.DB.Exec("UPDATE releases SET release_at=1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	s := &server{st: f.st, hub: newHub()}
	s.publishScheduled(context.Background())
	s.publishScheduled(context.Background())
	for _, c := range []*client{f.fan, f.other} {
		if n := followNotices(t, c); len(n) != 1 || n[0].Count != 1 {
			t.Fatal("wrong notice count", n)
		}
		want(t, c.do("GET", teaser, nil, nil), 404)
		want(t, c.do("GET", path, nil, nil), 200)
	}
	var n int
	if err := f.st.DB.QueryRow("SELECT count(*) FROM release_reminders WHERE release_id=?", id).Scan(&n); err != nil || n != 0 {
		t.Fatal("stale reminders", n, err)
	}
}

func TestUpcomingPublicBand(t *testing.T) {
	f := newPublicFixture(t)
	type item = map[string]any
	want(t, f.a.do("PUT", "/api/band/releases/"+f.id, item{"state": "withdrawn"}, nil), 200)
	code, r := f.release(item{"recording": f.take, "audience": "public", "title": "Branding", "note": "Withheld note", "rights": true, "own_work": true, "release_at": time.Now().Add(72 * time.Hour).UnixMilli()})
	want(t, code, 201)
	check := func(show bool) {
		status, html, _ := pubGet(t, f.ts.URL+"/p/"+f.slug, nil)
		if status != 200 || strings.Contains(html, "Branding") != show || show && !strings.Contains(html, "Binnenkort") || strings.Contains(html, "Withheld note") {
			t.Fatal("public announcement", status, show)
		}
		status, _, _ = pubGet(t, f.ts.URL+"/p/"+f.slug+"/r/"+relID(r)+"/audio", nil)
		want(t, status, 404)
	}
	check(true)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(r), item{"announce": false}, nil), 200)
	check(false)
}
