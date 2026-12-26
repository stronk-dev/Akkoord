package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

type recDoc struct {
	ID       int64
	Name     string
	Day      string
	Part     string
	Event    int64
	State    string
	Ext      string
	Type     string
	Size     int64
	Received int64
	Rev      int64
	Duration float64
	Setlist  int64
	Chapters []recChapter
	Skips    []recSpan
	Peaks    []int
	Gain     float64
	Norm     bool
	PeakRef  *float64 `json:"peak_ref"`
}

func setupRec(t *testing.T, max int64) (*httptest.Server, *store.Store, string) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	dir := filepath.Join(t.TempDir(), "recordings")
	h := New(conn, WithRecordings(dir, max)).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	return ts, &store.Store{DB: conn}, dir
}

// raw sends body as is and returns status, body and headers.
func (c *client) raw(method, path string, body []byte, hdr map[string]string) (int, []byte, http.Header) {
	c.t.Helper()
	req, _ := http.NewRequest(method, c.url+path, bytes.NewReader(body))
	req.Header.Set("X-Akkoord", "1")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, b, res.Header
}

// share makes c's recording the band's.
func share(t *testing.T, c *client, id int64) {
	t.Helper()
	if code := c.do("POST", "/api/recordings/"+itoa(id)+"/share", map[string]any{"band": true}, nil); code != 200 {
		t.Fatalf("share = %d", code)
	}
}

func fakeMP3(n int) []byte {
	b := make([]byte, n)
	rand.New(rand.NewSource(1)).Read(b)
	copy(b, "ID3\x04\x00\x00\x00\x00\x00\x00")
	return b
}

func chunk(c *client, id int64, off int, b []byte) (int, int64) {
	c.t.Helper()
	var out struct{ Received int64 }
	code, body, _ := c.raw("PUT", "/api/recordings/"+itoa(id)+"/chunk?offset="+itoa(int64(off)), b, nil)
	json.Unmarshal(body, &out)
	return code, out.Received
}

func TestRecordingUploadPlayDelete(t *testing.T) {
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "Anna")
	b := joined(t, ts, st, ws1, "Bas")
	x := joined(t, ts, st, ws2, "X")

	data := fakeMP3(100_000)
	var rec recDoc
	if code := a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "part": "avond", "size": len(data), "type": "audio/mpeg"}, &rec); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if rec.State != "uploading" || rec.Size != 100_000 || rec.Received != 0 {
		t.Fatalf("created %+v", rec)
	}
	path := "/api/recordings/" + itoa(rec.ID)

	// An unfinished upload is the uploader's alone.
	var list []recDoc
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 0 {
		t.Fatalf("other member sees an unfinished upload: %+v", list)
	}
	if code, _ := chunk(b, rec.ID, 0, data[:10]); code != 404 {
		t.Fatalf("other member chunk = %d", code)
	}

	if code, got := chunk(a, rec.ID, 0, data[:40_000]); code != 200 || got != 40_000 {
		t.Fatalf("chunk 0 = %d %d", code, got)
	}
	verify := func(c *client, prefix []byte) int {
		return c.do("POST", path+"/verify", map[string]any{
			"received": 40_000, "hashes": []string{fmt.Sprintf("%x", sha256.Sum256(prefix))},
		}, nil)
	}
	if verify(a, data[:40_000]) != 204 || verify(a, data[1:40_001]) != 422 || verify(b, data[:40_000]) != 404 {
		t.Fatal("resume must check the actual prefix and uploader")
	}
	if code, _ := chunk(a, rec.ID, 0, []byte("xyz")); code != 422 {
		t.Fatalf("mismatched retry = %d", code)
	}
	// Out of order: refused with the offset to continue from.
	if code, got := chunk(a, rec.ID, 80_000, data[80_000:]); code != 409 || got != 40_000 {
		t.Fatalf("gap chunk = %d %d", code, got)
	}
	// Duplicate: harmless.
	if code, got := chunk(a, rec.ID, 0, data[:40_000]); code != 200 || got != 40_000 {
		t.Fatalf("duplicate chunk = %d %d", code, got)
	}
	if code := a.do("POST", path+"/complete", nil, nil); code != 409 {
		t.Fatalf("early complete = %d", code)
	}
	if code, got := chunk(a, rec.ID, 40_000, data[40_000:80_000]); code != 200 || got != 80_000 {
		t.Fatalf("chunk 1 = %d %d", code, got)
	}
	// Overlapping retry of the last part, then the rest.
	if code, got := chunk(a, rec.ID, 60_000, data[60_000:]); code != 200 || got != 100_000 {
		t.Fatalf("chunk 2 = %d %d", code, got)
	}
	if code := a.do("POST", path+"/complete", nil, &rec); code != 200 || rec.State != "draft" || rec.Ext != "mp3" || rec.Type != "audio/mpeg" {
		t.Fatalf("complete = %d %+v", code, rec)
	}
	if code := a.do("POST", path+"/complete", nil, nil); code != 200 {
		t.Fatalf("complete again = %d", code)
	}
	file := filepath.Join(dir, itoa(rec.ID)+".mp3")
	if got, err := os.ReadFile(file); err != nil || !bytes.Equal(got, data) {
		t.Fatalf("file on disk: %v", err)
	}
	if code, _ := chunk(a, rec.ID, 0, data[:10]); code != 409 {
		t.Fatalf("chunk after complete = %d", code)
	}

	if code := a.do("POST", path+"/share", map[string]any{"band": true, "rev": 999}, nil); code != 409 || b.do("GET", path, nil, nil) != 404 {
		t.Fatalf("stale publication = %d, must stay private", code)
	}

	// Shared with the band, the band sees the draft; another band sees nothing.
	share(t, a, rec.ID)
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 1 || list[0].State != "draft" {
		t.Fatalf("band list = %+v", list)
	}
	for _, p := range []string{path, path + "/audio"} {
		if code := x.do("GET", p, nil, nil); code != 404 {
			t.Fatalf("other band GET %s = %d", p, code)
		}
	}
	if code := x.do("DELETE", path, nil, nil); code != 404 {
		t.Fatalf("other band DELETE = %d", code)
	}

	// Range playback.
	code, body, h := b.raw("GET", path+"/audio", nil, map[string]string{"Range": "bytes=1000-1999"})
	if code != 206 || !bytes.Equal(body, data[1000:2000]) || h.Get("Content-Type") != "audio/mpeg" ||
		h.Get("Content-Range") != "bytes 1000-1999/100000" || h.Get("Cache-Control") != "private, no-store" {
		t.Fatalf("range = %d %d bytes %v", code, len(body), h)
	}
	if code, body, h = b.raw("GET", path+"/audio", nil, nil); code != 200 || !bytes.Equal(body, data) || h.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("full = %d %d", code, len(body))
	}

	// Delete removes the file.
	if code := b.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatalf("file still there: %v", err)
	}
	if code := a.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("after delete = %d", code)
	}
}

