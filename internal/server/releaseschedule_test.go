package server

import (
	"context"
	"testing"
	"time"
)

func TestReleaseSchedule(t *testing.T) {
	f := newReleaseFixture(t)
	establishPublisher(t, f)
	ctx := context.Background()
	want(t, f.fan.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]any{"on": true}, nil), 200)
	when := time.Now().Add(24 * time.Hour).UnixMilli()
	bad, _ := f.release(map[string]any{"recording": f.take, "release_at": when - 48*3600000})
	want(t, bad, 400)
	code, r := f.release(map[string]any{"recording": f.take, "title": "De eerste trein", "release_at": when, "audience": "public", "own_work": true, "rights": true, "post": "Nu uit"})
	want(t, code, 201)
	if r["release_at"] != float64(when) || r["post"] != nil || r["public_url"] != nil {
		t.Fatalf("scheduled: %v", r)
	}
	checkTake := func(at int64) {
		t.Helper()
		var view recView
		want(t, f.a.do("GET", "/api/recordings/"+itoa(f.take), nil, &view), 200)
		if view.Release != int64(r["id"].(float64)) || view.ReleaseAt != at {
			t.Fatalf("take release %d scheduled for %d, want %d", view.Release, view.ReleaseAt, at)
		}
		if at != 0 {
			if id, plan := f.st.TakeRelease(ctx, f.take, false); id != 0 || plan != 0 {
				t.Fatal("reservation visible without permission")
			}
		}
	}
	checkTake(when)
	id := relID(r)
	page := "/api/releases/" + id
	want(t, f.b.do("GET", page, nil, nil), 200)
	makeAdmin(t, f.st, f.a)
	var preview testPreview
	want(t, f.a.do("POST", "/api/band/releases/secret-links/"+id, map[string]int{}, &preview), 201)
	audio := previewURL(t, f.ts.URL, preview.Path)
	status, _, _ := pubGet(t, audio, map[string]string{"Range": "bytes=0-1"})
	want(t, status, 206)
	s := &server{st: f.st, hub: newHub()}
	s.publishScheduled(ctx)
	for _, who := range []*client{f.fan, f.other} {
		for _, suffix := range []string{"", "/audio", "/cover", "/download", "/comments"} {
			code, _, _ := who.raw("GET", page+suffix, nil, nil)
			want(t, code, 404)
		}
	}
	if _, ok := s.publicRelease(ctx, f.ws, int64(r["id"].(float64))); ok {
		t.Fatal("public before launch")
	}
	checkPosts := func(wantCount int) {
		var n int
		if err := f.st.DB.QueryRow(`SELECT count(*) FROM conversations WHERE scope='kanaal' AND release_id=?`, id).Scan(&n); err != nil || n != wantCount {
			t.Fatalf("channel posts %v %d", err, n)
		}
	}
	checkPosts(0)
	if len(followNotices(t, f.fan)) != 0 {
		t.Fatal("notice before launch")
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+id, map[string]any{"release_at": when + 60000}, nil), 200)
	if _, err := f.st.DB.Exec("UPDATE releases SET release_at=1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	s.publishScheduled(ctx)
	s.publishScheduled(ctx)
	checkPosts(1)
	checkTake(0)
	if notices := followNotices(t, f.fan); len(notices) != 1 || notices[0].Count != 1 {
		t.Fatalf("expected one launch notice: %+v", notices)
	}
	want(t, f.fan.do("GET", page, nil, nil), 200)
	if _, ok := s.publicRelease(ctx, f.ws, int64(r["id"].(float64))); !ok {
		t.Fatal("not public after launch")
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+id, map[string]any{"release_at": when}, nil), 400)
}
