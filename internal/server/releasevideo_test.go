package server

import (
	"os/exec"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func releaseVideoFixture(t *testing.T, home bool) (*broadcastFixture, store.Media) {
	t.Helper()
	mp, probe := FindFFmpeg("", "")
	if mp == "" || probe == "" {
		t.Skip("requires ffmpeg and ffprobe")
	}
	ctx := t.Context()
	f, a := archiveFixture(t, home)
	WithFFmpeg(mp, probe)(f.s)
	f.fake.ChapterBytes = nil
	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatalf("archive: %v %v", items, err)
	}
	it := items[0]
	f.exec("UPDATE media SET state='ready' WHERE id=?", it.ID)
	return f, it
}

func TestReleaseVideo(t *testing.T) {
	f, v := releaseVideoFixture(t, false)
	slug := publicSlug(t, f.host)
	path := "/api/band/releases"
	req := map[string]any{"media_id": v.ID, "title": "Schuim", "audience": "public", "own_work": true, "download": true}
	want(t, f.member.do("POST", path, req, nil), 404)
	want(t, f.visitor.do("POST", path, req, nil), 404)
	want(t, f.host.do("POST", path, req, nil), 400)
	req["rights"] = true
	req["recording"] = v.ID
	want(t, f.host.do("POST", path, req, nil), 404)
	delete(req, "recording")
	var saved releaseView
	want(t, f.host.do("POST", path, req, &saved), 201)
	if saved.Video == "" || saved.Audio == "" || saved.MediaID != v.ID || saved.Recording != 0 || saved.Download == "" {
		t.Fatalf("video release %+v", saved)
	}
	want(t, f.host.do("POST", path, req, nil), 409)
	id := itoa(saved.ID)
	api := "/api/releases/" + id
	page := "/p/" + slug + "/r/" + id
	var listener releaseView
	want(t, f.visitor.do("GET", api, nil, &listener), 200)
	if listener.Video != saved.Video || listener.MediaID != 0 || listener.TakeName != "" || listener.Mine {
		t.Fatal("private source exposed", listener)
	}
	want(t, f.member.do("GET", "/api/media/"+itoa(v.ID), nil, nil), 404)
	var bandmate releaseView
	want(t, f.member.do("GET", api, nil, &bandmate), 200)
	if !bandmate.VideoLocked || bandmate.MediaID != 0 {
		t.Fatal("bandmate cannot edit the uploader’s private source")
	}
	want(t, f.member.do("PUT", path+"/"+id, map[string]any{"audience": "scene"}, nil), 404)
	want(t, f.host.do("PUT", path+"/"+id, map[string]any{"media_id": v.ID + 1}, nil), 400)
	if _, err := f.st.DB.Exec("UPDATE releases SET recording_id=1 WHERE id=?", saved.ID); err == nil {
		t.Fatal("ambiguous release source")
	}
	for _, url := range []string{saved.Video + "&dl=1", api + "/video?v=o", api + "/video?v=p"} {
		want(t, f.visitor.do("GET", url, nil, nil), 404)
	}
	code, video, h := f.visitor.raw("GET", saved.Video, nil, map[string]string{"Range": "bytes=0-31"})
	if code != 206 || len(video) != 32 || !strings.HasPrefix(h.Get("Content-Type"), "video/") {
		t.Fatal(code, len(video), h)
	}
	code, _, _ = f.guest.raw("GET", saved.Video, nil, nil)
	if code == 206 || code == 200 {
		t.Fatal("anonymous local playback")
	}
	code, body, _ := pubGet(t, f.ts.URL+page, nil)
	if code != 200 || !strings.Contains(body, "Alleen geluid") || strings.Contains(body, "<video") || strings.Contains(body, "/api/media/") || strings.Contains(body, "/chat") {
		t.Fatal("unsafe or missing audio fallback", code)
	}
	links := srcRe.FindAllStringSubmatch(body, -1)
	if len(links) != 2 {
		t.Fatal(links)
	}
	for _, link := range links {
		code, sound, h := pubGet(t, f.ts.URL+strings.ReplaceAll(link[1], "&amp;", "&"), nil)
		if code != 200 || h.Get("Content-Type") != "audio/mp4" || len(sound) < 100 {
			t.Fatal(code, h, len(sound))
		}
	}
	_, probe := FindFFmpeg("", "")
	another := v
	another.SHA += "other"
	if releaseSound(v) == releaseSound(another) {
		t.Fatal("a reused ID must not inherit a listening copy")
	}
	streams, err := exec.Command(probe, "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", f.s.media.Path(releaseSound(v))).Output()
	if err != nil || strings.TrimSpace(string(streams)) != "audio" {
		t.Fatal("not strictly audio", string(streams), err)
	}
	setVideoTarget(t, f.s, f.ws, "frameworks", false)
	for i := 0; i < 4; i++ {
		f.s.fwTick(t.Context())
	}
	key := f.st.ReleaseVideoKey(t.Context(), saved.ID)
	code, body, h = pubGet(t, f.ts.URL+page, nil)
	if code != 200 || key == "" || !strings.Contains(body, "/kijken/"+key) || strings.Contains(body, "fwjwt=") {
		t.Fatalf("missing viewer %d %v %v", code, h, f.fake.Calls)
	}
	var signed videoGrant
	want(t, f.visitor.do("GET", api+"/play", nil, &signed), 200)
	if signed.Via != "akkoord" {
		t.Fatal("a public release must not change the operator's signed-in playback policy")
	}
	var grant publicLiveGrant
	want(t, f.visitor.do("POST", "/api/kijken/"+key+"/play?protocol=HLS", nil, &grant), 200)
	if !strings.HasPrefix(grant.URL, "https://playback.test/") || !strings.Contains(grant.URL, "fwjwt=") || !grant.Replay {
		t.Fatal("missing protected edge")
	}
	want(t, f.host.do("PUT", path+"/"+id, map[string]any{"own_work": false, "download": false, "audience": "scene"}, nil), 200)
	want(t, f.visitor.do("POST", "/api/kijken/"+key+"/play?protocol=HLS", nil, nil), 404)
	code, _, _ = pubGet(t, f.ts.URL+page, nil)
	want(t, code, 404)
	want(t, f.visitor.do("GET", api, nil, nil), 200)
	want(t, f.visitor.do("GET", saved.Download, nil, nil), 404)
	f.exec("UPDATE media SET shared_at=1 WHERE id=?", v.ID)
	f.exec("UPDATE media SET shared_at=NULL WHERE id=?", v.ID)
	for _, u := range []string{api, saved.Video, saved.Audio, api + "/play"} {
		want(t, f.visitor.do("GET", u, nil, nil), 404)
	}
}

