package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/version"
)

// renderClaim is a claim reply with the render recipes.
type renderClaim struct {
	Lease, Kind string
	Duration    float64
	Recipe      struct {
		Render *mediaproc.RenderRecipe
		Takes  []workTake
	}
}

func (f fakeWorker) claimRender(kind string) (renderClaim, string, int) {
	f.t.Helper()
	b, _ := json.Marshal(map[string]any{"kinds": []string{kind}})
	code, raw := f.do("POST", "/claim", "", b, map[string]string{"X-Jobs": version.JobsProtocol})
	var c renderClaim
	if code == 200 {
		if err := json.Unmarshal(raw, &c); err != nil {
			f.t.Fatal(err)
		}
	}
	return c, string(raw), code
}

// completePart sends one take of a publish job.
func (f fakeWorker) completePart(lease, chapter string, data []byte) int {
	f.t.Helper()
	name := "take-" + chapter + ".webm"
	if code, _ := f.do("PUT", "/output/"+name, lease, data, nil); code != 204 {
		return code
	}
	sum := sha256hex(data)
	b, _ := json.Marshal(map[string]any{"outputs": []any{map[string]any{"name": name, "size": len(data), "sha256": sum}}})
	code, _ := f.do("POST", "/complete?part="+chapter, lease, b, nil)
	return code
}