func TestRecordingLimitsAndSniffing(t *testing.T) {
	ts, st, dir := setupRec(t, 1000)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")

	if code := a.do("POST", "/api/recordings", map[string]any{"day": "2026-12-12", "size": 1001}, nil); code != 413 {
		t.Fatalf("over the cap = %d", code)
	}
	for _, bad := range []map[string]any{
		{"day": "12-12-2026", "size": 10},
		{"day": "2026-12-12", "size": 0},
		{"day": "2026-12-12", "part": "nacht", "size": 10},
		{"day": "2026-12-12", "event": 99, "size": 10},
		{"day": "2026-12-12", "setlist": 99, "size": 10},
	} {
		if code := a.do("POST", "/api/recordings", bad, nil); code != 400 && code != 413 {
			t.Fatalf("bad create %v = %d", bad, code)
		}
	}

	// An HTML/JS file renamed .mp3 is refused on its first chunk and dropped.
	html := []byte("<!DOCTYPE html><script>alert(1)</script>")
	var rec recDoc
	if code := a.do("POST", "/api/recordings", map[string]any{"name": "evil.mp3", "day": "2026-12-12", "size": len(html), "type": "audio/mpeg"}, &rec); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if code, _ := chunk(a, rec.ID, 0, html); code != 415 {
		t.Fatalf("html chunk = %d", code)
	}
	if code := a.do("GET", "/api/recordings/"+itoa(rec.ID), nil, nil); code != 404 {
		t.Fatalf("refused upload still there: %d", code)
	}
	if _, err := os.Stat(filepath.Join(dir, itoa(rec.ID)+".part")); !os.IsNotExist(err) {
		t.Fatalf("part file left: %v", err)
	}

	// More bytes than declared.
	wav := append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 100)...)
	if code := a.do("POST", "/api/recordings", map[string]any{"day": "2026-12-12", "size": 50}, &rec); code != 201 {
		t.Fatalf("create = %d", code)
	}
	if code, got := chunk(a, rec.ID, 0, wav); code != 413 || got != 50 {
		t.Fatalf("oversized chunk = %d %d", code, got)
	}
	if code := a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec); code != 200 || rec.Ext != "wav" {
		t.Fatalf("complete = %d %+v", code, rec)
	}
	if fi, err := os.Stat(filepath.Join(dir, itoa(rec.ID)+".wav")); err != nil || fi.Size() != 50 {
		t.Fatalf("file trimmed to the declared size: %v", err)
	}
}

