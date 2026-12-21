package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// fakeWorker is a machine over the real link whose jobs lane the test
// speaks itself, with the machine's certificate.
type fakeWorker struct {
	t    *testing.T
	r    *machineRig
	id   string
	lane func() machine.Assignment
}

func (f fakeWorker) do(method, route, lease string, body []byte, hdr map[string]string) (int, []byte) {
	f.t.Helper()
	h := map[string]string{}
	for k, v := range hdr {
		h[k] = v
	}
	if lease != "" {
		h["X-Lease"] = lease
	}
	return laneCall(f.t, f.lane(), method, "/m/v1/jobs"+route, body, h)
}

// stale backdates the machine's last processing report.
func (f fakeWorker) stale(s *server) {
	s.stems.mu.Lock()
	if pm := s.stems.workers[f.id]; pm != nil {
		pm.last = time.Now().Add(-91 * time.Second)
	}
	s.stems.mu.Unlock()
}

// realMachine runs the machine's own processing lane (the procworker that
// akkoord machine runs) in-process with these kinds as duties.
func (f fakeWorker) realMachine(name, ff, fp string, kinds ...string) string {
	f.t.Helper()
	dir := f.t.TempDir()
	lanes := &machine.Lanes{Offered: kinds, Proc: machine.ProcConfig{State: filepath.Join(dir, "work"), Devices: "cpu", FFmpeg: ff, FFprobe: fp, Slots: map[string]int{"audio": 1}}}
	_, enrolled := f.r.startWith(f.r.code(name), dir, func(c *machine.Config) {
		c.Store = ""
		c.Processing = &machine.Processing{Kinds: kinds, Checks: []machine.Check{{Name: "ffmpeg", OK: true}}}
		c.Lanes = lanes.Run
	})
	id := <-enrolled
	f.r.until(name+" connected", func() bool { return f.r.link.connected()[id] })
	for _, k := range kinds {
		f.r.duty(id, "job:"+k, true, 200)
	}
	return id
}

func (f fakeWorker) status(caps string) {
	f.t.Helper()
	body := `{"device":"cpu","devices":[{"id":"cpu"}]` + caps + `}`
	if code, _ := f.do("POST", "/status", "", []byte(body), nil); code != 204 {
		f.t.Fatalf("status %d", code)
	}
}

type workClaim struct {
	Lease, Kind string
	Size        int64
	Duration    float64
	Recipe      struct{ Channels int }
}

func (f fakeWorker) claim(kinds ...string) (workClaim, int) {
	f.t.Helper()
	b, _ := json.Marshal(map[string]any{"kinds": kinds})
	code, raw := f.do("POST", "/claim", "", b, map[string]string{"X-Jobs": version.JobsProtocol})
	var c workClaim
	if code == 200 {
		json.Unmarshal(raw, &c)
	}
	return c, code
}

type output struct {
	name string
	data []byte
}

func (f fakeWorker) complete(lease string, outs []output, meta map[string]any, corrupt bool) int {
	f.t.Helper()
	type entry struct {
		Name   string `json:"name"`
		Size   int64  `json:"size"`
		SHA256 string `json:"sha256"`
	}
	var m []entry
	for _, o := range outs {
		if code, _ := f.do("PUT", "/output/"+o.name, lease, o.data, nil); code != 204 {
			return code
		}
		sum := sha256.Sum256(o.data)
		if corrupt {
			sum[0] ^= 1
		}
		m = append(m, entry{o.name, int64(len(o.data)), hex.EncodeToString(sum[:])})
	}
	b, _ := json.Marshal(map[string]any{"outputs": m, "meta": meta})
	code, _ := f.do("POST", "/complete", lease, b, nil)
	return code
}

