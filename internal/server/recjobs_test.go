package server

import (
	"context"
	"encoding/json"
	"math"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A stand-in for ffmpeg and ffprobe: it logs its arguments and produces what
// the real ones would in shape (3 s of silence; small output files), so the
// tests need no ffmpeg and never touch a real codec.
const fakeFFmpeg = `#!/bin/sh
dir=$(dirname "$0")
echo "$*" >> "$dir/args.log"
if [ -e "$dir/slow" ]; then sleep 5; fi
fmt=""; prev=""; last=""; prog=0; stdin=0
for a in "$@"; do
  [ "$prev" = "-f" ] && fmt="$a"
  [ "$prev" = "-i" ] && [ "$a" = "-" ] && stdin=1
  [ "$a" = "-progress" ] && prog=1
  prev="$a"; last="$a"
done
if [ "$last" = "-" ]; then
  case "$fmt" in
    s16le) head -c 96000 /dev/zero ;;
    f32le) head -c 1152000 /dev/zero ;;
  esac
  exit 0
fi
[ $stdin = 1 ] && cat > /dev/null
[ $prog = 1 ] && printf 'out_time_us=1500000\nprogress=continue\nout_time_us=3000000\nprogress=end\n'
printf 'fake opus in webm' > "$last"
`

const fakeFFprobe = `#!/bin/sh
echo "$*" >> "$(dirname "$0")/args.log"
echo '{"streams":[{"codec_name":"mp3","sample_rate":"44100","channels":2,"duration":"3.500"}],"format":{"format_name":"mp3","duration":"3.500","bit_rate":"128000"}}'
`

// fakeTools puts the fakes in a directory at the front of PATH.
func fakeTools(t *testing.T) string {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "ffmpeg"), []byte(fakeFFmpeg), 0o755)
	os.WriteFile(filepath.Join(dir, "ffprobe"), []byte(fakeFFprobe), 0o755)
	t.Setenv("PATH", dir+string(os.PathListSeparator)+"/usr/bin"+string(os.PathListSeparator)+"/bin")
	return dir
}

func setupFF(t *testing.T) (*httptest.Server, *store.Store, string, *jobRunner) {
	ff, fp := FindFFmpeg("", "")
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	dir := filepath.Join(t.TempDir(), "recordings")
	h := New(conn, WithRecordings(dir, 1<<20), WithFFmpeg(ff, fp), WithMedia(filepath.Join(t.TempDir(), "media"), 64<<20, 0, "")).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	return ts, &store.Store{DB: conn}, dir, h.jobs
}

func TestFindFFmpeg(t *testing.T) {
	dir := fakeTools(t)
	ff, fp := FindFFmpeg("", "")
	if ff != filepath.Join(dir, "ffmpeg") || fp != filepath.Join(dir, "ffprobe") {
		t.Fatalf("on PATH: %q %q", ff, fp)
	}
	if ff, fp := FindFFmpeg("none", "none"); ff != "" || fp != "" {
		t.Fatalf("none: %q %q", ff, fp)
	}
	if ff, _ := FindFFmpeg(filepath.Join(dir, "ffprobe"), ""); ff != filepath.Join(dir, "ffprobe") {
		t.Fatalf("explicit path: %q", ff)
	}
	if ff, _ := FindFFmpeg(filepath.Join(dir, "nope"), ""); ff != "" {
		t.Fatalf("missing path: %q", ff)
	}
	t.Setenv("PATH", t.TempDir())
	if ff, fp := FindFFmpeg("", ""); ff != "" || fp != "" {
		t.Fatalf("not on PATH: %q %q", ff, fp)
	}
}

