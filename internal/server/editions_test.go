package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestEditionCuts(t *testing.T) {
	// Secret samples occur in gaps, an unchecked chapter and an explicit
	// skip within a selected chapter. None may reach the encoder or waveform.
	src := store.Recording{Duration: 6, Chapters: json.RawMessage(`[
 {"id":"a","start":0.5,"end":2,"title":"take","song":7,"marks":[{"t":1.1,"label":"private"},{"t":1.7,"label":"solo"}]},
 {"id":"b","start":2,"end":3,"omit":true},
 {"id":"c","start":3,"end":4},
 {"id":"d","start":5,"end":6}]`), Skips: json.RawMessage(`[{"start":1,"end":1.5},{"start":2.9,"end":4.3},{"start":5.5,"end":6}]`)}
	p, err := planEdition(src)
	if err != nil || p.duration != 1.5 || len(p.chapters) != 2 || len(p.spans) != 3 {
		t.Fatalf("plan %+v %v", p, err)
	}
	a, b := p.chapters[0], p.chapters[1]
	if a.Song != 7 || a.Start != 0 || a.End != 1 || len(a.Marks) != 1 || a.Marks[0].T != 0.7 || a.Marks[0].Label != "solo" || b.ID != "d" || b.Start != 1 || b.End != 1.5 {
		t.Fatalf("timeline %+v", p)
	}
	raw := make([]byte, frame(6)*frameBytes)
	for i := int64(0); i < frame(6); i++ {
		v := uint16(31000)
		if i >= frame(.5) && i < frame(1) || i >= frame(1.5) && i < frame(2) || i >= frame(5) && i < frame(5.5) {
			v = 1024
		}
		for _, off := range []int64{0, 2} {
			binary.LittleEndian.PutUint16(raw[i*frameBytes+off:], v)
		}
	}
	var out bytes.Buffer
	peaks, err := selectFrames(bytes.NewReader(raw), &out, p, func(int) {})
	if err != nil || int64(out.Len()) != frame(1.5)*frameBytes || len(peaks) != 8000 {
		t.Fatal(err, out.Len(), len(peaks))
	}
	for i := 0; i < out.Len(); i += 2 {
		if binary.LittleEndian.Uint16(out.Bytes()[i:]) > 1024 {
			t.Fatalf("private audio at %d", i)
		}
	}
	for _, v := range peaks {
		if v > 4 {
			t.Fatal("private waveform")
		}
	}
	if _, err := selectFrames(bytes.NewReader(raw[:len(raw)/2]), &out, p, func(int) {}); err == nil {
		t.Fatal("accepted truncated audio")
	}
	src.Skips = json.RawMessage(`[{"start":0,"end":6}]`)
	if _, err := planEdition(src); err == nil {
		t.Fatal("empty publish")
	}
}

func TestEditionPublish(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	ts, st, dir := setupRec(t, 1<<20)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a, b := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bas")
	events, stop := stream(t, b, "page")
	defer stop()
	// Only the middle second is silent. The rest has an easily detected tone.
	wav := make([]byte, 44+editionRate*3*2)
	copy(wav, "RIFF")
	copy(wav[8:], "WAVEfmt ")
	copy(wav[36:], "data")
	for i, v := range map[int]int{4: len(wav) - 8, 16: 16, 24: editionRate, 28: editionRate * 2, 40: len(wav) - 44} {
		binary.LittleEndian.PutUint32(wav[i:], uint32(v))
	}
	wav[20], wav[22], wav[32], wav[34] = 1, 1, 2, 16
	for i := 0; i < 3*editionRate; i++ {
		if i < editionRate || i >= 2*editionRate {
			binary.LittleEndian.PutUint16(wav[44+i*2:], uint16(int16(24000*math.Sin(float64(i)*.1))))
		}
	}
	var src recDoc
	a.do("POST", "/api/recordings", map[string]any{"size": len(wav), "day": "2026-12-10"}, &src)
	path := "/api/recordings/" + itoa(src.ID)
	chunk(a, src.ID, 0, wav)
	a.do("POST", path+"/complete", nil, &src)
	req := map[string]any{"day": src.Day, "state": "draft", "duration": 3, "rev": src.Rev, "chapters": []recChapter{{Title: "secret", Start: 0, End: 1, Omit: true}, {Title: "final", Start: 1, End: 2}}}
	if code := a.do("PUT", path, req, &src); code != 200 {
		t.Fatal(code)
	}
	if code := b.do("POST", path+"/publish", req, nil); code != 404 {
		t.Fatal("non-owner", code)
	}
	if code := a.do("POST", path+"/publish", req, nil); code != 409 {
		t.Fatal("stale", code)
	}
	req["rev"] = src.Rev
	if code := a.do("POST", path+"/publish", req, nil); code != 202 {
		t.Fatal(code)
	}
	var status editionStatus
	for i := 0; i < 300; i++ {
		a.do("GET", path+"/publish", nil, &status)
		if status.State != "running" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if status.State != "done" || status.ID == src.ID {
		t.Fatalf("publish %+v", status)
	}
	dest := "/api/recordings/" + itoa(status.ID)
	if ev, ok := next(t, events, "changed"); !ok || ev.Path != dest {
		t.Fatalf("event %+v", ev)
	}
	var retry editionStatus
	if code := a.do("POST", path+"/publish", req, &retry); code != 200 || retry.ID != status.ID {
		t.Fatal("duplicate edition", code, retry)
	}
	if code := b.do("GET", path+"/audio", nil, nil); code != 404 {
		t.Fatal("raw audio exposed")
	}
	var got recDoc
	if code := b.do("GET", dest, nil, &got); code != 200 || len(got.Chapters) != 1 || got.Chapters[0].Title != "final" || got.Chapters[0].Start != 0 || got.Duration != 1 || got.State != "published" {
		t.Fatal(code, got.Chapters)
	}
	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatal(code)
	}
	if _, err := os.Stat(filepath.Join(dir, itoa(src.ID)+".wav")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("source still on disk")
	}
	if code, _, _ := b.raw("GET", dest+"/audio", nil, map[string]string{"Range": "bytes=0-127"}); code != 206 {
		t.Fatal("missing edition", code)
	}
	pcm, err := exec.Command("ffmpeg", "-v", "error", "-i", filepath.Join(dir, itoa(status.ID)+".mp3"), "-f", "s16le", "pipe:1").Output()
	if err != nil || len(pcm) != editionRate*frameBytes || !bytes.Equal(pcm, make([]byte, len(pcm))) {
		t.Fatalf("published audio contains omitted material or wrong duration: %d bytes %v", len(pcm), err)
	}
}

func TestEditionContainers(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	for _, name := range []string{"tone.mp3", "tone.aac", "tone.m4a", "tone-frag.m4a", "tone.flac", "tone.opus.ogg", "tone.vorbis.ogg", "tone.webm"} {
		t.Run(name, func(t *testing.T) {
			f, err := os.CreateTemp(t.TempDir(), "edition-*.mp3")
			if err != nil {
				t.Fatal(err)
			}
			defer f.Close()
			p := editionPlan{spans: []recSpan{{.5, 1}, {2, 2.5}}, duration: 1}
			peaks, err := encodeEdition(context.Background(), filepath.Join("..", "..", "testdata", "audio", name), f, p, func(int) {})
			if err != nil {
				t.Fatal(err)
			}
			for _, v := range peaks {
				if v != 0 {
					return
				}
			}
			t.Fatal("no tone in edition")
		})
	}
}