func sha256hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// The worker makes the short, a chapter's download and every take of a
// publish, on an app without its own ffmpeg. Recipes hold times and levels
// only; outputs install through the same functions as the local lane.
func TestWorkerRenders(t *testing.T) {
	ctx := t.Context()
	s, ts, w, recDir := workerApp(t)
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	b := joined(t, ts, s.st, ws, "Bas")
	var caps struct{ FFmpeg bool }
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy"],"slots":{"audio":2}}`)
	if a.do("GET", "/api/recordings/caps", nil, &caps); caps.FFmpeg {
		t.Fatal("renders offered without a worker for them")
	}
	path, id := partUpload(t, a, partFixture())
	if code := a.do("POST", path+"/render", map[string]any{"kind": "short"}, nil); code != 503 {
		t.Fatalf("short without anyone to render it = %d", code)
	}
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy","short","chapter","publish"],"slots":{"audio":2}}`)
	if a.do("GET", "/api/recordings/caps", nil, &caps); !caps.FFmpeg {
		t.Fatal("caps.ffmpeg should follow a worker that offers all five audio kinds")
	}

	var src recDoc
	a.do("GET", path, nil, &src)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 300, "rev": src.Rev, "gain": 2.0,
		"chapters": []any{map[string]any{"start": 10, "end": 100, "title": "Geheime titel", "gain": -3}, map[string]any{"start": 120, "end": 200, "title": "Tweede"}},
		"skips":    []any{map[string]any{"start": 50, "end": 60}}}
	if code := a.do("PUT", path, edit, &src); code != 200 {
		t.Fatalf("save %d", code)
	}
	ch1, ch2 := src.Chapters[0].ID, src.Chapters[1].ID
	webm := func(n int) []byte {
		return append([]byte{0x1a, 0x45, 0xdf, 0xa3}, bytes.Repeat([]byte{byte(n)}, 64+n)...)
	}
	private := func(raw string) {
		t.Helper()
		for _, s := range []string{"Repetitie", "Geheime", "Tweede", "Anna", "Band", `"title"`} {
			if strings.Contains(raw, s) {
				t.Fatalf("claim reply carries %q: %s", s, raw)
			}
		}
	}

	// The short.
	if code := a.do("POST", path+"/render", map[string]any{"kind": "short"}, nil); code != 202 {
		t.Fatalf("render short = %d", code)
	}
	c, raw, code := w.claimRender("short")
	if code != 200 || c.Kind != "short" || c.Recipe.Render == nil {
		t.Fatalf("claim short %d %s", code, raw)
	}
	private(raw)
	r := *c.Recipe.Render
	if len(r.Keeps) != 2 || r.Keeps[0] != (mediaproc.Span{Start: 0, End: 50}) || r.Keeps[1] != (mediaproc.Span{Start: 60, End: 300}) ||
		r.Duration != 300 || r.RecGain != 2 || !r.Limiter || len(r.Gains) != 1 || r.Gains[0].Gain != -3 || r.Bitrate != "" {
		t.Fatalf("short recipe %+v", r)
	}
	if code, _ := w.do("PUT", "/output/proxy.webm", c.Lease, webm(1), nil); code != 400 {
		t.Fatalf("an output of another kind: %d", code)
	}
	if code := w.complete(c.Lease, []output{{"render.webm", []byte("no webm")}}, nil, false); code != 422 {
		t.Fatalf("magic %d", code)
	}
	if code := w.complete(c.Lease, []output{{"render.webm", webm(1)}}, nil, false); code != 204 {
		t.Fatalf("short complete %d", code)
	}
	var short int64
	var dur float64
	s.st.DB.QueryRow(`SELECT id,duration FROM recordings WHERE parent_id=?`, id).Scan(&short, &dur)
	if short == 0 || dur != 290 {
		t.Fatalf("short not installed: %d %v", short, dur)
	}
	if got, _ := os.ReadFile(filepath.Join(recDir, localKeyOf(t, s, ws, short))); !bytes.Equal(got, webm(1)) {
		t.Fatal("short audio differs from the upload")
	}
	// A second short replaces the first.
	a.do("POST", path+"/render", map[string]any{"kind": "short"}, nil)
	c, _, _ = w.claimRender("short")
	if code := w.complete(c.Lease, []output{{"render.webm", webm(2)}}, nil, false); code != 204 {
		t.Fatalf("second short %d", code)
	}
	var shorts int
	s.st.DB.QueryRow(`SELECT count(*) FROM recordings WHERE parent_id=?`, id).Scan(&shorts)
	if shorts != 1 {
		t.Fatalf("older short kept: %d", shorts)
	}

	// A chapter's download.
	if code := a.do("POST", path+"/render", map[string]any{"kind": "chapter", "chapter": ch1}, nil); code != 202 {
		t.Fatalf("render chapter = %d", code)
	}
	c, raw, _ = w.claimRender("chapter")
	private(raw)
	if r := c.Recipe.Render; r == nil || len(r.Keeps) != 2 || r.Keeps[0] != (mediaproc.Span{Start: 10, End: 50}) || r.Keeps[1] != (mediaproc.Span{Start: 60, End: 100}) {
		t.Fatalf("chapter recipe %s", raw)
	}
	if code := w.complete(c.Lease, []output{{"render.webm", webm(3)}}, nil, false); code != 204 {
		t.Fatalf("chapter complete %d", code)
	}
	res, err := a.c.Get(ts.URL + path + "/render/" + ch1)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !bytes.Equal(got, webm(3)) {
		t.Fatalf("chapter download %d", res.StatusCode)
	}
	if code := b.do("GET", path+"/render/"+ch1, nil, nil); code != 404 {
		t.Fatalf("Bas reached a private round's chapter: %d", code)
	}

	// Publish: each take installs with its own part.
	var pub publishResult
	if code := a.do("POST", path+"/publish", map[string]any{"rev": src.Rev}, &pub); code != 200 || pub.State != "queued" {
		t.Fatalf("publish %d %+v", code, pub)
	}
	c, raw, _ = w.claimRender("publish")
	private(raw)
	if len(c.Recipe.Takes) != 2 || c.Recipe.Takes[0].Chapter != ch1 || c.Recipe.Takes[1].Chapter != ch2 ||
		c.Recipe.Takes[0].Render.Bitrate != takeBitrate || c.Recipe.Takes[1].Render.Keeps[0] != (mediaproc.Span{Start: 120, End: 200}) {
		t.Fatalf("publish recipe %s", raw)
	}
	if code, _ := w.do("PUT", "/output/take-zzzz.webm", c.Lease, webm(4), nil); code != 400 {
		t.Fatalf("a take outside the recipe: %d", code)
	}
	if code := w.completePart(c.Lease, ch1, webm(4)); code != 204 {
		t.Fatalf("part 1 %d", code)
	}
	takes, _ := s.st.SourceTakes(ctx, ws, id)
	if len(takes) != 1 || takes[0].SourceChapter != ch1 {
		t.Fatalf("take 1 not installed: %+v", takes)
	}
	if code := b.do("GET", "/api/recordings/"+itoa(takes[0].ID), nil, nil); code != 200 {
		t.Fatalf("the band does not hear the take: %d", code)
	}
	// The worker is interrupted: the retry renders only what is missing.
	if code, _ := w.do("POST", "/yield", c.Lease, nil, nil); code != 204 {
		t.Fatalf("yield %d", code)
	}
	s.st.DB.Exec(`UPDATE jobs SET not_before=0 WHERE kind='publish'`)
	c, raw, _ = w.claimRender("publish")
	if len(c.Recipe.Takes) != 1 || c.Recipe.Takes[0].Chapter != ch2 {
		t.Fatalf("retry recipe %s", raw)
	}
	if code, _ := w.do("POST", "/complete", c.Lease, []byte(`{"outputs":[]}`), nil); code != 422 {
		t.Fatalf("finished with a take missing: %d", code)
	}
	if code := w.completePart(c.Lease, ch2, webm(5)); code != 204 {
		t.Fatalf("part 2 %d", code)
	}
	if code, _ := w.do("POST", "/complete", c.Lease, []byte(`{"outputs":[]}`), nil); code != 204 {
		t.Fatalf("publish complete %d", code)
	}
	var state, runner string
	var result int64
	s.st.DB.QueryRow(`SELECT state,runner_id,result FROM jobs WHERE kind='publish'`).Scan(&state, &runner, &result)
	if state != "done" || runner != "worker" || result != 1 {
		t.Fatalf("publish job %s %s %d", state, runner, result)
	}
	if takes, _ = s.st.SourceTakes(ctx, ws, id); len(takes) != 2 {
		t.Fatalf("takes %d", len(takes))
	}
	if staged, _ := filepath.Glob(filepath.Join(recDir, "*.job-*")); len(staged) != 0 {
		t.Fatalf("staged files left: %v", staged)
	}
	// Publishing again with nothing new needs no job.
	if code := a.do("POST", path+"/publish", map[string]any{"rev": src.Rev}, &pub); code != 200 || pub.State != "done" {
		t.Fatalf("publish again %d %+v", code, pub)
	}
}

