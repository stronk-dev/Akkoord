package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestEditionPlan(t *testing.T) {
	src := store.Recording{Duration: 6, Chapters: json.RawMessage(`[
 {"id":"a","start":0.5,"end":2,"title":"take","song":7,"gain":3,"keep":true,"marks":[{"t":1.1,"label":"private"},{"t":1.7,"label":"solo"}]},
 {"id":"b","start":2,"end":3,"title":"rejected","omit":true,"marks":[{"t":2.5,"label":"oops"}]},
 {"id":"c","start":3,"end":4},
 {"id":"d","start":5,"end":6}]`), Skips: json.RawMessage(`[{"start":1,"end":1.5},{"start":2.9,"end":4.3},{"start":5.5,"end":6}]`)}
	p, err := planEdition(src, true)
	if err != nil || p.duration != 1.5 || len(p.chapters) != 2 || len(p.keeps) != 3 {
		t.Fatalf("plan %+v %v", p, err)
	}
	if b, _ := json.Marshal(p.keeps); string(b) != `[{"start":0.5,"end":1},{"start":1.5,"end":2},{"start":5,"end":5.5}]` {
		t.Fatalf("keeps %s", b)
	}
	a, d := p.chapters[0], p.chapters[1]
	// Contiguous, fresh ids, markers in skips dropped and the rest remapped,
	// the gain baked in, the keeper flag kept, nothing of the omitted chapter.
	if a.Song != 7 || a.Start != 0 || a.End != 1 || len(a.Marks) != 1 || a.Marks[0].T != 0.7 || a.Marks[0].Label != "solo" ||
		a.Gain != 0 || !a.Keep || a.ID == "a" || !validChapterID(a.ID) || d.Start != 1 || d.End != 1.5 || d.ID == "d" {
		t.Fatalf("timeline %+v", p.chapters)
	}
	if b, _ := json.Marshal(p.chapters); strings.Contains(string(b), "rejected") || strings.Contains(string(b), "oops") || strings.Contains(string(b), "private") {
		t.Fatalf("omitted material in the edition: %s", b)
	}
	// The browser render does not apply gains: the edition's chapters do.
	if p, _ := planEdition(src, false); p.chapters[0].Gain != 3 {
		t.Fatalf("browser plan gain %+v", p.chapters[0])
	}
	src.Skips = json.RawMessage(`[{"start":0,"end":6}]`)
	if _, err := planEdition(src, true); err == nil {
		t.Fatal("published an empty selection")
	}
}

// The condenser fed with the plan's keeps lets through only selected,
// unskipped samples: "secret" samples in gaps, the omitted chapter and skips
// never reach the encoder.
func TestEditionKeepsOnlySelection(t *testing.T) {
	const rate = 1000
	src := store.Recording{Duration: 6, Chapters: json.RawMessage(`[{"start":0.5,"end":2},{"start":2,"end":3,"omit":true},{"start":3,"end":4},{"start":5,"end":6}]`),
		Skips: json.RawMessage(`[{"start":1,"end":1.5},{"start":2.9,"end":4.3},{"start":5.5,"end":6}]`)}
	p, err := planEdition(src, true)
	if err != nil {
		t.Fatal(err)
	}
	in := make([]float32, 6*rate)
	for i := range in {
		t := float64(i) / rate
		in[i] = 0.9 // secret
		if t >= 0.5 && t < 1 || t >= 1.5 && t < 2 || t >= 5 && t < 5.5 {
			in[i] = 0.1 // selected
		}
	}
	c := newCondenser(p.keeps, nil, 6, rate, 1)
	out := c.push(in, nil)
	if !c.done() || len(out) != 1500 {
		t.Fatalf("out %d", len(out))
	}
	for i, v := range out {
		if v > 0.1001 {
			t.Fatalf("source audio outside the selection at %d: %v", i, v)
		}
	}
}