func TestRecordingJobsWithFFmpeg(t *testing.T) {
	bin := fakeTools(t)
	ts, st, dir, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")

	var caps struct{ FFmpeg, FFprobe bool }
	if a.do("GET", "/api/recordings/caps", nil, &caps); !caps.FFmpeg || !caps.FFprobe {
		t.Fatalf("caps = %+v", caps)
	}
	ach, aclose := stream(t, a, "pageA")
	defer aclose()
	bch, bclose := stream(t, b, "pageB")
	defer bclose()
	next(t, ach, "presence")
	next(t, bch, "presence")

	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	path := "/api/recordings/" + itoa(rec.ID)
	chunk(a, rec.ID, 0, data)
	a.do("POST", path+"/complete", nil, &rec)
	// The browser saves its analysis with its own (longer) idea of the duration.
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 0.5, "end": 2.5, "title": "Een", "gain": 3}, map[string]any{"start": 2.6, "end": 200, "title": "Twee"}},
		"skips":    []any{map[string]any{"start": 1, "end": 1.5}, map[string]any{"start": 2.5, "end": 2.6}}}
	if code := a.do("PUT", path, edit, &rec); code != 200 {
		t.Fatalf("edit = %d", code)
	}
	jobs.waitIdle()

	// Progress and results went to Anna's page only (a private round).
	sawJob, sawChanged := false, false
	for end := time.After(time.Second); !sawJob || !sawChanged; {
		select {
		case ev := <-ach:
			sawJob = sawJob || ev.Type == "job"
			sawChanged = sawChanged || ev.Type == "changed" && ev.Path == path
		case <-end:
			t.Fatalf("live: job %v changed %v", sawJob, sawChanged)
		}
	}
	noEvent(t, bch, "jobs on a private round")

	var got struct {
		recDoc
		Probed   bool
		Proxy    string
		PeakRate int `json:"peak_rate"`
		Meta     probeMeta
		Jobs     []jobView
	}
	a.do("GET", path, nil, &got)
	if !got.Probed || got.Duration != 3 || got.Proxy != "webm" || got.PeakRate != peakRate || got.Meta.Codec != "mp3" || got.Meta.Channels != 2 {
		t.Fatalf("derived: %+v", got)
	}
	if len(got.Jobs) != 4 || got.Jobs[3].Kind != "rlow" || got.Jobs[3].State != "done" || got.Jobs[0].Kind != "probe" || got.Jobs[1].Kind != "peaks" || got.Jobs[2].Kind != "proxy" || got.Jobs[2].State != "done" {
		t.Fatalf("jobs: %+v", got.Jobs)
	}
	// Spans past the measured end are clipped, the rest kept; the rev did not move.
	if got.Rev != rec.Rev || len(got.Chapters) != 2 || got.Chapters[1].End != 3 || got.Chapters[0].Gain != 3 || len(got.Skips) != 2 {
		t.Fatalf("clamped: rev %d/%d %+v %+v", got.Rev, rec.Rev, got.Chapters, got.Skips)
	}
	// A later save keeps the measured duration and is clipped too, not refused.
	edit["rev"] = got.Rev
	if code := a.do("PUT", path, edit, &rec); code != 200 || rec.Duration != 3 || rec.Chapters[1].End != 3 {
		t.Fatalf("save after measuring = %d %+v", code, rec)
	}
	// A save made on the browser's shorter idea of the length: what reached its end reaches the measured one.
	orig := edit
	edit = map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 2.95, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 0.5, "end": 2.5, "title": "Een"}}, "skips": []any{map[string]any{"start": 2.5, "end": 2.95}}}
	if code := a.do("PUT", path, edit, &rec); code != 200 || rec.Duration != 3 || len(rec.Skips) != 1 || rec.Skips[0].End != 3 || rec.Chapters[0].End != 2.5 {
		t.Fatalf("save on a shorter length = %d %+v %+v", code, rec.Chapters, rec.Skips)
	}
	edit = orig
	edit["rev"] = rec.Rev
	if code := a.do("PUT", path, edit, &rec); code != 200 {
		t.Fatalf("restore = %d", code)
	}

	// Peaks: the levels, then a range of one level.
	var lv struct {
		Rate   int
		Levels []struct{ SPP, Count int64 }
	}
	if code := a.do("GET", path+"/peaks", nil, &lv); code != 200 || lv.Rate != peakRate || len(lv.Levels) != 3 ||
		lv.Levels[0].SPP != 256 || lv.Levels[0].Count != int64(math.Ceil(3*peakRate/256.0)) {
		t.Fatalf("peak levels = %d %+v", code, lv)
	}
	if code, body, h := a.raw("GET", path+"/peaks?spp=256&start=10&count=20", nil, nil); code != 200 || len(body) != 40 || h.Get("Content-Type") != "application/octet-stream" {
		t.Fatalf("peak range = %d %d", code, len(body))
	}
	if code, body, _ := a.raw("GET", path+"/peaks?spp=256&start=100000&count=20", nil, nil); code != 200 || len(body) != 0 {
		t.Fatalf("peak range past the end = %d %d", code, len(body))
	}
	for _, q := range []string{"spp=300&start=0&count=1", "spp=256&start=-1&count=1", "spp=256&start=0&count=0", "spp=256&start=0&count=70000"} {
		if code := a.do("GET", path+"/peaks?"+q, nil, nil); code != 400 {
			t.Fatalf("peaks?%s = %d", q, code)
		}
	}
	if data, err := os.ReadFile(filepath.Join(bin, "args.log")); err != nil || !strings.Contains(string(data), "-b:a 48k -f webm") {
		t.Fatal("missing low-rate encode", err)
	}
	if code, body, h := a.raw("GET", path+"/audio?v=rlow", nil, nil); code != 200 || string(body) != "fake opus in webm" || h.Get("Content-Type") != "audio/webm" {
		t.Fatalf("low copy = %d %q", code, body)
	}
	// The proxy streams; the original still does.
	if code, body, h := a.raw("GET", path+"/audio?v=proxy", nil, nil); code != 200 || string(body) != "fake opus in webm" || h.Get("Content-Type") != "audio/webm" {
		t.Fatalf("proxy = %d %q", code, body)
	}

	// Server renders: one chapter, then the condensed version.
	chID := rec.Chapters[0].ID
	if code := a.do("POST", path+"/render", map[string]any{"kind": "chapter", "chapter": "nope"}, nil); code != 400 {
		t.Fatalf("render unknown chapter = %d", code)
	}
	if code := a.do("POST", path+"/render", map[string]any{"kind": "zip"}, nil); code != 400 {
		t.Fatalf("render unknown kind = %d", code)
	}
	var jv jobView
	if code := a.do("POST", path+"/render", map[string]any{"kind": "chapter", "chapter": chID}, &jv); code != 202 || jv.Kind != "chapter" {
		t.Fatalf("render chapter = %d %+v", code, jv)
	}
	jobs.waitIdle()
	if code, body, h := a.raw("GET", path+"/render/"+chID, nil, nil); code != 200 || len(body) == 0 ||
		!strings.Contains(h.Get("Content-Disposition"), "attachment") || !strings.Contains(h.Get("Content-Disposition"), "Repetitie%201%20Een.webm") {
		t.Fatalf("rendered chapter = %d %v", code, h)
	}
	if code := a.do("POST", path+"/render", map[string]any{"kind": "short"}, nil); code != 202 {
		t.Fatalf("render short = %d", code)
	}
	jobs.waitIdle()
	var withShort struct {
		Short *struct {
			ID       int64
			Duration float64
			Cuts     []recSpan
			Type     string
		}
	}
	a.do("GET", path, nil, &withShort)
	sh := withShort.Short
	if sh == nil || sh.Type != "audio/webm" || len(sh.Cuts) != 2 || math.Abs(sh.Duration-(3-0.5-0.1)) > 0.001 {
		t.Fatalf("condensed version: %+v", sh)
	}
	if code := a.do("GET", "/api/recordings/"+itoa(sh.ID)+"/audio", nil, nil); code != 200 {
		t.Fatalf("condensed audio = %d", code)
	}

	// Every command was a plain argument list on the stored file; the boosted
	// chapter brought the limiter in.
	log, _ := os.ReadFile(filepath.Join(bin, "args.log"))
	stored := filepath.Join(dir, itoa(rec.ID)+".mp3")
	for _, want := range []string{"-show_entries", "-i " + stored + " -vn -map 0:a:0 -ac 1 -ar 16000 -f s16le -", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:a libopus -b:a 96k -f webm", "alimiter"} {
		if !strings.Contains(string(log), want) {
			t.Fatalf("ffmpeg args lack %q:\n%s", want, log)
		}
	}

	// A changed cut retains the chapter ID. The old download must be
	// unreachable even before the expiry sweep, including legacy names.
	if err := os.WriteFile(filepath.Join(dir, itoa(rec.ID)+".chapter-"+chID+".webm"), []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	edit["rev"] = rec.Rev
	edit["chapters"] = []any{map[string]any{"id": chID, "title": "Een", "start": 0.8, "end": 2}}
	edit["skips"] = []any{}
	want(t, a.do("PUT", path, edit, &rec), 200)
	if rec.Chapters[0].ID != chID {
		t.Fatal("test lost chapter identity")
	}
	want(t, a.do("GET", path+"/render/"+chID, nil, nil), 404)
	want(t, a.do("POST", path+"/render", map[string]any{"kind": "chapter", "chapter": chID}, nil), 202)
	jobs.waitIdle()
	want(t, a.do("GET", path+"/render/"+chID, nil, nil), 200)

	// Deleting removes the audio and everything derived from it.
	if files, _ := filepath.Glob(filepath.Join(dir, itoa(rec.ID)+".*")); len(files) < 5 {
		t.Fatalf("derived files: %v", files)
	}
	if code := a.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if files, _ := filepath.Glob(filepath.Join(dir, "*")); len(files) != 0 {
		t.Fatalf("left behind: %v", files)
	}
}

