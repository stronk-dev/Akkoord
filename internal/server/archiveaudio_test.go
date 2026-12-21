package server

import (
	"errors"
	"os"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func archiveSessionFixture(t *testing.T, home bool) (*broadcastFixture, store.Media) {
	t.Helper()
	f, a := archiveFixture(t, home)
	WithRecordings(t.TempDir(), 1<<28)(f.s)
	if err := f.s.runArchive(t.Context(), a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(t.Context(), a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal(err)
	}
	return f, items[0]
}

func TestSessionAudioDevice(t *testing.T) {
	f, a := archiveFixture(t, false)
	ctx := t.Context()
	WithRecordings(t.TempDir(), 1<<28)(f.s)
	// A delayed browser upload and a local-only video, without ffmpeg.
	f.exec("UPDATE live_streams SET encoder=0,session=1,expect_device=1 WHERE id=?", a.Stream)
	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal(err)
	}
	it := items[0]
	path := "/api/media/" + itoa(it.ID) + "/session"
	var status struct {
		Status, Night string
		Recording     int64
		Waiting       bool
	}
	f.s.sessionAudioTick(ctx)
	want(t, f.host.do("GET", path, nil, &status), 200)
	if status.Status != "pending" || !status.Waiting || status.Recording != 0 {
		t.Fatal(status)
	}
	req := map[string]any{"name": "Avond", "day": it.Night.Day, "part": it.Night.Part, "event": it.Night.Event, "size": 128, "broadcast": a.Stream, "client_id": "test-session-local-001"}
	var rec recDoc
	want(t, f.member.do("POST", "/api/recordings", req, nil), 409)
	want(t, f.host.do("POST", "/api/recordings", req, &rec), 201)
	var second recDoc
	want(t, f.host.do("POST", "/api/recordings", req, &second), 200)
	if rec.ID != second.ID {
		t.Fatal("capture replay created a second recording")
	}
	f.exec("UPDATE media SET session_due=0")
	f.s.sessionAudioTick(ctx)
	want(t, f.host.do("GET", path, nil, &status), 200)
	if !status.Waiting || status.Recording != 0 {
		t.Fatal("premature device link", status)
	}
	f.exec("UPDATE recordings SET state='draft',received=size WHERE id=?", rec.ID)
	f.exec("UPDATE media SET session_due=0")
	f.s.sessionAudioTick(ctx)
	f.s.sessionAudioTick(ctx)
	want(t, f.host.do("GET", path, nil, &status), 200)
	if status.Recording != rec.ID || status.Status != "ready" || status.Night != it.Night.Key() {
		t.Fatal(status)
	}
	want(t, f.member.do("GET", path, nil, nil), 404)
	want(t, f.member.do("GET", "/api/recordings/"+itoa(rec.ID), nil, nil), 404)
	f.exec("DELETE FROM recordings WHERE id=?", rec.ID)
	f.s.sessionAudioTick(ctx)
	want(t, f.host.do("GET", path, nil, &status), 200)
	if status.Status != "" || status.Recording != 0 {
		t.Fatal("removed capture must not reappear", status)
	}
}

func TestSessionAudioAssignment(t *testing.T) {
	f, it := archiveSessionFixture(t, true)
	ctx := t.Context()
	path := "/api/media/" + itoa(it.ID) + "/session"
	// The move is allowed only after the actual metadata check succeeds.
	f.exec("UPDATE media SET warn='',duration=6 WHERE id=?", it.ID)
	e, err := f.st.Event(ctx, f.ws, f.event)
	if err != nil {
		t.Fatal(err)
	}
	n := store.Night{Day: e.Day, Part: e.Part, Event: e.ID}
	req := map[string]any{"to": "night", "from_card": true, "night": n.Key()}
	want(t, f.member.do("POST", path, req, nil), 404)
	want(t, f.host.do("POST", path, req, nil), 204)
	want(t, f.member.do("GET", path, nil, nil), 404)
	want(t, f.host.do("POST", path, req, nil), 404)
	a, err := f.st.NextSessionAudio(ctx)
	if err != nil || a.Night != n || a.Workspace != f.ws || a.Uploader != meID(f.host) {
		t.Fatalf("move: %+v %v", a, err)
	}
	req["from_card"] = false
	want(t, f.host.do("POST", path, req, nil), 409)
	req["previous"] = n.Key()
	f.s.sessionAudioTick(ctx)
	var status struct {
		Status    string
		Recording int64
	}
	want(t, f.host.do("GET", path, nil, &status), 200)
	if status.Status != "failed" || status.Recording != 0 {
		t.Fatal("no ffmpeg must leave no fake recording", status)
	}
	want(t, f.host.do("POST", path, req, nil), 204)
	lost := errors.New("disk")
	if _, err = f.st.FinishSessionAudio(ctx, a, 128, 6, func(int64) error { return lost }); !errors.Is(err, lost) {
		t.Fatal(err)
	}
	if _, err = f.st.NextSessionAudio(ctx); err != nil {
		t.Fatal("failed install lost the assignment", err)
	}
	f.exec("UPDATE members SET removed_at=unixepoch() WHERE id=?", a.Uploader)
	if _, err = f.st.FinishSessionAudio(ctx, a, 128, 6, func(int64) error { return nil }); !errors.Is(err, store.ErrStale) {
		t.Fatal("left band", err)
	}
}

func TestSessionAudioEncoder(t *testing.T) {
	mp, probe := FindFFmpeg("", "")
	if mp == "" || probe == "" {
		t.Skip("requires ffmpeg and ffprobe")
	}
	ctx := t.Context()
	f, a := archiveFixture(t, false)
	WithRecordings(t.TempDir(), 1<<28)(f.s)
	WithFFmpeg(mp, probe)(f.s)
	f.fake.ChapterBytes = nil
	f.exec("UPDATE live_streams SET session=1 WHERE id=?", a.Stream)
	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal(err)
	}
	it := items[0]
	f.exec("UPDATE media SET state='ready' WHERE id=?", it.ID)
	if _, err = f.st.ShareMedia(ctx, f.ws, it.Uploader, []int64{it.ID}); err != nil {
		t.Fatal(err)
	}
	path := "/api/media/" + itoa(it.ID)
	f.s.sessionAudioTick(ctx)
	var result struct {
		Recording int64
		Status    string
	}
	want(t, f.host.do("GET", path+"/session", nil, &result), 200)
	if result.Status != "ready" || result.Recording == 0 {
		t.Fatal("encoder audio missing", result)
	}
	rec, err := f.st.Recording(ctx, f.ws, result.Recording)
	if err != nil || rec.Visibility != "private" || rec.State != "draft" || rec.Duration <= 4 || rec.Uploader != it.Uploader || rec.Event != f.event {
		t.Fatalf("unexpected session %+v %v", rec, err)
	}
	file, err := os.Stat(f.s.audioPath(rec.ID, rec.Ext))
	if err != nil || file.Size() != rec.Size || rec.Size <= 0 {
		t.Fatal("file", err)
	}
	want(t, f.member.do("GET", path+"/session", nil, nil), 404)
	want(t, f.member.do("GET", "/api/recordings/"+itoa(rec.ID), nil, nil), 404)
	var shared mediaView
	want(t, f.member.do("GET", path, nil, &shared), 200)
	if shared.SessionRecording != 0 || shared.SourceStream != 0 {
		t.Fatal("shared video leaked a private association")
	}
	want(t, f.host.do("POST", path+"/session", map[string]any{"to": "night", "night": it.Night.Key(), "previous": it.Night.Key()}, nil), 204)
	if _, err = f.st.NextSessionAudio(ctx); err == nil {
		t.Fatal("duplicate job")
	}
}