// Anna publishes a selection of her private round. The band gets an
// independent recording; nothing of the source reaches it or them.
func TestEditionPrivacy(t *testing.T) {
	fakeTools(t)
	ts, st, dir, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cor")

	var song struct{ ID int64 }
	a.do("POST", "/api/songs", map[string]string{"body": "Title: Een\n\n[Intro]\nC\n"}, &song)
	data := fakeMP3(1000)
	var src recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &src)
	path := "/api/recordings/" + itoa(src.ID)
	chunk(a, src.ID, 0, data)
	a.do("POST", path+"/complete", nil, &src)
	jobs.waitIdle() // probe, peaks, proxy: the fake measures 3 s
	if code := a.do("PUT", path+"/helpers", map[string]any{"members": []int64{meID(c)}}, nil); code != 200 {
		t.Fatalf("helpers = %d", code)
	}
	a.do("GET", path, nil, &src)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 3, "rev": src.Rev,
		"chapters": []any{
			map[string]any{"start": 0.5, "end": 1.5, "title": "Een", "song": song.ID, "marks": []any{map[string]any{"t": 1, "label": "solo"}}},
			map[string]any{"start": 1.5, "end": 2, "title": "Geheim", "omit": true},
			map[string]any{"start": 2, "end": 2.8, "title": "Twee"}},
		"skips": []any{map[string]any{"start": 2.2, "end": 2.4}}}
	if code := a.do("PUT", path, edit, &src); code != 200 || !src.Chapters[1].Omit {
		t.Fatalf("selection = %d %+v", code, src.Chapters)
	}
	var cm struct{ ID int64 }
	if code := a.do("POST", path+"/comments", map[string]any{"at": 1.7, "body": "privé opmerking"}, &cm); code != 201 {
		t.Fatalf("comment = %d", code)
	}
	if code := a.do("PUT", "/api/recordings/takes", map[string]any{"song": song.ID, "recording": src.ID, "chapter": src.Chapters[0].ID}, nil); code != 200 {
		t.Fatalf("take = %d", code)
	}

	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	next(t, bch, "presence")

	// Only the uploader publishes, only the current selection.
	body := map[string]any{"rev": src.Rev}
	if code := b.do("POST", path+"/edition", body, nil); code != 404 {
		t.Fatalf("band member on a private round = %d, want 404", code)
	}
	if code := c.do("POST", path+"/edition", body, nil); code != 403 {
		t.Fatalf("helper = %d, want 403", code)
	}
	if code := a.do("POST", path+"/edition", map[string]any{"rev": src.Rev - 1}, nil); code != 409 {
		t.Fatalf("stale = %d", code)
	}
	var jv jobView
	if code := a.do("POST", path+"/edition", body, &jv); code != 202 || jv.Kind != "edition" {
		t.Fatalf("publish = %d %+v", code, jv)
	}
	jobs.waitIdle()
	var got struct {
		recDoc
		Jobs     []jobView
		Editions []store.EditionRef
		Disk     int64
	}
	a.do("GET", path, nil, &got)
	var ed int64
	for _, j := range got.Jobs {
		if j.Kind == "edition" && j.State == "done" {
			ed = j.Result
		}
	}
	if ed == 0 || ed == src.ID || len(got.Editions) != 1 || got.Editions[0].ID != ed || got.Editions[0].Chapters != 2 || got.Disk <= 0 {
		t.Fatalf("source after publishing: %+v", got)
	}
	edPath := "/api/recordings/" + itoa(ed)
	// The band heard about the edition only (its own id), never the source.
	if !changedEvent(t, bch, edPath+"/share") {
		t.Fatal("no live event for the edition")
	}
	for end := time.After(300 * time.Millisecond); ; {
		select {
		case ev := <-bch:
			if ev.Path == path || strings.HasPrefix(ev.Path, path+"/") || bytes.Contains(ev.Data, []byte(`"recording":`+itoa(src.ID)+`,`)) {
				t.Fatalf("live event about the source reached the band: %+v", ev)
			}
			continue
		case <-end:
		}
		break
	}
	var again jobView
	if code := a.do("POST", path+"/edition", body, &again); code != 200 || again.Result != ed {
		t.Fatalf("publishing the same selection again = %d %+v", code, again)
	}

	// Bas: the edition is there, independent; the source is not.
	var list []recDoc
	b.do("GET", "/api/recordings", nil, &list)
	if len(list) != 1 || list[0].ID != ed {
		t.Fatalf("band list = %+v", list)
	}
	code, raw, _ := b.raw("GET", edPath, nil, nil)
	var doc map[string]any
	json.Unmarshal(raw, &doc)
	if code != 200 || doc["edition"] != true || doc["visibility"] != "band" || doc["state"] != "published" {
		t.Fatalf("edition = %d %s", code, raw)
	}
	for _, k := range []string{"source", "source_id", "source_rev", "editions", "parent", "short"} {
		if _, ok := doc[k]; ok {
			t.Fatalf("edition exposes %q: %s", k, raw)
		}
	}
	var e recDoc
	json.Unmarshal(raw, &e)
	// (The fake ffmpeg then "measures" 3 s: the chapters are what matter.)
	if e.Chapters[1].End != 1.6 || len(e.Chapters) != 2 || len(e.Skips) != 0 || e.Chapters[0].Start != 0 || e.Chapters[1].Start != 1 ||
		e.Chapters[0].ID == src.Chapters[0].ID || e.Chapters[0].Song != song.ID || e.Chapters[0].Marks[0].T != 0.5 {
		t.Fatalf("edition timeline %+v", e)
	}
	if bytes.Contains(raw, []byte("Geheim")) || bytes.Contains(raw, []byte(src.Chapters[0].ID)) {
		t.Fatalf("source material in the edition: %s", raw)
	}
	// Its own conversation and takes: empty, the source's comment and take stay there.
	var cms []map[string]any
	if code := b.do("GET", edPath+"/comments", nil, &cms); code != 200 || len(cms) != 0 {
		t.Fatalf("edition comments = %d %+v", code, cms)
	}
	var takes []map[string]any
	if b.do("GET", "/api/recordings/takes?song="+itoa(song.ID), nil, &takes); len(takes) != 0 {
		t.Fatalf("takes = %+v", takes)
	}
	// Reaching the source through the edition: nothing.
	for _, p := range []string{path, path + "/audio", path + "/audio?v=proxy", path + "/peaks", path + "/comments", path + "/render/" + src.Chapters[0].ID} {
		if code := b.do("GET", p, nil, nil); code != 404 {
			t.Fatalf("GET %s = %d, want 404", p, code)
		}
	}
	if code := b.do("POST", "/api/recordings", map[string]any{"edition": src.ID, "rev": src.Rev, "size": 100}, nil); code != 400 {
		t.Fatalf("upload an edition of a private round = %d, want 400", code)
	}
	if code := b.do("POST", edPath+"/comments", map[string]any{"at": 0.5, "body": "mooi"}, nil); code != 201 {
		t.Fatalf("comment on the edition = %d", code)
	}
	if code := a.do("GET", path+"/comments", nil, &cms); code != 200 || len(cms) != 1 {
		t.Fatalf("source comments = %d %+v", code, cms)
	}

	// Bron verwijderen: the edition keeps its own file and stays playable.
	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete source = %d", code)
	}
	if files, _ := filepath.Glob(filepath.Join(dir, itoa(src.ID)+".*")); len(files) != 0 {
		t.Fatalf("source files left: %v", files)
	}
	if code, body, _ := b.raw("GET", edPath+"/audio", nil, nil); code != 200 || len(body) == 0 {
		t.Fatalf("edition audio after deleting the source = %d", code)
	}
	if code := b.do("GET", edPath, nil, &e); code != 200 || len(e.Chapters) != 2 {
		t.Fatalf("edition after deleting the source = %d", code)
	}
	// The uploader can take it back into her own round, like any recording.
	if code := a.do("POST", edPath+"/share", map[string]any{"band": false}, nil); code != 200 {
		t.Fatalf("withdraw = %d", code)
	}
	if code := b.do("GET", edPath+"/audio", nil, nil); code != 404 {
		t.Fatalf("withdrawn edition = %d", code)
	}
}