func TestRecordingJobTimeoutAndCancel(t *testing.T) {
	bin := fakeTools(t)
	ts, st, dir, jobs := setupFF(t)
	jobs.timeout = func(float64) time.Duration { return 300 * time.Millisecond }
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	os.WriteFile(filepath.Join(bin, "slow"), nil, 0o644)

	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Traag", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(a, rec.ID, 0, data)
	a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil)
	start := time.Now()
	jobs.waitIdle()
	if time.Since(start) > 3*time.Second {
		t.Fatalf("jobs were not stopped at their timeout (%v)", time.Since(start))
	}
	var got struct{ Jobs []jobView }
	a.do("GET", "/api/recordings/"+itoa(rec.ID), nil, &got)
	if len(got.Jobs) != 4 || got.Jobs[3].Error != "timeout" || got.Jobs[1].State != "failed" || got.Jobs[1].Error != "timeout" || got.Jobs[2].Error != "timeout" {
		t.Fatalf("timed out jobs: %+v", got.Jobs)
	}

	// Deleting a recording stops its running job and drops the waiting ones.
	jobs.timeout = func(float64) time.Duration { return time.Minute }
	var r2 recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Weg", "day": "2026-12-12", "size": len(data)}, &r2)
	chunk(a, r2.ID, 0, data)
	a.do("POST", "/api/recordings/"+itoa(r2.ID)+"/complete", nil, nil)
	time.Sleep(200 * time.Millisecond)
	start = time.Now()
	if code := a.do("DELETE", "/api/recordings/"+itoa(r2.ID), nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	jobs.waitIdle()
	if time.Since(start) > 3*time.Second {
		t.Fatal("the running job was not stopped")
	}
	if files, _ := filepath.Glob(filepath.Join(dir, itoa(r2.ID)+".*")); len(files) != 0 {
		t.Fatalf("left behind: %v", files)
	}
}

