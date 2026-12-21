package server

import (
	"bytes"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func personalVideo(t *testing.T, a *client) mItem {
	t.Helper()
	data := movFile()
	var it mItem
	start := map[string]any{"name": "Solo.mp4", "client_key": "solo", "size": len(data)}
	want(t, a.do("POST", "/api/me/videos", start, &it), 201)
	path := "/api/me/videos/" + itoa(it.ID)
	code, _, _ := a.raw("PUT", path+"/chunk?offset=0", data[:40], nil)
	want(t, code, 200)
	var resumed mItem
	want(t, a.do("POST", "/api/me/videos", start, &resumed), 200)
	if resumed.ID != it.ID || resumed.Received != 40 {
		t.Fatal("personal upload did not resume")
	}
	code, _, _ = a.raw("PUT", path+"/chunk?offset=40", data[40:], nil)
	want(t, code, 200)
	want(t, a.do("POST", path+"/complete", nil, &it), 200)
	if it.State != "ready" || it.Kind != "video" || it.Warn != "" {
		t.Fatalf("personal video %+v", it)
	}
	return it
}

func TestStandaloneBandVideo(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	a, b, x := joined(t, ts, st, ws, "A"), joined(t, ts, st, ws, "B"), joined(t, ts, st, other, "X")
	var song, foreign struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Wolken\n\n[Intro]\nC\n"}, &song), 201)
	want(t, x.do("POST", "/api/songs", map[string]string{"body": "Title: Sterren\n\n[Intro]\nG\n"}, &foreign), 201)
	want(t, a.do("POST", "/api/media", map[string]any{"standalone": true, "song": foreign.ID, "size": 1000}, nil), 404)
	it := upload(t, a, "", "solo", movFile(), map[string]any{"standalone": true, "song": song.ID, "name": "solo.mp4"})
	path := "/api/media/" + itoa(it.ID)
	play := "/api/video/" + itoa(it.ID) + "/play"
	var local videoGrant
	want(t, a.do("GET", play, nil, &local), 200)
	if local != (videoGrant{Via: "akkoord"}) {
		t.Fatal("unexpected external playback")
	}
	for _, c := range []*client{b, x} {
		want(t, c.do("GET", play, nil, nil), 404)
		want(t, c.do("GET", it.Src["s"], nil, nil), 404)
		want(t, c.do("PUT", path+"/move", map[string]string{"to": "band"}, nil), 404)
	}
	var tray struct{ Items []mediaView }
	want(t, a.do("GET", "/api/videos?song="+itoa(song.ID), nil, &tray), 200)
	if len(tray.Items) != 1 || !tray.Items[0].Mine || tray.Items[0].Shared {
		t.Fatalf("tray %+v", tray)
	}
	want(t, b.do("GET", "/api/videos", nil, &tray), 200)
	if len(tray.Items) != 0 {
		t.Fatal("private tray leaked")
	}
	want(t, a.do("POST", "/api/media/share", map[string]any{"ids": []int64{it.ID}}, nil), 200)
	want(t, b.do("GET", it.Src["s"], nil, nil), 200)
	want(t, b.do("GET", play, nil, nil), 200)
	want(t, x.do("GET", play, nil, nil), 404)
	want(t, x.do("GET", it.Src["s"], nil, nil), 404)
	var nights []nightView
	want(t, a.do("GET", "/api/media/nights", nil, &nights), 200)
	if len(nights) != 0 {
		t.Fatal("standalone video made up a session")
	}
	want(t, b.do("PUT", path+"/song", map[string]any{"song": 0, "previous": song.ID}, nil), 409)
	want(t, a.do("PUT", path+"/song", map[string]any{"song": 0, "previous": song.ID}, nil), 204)
	want(t, a.do("PUT", path+"/song", map[string]any{"song": foreign.ID}, nil), 409)
	want(t, b.do("PUT", path+"/song", map[string]any{"song": song.ID}, nil), 204)
	want(t, a.do("PUT", path+"/move", map[string]any{"to": "card"}, nil), 409)
	const night = "n2026-12-12_avond_0"
	want(t, a.do("PUT", "/api/media/night?night="+night, map[string]any{"aanhang": true}, nil), 200)
	move := map[string]any{"to": "night", "night": night}
	want(t, a.do("PUT", path+"/move", move, nil), 409)
	move["guests"] = true
	want(t, a.do("PUT", path+"/move", move, nil), 204)
	if l, _ := list(b, night); len(l.Items) != 1 || l.Items[0].ID != it.ID {
		t.Fatalf("moved item %+v", l)
	}
	want(t, a.do("GET", "/api/videos", nil, &tray), 200)
	if len(tray.Items) != 0 {
		t.Fatal("album item also in standalone list")
	}
	want(t, b.do("GET", "/api/videos?song="+itoa(song.ID), nil, &tray), 200)
	if len(tray.Items) != 1 || tray.Items[0].ID != it.ID {
		t.Fatal("lost song link")
	}
}

func TestStandaloneCardVideo(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "One")
	other, _ := st.CreateWorkspace(ctx, "Two")
	a, x := joined(t, ts, st, ws, "A"), joined(t, ts, st, other, "X")
	it := personalVideo(t, a)
	var release store.Release
	if err := st.DB.QueryRowContext(ctx, `SELECT id, account_id FROM card_recordings WHERE media_id=? AND kind='video'`, it.ID).Scan(&release.CardRecording, &release.Account); err != nil {
		t.Fatal(err)
	}
	release.Title, release.OwnWork, release.Audience = "Wind", true, store.AudScene
	if _, err := st.SaveCardRelease(ctx, release); err != store.ErrNotFound {
		t.Fatalf("video as an audio release: %v", err)
	}
	path := "/api/me/videos/" + itoa(it.ID)
	band := "/api/media/" + itoa(it.ID)
	want(t, x.do("GET", it.Src["s"], nil, nil), 404)
	want(t, a.do("GET", band+"/file?v=s", nil, nil), 404)
	want(t, x.do("PUT", band+"/move", map[string]any{"from_card": true, "to": "band"}, nil), 404)
	card := map[string]any{"on": true, "name": "Mira", "instruments": []string{"zang"}, "bands": []int64{}}
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	cid := cardID(t, a)
	show := map[string]any{"card": cid}
	page := "/api/muzikanten/" + itoa(cid)
	visible := page + "/videos/" + itoa(it.ID) + "?v=s"
	grant := page + "/videos/" + itoa(it.ID) + "?v=play"
	want(t, x.do("GET", path+"/play", nil, nil), 404)
	want(t, a.do("GET", path+"/play", nil, nil), 200)
	want(t, x.do("GET", "/api/video/"+itoa(it.ID)+"/play", nil, nil), 404)
	want(t, x.do("GET", visible, nil, nil), 404)
	want(t, x.do("GET", grant, nil, nil), 404)
	want(t, x.do("PUT", path+"/show", show, nil), 404)
	want(t, a.do("PUT", path+"/show", show, nil), 204)
	want(t, x.do("GET", grant, nil, nil), 200)
	code, body, _ := x.raw("GET", visible, nil, nil)
	if code != 200 || bytes.Contains(body, []byte("xyz")) {
		t.Fatalf("card video %d, metadata present %v", code, bytes.Contains(body, []byte("xyz")))
	}
	want(t, x.do("GET", page+"/videos/"+itoa(it.ID)+"?v=o", nil, nil), 404)
	var p struct{ Videos []shownVideo }
	want(t, x.do("GET", page, nil, &p), 200)
	if len(p.Videos) != 1 || p.Videos[0].Src["s"] != visible {
		t.Fatalf("card %+v", p)
	}
	want(t, a.do("PUT", path+"/show", map[string]any{"card": 0}, nil), 204)
	want(t, x.do("GET", visible, nil, nil), 404)
	want(t, x.do("GET", grant, nil, nil), 404)
	want(t, a.do("PUT", path+"/show", show, nil), 204)
	card["on"] = false
	want(t, a.do("PUT", "/api/me/muzikantkaart", card, nil), 200)
	want(t, x.do("GET", visible, nil, nil), 404)
	want(t, x.do("GET", grant, nil, nil), 404)
	want(t, a.do("GET", it.Src["s"], nil, nil), 200)
	var acct, entry int64
	if err := st.DB.QueryRow("SELECT account_id,id FROM card_recordings WHERE media_id=?", it.ID).Scan(&acct, &entry); err != nil {
		t.Fatal(err)
	}
	if _, err := st.CardRecording(ctx, entry); err == nil {
		t.Fatal("video selected as audio")
	}
	if st.CardRecordingsUsed(ctx, acct) != int64(len(movFile())) {
		t.Fatal("not counted against quota")
	}
	want(t, a.do("PUT", band+"/move", map[string]any{"from_card": true, "to": "band"}, nil), 204)
	want(t, a.do("GET", it.Src["s"], nil, nil), 404)
	want(t, a.do("GET", band+"/file?v=s", nil, nil), 200)
	if st.CardRecordingsUsed(ctx, acct) != 0 {
		t.Fatal("quota reservation left behind")
	}
	want(t, a.do("PUT", band+"/move", map[string]any{"to": "card"}, nil), 204)
	want(t, a.do("GET", it.Src["s"], nil, nil), 200)
	want(t, a.do("DELETE", "/api/me/muzikantkaart", nil, nil), 204)
	want(t, a.do("GET", it.Src["s"], nil, nil), 200)
	want(t, a.do("DELETE", "/api/me/media/"+itoa(it.ID), nil, nil), 204)
	if st.CardRecordingsUsed(ctx, acct) != 0 {
		t.Fatal("delete did not free the video")
	}
}