func localKeyOf(t *testing.T, s *server, ws, id int64) string {
	t.Helper()
	rec, err := s.st.Recording(t.Context(), ws, id)
	if err != nil {
		t.Fatal(err)
	}
	return localKey(rec.ID, rec.Ext, rec.LocalToken)
}

// The real akkoord-stems binary with the real ffmpeg renders the short, a
// chapter and the takes for an app without its own ffmpeg. Each result
// decodes to the same samples as the local lane's recipe on the same
// source (renderJob and takesJob run exactly renderPlan/takesPlan through
// mediaproc), and has the same duration.
func TestRealWorkerRenders(t *testing.T) {
	if os.Getenv("AKKOORD_FFMPEG_TEST") != "1" {
		t.Skip("set AKKOORD_FFMPEG_TEST=1 to run against the real ffmpeg")
	}
	ff, fp := FindFFmpeg("", "")
	if ff == "" || fp == "" {
		t.Skip("no ffmpeg on PATH")
	}
	tmp := t.TempDir()
	wav := filepath.Join(tmp, "src.wav")
	if out, err := exec.Command(ff, "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=12:sample_rate=44100",
		"-f", "lavfi", "-i", "sine=frequency=660:duration=12:sample_rate=44100", "-filter_complex", "[0][1]amerge=inputs=2", "-ac", "2", wav).CombinedOutput(); err != nil {
		t.Fatalf("fixture: %v %s", err, out)
	}
	data, _ := os.ReadFile(wav)
	s, ts, w, recDir := workerApp(t)
	s.recMax = 64 << 20
	bin := filepath.Join(tmp, "akkoord-stems")
	build := exec.Command("go", "build", "-o", bin, "./cmd/akkoord-stems")
	build.Dir = "../.."
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build: %v %s", err, out)
	}
	state := filepath.Join(tmp, "state")
	os.Mkdir(state, 0700)
	cmd := exec.Command(bin, "-server", w.endpoint[len("http://"):], "-token-file", w.token, "-state", state, "-devices", "cpu",
		"-kinds", "peaks,proxy,short,chapter,publish", "-ffmpeg", ff, "-ffprobe", fp)
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cmd.Process.Signal(os.Interrupt); cmd.Wait() })
	ctx := t.Context()
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	waitFor(t, "worker caps", func() bool { return len(s.stems.remoteKinds()) == 5 })
	var caps struct{ FFmpeg bool }
	if a.do("GET", "/api/recordings/caps", nil, &caps); !caps.FFmpeg {
		t.Fatal("caps.ffmpeg should follow the worker")
	}
	path, id := partUpload(t, a, data)
	until := func(what string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(90 * time.Second); !ok(); time.Sleep(100 * time.Millisecond) {
			if time.Now().After(end) {
				var states string
				s.st.DB.QueryRow(`SELECT group_concat(kind||':'||state||':'||runner_id||':'||reason) FROM jobs`).Scan(&states)
				t.Fatalf("timed out: %s (%s)", what, states)
			}
		}
	}
	until("waveform", func() bool { rec, _ := s.st.Recording(ctx, ws, id); return rec.PeakRate == peakRate })
	var src recDoc
	a.do("GET", path, nil, &src)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "rev": src.Rev, "gain": 2.0,
		"chapters": []any{map[string]any{"start": 1, "end": 5, "title": "Een", "gain": -3}, map[string]any{"start": 6, "end": 11, "title": "Twee"}},
		"skips":    []any{map[string]any{"start": 3, "end": 3.5}}}
	if code := a.do("PUT", path, edit, &src); code != 200 {
		t.Fatalf("save %d", code)
	}
	ch1 := src.Chapters[0].ID
	want(t, a.do("POST", path+"/render", map[string]any{"kind": "short"}, nil), 202)
	want(t, a.do("POST", path+"/render", map[string]any{"kind": "chapter", "chapter": ch1}, nil), 202)
	var pub publishResult
	if code := a.do("POST", path+"/publish", map[string]any{"rev": src.Rev}, &pub); code != 200 || pub.State != "queued" {
		t.Fatalf("publish %d %+v", code, pub)
	}
	until("renders", func() bool {
		var n int
		s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE kind IN ('short','chapter','publish') AND state='done' AND runner_id='worker'`).Scan(&n)
		return n == 3
	})

	rec, _ := s.st.Recording(ctx, ws, id)
	tl := mediaproc.Tools{FFmpeg: ff, FFprobe: fp}
	pcm := func(file string) []byte {
		t.Helper()
		out, err := exec.Command(ff, "-nostdin", "-loglevel", "error", "-i", file, "-f", "f32le", "-").Output()
		if err != nil || len(out) == 0 {
			t.Fatalf("decode %s: %v", file, err)
		}
		return out
	}
	same := func(what, local, remote string) {
		t.Helper()
		ld, _, _ := tl.Probe(ctx, local, 1e9)
		rd, _, _ := tl.Probe(ctx, remote, 1e9)
		if ld == 0 || ld != rd {
			t.Fatalf("%s: durations %v local, %v worker", what, ld, rd)
		}
		if !bytes.Equal(pcm(local), pcm(remote)) {
			t.Fatalf("%s: the worker's render decodes to other samples than the local recipe", what)
		}
		lb, _ := os.ReadFile(local)
		rb, _ := os.ReadFile(remote)
		t.Logf("%s: %.3f s, same samples, byte-identical file: %v", what, ld, bytes.Equal(lb, rb))
	}
	local := func(name string, plan mediaproc.RenderRecipe) string {
		t.Helper()
		out := filepath.Join(tmp, name)
		if err := tl.RenderRecipe(ctx, wav, out, plan, func(float64) {}); err != nil {
			t.Fatal(err)
		}
		return out
	}
	plan, _ := renderPlan(rec, "short", "")
	var short int64
	s.st.DB.QueryRow(`SELECT id FROM recordings WHERE parent_id=?`, id).Scan(&short)
	same("short", local("short.webm", plan), filepath.Join(recDir, localKeyOf(t, s, ws, short)))
	plan, _ = renderPlan(rec, "chapter", ch1)
	same("chapter", local("chapter.webm", plan), s.derivedPath(id, chapterFile(rec.Rev, ch1)))
	takes, _ := s.st.SourceTakes(ctx, ws, id)
	if len(takes) != 2 {
		t.Fatalf("takes %d", len(takes))
	}
	// The plan as the local lane would make it for the takes now in place.
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(rec.Chapters, &chs)
	json.Unmarshal(rec.Skips, &skips)
	for _, tk := range takes {
		i := slices.IndexFunc(chs, func(c recChapter) bool { return c.ID == tk.SourceChapter })
		p := planTake(rec, skips, chs[i], true)
		r := mediaproc.RenderRecipe{Keeps: spans(p.spec.Keeps), Gains: chapterGains(chs), Duration: rec.Duration, RecGain: rec.Gain, Norm: rec.Norm,
			Limiter: rec.Gain > 0 || rec.Gain+chs[i].Gain > 0, Bitrate: takeBitrate}
		same("take "+chs[i].Title, local("take-"+tk.SourceChapter+".webm", r), filepath.Join(recDir, localKeyOf(t, s, ws, tk.ID)))
	}
	if left, _ := filepath.Glob(filepath.Join(state, "work-*")); len(left) != 0 {
		t.Fatalf("scratch left %v", left)
	}
}