func TestRecordingsWithoutFFmpeg(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	ts, st, dir, jobs := setupFF(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	var caps struct{ FFmpeg bool }
	if a.do("GET", "/api/recordings/caps", nil, &caps); caps.FFmpeg {
		t.Fatal("caps say ffmpeg")
	}
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(a, rec.ID, 0, data)
	a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec)
	jobs.waitIdle()
	var got struct {
		recDoc
		Probed bool
		Proxy  string
		Jobs   []jobView
	}
	path := "/api/recordings/" + itoa(rec.ID)
	edit := map[string]any{"name": "Repetitie", "day": "2026-12-12", "state": "draft", "duration": 600.0, "rev": rec.Rev,
		"chapters": []any{map[string]any{"start": 30, "end": 500, "title": "Een"}}}
	a.do("PUT", path, edit, nil)
	a.do("GET", path, nil, &got)
	if got.Probed || got.Proxy != "" || len(got.Jobs) != 0 || got.Duration != 600 {
		t.Fatalf("without ffmpeg: %+v", got)
	}
	// No server levels is an answer (the waveform keeps its overview), not an error.
	var lv struct {
		Rate   int
		Levels []any
	}
	if code := a.do("GET", path+"/peaks", nil, &lv); code != 200 || lv.Rate != 0 || lv.Levels == nil || len(lv.Levels) != 0 {
		t.Fatalf("GET peaks without ffmpeg = %d %+v", code, lv)
	}
	for p, want := range map[string]int{path + "/peaks?spp=256&start=0&count=1": 404, path + "/audio?v=proxy": 404, path + "/audio": 200} {
		if code := a.do("GET", p, nil, nil); code != want {
			t.Fatalf("GET %s = %d, want %d", p, code, want)
		}
	}
	if code := a.do("POST", path+"/render", map[string]any{"kind": "short"}, nil); code != 503 {
		t.Fatalf("render = %d", code)
	}
	if files, _ := filepath.Glob(filepath.Join(dir, "*")); len(files) != 1 {
		t.Fatalf("files: %v", files)
	}
}