// workerApp starts an app without its own ffmpeg and one linked machine
// with every processing duty.
func workerApp(t *testing.T) (*server, *httptest.Server, fakeWorker, string) {
	t.Helper()
	recDir := filepath.Join(t.TempDir(), "recordings")
	r := machineSetup(t, WithRecordings(recDir, 1<<20))
	kinds := []string{"peaks", "proxy", "rlow", "short", "chapter", "publish", "parts"}
	id, lane := r.fakeMachine("kelder", kinds...)
	for _, k := range kinds {
		r.duty(id, "job:"+k, true, 200)
	}
	r.until("lanes", func() bool { return len(lane().Duties) == len(kinds) })
	return r.link.s, r.ts, fakeWorker{t, r, id, lane}, recDir
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("timed out waiting for " + what)
}

// peaksFor makes level files of the right size for n samples (synthetic,
// or with the real ffmpeg when asked).
func peaksFor(n int64) []output {
	var outs []output
	for _, spp := range mediaproc.PeakLevels {
		outs = append(outs, output{"peaks." + strconv.Itoa(spp), bytes.Repeat([]byte{0xf0, 0x10}, int(mediaproc.PeakPairs(n, spp)))})
	}
	return outs
}

func TestWorkerDerivations(t *testing.T) {
	ctx := t.Context()
	s, ts, w, recDir := workerApp(t)
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	queued := func(kind string) int {
		var n int
		s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE kind=? AND state='queued'`, kind).Scan(&n)
		return n
	}
	var caps struct{ FFmpeg bool }

	// An older worker (no caps) is offered Partijen only.
	w.status(``)
	_, id := partUpload(t, a, partFixture())
	if queued("peaks") != 0 || queued("proxy") != 0 {
		t.Fatal("queued derivations nobody can run")
	}
	s.jobs.derive(storeSpec(ws, id, "peaks"))
	// The old body gets Partijen and nothing else.
	if code, raw := w.do("POST", "/claim", "", []byte(`{"short":false}`), map[string]string{"X-Model": stemsModel}); code == 200 {
		var c workClaim
		json.Unmarshal(raw, &c)
		if c.Kind != "parts" {
			t.Fatalf("old claim got %q", c.Kind)
		}
		want(t, mustCode(w.do("POST", "/yield", c.Lease, nil, nil)), 204)
	} else if code != 204 {
		t.Fatalf("old claim %d", code)
	}
	if _, code := w.claim("peaks"); code != 204 {
		t.Fatalf("a worker without caps claimed a derivation: %d", code)
	}
	if queued("peaks") != 1 {
		t.Fatal("the old worker took the waveform")
	}

	// A worker on another recipe version gets nothing either.
	w.status(`,"caps":{"jobs":"akkoord-jobs-v0","kinds":["peaks","proxy"],"slots":{"audio":2}}`)
	if _, code := w.claim("peaks"); code != 204 {
		t.Fatalf("version mismatch claimed: %d", code)
	}

	// A current worker that advertises audio: missing derivations are queued.
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy","rlow"],"slots":{"audio":2}}`)
	waitFor(t, "low copy queued", func() bool { return queued("rlow") == 1 })
	waitFor(t, "proxy queued", func() bool { return queued("proxy") == 1 })
	if a.do("GET", "/api/recordings/caps", nil, &caps); caps.FFmpeg {
		t.Fatal("renders reported while the worker makes only waveform and listening copy")
	}

	c, code := w.claim("peaks", "proxy")
	if code != 200 || c.Kind != "peaks" || c.Size != int64(len(partFixture())) {
		t.Fatalf("claim %d %+v", code, c)
	}
	// The source arrives whole, and resumes with a Range.
	if code, body := w.do("GET", "/source", c.Lease, nil, nil); code != 200 || !bytes.Equal(body, partFixture()) {
		t.Fatalf("source %d %d", code, len(body))
	}
	if code, body := w.do("GET", "/source", c.Lease, nil, map[string]string{"Range": "bytes=100-"}); code != 206 || !bytes.Equal(body, partFixture()[100:]) {
		t.Fatalf("range %d", code)
	}
	if code, _ := w.do("PUT", "/output/..%2Fsecret", c.Lease, []byte("x"), nil); code != 400 {
		t.Fatalf("off the allowlist: %d", code)
	}
	if code, _ := w.do("PUT", "/output/proxy.webm", c.Lease, []byte("x"), nil); code != 400 {
		t.Fatalf("an output of another kind: %d", code)
	}
	const samples = 2048 * 16 // 2.048 s at 16 kHz
	if code := w.complete(c.Lease, peaksFor(samples), map[string]any{"samples": samples}, true); code != 422 {
		t.Fatalf("checksum mismatch %d", code)
	}
	if code := w.complete(c.Lease, peaksFor(samples), map[string]any{"samples": samples + 99999}, false); code != 422 {
		t.Fatalf("peaks size mismatch %d", code)
	}
	if rec, _ := s.st.Recording(ctx, ws, id); rec.PeakRate != 0 {
		t.Fatal("installed a rejected output")
	}
	if code := w.complete(c.Lease, peaksFor(samples), map[string]any{"samples": samples}, false); code != 204 {
		t.Fatalf("complete %d", code)
	}
	if rec, _ := s.st.Recording(ctx, ws, id); rec.PeakRate != peakRate || rec.Duration != 2.048 {
		t.Fatalf("peaks not installed: %+v", rec)
	}
	if code := w.complete(c.Lease, peaksFor(samples), map[string]any{"samples": samples}, false); code != 409 {
		t.Fatalf("late completion %d", code)
	}
	rows, _ := s.st.AdminJobs(ctx)
	for _, r := range rows {
		if r.Kind == "peaks" && (r.Runner != w.id || r.State != "done") {
			t.Fatalf("admin row %+v", r)
		}
	}

	// A lease that expired installs nothing.
	p, code := w.claim("proxy")
	if code != 200 || p.Kind != "proxy" {
		t.Fatalf("proxy claim %d %+v", code, p)
	}
	webm := append([]byte{0x1a, 0x45, 0xdf, 0xa3}, make([]byte, 64)...)
	s.st.DB.Exec(`UPDATE jobs SET lease_until=1 WHERE kind='proxy'`)
	if code := w.complete(p.Lease, []output{{"proxy.webm", webm}}, map[string]any{"duration": 2.048}, false); code != 409 {
		t.Fatalf("expired lease %d", code)
	}
	s.st.DB.Exec(`UPDATE jobs SET state='queued',runner_id='',lease_until=0 WHERE kind='proxy'`)

	// A listening copy whose length is off is refused; a right one installs.
	p, _ = w.claim("proxy")
	if code := w.complete(p.Lease, []output{{"proxy.webm", webm}}, map[string]any{"duration": 9.0}, false); code != 422 {
		t.Fatalf("duration invariant %d", code)
	}
	if code := w.complete(p.Lease, []output{{"proxy.webm", []byte("not webm at all")}}, map[string]any{"duration": 2.048}, false); code != 422 {
		t.Fatalf("magic %d", code)
	}
	if code := w.complete(p.Lease, []output{{"proxy.webm", webm}}, map[string]any{"duration": 2.05}, false); code != 204 {
		t.Fatalf("proxy complete %d", code)
	}
	if rec, _ := s.st.Recording(ctx, ws, id); rec.Proxy != "webm" {
		t.Fatal("proxy not installed")
	}

	low, code := w.claim("rlow")
	if code != 200 || low.Kind != "rlow" {
		t.Fatalf("low copy claim %d %+v", code, low)
	}
	want(t, w.complete(low.Lease, []output{{"rlow.webm", webm}}, map[string]any{"duration": 2.05}, false), 204)
	if rec, _ := s.st.Recording(ctx, ws, id); !rec.RLow {
		t.Fatal("low copy not installed")
	}
	if code, body, h := a.raw("GET", "/api/recordings/"+itoa(id)+"/audio?v=rlow", nil, map[string]string{"Range": "bytes=0-3"}); code != 206 || len(body) != 4 || h.Get("Content-Type") != "audio/webm" {
		t.Fatalf("low copy range %d, %d bytes", code, len(body))
	}
	// Deleting the recording during a job: 410, rows gone, no staged files.
	_, id2 := partUpload(t, a, partFixture())
	waitFor(t, "second peaks", func() bool { return queued("peaks") == 1 })
	c2, code := w.claim("peaks")
	if code != 200 {
		t.Fatalf("claim %d", code)
	}
	if code, _ := w.do("PUT", "/output/peaks.256", c2.Lease, []byte{1, 2}, nil); code != 204 {
		t.Fatalf("stage %d", code)
	}
	if staged, _ := filepath.Glob(filepath.Join(recDir, "*.job-*")); len(staged) != 1 {
		t.Fatalf("staged %v", staged)
	}
	want(t, a.do("DELETE", "/api/recordings/"+itoa(id2), nil, nil), 204)
	if code, _ := w.do("POST", "/heartbeat", c2.Lease, []byte(`{"progress":0.5}`), nil); code != 410 {
		t.Fatalf("heartbeat after delete %d", code)
	}
	var left int
	s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE recording_id=?`, id2).Scan(&left)
	if staged, _ := filepath.Glob(filepath.Join(recDir, "*.job-*")); len(staged) != 0 || left != 0 {
		t.Fatalf("left behind: %v, %d rows", staged, left)
	}

	// A failure carries a reason code; input errors do not retry.
	s.jobs.derive(storeSpec(ws, id, "proxy"))
	s.st.DB.Exec(`UPDATE jobs SET state='queued',failures=0 WHERE kind='proxy'`)
	f, code := w.claim("proxy")
	if code != 200 {
		t.Fatalf("claim %d", code)
	}
	if code, _ := w.do("POST", "/fail", f.Lease, []byte(`{"reason":"input"}`), nil); code != 204 {
		t.Fatalf("fail %d", code)
	}
	var state, reason string
	s.st.DB.QueryRow(`SELECT state,reason FROM jobs WHERE kind='proxy'`).Scan(&state, &reason)
	if state != "failed" || reason != "input" {
		t.Fatalf("after fail: %s %s", state, reason)
	}

	// 90 s without status: the worker is stale and nothing is offered.
	w.stale(s)
	if s.derives("peaks") || len(s.remoteKinds()) != 0 {
		t.Fatal("a stale worker still counts")
	}
	// An upload meanwhile waits; when the worker returns it is queued.
	_, id3 := partUpload(t, a, partFixture())
	var n3 int
	s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE recording_id=? AND kind='peaks'`, id3).Scan(&n3)
	if n3 != 0 {
		t.Fatal("queued for a stale worker on an app without ffmpeg")
	}
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy"],"slots":{"audio":2}}`)
	waitFor(t, "derivations after the worker returned", func() bool {
		s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE recording_id=? AND kind IN ('peaks','proxy') AND state='queued'`, id3).Scan(&n3)
		return n3 == 2
	})
}

func mustCode(code int, _ []byte) int { return code }

func storeSpec(ws, id int64, kind string) store.JobSpec {
	return store.JobSpec{Workspace: ws, Recording: id, Kind: kind}
}

// The same WAV through the local recipe and through a worker using
// mediaproc gives byte-identical waveform levels.
func TestWorkerPeaksMatchLocal(t *testing.T) {
	if os.Getenv("AKKOORD_FFMPEG_TEST") != "1" {
		t.Skip("set AKKOORD_FFMPEG_TEST=1 to run against the real ffmpeg")
	}
	ff, fp := FindFFmpeg("", "")
	if ff == "" || fp == "" {
		t.Skip("no ffmpeg on PATH")
	}
	ctx := context.Background()
	s, ts, w, recDir := workerApp(t)
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy"],"slots":{"audio":1}}`)
	data := partFixture()
	_, id := partUpload(t, a, data)
	waitFor(t, "peaks queued", func() bool {
		var n int
		s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE kind='peaks' AND state='queued'`).Scan(&n)
		return n == 1
	})
	// Local reference.
	dir := t.TempDir()
	src := filepath.Join(dir, "in.wav")
	os.WriteFile(src, data, 0600)
	tl := mediaproc.Tools{FFmpeg: ff, FFprobe: fp}
	n, err := tl.Peaks(ctx, src, func(spp int) string { return filepath.Join(dir, "local."+strconv.Itoa(spp)) }, func(int64) {})
	if err != nil {
		t.Fatal(err)
	}
	// Worker run: fetch the source over the listener, the same recipe.
	c, code := w.claim("peaks")
	if code != 200 {
		t.Fatalf("claim %d", code)
	}
	_, body := w.do("GET", "/source", c.Lease, nil, nil)
	remote := filepath.Join(dir, "remote.wav")
	os.WriteFile(remote, body, 0600)
	m, err := tl.Peaks(ctx, remote, func(spp int) string { return filepath.Join(dir, "worker."+strconv.Itoa(spp)) }, func(int64) {})
	if err != nil || m != n {
		t.Fatalf("worker peaks %d vs %d %v", m, n, err)
	}
	var outs []output
	for _, spp := range mediaproc.PeakLevels {
		b, _ := os.ReadFile(filepath.Join(dir, "worker."+strconv.Itoa(spp)))
		outs = append(outs, output{"peaks." + strconv.Itoa(spp), b})
	}
	if code := w.complete(c.Lease, outs, map[string]any{"samples": m}, false); code != 204 {
		t.Fatalf("complete %d", code)
	}
	for _, spp := range mediaproc.PeakLevels {
		local, _ := os.ReadFile(filepath.Join(dir, "local."+strconv.Itoa(spp)))
		installed, err := os.ReadFile(filepath.Join(recDir, itoa(id)+".peaks."+strconv.Itoa(spp)))
		if err != nil || !bytes.Equal(local, installed) {
			t.Fatalf("level %d differs from the local recipe", spp)
		}
	}
	// The listening copy: same duration as the local one.
	c, _ = w.claim("proxy")
	_, body = w.do("GET", "/source", c.Lease, nil, nil)
	os.WriteFile(remote, body, 0600)
	if err := tl.Proxy(ctx, remote, filepath.Join(dir, "worker.webm"), c.Recipe.Channels, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	if err := tl.Proxy(ctx, src, filepath.Join(dir, "local.webm"), 2, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	wd, _, _ := tl.Probe(ctx, filepath.Join(dir, "worker.webm"), 1e9)
	ld, _, _ := tl.Probe(ctx, filepath.Join(dir, "local.webm"), 1e9)
	if wd != ld || wd == 0 {
		t.Fatalf("proxy durations %v %v", wd, ld)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "worker.webm"))
	if code := w.complete(c.Lease, []output{{"proxy.webm", b}}, map[string]any{"duration": wd}, false); code != 204 {
		t.Fatalf("proxy complete %d", code)
	}
}

// A machine's own processing lane with the real ffmpeg, against an app
// without its own: an upload gets its waveform and listening copy.
func TestRealWorkerBinary(t *testing.T) {
	if os.Getenv("AKKOORD_FFMPEG_TEST") != "1" {
		t.Skip("set AKKOORD_FFMPEG_TEST=1 to run against the real ffmpeg")
	}
	ff, fp := FindFFmpeg("", "")
	if ff == "" {
		t.Skip("no ffmpeg on PATH")
	}
	s, ts, w, _ := workerApp(t)
	// Only the real machine derives.
	for _, k := range []string{"peaks", "proxy"} {
		w.r.duty(w.id, "job:"+k, false, 200)
	}
	mid := w.realMachine("zolder", ff, fp, "peaks", "proxy")
	ctx := t.Context()
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	waitFor(t, "worker caps", func() bool { return len(s.remoteKinds()) == 2 })
	_, id := partUpload(t, a, partFixture())
	for end := time.Now().Add(60 * time.Second); ; time.Sleep(100 * time.Millisecond) {
		rec, _ := s.st.Recording(ctx, ws, id)
		if rec.PeakRate == peakRate && rec.Proxy == "webm" {
			break
		}
		if time.Now().After(end) {
			var states string
			s.st.DB.QueryRow(`SELECT group_concat(kind||':'||state||':'||runner_id||':'||reason) FROM jobs`).Scan(&states)
			t.Fatalf("not derived: %+v %s", rec, states)
		}
	}
	var runners string
	s.st.DB.QueryRow(`SELECT group_concat(runner_id) FROM jobs WHERE kind IN ('peaks','proxy')`).Scan(&runners)
	if runners != mid+","+mid {
		t.Fatalf("runners %q", runners)
	}
}

// Placement decides where a kind runs, also on an app with its own ffmpeg:
// "only machines" stops local derivation and the recording page's server
// renders until a machine with the duty reports, and revocation falls back.
func TestPlacementGovernsDerives(t *testing.T) {
	r := machineSetup(t, WithRecordings(filepath.Join(t.TempDir(), "recordings"), 1<<20), WithFFmpeg("/bin/false", ""))
	s := r.link.s
	caps := func() bool {
		var c struct{ FFmpeg bool }
		want(t, r.ad.do("GET", "/api/recordings/caps", nil, &c), 200)
		return c.FFmpeg
	}
	if !s.derives("peaks") || !s.serverRenders() || !caps() {
		t.Fatal("this server derives by default")
	}
	// Unticking Deze server leaves peaks to machines: refused while it is
	// the last holder, then asked to confirm while no machine can take it.
	app := func(on, confirm bool, code int) {
		t.Helper()
		want(t, r.ad.do("PUT", "/api/admin/machines/app/duties", map[string]any{"subject": "job:peaks", "on": on, "rev": r.machine("app").Rev, "confirm": confirm}, nil), code)
	}
	app(false, false, 409)
	spare, _ := r.fakeMachine("zolder", "peaks")
	r.duty(spare, "job:peaks", true, 200)
	app(false, false, 409)
	app(false, true, 200)
	var pl struct{ Kinds []store.JobPlacement }
	want(t, r.ad.do("GET", "/api/admin/job-placement", nil, &pl), 200)
	for _, k := range pl.Kinds {
		if k.Kind == "peaks" && (k.Mode != "worker" || slices.Contains(k.Machines, "app")) {
			t.Fatalf("peaks on machines only: %+v", k)
		}
		if k.Kind == "peaks" {
			want(t, r.ad.do("PUT", "/api/admin/job-placement/peaks", map[string]any{"mode": "app", "fallback_s": 60, "rev": k.Rev}, nil), 409)
		}
	}
	if s.derives("peaks") || s.serverRenders() || caps() {
		t.Fatal("only machines, none connected: nothing derives peaks")
	}
	id, lane := r.fakeMachine("kelder", "peaks")
	r.duty(id, "job:peaks", true, 200)
	r.until("lanes", func() bool { return lane().Has("job:peaks") })
	w := fakeWorker{t, r, id, lane}
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks"],"slots":{"audio":1}}`)
	if !s.derives("peaks") || !caps() {
		t.Fatal("a machine with the duty derives")
	}
	if _, code := w.claim("proxy"); code != 204 {
		t.Fatal("claimed a kind without the duty")
	}
	want(t, r.ad.do("POST", "/api/admin/machines/"+id+"/revoke", map[string]any{}, nil), 204)
	if s.derives("peaks") || caps() {
		t.Fatal("a revoked machine still derives")
	}
	// The last machine with the duty goes: peaks come back to this server.
	want(t, r.ad.do("POST", "/api/admin/machines/"+spare+"/revoke", map[string]any{}, nil), 204)
	if !s.derives("peaks") || !caps() {
		t.Fatal("revoking the last holder hands peaks back to this server")
	}
}

func TestVideoLeaseSlots(t *testing.T) {
	b := newStemsBridge([32]byte{})
	caps := &stemload.Caps{Slots: map[string]int{"audio": 2}}
	b.workers["worker"] = &procMachine{snapshot: &stemload.Status{Caps: caps}}
	check := func(expected int, separate bool, kinds ...string) {
		t.Helper()
		if n, s := b.workSlots("worker", kinds); n != expected || s != separate {
			t.Fatalf("%v: got %d,%v", kinds, n, s)
		}
	}
	check(2, false, "peaks", "mstream")
	caps.Slots["video"] = 1
	check(0, true, "peaks", "mstream")
	check(1, true, "mstream")
	check(2, true, "peaks", "mprep")
	delete(caps.Slots, "audio")
	check(0, true, "peaks")
	check(1, true, "mstream")
}
