package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

func archiveFixture(t *testing.T, home bool, opts ...Option) (*broadcastFixture, store.ArchiveWork) {
	t.Helper()
	f := broadcastSetup(t, opts...)
	// This fixture starts without the periodic archive lane. Drive it explicitly.
	WithMedia(t.TempDir(), 1<<28, 1<<29, "")(f.s)
	f.fake.ChapterBytes = []byte("\x1a\x45\xdf\xa3synthetic saved chapter")
	var p publisher
	if home {
		if _, err := f.st.SaveCard(t.Context(), account(f.host), store.MusicianCard{Name: "Licht", On: true}); err != nil {
			t.Fatal(err)
		}
		p = f.create(map[string]any{"audience": "hub", "encoder": true, "record": true})
	} else {
		f.enable()
		p = f.create(map[string]any{"event": f.event, "encoder": true, "record": true})
	}
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	a, err := f.st.NextArchive(t.Context())
	if err != nil || a.Stream != p.ID || a.Phase != "fetch" {
		t.Fatalf("expected durable fetch, got %+v %v", a, err)
	}
	return f, a
}

func TestArchiveOriginalRetryAndPrivacy(t *testing.T) {
	f, a := archiveFixture(t, false)
	ctx := t.Context()
	parts, err := f.st.BroadcastParts(ctx, a.Stream)
	if err != nil || len(parts) != 1 {
		t.Fatal("DVR part missing")
	}
	f.exec("UPDATE fw_objects SET state='gone' WHERE kind='dvr'")
	if err = f.s.runArchive(ctx, a); !errors.Is(err, store.ErrStale) {
		t.Fatalf("silently omitted a known part: %v", err)
	}
	f.exec("UPDATE fw_objects SET state='ready' WHERE kind='dvr'")
	f.fake.Status[parts[0].Remote] = "recording"
	if err = f.s.runArchive(ctx, a); !errors.Is(err, errArchiveWaiting) {
		t.Fatalf("incomplete DVR was not deferred: %v", err)
	}
	delete(f.fake.Status, parts[0].Remote)
	f.fake.Corrupt = true
	if err := f.s.runArchive(ctx, a); err == nil {
		t.Fatal("short chapter accepted")
	}
	if items, err := f.st.ArchivedMedia(ctx, a.Stream); err != nil || len(items) != 0 {
		t.Fatal("failed download must stay invisible", err)
	}
	c, _ := f.st.Frameworks(ctx)
	if err := f.st.DisconnectFW(ctx, c, store.CLI, nil); err != store.ErrBadChoice {
		t.Fatalf("allowed disconnect before a confirmed copy: %v", err)
	}
	f.fake.Corrupt = false
	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal("expected one private chapter", err)
	}
	it := items[0]
	if it.Night.Event != f.event || it.Uploader != meID(f.host) || it.SharedAt != 0 || it.Warn == "" || it.SourcePart != 1 || it.Workspace != f.ws {
		t.Fatalf("wrong tray: %+v", it)
	}
	url := "/api/media/" + itoa(it.ID)
	for _, who := range []*client{f.member, f.visitor} {
		want(t, who.do("GET", url, nil, nil), 404)
		want(t, who.do("GET", url+"/file?v=o", nil, nil), 404)
		want(t, who.do("GET", url+"/clips", nil, nil), 404)
	}
	code, body, _ := f.host.raw("GET", url+"/file?v=o", nil, nil)
	if code != 200 || string(body) != string(f.fake.ChapterBytes) {
		t.Fatalf("missing original: %d", code)
	}
	ids, err := f.st.ShareMedia(ctx, f.ws, it.Uploader, []int64{it.ID})
	if err != nil || len(ids) != 0 {
		t.Fatal("unprocessed chapter can be shared")
	}
	if err = f.s.runArchive(ctx, a); !errors.Is(err, store.ErrStale) {
		t.Fatalf("duplicate publication: %v", err)
	}
	placing, err := f.st.NextArchive(ctx)
	if err != nil || placing.Phase != "placing" {
		t.Fatal("missing placement check", err)
	}
	path := f.s.media.Path(mOrig(it.ID, it.Ext))
	if err = os.WriteFile(path, []byte("damaged"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = f.s.runArchive(ctx, placing); !errors.Is(err, fw.Invalid) {
		t.Fatalf("lost local copy passed verification: %v", err)
	}
	if err = os.WriteFile(path, f.fake.ChapterBytes, 0600); err != nil {
		t.Fatal(err)
	}
	f.s.archiveTick(ctx)
	if _, err = f.st.NextArchive(ctx); err == nil {
		t.Fatal("archive never finished")
	}
	var deleting bool
	if err = f.st.DB.QueryRow(`SELECT state='deleting' OR state='gone' FROM fw_objects WHERE kind='dvr'`).Scan(&deleting); err != nil || !deleting {
		t.Fatal("DVR should retire after a verified copy", err)
	}
}

func TestArchivePersonalStaysHidden(t *testing.T) {
	f, a := archiveFixture(t, true)
	if err := f.s.runArchive(t.Context(), a); err != nil {
		t.Fatal(err)
	}
	var library struct {
		Items []mediaView `json:"items"`
	}
	want(t, f.host.do("GET", "/api/me/videos", nil, &library), 200)
	if len(library.Items) != 1 || !library.Items[0].CardVideo || library.Items[0].Shown || library.Items[0].SourceStream != a.Stream {
		t.Fatalf("missing private home %+v", library)
	}
	item := library.Items[0]
	if !item.SourceEncoder || item.Src["o"] == "" || item.Src["s"] != "" {
		t.Fatal("chapter should only be downloadable")
	}
	want(t, f.visitor.do("GET", item.Src["o"], nil, nil), 404)
	want(t, f.member.do("GET", "/api/media/"+itoa(item.ID), nil, nil), 404)
	want(t, f.host.do("GET", "/api/me/videos/"+itoa(item.ID)+"/clips", nil, nil), 404)
}

func TestArchiveRemuxAndClip(t *testing.T) {
	mp, probe := FindFFmpeg("", "")
	if mp == "" || probe == "" {
		t.Skip("requires ffmpeg and ffprobe")
	}
	f, a := archiveFixture(t, false)
	WithFFmpeg(mp, probe)(f.s)
	f.fake.ChapterBytes = nil
	ctx := t.Context()
	if err := f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, a.Stream)
	if err != nil || len(items) != 1 {
		t.Fatal("missing whole video", err)
	}
	it := items[0]
	if it.Ext != "mp4" || it.Duration < 4 || it.Night.Event != f.event || it.SharedAt != 0 || it.Warn != "" {
		t.Fatalf("bad mux %+v", it)
	}
	f.exec("UPDATE media SET state='ready' WHERE id=?", it.ID)
	url := "/api/media/" + itoa(it.ID) + "/clips"
	pick := map[string]any{"from": 200, "to": 1000}
	want(t, f.member.do("POST", url, pick, nil), 404)
	want(t, f.host.do("POST", url, map[string]any{"from": 0, "to": 60000}, nil), 400)
	if _, err := f.st.ShareMedia(ctx, f.ws, it.Uploader, []int64{it.ID}); err != nil {
		t.Fatal(err)
	}
	want(t, f.visitor.do("POST", url, pick, nil), 404)
	want(t, f.member.do("POST", url, pick, nil), 202)
	want(t, f.member.do("POST", url, pick, nil), 400)
	f.s.archiveTick(ctx) // close the original's placement
	var clip store.ArchiveWork
	if clip, err = f.st.NextArchive(ctx); err != nil || clip.Moment == 0 || clip.Source != it.ID {
		t.Fatalf("selection: %+v %v", clip, err)
	}
	if err = f.s.runArchive(ctx, clip); err != nil {
		t.Fatal(err)
	}
	var id int64
	if err = f.st.DB.QueryRow("SELECT id FROM media WHERE source_moment=?", clip.Moment).Scan(&id); err != nil {
		t.Fatal(err)
	}
	out, err := f.st.MediaByID(ctx, f.ws, id)
	if err != nil || out.Uploader != meID(f.member) || out.SharedAt != 0 || out.Duration < 0.7 || out.Duration > 1.1 {
		t.Fatalf("wrong clip: %+v %v", out, err)
	}
	if _, err = os.Stat(f.s.media.Path(mOrig(out.ID, out.Ext))); err != nil {
		t.Fatal(err)
	}
	want(t, f.host.do("GET", "/api/media/"+itoa(id), nil, nil), 404)
}