func TestCondenser(t *testing.T) {
	const rate = 1000
	skips := []recSpan{{0, 1}, {2, 2.03}, {3, 3.5}, {4.98, 6}}
	keeps := keepSpansOf(skips, 0, 5)
	// 2.0-2.03 is a skip, 4.98-5 is too short to keep.
	if b, _ := json.Marshal(keeps); string(b) != `[{"start":1,"end":2},{"start":2.03,"end":3},{"start":3.5,"end":4.98}]` {
		t.Fatalf("keeps = %s", b)
	}
	if b, _ := json.Marshal(cutsOfKeeps(keeps, 6)); string(b) != `[{"start":0,"end":1},{"start":2,"end":2.03},{"start":3,"end":3.5},{"start":4.98,"end":6}]` {
		t.Fatalf("cuts = %s", b)
	}
	chs := []recChapter{{Start: 1, End: 3, Gain: 6.0206}} // x2
	c := newCondenser(keeps, chs, 6, rate, 1)
	if c.Total() != 1000+970+1480 {
		t.Fatalf("total = %d", c.Total())
	}
	in := make([]float32, 6*rate)
	for i := range in {
		in[i] = 0.25
	}
	var out []float32
	for i := 0; i < len(in); i += 333 { // odd block sizes
		out = c.Push(in[i:min(i+333, len(in))], out)
	}
	if !c.Done() || len(out) != int(c.Total()) || c.Finish() != nil {
		t.Fatalf("out %d of %d", len(out), c.Total())
	}
	at := func(i int) float64 { return float64(out[i]) }
	switch {
	case at(0) != 0: // fade in after the first cut
		t.Fatalf("first sample %v", at(0))
	case math.Abs(at(500)-0.5) > 0.01: // inside the boosted chapter
		t.Fatalf("boosted %v", at(500))
	case at(999) > 0.05: // fading out into the cut at 2.0
		t.Fatalf("fade out %v", at(999))
	case math.Abs(at(1970+700)-0.25) > 0.01: // after the chapter: unity gain again (smoothed)
		t.Fatalf("after the chapter %v", at(2670))
	}
	// The whole recording's volume multiplies on top of the chapter gain.
	c3 := newCondenser([]recSpan{{0, 2}}, []recChapter{{Start: 1, End: 2, Gain: 6.0206}}, 2, rate, 1)
	c3.SetRecGain(-6.0206) // x0.5
	flat := make([]float32, 2*rate)
	for i := range flat {
		flat[i] = 0.5
	}
	out3 := c3.Push(flat, nil)
	if math.Abs(float64(out3[400])-0.25) > 0.01 || math.Abs(float64(out3[1500])-0.5) > 0.01 {
		t.Fatalf("recording gain: %v before the chapter, %v in it", out3[400], out3[1500])
	}
	// A stream that ends early is padded, up to a second.
	c2 := newCondenser([]recSpan{{0, 2}}, nil, 2, rate, 2)
	out2 := c2.Push(make([]float32, 2*1900), nil)
	if pad := c2.Finish(); len(out2)+len(pad) != 2*2000 {
		t.Fatalf("padded %d + %d", len(out2), len(pad))
	}
}

