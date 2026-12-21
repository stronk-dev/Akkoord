package server

import (
	"errors"
	"os"
	"strings"
	"testing"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

func archiveFixture(t *testing.T, home bool) (*broadcastFixture, store.ArchiveWork) {
	t.Helper()
	f := broadcastSetup(t)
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