func TestSniffAudio(t *testing.T) {
	for in, want := range map[string]string{
		"ID3\x04\x00":                  "mp3",
		"\xff\xfb\x90\x64":             "mp3",
		"\xff\xf1\x50\x80":             "aac",
		"RIFF\x24\x00\x00\x00WAVEfmt ": "wav",
		"\x00\x00\x00\x20ftypM4A \x00": "m4a",
		"fLaC\x00\x00\x00\x22":         "flac",
		"OggS\x00\x02\x00\x00":         "ogg",
		"\x1a\x45\xdf\xa3\x01\x00":     "webm",
		"<html><body>":                 "",
		"<script>alert(1)</script>":    "",
		"\xff\xd8\xff\xe0\x00\x10JFIF": "",
		"PK\x03\x04":                   "",
		"RIFF\x24\x00\x00\x00AVI LIST": "",
		"":                             "",
		"\xff\xfb":                     "",
	} {
		if got, _ := sniffAudio([]byte(in)); got != want {
			t.Errorf("sniff %q = %q, want %q", in, got, want)
		}
	}
}

func TestRecordingEdit(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	var song struct{ ID int64 }
	if code := a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Intro]\nC\n"}, &song); code != 201 && code != 200 {
		t.Fatalf("song = %d", code)
	}
	var set struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Gig", "items": []map[string]any{{"song": song.ID}}}, &set)
	var ev struct{ ID int64 }
	if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-12", "part": "avond", "kind": "repetitie", "setlist": set.ID}, &ev); code != 201 && code != 200 {
		t.Fatalf("event = %d", code)
	}

	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"day": "2026-12-12", "event": ev.ID, "size": len(data)}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "event": ev.ID, "state": "draft", "duration": 600.0, "rev": rec.Rev}
	if code := a.do("PUT", path, edit, nil); code != 409 {
		t.Fatalf("edit while uploading = %d", code)
	}
	chunk(a, rec.ID, 0, data)
	a.do("POST", path+"/complete", nil, &rec)
	share(t, a, rec.ID)
	if rec.Setlist != set.ID {
		t.Fatalf("setlist via the event = %d, want %d", rec.Setlist, set.ID)
	}

	ch := func(s, e float64) map[string]any { return map[string]any{"start": s, "end": e, "title": "x"} }
	sp := func(s, e float64) map[string]any { return map[string]any{"start": s, "end": e} }
	for name, bad := range map[string]map[string]any{
		"unsorted chapters":    {"chapters": []any{ch(100, 200), ch(10, 50)}},
		"overlapping chapters": {"chapters": []any{ch(10, 100), ch(90, 200)}},
		"empty chapter":        {"chapters": []any{ch(10, 10)}},
		"chapter past the end": {"chapters": []any{ch(10, 700)}},
		"negative start":       {"chapters": []any{ch(-1, 10)}},
		"unknown song":         {"chapters": []any{map[string]any{"start": 1, "end": 2, "song": 999}}},
		"overlapping skips":    {"skips": []any{sp(0, 30), sp(20, 40)}},
		"unsorted skips":       {"skips": []any{sp(50, 60), sp(0, 30)}},
		"skip past the end":    {"skips": []any{sp(590, 650)}},
		"odd peaks":            {"peaks": []int{1, 2, 3}},
		"peaks out of range":   {"peaks": []int{-200, 5}},
		"bad state":            {"state": "uploading"},
		"duration":             {"duration": 50 * 3600},
		"gain too high":        {"gain": 30},
		"gain too low":         {"gain": -25},
		"peak_ref above 0":     {"peak_ref": 3},
	} {
		req := map[string]any{}
		for k, v := range edit {
			req[k] = v
		}
		req["rev"] = rec.Rev
		for k, v := range bad {
			req[k] = v
		}
		if code := a.do("PUT", path, req, nil); code != 400 {
			t.Errorf("%s = %d, want 400", name, code)
		}
	}

	good := map[string]any{"name": "Repetitie 12/12", "day": "2026-12-12", "part": "avond", "event": ev.ID, "state": "published", "duration": 600.0, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 30, "end": 200, "title": "Een", "song": song.ID, "item": 0}, ch(250, 600.4)},
		"skips":    []any{sp(0, 30), sp(200, 250)},
		"peaks":    []int{-10, 10, -127, 127}}
	var got recDoc
	if code := a.do("PUT", path, good, &got); code != 200 || got.State != "published" || len(got.Chapters) != 2 || got.Chapters[0].Song != song.ID ||
		got.Chapters[0].Item == nil || *got.Chapters[0].Item != 0 || len(got.Skips) != 2 || len(got.Peaks) != 4 {
		t.Fatalf("good edit = %d %+v", code, got)
	}
	// Stale rev: 409 with the current version; peaks are kept when not sent.
	delete(good, "peaks")
	var conflict struct{ Current recDoc }
	if code := b.do("PUT", path, good, &conflict); code != 409 || conflict.Current.Rev != got.Rev {
		t.Fatalf("stale = %d %+v", code, conflict)
	}
	good["rev"] = got.Rev
	good["name"] = "Nieuwe naam"
	if code := b.do("PUT", path, good, &got); code != 200 || got.Name != "Nieuwe naam" || len(got.Peaks) != 4 {
		t.Fatalf("edit without peaks = %d %+v", code, got)
	}
	// Levels: whole-recording volume, normalising and the peaks' reference; kept when an edit leaves them out.
	if got.Gain != 0 || !got.Norm || got.PeakRef != nil {
		t.Fatalf("default levels = %v %v %v", got.Gain, got.Norm, got.PeakRef)
	}
	good["rev"], good["gain"], good["norm"], good["peak_ref"] = got.Rev, 9.46, false, -27.333
	if code := a.do("PUT", path, good, &got); code != 200 || got.Gain != 9.5 || got.Norm || got.PeakRef == nil || *got.PeakRef != -27.33 {
		t.Fatalf("levels = %d %v %v %v", code, got.Gain, got.Norm, got.PeakRef)
	}
	delete(good, "gain")
	delete(good, "norm")
	delete(good, "peak_ref")
	good["rev"] = got.Rev
	if code := a.do("PUT", path, good, &got); code != 200 || got.Gain != 9.5 || got.Norm || got.PeakRef == nil {
		t.Fatalf("levels kept = %d %v %v %v", code, got.Gain, got.Norm, got.PeakRef)
	}
	good["rev"], good["gain"] = got.Rev, 0.0 // then a stale level change is refused like any edit
	if code := b.do("PUT", path, good, nil); code != 200 {
		t.Fatalf("gain back to 0 = %d", code)
	}
	if code := a.do("PUT", path, good, nil); code != 409 {
		t.Fatalf("stale level change = %d", code)
	}
	var list []recDoc
	if b.do("GET", "/api/recordings", nil, &list); len(list) != 1 || list[0].Peaks != nil || len(list[0].Chapters) != 2 {
		t.Fatalf("list (no peaks, with chapters) = %+v", list)
	}
}