func TestAnchor(t *testing.T) {
	q := recReq{Chapters: []recChapter{{Start: 10, End: 60}, {Start: 70, End: 130}}, Skips: []recSpan{{Start: 0, End: 10}, {Start: 130, End: 144}}}
	q.anchor(144, 144.6) // the server measured a little longer: the trailing skip follows
	if q.Skips[1].End != 144.6 || q.Chapters[1].End != 130 {
		t.Fatalf("longer: %+v %+v", q.Chapters, q.Skips)
	}
	q.anchor(144.6, 143.9) // shorter: clipped
	if q.Skips[1].End != 143.9 {
		t.Fatalf("shorter: %+v", q.Skips)
	}
	q.anchor(143.9, 200) // far off: not stretched (only clipped)
	if q.Skips[1].End != 143.9 {
		t.Fatalf("far: %+v", q.Skips)
	}
	m := recReq{Chapters: []recChapter{{Start: 70, End: 130}}}
	m.anchor(130, 130.05) // a song played to the end stays whole
	if m.Chapters[0].End != 130.05 {
		t.Fatalf("song to the end: %+v", m.Chapters)
	}
}

// Wait for both the persistent queue and final live events.
func (j *jobRunner) waitIdle() {
	if len(j.kinds) == 0 {
		return
	}
	for end := time.Now().Add(25 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		var n int
		if err := j.s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE kind!='parts' AND state IN ('queued','leased')`).Scan(&n); err != nil {
			panic(err)
		}
		j.mu.Lock()
		active := j.cur != nil
		j.mu.Unlock()
		if n == 0 && !active {
			return
		}
	}
	panic("jobs not idle")
}

// Kill the worker during peaks with a proxy waiting behind it. The next
// worker uses the same rows, including the attempt number of the former.
func TestWorkerRestart(t *testing.T) {
	bin := fakeTools(t)
	ts, st, dir, jobs := setupFF(t)
	ctx := context.Background()
	ws, err := st.CreateWorkspace(ctx, "Restart")
	if err != nil {
		t.Fatal(err)
	}
	a := joined(t, ts, st, ws, "Anna")
	slow := filepath.Join(bin, "slow")
	if err := os.WriteFile(slow, nil, 0600); err != nil {
		t.Fatal(err)
	}
	data := fakeMP3(1000)
	var rec recDoc
	a.do("POST", "/api/recordings", map[string]any{"name": "Private rehearsal", "day": "2026-12-12", "size": len(data)}, &rec)
	chunk(a, rec.ID, 0, data)
	if code := a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, nil); code != 200 {
		t.Fatal(code)
	}
	var leased int64
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if st.DB.QueryRow(`SELECT id FROM jobs WHERE state='leased' AND kind='peaks'`).Scan(&leased) == nil {
			break
		}
	}
	if leased == 0 {
		t.Fatal("no peaks lease")
	}
	jobs.close()
	if err := os.Remove(slow); err != nil {
		t.Fatal(err)
	}
	// Advance past lease expiry without making the test sleep a minute.
	if _, err := st.DB.Exec("UPDATE jobs SET lease_until=0 WHERE id=?", leased); err != nil {
		t.Fatal(err)
	}
	ff, fp := FindFFmpeg("", "")
	next := New(st.DB, WithRecordings(dir, 1<<20), WithFFmpeg(ff, fp)).(Handler)
	defer next.Close()
	next.jobs.waitIdle()
	js, err := st.RecordingJobs(ctx, rec.ID, 0)
	if err != nil || len(js) != 4 || js[1].ID != leased || js[1].Attempt != 2 || js[2].Attempt != 1 {
		t.Fatalf("restart: %+v %v", js, err)
	}
	for _, job := range js {
		if job.State != "done" {
			t.Fatalf("after restart: %+v", job)
		}
	}
	got, err := st.Recording(ctx, ws, rec.ID)
	if err != nil || got.PeakRate != peakRate || got.Proxy != "webm" {
		t.Fatalf("derived after restart: %d %q %v", got.PeakRate, got.Proxy, err)
	}
}