// Without ffmpeg the browser renders the selection and uploads it; the server
// still plans the chapters and checks who may publish.
func TestEditionBrowserUpload(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	data := fakeMP3(1000)
	var src recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &src)
	path := "/api/recordings/" + itoa(src.ID)
	chunk(a, src.ID, 0, data)
	a.do("POST", path+"/complete", nil, &src)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 300, "rev": src.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Een", "gain": -3}, map[string]any{"start": 120, "end": 200, "title": "Nee", "omit": true}},
		"skips":    []any{map[string]any{"start": 50, "end": 60}}}
	a.do("PUT", path, edit, &src)

	var res map[string]any
	if code := a.do("POST", path+"/edition", map[string]any{"rev": src.Rev}, &res); code != 503 || res["browser"] != true {
		t.Fatalf("server render without ffmpeg = %d %v", code, res)
	}
	if code := a.do("POST", "/api/recordings", map[string]any{"edition": src.ID, "rev": src.Rev, "size": 100, "peaks": []int{1}}, nil); code != 400 {
		t.Fatalf("bad peaks = %d", code)
	}
	if code := a.do("POST", "/api/recordings", map[string]any{"edition": src.ID, "rev": src.Rev + 5, "size": 100}, nil); code != 409 {
		t.Fatalf("stale = %d", code)
	}
	wav := append([]byte("RIFF\x00\x00\x00\x00WAVEfmt "), make([]byte, 50)...)
	var ed recDoc
	if code := a.do("POST", "/api/recordings", map[string]any{"edition": src.ID, "rev": src.Rev, "size": len(wav), "peaks": []int{-3, 3}, "name": "ignored"}, &ed); code != 201 {
		t.Fatalf("start edition upload = %d", code)
	}
	if ed.Duration != 80 || len(ed.Chapters) != 1 || ed.Chapters[0].End != 80 || ed.Chapters[0].Gain != -3 || ed.Name != "Repetitie" || ed.State != "uploading" {
		t.Fatalf("planned edition %+v", ed)
	}
	edPath := "/api/recordings/" + itoa(ed.ID)
	if code := b.do("GET", edPath, nil, nil); code != 404 {
		t.Fatalf("band sees the edition while it uploads = %d", code)
	}
	chunk(a, ed.ID, 0, wav)
	var done struct {
		recDoc
		Visibility string
		Edition    bool
	}
	if code := a.do("POST", edPath+"/complete", nil, &done); code != 200 || done.Visibility != "band" || done.State != "published" || !done.Edition {
		t.Fatalf("complete = %d %+v", code, done)
	}
	if code := b.do("GET", edPath, nil, &ed); code != 200 || len(ed.Peaks) != 2 {
		t.Fatalf("band edition = %d %+v", code, ed)
	}
	if code := b.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("source = %d", code)
	}
	if code := a.do("POST", "/api/recordings", map[string]any{"edition": src.ID, "rev": src.Rev, "size": len(wav)}, &res); code != 409 || res["result"] != float64(ed.ID) {
		t.Fatalf("second upload of the same selection = %d %v", code, res)
	}
}