func TestArchiveChapterOffsets(t *testing.T) {
	ch := []fw.DVRChapter{{From: 1000, To: 4000}, {From: 6000, To: 8000, Complete: true}}
	used, from, to := clipChapters(ch, store.LiveMoment{From: 2000, To: 7000})
	if len(used) != 2 || from != 1000 || to != 4000 {
		t.Fatalf("gap in replay: %v %d %d", used, from, to)
	}
	if used, _, _ := clipChapters(ch[:1], store.LiveMoment{From: 2000, To: 7000}); len(used) != 0 {
		t.Fatal("live range was truncated before finalization")
	}
	if err := archiveCopy(t.TempDir()+"/part", strings.NewReader("extra"), 4); err == nil {
		t.Fatal("oversized chapter accepted")
	}
}

type failArchiveStorage struct {
	mediaStorage
	calls int
}

func (f *failArchiveStorage) Commit(name string) error {
	f.calls++
	if f.calls == 2 {
		return errors.New("disk full")
	}
	return f.mediaStorage.Commit(name)
}

func TestArchiveRollbackAndWorkerDeadline(t *testing.T) {
	f, a := archiveFixture(t, false)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	f.s.archiveFailure(ctx, a, context.DeadlineExceeded)
	if _, err := f.st.NextArchive(t.Context()); err == nil {
		t.Fatal("expired worker hot-looped")
	}
	ctx = t.Context()
	root := f.s.media.Path("")
	bad := &failArchiveStorage{mediaStorage: f.s.media}
	f.s.media = bad
	dir, err := os.MkdirTemp(root, ".akkoord-fwfetch-")
	if err != nil {
		t.Fatal(err)
	}
	e, err := f.st.SceneEvent(ctx, f.event)
	if err != nil {
		t.Fatal(err)
	}
	var items []store.Media
	var paths []string
	for _, i := range []int64{1, 2} {
		path := filepath.Join(dir, itoa(i)+".mkv")
		if err = os.WriteFile(path, []byte("file "+itoa(i)), 0600); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, path)
		items = append(items, store.Media{Workspace: f.ws, Uploader: meID(f.host), Night: store.Night{Day: e.Day, Part: e.Part, Event: f.event}, State: "ready", SourcePart: int(i), Ext: "mkv", Warn: "meta"})
	}
	if err = f.s.installArchive(ctx, a, paths, items); err == nil || bad.calls != 2 {
		t.Fatalf("expected second install failure: %v", err)
	}
	if got, _ := f.st.ArchivedMedia(ctx, a.Stream); len(got) != 0 {
		t.Fatal("partial archive committed")
	}
	replaced := f.s.media.Path(mOrig(items[1].ID, "mkv"))
	if err = os.Remove(replaced); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(replaced, []byte("new owner"), 0600); err != nil {
		t.Fatal(err)
	}
	f.s.recoverArchives(ctx)
	if _, err = os.Stat(f.s.media.Path(mOrig(items[0].ID, "mkv"))); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("first link survived rollback")
	}
	if data, err := os.ReadFile(replaced); err != nil || string(data) != "new owner" {
		t.Fatal("cleaned unrelated file")
	}
	if _, err = os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("left staging files")
	}
}