func TestStandaloneVideoJob(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Mira")
	it := personalVideo(t, a)
	if _, err := st.MediaByID(ctx, 0, it.ID); err == nil {
		t.Fatal("personal video through band endpoint")
	}
	if _, err := st.MediaForJob(ctx, 0, it.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.EnqueueJob(ctx, store.JobSpec{Media: it.ID, Kind: "parts"}); err == nil {
		t.Fatal("ineligible personal job")
	}
	if _, err := st.EnqueueJob(ctx, store.JobSpec{Workspace: ws, Media: it.ID, Kind: "mprep"}); err == nil {
		t.Fatal("personal video as band work")
	}
	if _, err := st.EnqueueJob(ctx, store.JobSpec{Media: it.ID, Kind: "mprep"}); err != nil {
		t.Fatal(err)
	}
	runner := store.LocalRunner{Store: st, ID: "local", Limit: 1, Kinds: []string{"mprep"}}
	j, err := runner.Claim(ctx)
	if err != nil || j.Media != it.ID || j.Workspace != 0 {
		t.Fatalf("personal claim %+v %v", j, err)
	}
	want(t, a.do("PUT", "/api/media/"+itoa(it.ID)+"/move", map[string]any{"from_card": true, "to": "band"}, nil), 409)
	if err := runner.Complete(ctx, j, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec("UPDATE video_policies SET policy='s3' WHERE workspace_id=0"); err != nil {
		t.Fatal(err)
	}
	p, err := st.MediaPlacement(ctx, it.ID)
	if err != nil || p.Policy != "s3" {
		t.Fatalf("personal placement %+v %v", p, err)
	}
	if err := st.ScheduleMediaStorage(ctx, it.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := st.DB.QueryRow("SELECT count(*) FROM jobs WHERE workspace_id IS NULL AND media_id=? AND kind='storage'", it.ID).Scan(&n); err != nil || n != 1 {
		t.Fatalf("personal placement queue %d %v", n, err)
	}
}

func TestStandaloneWithoutBand(t *testing.T) {
	ts, st, _ := setupMedia(t, 64<<20, 0)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Mira")
	setTierDB(t, st, a, store.TierAanhang)
	want(t, a.do("POST", "/api/band/leave", nil, nil), 200)
	it := personalVideo(t, a)
	var info struct{ Items []mediaView }
	want(t, a.do("GET", "/api/me/videos", nil, &info), 200)
	if len(info.Items) != 1 || !info.Items[0].Mine || info.Items[0].Shared {
		t.Fatalf("personal library %+v", info)
	}
	want(t, a.do("GET", it.Src["s"], nil, nil), 200)
	want(t, a.do("GET", info.Items[0].Src["play"], nil, nil), 200)
	want(t, a.do("GET", "/api/videos", nil, nil), 403)
	if _, err := st.DB.Exec("INSERT OR REPLACE INTO server_settings(key,value) VALUES('card_quota_mb','1')"); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/me/videos", map[string]any{"size": 1 << 20}, nil), 507)
	if _, err := st.DB.Exec(`INSERT INTO jobs(workspace_id,media_id,kind,spec_json,created_at,updated_at) VALUES(NULL,?,'parts','{}',0,0)`, it.ID); err == nil {
		t.Fatal("unrelated null-workspace job accepted")
	}
	if _, err := st.DB.Exec(`UPDATE media SET shared_at=1 WHERE id=?`, it.ID); err == nil {
		t.Fatal("personal video shared with a band")
	}
	var notVideo mItem
	want(t, a.do("POST", "/api/me/videos", map[string]any{"size": 400}, &notVideo), 201)
	code, _, _ := a.raw("PUT", "/api/me/videos/"+itoa(notVideo.ID)+"/chunk?offset=0", fakeMP3(400), nil)
	want(t, code, 415)
	want(t, a.do("GET", "/api/me/media/"+itoa(notVideo.ID)+"/file?v=o", nil, nil), 404)
}