func TestRecordingKeepAndArchive(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Oud", "day": "2020-01-01", "size": len(data)}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	a.do("POST", path+"/complete", nil, &rec)
	type item struct {
		ID       int64
		Kept     bool
		Archived bool
	}
	listed := func(c *client) []item {
		var l []item
		c.do("GET", "/api/recordings", nil, &l)
		return l
	}
	if l := listed(a); len(l) != 1 || !l[0].Archived {
		t.Fatalf("old recording not archived: %+v", l)
	}
	if code := b.do("PUT", path+"/keep", map[string]any{"kept": true}, nil); code != 404 {
		t.Fatalf("keep a private round = %d, want 404", code)
	}
	if code := a.do("PUT", path+"/keep", map[string]any{}, nil); code != 400 {
		t.Fatalf("keep without kept = %d", code)
	}
	share(t, a, rec.ID)
	if code := b.do("PUT", path+"/keep", map[string]any{"kept": true}, nil); code != 200 {
		t.Fatalf("keep = %d", code)
	}
	if l := listed(a); !l[0].Kept || l[0].Archived {
		t.Fatalf("kept: %+v", l)
	}
	a.do("PUT", path+"/keep", map[string]any{"kept": false}, nil)
	a.do("GET", path, nil, &rec)
	// A kept chapter (a keeper take) keeps the recording out of the archive too.
	edit := map[string]any{"name": "Oud", "day": "2020-01-01", "state": "draft", "duration": 300, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Een", "keep": true}}}
	if code := a.do("PUT", path, edit, &rec); code != 200 || !rec.Chapters[0].Keep {
		t.Fatalf("keep chapter = %d %+v", code, rec.Chapters)
	}
	if l := listed(b); l[0].Kept || l[0].Archived {
		t.Fatalf("kept chapter: %+v", l)
	}
}

// With a real ffmpeg: the published file holds exactly the selected audio.
// The source has a loud tone everywhere except the selected chapter, which is
// silent; the edition must decode to silence of the selected length.
func TestEditionRealFFmpeg(t *testing.T) {
	ff, fp := FindFFmpeg("", "")
	if ff == "" {
		t.Skip("no ffmpeg on PATH")
	}
	dir := t.TempDir()
	const rate = 48000
	pcm := make([]byte, 0, 3*rate*4)
	for i := 0; i < 3*rate; i++ {
		v := 0.0
		if i < rate || i >= 2*rate {
			v = 0.7 * math.Sin(float64(i)*0.1)
		}
		s := uint16(int16(v * 32767))
		pcm = binary.LittleEndian.AppendUint16(pcm, s)
		pcm = binary.LittleEndian.AppendUint16(pcm, s)
	}
	in := filepath.Join(dir, "in.flac")
	cmd := exec.Command(ff, "-loglevel", "error", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "-", "-y", in)
	cmd.Stdin = bytes.NewReader(pcm)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("make input: %v %s", err, out)
	}
	src := store.Recording{Duration: 3, Chapters: json.RawMessage(`[{"start":0,"end":1,"omit":true},{"start":1,"end":2}]`), Skips: json.RawMessage(`[]`)}
	p, err := planEdition(src, true)
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "edition.webm")
	if err := (tools{ff, fp}).render(context.Background(), in, out, newCondenser(p.keeps, nil, 3, renderRate, 2), renderOpts{raw: true, bitrate: editionBitrate}, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	dec, err := exec.Command(ff, "-v", "error", "-i", out, "-f", "s16le", "-ac", "1", "-ar", "48000", "-").Output()
	if err != nil {
		t.Fatal(err)
	}
	if n := len(dec) / 2; math.Abs(float64(n)/rate-1) > 0.03 {
		t.Fatalf("edition length %v s", float64(n)/rate)
	}
	for i := 0; i+1 < len(dec); i += 2 {
		if v := int16(binary.LittleEndian.Uint16(dec[i:])); v > 300 || v < -300 {
			t.Fatalf("source audio outside the selection in the edition at %d: %d", i/2, v)
		}
	}
	if err := os.Remove(out); err != nil {
		t.Fatal(err)
	}
}