func TestReleaseCardVideo(t *testing.T) {
	f, v := releaseVideoFixture(t, true)
	req := map[string]any{"media_id": v.ID, "title": "Water", "audience": "scene", "own_work": false}
	path := "/api/me/releases"
	want(t, f.host.do("POST", "/api/band/releases", req, nil), 404)
	var x releaseView
	want(t, f.host.do("POST", path, req, &x), 201)
	if x.Card == 0 || x.MediaID != v.ID || x.Video == "" || x.Audio == "" || x.Public != "" {
		t.Fatal(x)
	}
	var grant videoGrant
	want(t, f.visitor.do("GET", "/api/releases/"+itoa(x.ID)+"/play", nil, &grant), 200)
	if grant.Via != "akkoord" {
		t.Fatal(grant.Via)
	}
	want(t, f.host.do("PUT", path+"/"+itoa(x.ID), map[string]any{"audience": "public", "rights": true}, nil), 400)
	f.exec("UPDATE musician_cards SET shown=0 WHERE account_id=?", account(f.host))
	want(t, f.visitor.do("GET", x.Video, nil, nil), 404)
	f.exec("DELETE FROM media WHERE id=?", v.ID)
	y, err := f.st.ReleaseByID(t.Context(), x.ID)
	if err != nil || y.State != "withdrawn" || y.MediaID != 0 {
		t.Fatal(y, err)
	}
}