func TestArchiveAutomatic(t *testing.T) {
	mp, probe := FindFFmpeg("", "")
	if mp == "" || probe == "" {
		t.Skip("requires ffmpeg and ffprobe")
	}
	f := broadcastSetup(t, WithRecordings(t.TempDir(), 1<<28), WithMedia(t.TempDir(), 1<<28, 1<<29, ""), WithFFmpeg(mp, probe))
	f.enable()
	p := f.create(map[string]any{"event": f.event, "encoder": true, "record": true})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	ready := func(clip bool) mediaView {
		t.Helper()
		var id int64
		var state, phase, issue string
		for until := time.Now().Add(25 * time.Second); time.Now().Before(until); {
			err := f.st.DB.QueryRow(`SELECT id,state FROM media WHERE source_stream=? AND (source_moment IS NOT NULL)=?`, p.ID, clip).Scan(&id, &state)
			if err == nil && state == "ready" {
				var v mediaView
				want(t, f.host.do("GET", "/api/media/"+itoa(id), nil, &v), 200)
				return v
			}
			time.Sleep(100 * time.Millisecond)
		}
		_ = f.st.DB.QueryRow("SELECT archive_state,archive_error FROM live_streams WHERE id=?", p.ID).Scan(&phase, &issue)
		t.Fatalf("no automatic video (clip=%v), phase=%q issue=%q state=%q", clip, phase, issue, state)
		return mediaView{}
	}
	whole := ready(false)
	if whole.Shared || !whole.CanClip || whole.Src["s"] == "" || whole.Night.Event != f.event {
		t.Fatalf("incomplete video: %+v", whole)
	}
	want(t, f.host.do("POST", "/api/media/"+itoa(whole.ID)+"/clips", map[string]any{"from": 1000, "to": 3000}, nil), 202)
	clip := ready(true)
	if clip.Shared || clip.CanClip || clip.Duration < 1.8 || clip.Duration > 2.4 || clip.Src["s"] == "" {
		t.Fatalf("incomplete clip: %+v", clip)
	}
	want(t, f.member.do("GET", "/api/media/"+itoa(clip.ID), nil, nil), 404)
}