func TestRecordingsDisabled(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "One")
	a := joined(t, ts, st, ws, "Anna")
	if code := a.do("GET", "/api/recordings", nil, nil); code != 503 {
		t.Fatalf("without a recordings dir = %d", code)
	}
}

// A recording started in the browser tonight joins tonight's planned event
// (the nearest by start; after midnight still the evening's), not the plain day.
func TestRecordingStartedJoinsTonightsEvent(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	event := func(start, state string) int64 {
		var ev struct{ ID int64 }
		if code := a.do("POST", "/api/planner/events", map[string]any{"day": "2026-12-16", "part": "avond", "kind": "repetitie", "start": start, "state": state}, &ev); code != 201 && code != 200 {
			t.Fatalf("event = %d", code)
		}
		return ev.ID
	}
	early, late := event("19:00", "bevestigd"), event("22:00", "optie")
	event("23:30", "voorstel") // not planned: never picked
	create := func(body map[string]any) recDoc {
		var rec recDoc
		body["size"], body["type"] = 1000, "audio/webm"
		if code := a.do("POST", "/api/recordings", body, &rec); code != 201 {
			t.Fatalf("create %v = %d", body, code)
		}
		return rec
	}
	for _, c := range []struct {
		started string
		want    int64
	}{{"2026-12-16T19:20", early}, {"2026-12-16T21:50", late}, {"2026-12-17T00:30", late}} {
		r := create(map[string]any{"day": c.started[:10], "started": c.started})
		if r.Event != c.want || r.Day != "2026-12-16" || r.Part != "avond" {
			t.Errorf("started %s: day %s part %s event %d, want event %d", c.started, r.Day, r.Part, r.Event, c.want)
		}
	}
	// An event picked by hand stays; an upload (no started) keeps its day; no event that night: the session day.
	if r := create(map[string]any{"day": "2026-12-16", "event": early, "started": "2026-12-16T22:00"}); r.Event != early {
		t.Errorf("manual event = %d", r.Event)
	}
	if r := create(map[string]any{"day": "2026-12-17", "part": "avond"}); r.Event != 0 || r.Day != "2026-12-17" {
		t.Errorf("upload = %s %d", r.Day, r.Event)
	}
	if r := create(map[string]any{"day": "2026-12-19", "started": "2026-12-19T01:00"}); r.Event != 0 || r.Day != "2026-12-18" {
		t.Errorf("no event = %s %d", r.Day, r.Event)
	}
	if code := a.do("POST", "/api/recordings", map[string]any{"day": "2026-12-16", "started": "gisteren", "size": 10}, nil); code != 400 {
		t.Errorf("bad started = %d", code)
	}
}
