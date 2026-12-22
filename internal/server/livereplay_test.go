package server

import (
	"net/url"
	"testing"
	"time"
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

// Terugkijken klaar (E27 review): once the archived video is ready, the
// people who may watch it back get one notice (bell, and push or mail under
// "events"), with a fixed line naming only the band and the player's path.
// The streamer, outsiders and aanhang of a band-only stream hear nothing; the
// bell rechecks access, so withdrawing it or leaving the band hides it.
func TestArchiveReplayNotice(t *testing.T) {
	fp := newFakePush(t)
	f, a := archiveFixture(t, false, func(s *server) {
		s.pushNow = func() time.Time { return time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC) }
	}, withPush(func(u *url.URL) bool { return u.Scheme == "http" && u.Hostname() == "127.0.0.1" }, time.Millisecond, time.Millisecond))
	ctx := t.Context()
	// Lars's device already got "De Poolster is nu live" for this stream.
	want(t, fp.subscribe(f.member, "/lid", "events"), 200)
	var seen int64
	f.st.DB.QueryRow("SELECT coalesce(max(id),0) FROM scene_notices WHERE account_id=?", account(f.member)).Scan(&seen)
	if seen == 0 {
		t.Fatal("the live notice is missing")
	}
	f.st.SetPushMarks(ctx, account(f.member), 0, seen)
	path := "/live/" + itoa(a.Stream)
	sub := joined(t, f.ts, f.st, f.ws, "Ilse")
	f.exec("UPDATE members SET tier='invaller' WHERE account_id=?", account(sub))
	aanhang := joined(t, f.ts, f.st, f.ws, "Fenna")
	f.exec("UPDATE members SET tier='aanhang' WHERE id=?", meID(aanhang))
	replayBell := func(c *client) []alertNotice {
		t.Helper()
		var out []alertNotice
		for _, n := range liveBell(t, c) {
			if n.What == "replay" {
				out = append(out, n)
			}
		}
		return out
	}

	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	placing := a
	placing.Phase = "placing"
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal("expected the archived video", err)
	}
	// Not yet a whole video: nobody is told.
	f.exec("UPDATE media SET state='processing' WHERE id=?", items[0].ID)
	f.s.runArchive(ctx, placing)
	if len(replayBell(f.member)) != 0 {
		t.Fatal("told before the video was ready")
	}
	// His live notice is the newest row, so a freed id would come back.
	f.exec("DELETE FROM scene_notices WHERE id>?", seen)
	f.exec("UPDATE media SET warn='',source_part=0,state='ready',kind='video' WHERE id=?", items[0].ID)
	f.s.runArchive(ctx, placing)

	for _, c := range []*client{f.member, sub} {
		ns := replayBell(c)
		if len(ns) != 1 || ns[0].Page != path || ns[0].Read || ns[0].Following || ns[0].Alert == nil || ns[0].Alert.Kind != "events" ||
			ns[0].Alert.Body != "De Poolster: de livestream is terug te kijken" || ns[0].Alert.Path != path {
			t.Fatalf("replay notice %+v", ns)
		}
	}
	// A new notice, so the device gets it too (push and mail go by notice id).
	if alerts := fp.waitFor(t, "/lid", 1); alerts[0].Path != path || alerts[0].Body != "De Poolster: de livestream is terug te kijken" {
		t.Fatalf("bad replay push %+v", alerts)
	}
	for _, c := range []*client{f.host, f.visitor, aanhang} {
		if len(replayBell(c)) != 0 {
			t.Fatal("the streamer, an outsider or aanhang of a band-only stream was told")
		}
	}
	// Once per stream and person: a later pass does not tell again.
	f.exec("UPDATE scene_notices SET read_at=1 WHERE stream_id=?", a.Stream)
	f.s.runArchive(ctx, placing)
	var n int
	f.st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE stream_id=? AND account_id=? AND read_at IS NULL", a.Stream, account(f.member)).Scan(&n)
	if n != 0 || len(replayBell(f.member)) != 1 {
		t.Fatalf("told twice: %d unread", n)
	}

	// Withdrawn: the bell hides it; restored: it is there again, not re-sent.
	api := "/api/live/streams/" + itoa(a.Stream) + "/archive"
	want(t, f.host.do("PUT", api, map[string]any{"members": false}, nil), 200)
	if len(replayBell(f.member)) != 0 {
		t.Fatal("withdrawn replay still in the bell")
	}
	want(t, f.host.do("PUT", api, map[string]any{"members": true}, nil), 200)
	if len(replayBell(f.member)) != 1 {
		t.Fatal("restored replay missing from the bell")
	}
	// Leaving the band hides it.
	f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(sub))
	if len(replayBell(sub)) != 0 {
		t.Fatal("former invaller kept the replay notice")
	}
}

// Withdrawn before the video was ready: nobody is told until the streamer
// turns it back on, and then once.
func TestArchiveReplayNoticeAfterRestore(t *testing.T) {
	f, a := archiveFixture(t, false)
	ctx := t.Context()
	api := "/api/live/streams/" + itoa(a.Stream) + "/archive"
	want(t, f.host.do("PUT", api, map[string]any{"members": false}, nil), 200)
	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, _ := f.st.ArchivedMedia(ctx, a.Stream)
	f.exec("UPDATE media SET warn='',source_part=0,state='ready',kind='video' WHERE id=?", items[0].ID)
	placing := a
	placing.Phase = "placing"
	f.s.runArchive(ctx, placing)
	var n int
	f.st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE stream_id=? AND what='replay'", a.Stream).Scan(&n)
	if n != 0 {
		t.Fatal("told while withdrawn")
	}
	want(t, f.host.do("PUT", api, map[string]any{"members": true}, nil), 200)
	f.st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE stream_id=? AND what='replay' AND account_id=?", a.Stream, account(f.member)).Scan(&n)
	if n != 1 {
		t.Fatalf("restoring told %d times", n)
	}
}
