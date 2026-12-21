package server

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestReleaseMasterSource(t *testing.T) {
	f := newReleaseFixture(t)
	ctx := context.Background()
	setTierDB(t, f.st, f.c, store.TierInvaller)
	type fields = map[string]any
	master := upTrack(t, f.a, fields{"name": "Lichtjaar", "kind": "home", "origin": "studio", "release_master": true})
	f.jobs.waitIdle()
	if _, err := f.st.DB.Exec("UPDATE recordings SET duration=12 WHERE id=?", master.ID); err != nil {
		t.Fatal(err)
	}
	req := fields{"recording": master.ID, "song_id": f.song, "title": "Lichtjaar", "audience": "aanhang", "include_followers": true}
	code, _ := f.release(req)
	want(t, code, 404)
	picker := func(release bool, n int) {
		t.Helper()
		var rows []store.PageTake
		q := "/api/band/page/takes?q=Lichtjaar"
		if release {
			q += "&purpose=release"
		}
		want(t, f.a.do("GET", q, nil, &rows), 200)
		if len(rows) != n || n > 0 && rows[0].ID != master.ID {
			t.Fatalf("picker %s returned %+v", q, rows)
		}
	}
	picker(true, 0)
	share(t, f.a, master.ID)
	picker(true, 1)
	picker(false, 0)
	want(t, f.other.do("PUT", "/api/scene/follow/"+itoa(f.ws), fields{"on": true}, nil), 200)
	code, rel := f.release(req)
	if code != 201 {
		t.Fatalf("shared studio master release: %d %v", code, rel)
	}
	path := "/api/releases/" + relID(rel)
	source := "/api/recordings/" + itoa(master.ID)
	r, err := f.st.Recording(ctx, f.ws, master.ID)
	if err != nil || !r.Master || r.Song != f.song || r.Take || r.ForAanhang || r.Origin != "studio" {
		t.Fatalf("source: %+v %v", r, err)
	}
	var chapters []recChapter
	if json.Unmarshal(r.Chapters, &chapters) != nil || len(chapters) != 1 || chapters[0].Song != f.song || !validChapterID(chapters[0].ID) || chapters[0].End != 12 {
		t.Fatalf("master chapter: %s", r.Chapters)
	}
	// Clearing the label or declaring original work never authorizes
	// listeners to access the source via a shared space or a jam.
	r.Master, r.OwnWork = false, true
	if !r.ReleaseMaster || mayShareTrack(r, shareSpace) || mayShareTrack(r, shareJam) || shareableRec(r, "", false) {
		t.Fatal("master escaped through a separate sharing path")
	}
	for _, c := range []*client{f.fan, f.other} {
		want(t, c.do("GET", path, nil, nil), 200)
		code, body, _ := c.raw("GET", path+"/audio", nil, nil)
		if code != 200 || len(body) == 0 {
			t.Fatalf("listener cannot play the release: %d", code)
		}
	}
	want(t, f.b.do("GET", source, nil, nil), 200)
	for _, c := range []*client{f.fan, f.other, f.c} {
		for _, suffix := range []string{"", "/audio", "/download"} {
			code, _, _ := c.raw("GET", source+suffix, nil, nil)
			if code == 200 || code == 206 {
				t.Fatalf("master source disclosed at %s", suffix)
			}
		}
		var list []trackDoc
		c.do("GET", "/api/recordings", nil, &list)
		for _, x := range list {
			if x.ID == master.ID {
				t.Fatal("master in listener list")
			}
		}
	}
	if _, err := f.st.DB.Exec("UPDATE recordings SET visibility='private' WHERE id=?", master.ID); err != nil {
		t.Fatal(err)
	}
	want(t, f.fan.do("GET", path, nil, nil), 404)
	code, _, _ = f.fan.raw("GET", path+"/audio", nil, nil)
	want(t, code, 404)
}

func TestReleaseScheduledMaster(t *testing.T) {
	f := newReleaseFixture(t)
	master := upTrack(t, f.a, map[string]any{"name": "Regen", "kind": "home", "origin": "studio", "release_master": true})
	share(t, f.a, master.ID)
	code, rel := f.release(map[string]any{"recording_id": master.ID, "song_id": f.song, "release_at": time.Now().Add(time.Hour).UnixMilli()})
	want(t, code, 201)
	path := "/api/releases/" + relID(rel)
	want(t, f.fan.do("GET", path, nil, nil), 404)
	if _, err := f.st.DB.Exec("UPDATE releases SET release_at=1 WHERE id=?", relID(rel)); err != nil {
		t.Fatal(err)
	}
	s := &server{st: f.st, hub: newHub()}
	s.publishScheduled(context.Background())
	want(t, f.fan.do("GET", path, nil, nil), 200)
}
