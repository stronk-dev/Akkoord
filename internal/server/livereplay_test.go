package server

import (
	"testing"
)

// Watching a band stream back (P0-34): the stream's own audience inside the
// band plays the archived video from the night and the ended player while
// it stays in the streamer's private tray. Someone outside the audience and
// a signed-out visitor get nothing; the streamer can withdraw it.
func TestArchiveMembersReplay(t *testing.T) {
	f, a := archiveFixture(t, false)
	ctx := t.Context()
	id := itoa(a.Stream)
	api, file := "/api/live/streams/"+id+"/archive", "/api/live/streams/"+id+"/archive/file?v=s"
	replays := "/api/live/events/" + itoa(f.event) + "/replays"
	aanhang := joined(t, f.ts, f.st, f.ws, "Fenna")
	f.exec("UPDATE members SET tier='aanhang' WHERE id=?", meID(aanhang))

	type view struct {
		State   string `json:"state"`
		Members *bool  `json:"members"`
		Stream  int64  `json:"stream"`
	}
	var v view
	want(t, f.member.do("GET", api, nil, &v), 200)
	if v.State != "pending" || v.Members != nil {
		t.Fatalf("before the archive a member should see pending only: %+v", v)
	}
	want(t, f.member.do("GET", file, nil, nil), 404)

	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal("expected the archived video", err)
	}
	it := items[0]
	// Simulate the remuxed whole video (ffmpeg) once its jobs finished.
	f.exec("UPDATE media SET warn='',source_part=0,state='ready',kind='video' WHERE id=?", it.ID)

	var list []view
	want(t, f.member.do("GET", replays, nil, &list), 200)
	if len(list) != 1 || list[0].State != "ready" || list[0].Stream != a.Stream {
		t.Fatalf("Terugkijken missing on the night: %+v", list)
	}
	want(t, f.member.do("GET", api, nil, &v), 200)
	if v.State != "ready" {
		t.Fatalf("member should watch back at once: %+v", v)
	}
	code, body, hdr := f.member.raw("GET", file, nil, nil)
	if code != 200 || string(body) != string(f.fake.ChapterBytes) || hdr.Get("Cache-Control") != "private, no-store" || hdr.Get("Content-Disposition") != "inline" {
		t.Fatalf("member replay: %d %q", code, hdr)
	}
	// The original stays in the streamer's tray: no item, download or clips.
	media := "/api/media/" + itoa(it.ID)
	want(t, f.member.do("GET", media, nil, nil), 404)
	want(t, f.member.do("GET", media+"/file?v=o", nil, nil), 404)
	want(t, f.member.do("GET", "/api/live/streams/"+id+"/archive/file?v=o", nil, nil), 404)
	if code, _, hdr := f.member.raw("GET", file+"&dl=1", nil, nil); code != 200 || hdr.Get("Content-Disposition") != "inline" {
		t.Fatal("a replay is never a download")
	}

	// Outside the audience: another band, signed out, aanhang of a band-only stream.
	for _, who := range []*client{f.visitor, aanhang} {
		want(t, who.do("GET", api, nil, nil), 404)
		want(t, who.do("GET", file, nil, nil), 404)
		list = nil
		want(t, who.do("GET", replays, nil, &list), 200)
		if len(list) != 0 {
			t.Fatalf("outsider sees a replay: %+v", list)
		}
	}
	for _, path := range []string{api, file, replays} {
		want(t, f.guest.do("GET", path, nil, nil), 401)
	}
	// Aanhang watches back what was streamed for the band and its aanhang.
	f.exec("UPDATE live_streams SET audience='aanhang' WHERE id=?", a.Stream)
	want(t, aanhang.do("GET", file, nil, nil), 200)
	want(t, aanhang.do("GET", media, nil, nil), 404)
	f.exec("UPDATE live_streams SET audience='band' WHERE id=?", a.Stream)

	// Only the streamer withdraws it, and can restore it.
	off := map[string]any{"members": false}
	want(t, f.member.do("PUT", api, off, nil), 404)
	want(t, f.visitor.do("PUT", api, off, nil), 404)
	want(t, f.host.do("PUT", api, off, &v), 200)
	if v.Members == nil || *v.Members || v.State != "ready" {
		t.Fatalf("streamer keeps the video and sees the switch: %+v", v)
	}
	want(t, f.member.do("GET", api, nil, &v), 200)
	if v.State != "off" {
		t.Fatalf("withdrawn reads as off: %+v", v)
	}
	want(t, f.member.do("GET", file, nil, nil), 404)
	want(t, f.host.do("GET", file, nil, nil), 200)
	want(t, f.host.do("PUT", api, map[string]any{"members": true}, nil), 200)
	want(t, f.member.do("GET", file, nil, nil), 200)

	// A band without video loses it.
	f.exec("UPDATE plans SET video=0 WHERE key='basis'")
	want(t, f.member.do("GET", file, nil, nil), 404)
	f.exec("UPDATE plans SET video=1 WHERE key='basis'")
	want(t, f.member.do("GET", file, nil, nil), 200)

	// Deleting the video from the tray ends Terugkijken; no state is kept by hand.
	f.exec("UPDATE live_streams SET archive_state='done' WHERE id=?", a.Stream)
	want(t, f.host.do("DELETE", media, nil, nil), 204)
	v = view{}
	want(t, f.member.do("GET", api, nil, &v), 200)
	if v.State != "none" {
		t.Fatalf("deleted archive should read as none: %+v", v)
	}
	want(t, f.member.do("GET", file, nil, nil), 404)
}
