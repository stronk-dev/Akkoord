package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/stemload"
)

func TestStemsLoopback(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	const secret = "fixture-only-123456789-123456789-123456789"
	token := filepath.Join(dir, "token")
	if err := os.WriteFile(token, []byte(secret+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, addr := range []string{"0.0.0.0:0", "localhost:0", "[::]:0", "192.0.2.1:42"} {
		if _, err := StemsOption(addr, token, false); err == nil {
			t.Fatal("non-loopback", addr)
		}
	}
	opt, err := StemsOption("127.0.0.1:0", token, false)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.Open(ctx, filepath.Join(dir, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	// The old installation already has a queued private recording.
	recDir := t.TempDir()
	old := New(conn, WithRecordings(recDir, 1<<20)).(Handler)
	ws, err := old.jobs.s.st.CreateWorkspace(ctx, "Test")
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(old)
	artist := joined(t, ts, old.jobs.s.st, ws, "One")
	data := partFixture()
	path, id := partUpload(t, artist, data)
	ts.Close()
	old.Close()
	_, fp := FindFFmpeg("none", "")
	var free atomic.Uint64
	free.Store(diskReserve)
	now := New(conn, WithRecordings(recDir, 1<<20), WithFFmpeg("", fp), opt, func(s *server) {
		s.recFree = func(string) (uint64, bool) { return free.Load(), true }
	}).(Handler)
	closed := false
	defer func() {
		if !closed {
			now.Close()
		}
	}()
	app := httptest.NewServer(now)
	defer app.Close()
	s := now.jobs.s
	endpoint := "http://" + s.stems.listener.Addr().String()
	var lease, sizes, hash string
	call := func(route string, body []byte, code int) []byte {
		t.Helper()
		method := "POST"
		if route == "/source" || route == "/ready" {
			method = "GET"
		}
		req, e := http.NewRequestWithContext(ctx, method, endpoint+route, bytes.NewReader(body))
		if e != nil {
			t.Fatal(e)
		}
		req.Header.Set("Authorization", "Bearer "+secret)
		req.Header.Set("X-Lease", lease)
		req.Header.Set("X-Model", stemsModel)
		req.Header.Set("X-Sizes", sizes)
		req.Header.Set("X-SHA256", hash)
		res, e := http.DefaultClient.Do(req)
		if e != nil {
			t.Fatal(e)
		}
		defer res.Body.Close()
		got, e := io.ReadAll(res.Body)
		if e != nil || res.StatusCode != code {
			t.Fatalf("%s got %d want %d %v", route, res.StatusCode, code, e)
		}
		return got
	}
	res, err := http.Get(endpoint + "/source")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatal("missing worker token accepted")
	}
	res, err = http.Post(app.URL+"/claim", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode < 400 {
		t.Fatal("worker route exposed on app")
	}
	if s.partsAvailable() {
		t.Fatal("no telemetry yet")
	}
	var ready struct{ Workspace *int64 }
	if json.Unmarshal(call("/ready", nil, 200), &ready) != nil || ready.Workspace == nil || *ready.Workspace != 0 {
		t.Fatal("default worker scope must report all bands")
	}
	call("/status", []byte(`{"device":"unexpected"}`), 400)
	call("/status", []byte(`{"version":"private path"}`), 400)
	call("/status", []byte(`{"model":"private path"}`), 400)
	call("/status", []byte(`{"model":"missing","version":"v2026.12.17.3"}`), 204)
	if st, report := s.stems.observation(0); st != nil || report["model"] != "missing" || report["version"] != "v2026.12.17.3" || report["stale"] != false || s.partsAvailable() {
		t.Fatalf("recent failed model preflight: %v", report)
	}
	call("/status", []byte(`{"device":"cpu","devices":[{"id":"cpu"}]}`), 204)
	if totals, e := s.st.PartsQueue(ctx); e != nil || totals["queued"] != 1 {
		t.Fatal(totals, e)
	}
	if !s.partsAvailable() {
		t.Fatal("missing worker status")
	}
	claim := func() string {
		t.Helper()
		raw := call("/claim", []byte("{}"), 200)
		var v struct {
			Lease, Key string
			Size       int
		}
		if json.Unmarshal(raw, &v) != nil || v.Size != len(data) || len(v.Key) != 64 || v.Lease == "" || bytes.Contains(raw, []byte("Private")) {
			t.Fatal("bad claim")
		}
		lease = v.Lease
		return v.Key
	}
	// Disk pressure must neither claim a new lease nor burn a retry.
	call("/claim", []byte("{}"), 204)
	var attempts int
	if err := conn.QueryRow("SELECT attempt FROM jobs WHERE kind='parts'").Scan(&attempts); err != nil || attempts != 0 {
		t.Fatalf("low-space claim: attempts=%d, %v", attempts, err)
	}
	free.Store(1 << 30)
	key := claim()
	call("/claim", []byte("{}"), 204)
	if !bytes.Equal(call("/source", nil, 200), data) {
		t.Fatal("bad source")
	}
	call("/heartbeat", []byte(`{"progress":0.3}`), 204)
	free.Store(diskReserve)
	call("/heartbeat", []byte("{}"), 507)
	// A bundle may already be in flight when space runs out. The same
	// worker can yield this lease and resume with the original key.
	sizes = strings.TrimSuffix(strings.Repeat("64,", len(partNames)), ",")
	hash = strings.Repeat("0", 64)
	call("/complete", make([]byte, 64*len(partNames)), 507)
	call("/yield", nil, 204)
	var failures int
	if err := conn.QueryRow("SELECT failures FROM jobs WHERE kind='parts'").Scan(&failures); err != nil || failures != 0 {
		t.Fatalf("low-space yield: failures=%d, %v", failures, err)
	}
	free.Store(1 << 30)
	call("/source", nil, 409)
	first := lease
	if _, err = conn.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts'"); err != nil {
		t.Fatal(err)
	}
	if key != claim() || lease == first {
		t.Fatal("checkpoint key or lease did not rotate correctly")
	}
	current := lease
	lease = first
	call("/heartbeat", []byte("{}"), 409)
	lease = current
	call("/complete", []byte("corrupt"), 422)
	call("/fail", nil, 204)
	if _, err = conn.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts'"); err != nil {
		t.Fatal(err)
	}
	if key != claim() {
		t.Fatal("job identity changed")
	}
	if ff, _ := FindFFmpeg("", ""); ff != "" {
		file := filepath.Join(dir, "audio.m4a")
		cmd := exec.CommandContext(ctx, ff, "-nostdin", "-v", "error", "-i", "pipe:0", "-c:a", "aac", "-ac", "2", "-ar", "44100", "-movflags", "+faststart", file)
		cmd.Stdin = bytes.NewReader(data)
		if out, e := cmd.CombinedOutput(); e != nil {
			t.Fatal(string(out), e)
		}
		part, e := os.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		bundle := bytes.Repeat(part, len(partNames))
		sizes = strings.TrimSuffix(strings.Repeat(fmt.Sprintf("%d,", len(part)), len(partNames)), ",")
		hash = strings.Repeat("0", 64)
		call("/complete", bundle, 422)
		if p, _ := s.st.Parts(ctx, ws, id, 0); p.Key != "" {
			t.Fatal("corrupt result installed")
		}
		hash = fmt.Sprintf("%x", sha256.Sum256(bundle))
		call("/complete", bundle, 204)
		p := awaitPart(t, s, ws, id, "local")
		if totals, e := s.st.PartsQueue(ctx); e != nil || totals["done"] != 1 || totals["queued"] != 0 {
			t.Fatal(totals, e)
		}
		if len(p.Files) != 8 || p.Runner != "stems" || p.Model != stemsModel || p.Gen != stemsGeneration || p.Bytes != int64(len(bundle)) {
			t.Fatal("incomplete set")
		}
		call("/complete", bundle, 409)
		s.scheduleParts(0)
		call("/claim", []byte("{}"), 204)
		anon := newClient(t, app.URL)
		want(t, anon.do("GET", path+"/audio?v=part:bass", nil, nil), 401)
	}
	// A planned app restart returns the active job to the queue.

	if _, err = conn.Exec("UPDATE recordings SET audio_rev=audio_rev+1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	s.scheduleParts(id)
	claim()
	s.stems.mu.Lock()
	s.stems.last = time.Now().Add(-2 * time.Minute)
	s.stems.mu.Unlock()
	if s.partsAvailable() {
		t.Fatal("stale worker still advertised")
	}
	now.Close()
	closed = true
	if totals, e := s.st.PartsQueue(ctx); e != nil || totals["queued"] != 1 || totals["running"] != 0 {
		t.Fatal("shutdown left a lease", totals, e)
	}
	// A token rotation restarts the private listener. The old token cannot
	// authenticate and a new credential cannot reuse the previous lease.
	const rotated = "rotated-only-123456789-123456789-123456789"
	if err := os.WriteFile(token, []byte(rotated), 0600); err != nil {
		t.Fatal(err)
	}
	replacement, err := StemsOption("127.0.0.1:0", token, false)
	if err != nil {
		t.Fatal(err)
	}
	restarted := New(conn, WithRecordings(recDir, 1<<20), replacement).(Handler)
	defer restarted.Close()
	endpoint = "http://" + restarted.jobs.s.stems.listener.Addr().String()
	call("/ready", nil, 403)
	call("/source", nil, 403)
	client := newClient(t, endpoint)
	hdr := map[string]string{"Authorization": "Bearer " + rotated, "X-Lease": lease, "X-Model": stemsModel}
	code, _, _ := client.raw("GET", "/ready", nil, hdr)
	want(t, code, 200)
	code, _, _ = client.raw("GET", "/source", nil, hdr)
	want(t, code, 409)
}

func TestStemsWorkspace(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	token := filepath.Join(dir, "token")
	const secret = "local-workspace-scope-fixture-123456789"
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(os.WriteFile(token, []byte(secret), 0600))
	conn, err := db.Open(ctx, filepath.Join(dir, "test.db"))
	check(err)
	defer conn.Close()
	// A preinstalled set on the band that will no longer have a worker.
	recDir := t.TempDir()
	old := New(conn, WithRecordings(recDir, 1<<20), WithFakeParts(true), func(s *server) { s.fakeDelay = time.Millisecond }).(Handler)
	ts := httptest.NewServer(old)
	other, err := old.jobs.s.st.CreateWorkspace(ctx, "Other")
	check(err)
	ws, err := old.jobs.s.st.CreateWorkspace(ctx, "Trial")
	check(err)
	b := joined(t, ts, old.jobs.s.st, other, "Two")
	data := partFixture()
	saved, id := partUpload(t, b, data)
	awaitPart(t, old.jobs.s, other, id, "local")
	ts.Close()
	old.Close()
	// Existing synthetic bytes stand in for a non-test model's output.
	_, err = conn.Exec("UPDATE recording_parts SET model_set='previous' WHERE recording_id=?", id)
	check(err)
	if _, err := ScopedStemsOption("", "", false, ws); err == nil {
		t.Fatal("scope accepted without a private listener")
	}
	opt, err := ScopedStemsOption("127.0.0.1:0", token, false, ws)
	check(err)
	h := New(conn, WithRecordings(recDir, 1<<20), opt).(Handler)
	defer h.Close()
	ts = httptest.NewServer(h)
	defer ts.Close()
	b.url = ts.URL
	s := h.jobs.s
	a := joined(t, ts, s.st, ws, "One")
	worker := newClient(t, "http://"+s.stems.listener.Addr().String())
	want(t, worker.do("GET", "/ready", nil, nil), 403)
	auth := map[string]string{"Authorization": "Bearer " + secret, "X-Model": stemsModel}
	ready := func(connected bool) {
		t.Helper()
		code, raw, _ := worker.raw("GET", "/ready", nil, map[string]string{"Authorization": "Bearer " + secret})
		want(t, code, 200)
		var status struct {
			Workspace int64
			Connected bool
		}
		check(json.Unmarshal(raw, &status))
		if status.Workspace != ws || status.Connected != connected {
			t.Fatal(status)
		}
	}
	ready(false)
	auth["X-Workspace"] = "0"
	status := []byte(`{"device":"cpu","devices":[{"id":"cpu"}]}`)
	code, _, _ := worker.raw("POST", "/status", status, auth)
	want(t, code, 409)
	ready(false)
	auth["X-Workspace"] = itoa(ws)
	code, _, _ = worker.raw("POST", "/status", status, auth)
	want(t, code, 204)
	ready(true)
	var v partStatus
	want(t, b.do("GET", saved+"/parts", nil, &v), 200)
	if v.State != "ready" || v.Available {
		t.Fatal("prior set hidden or worker advertised", v)
	}
	code, body, _ := b.raw("GET", saved+"/audio?v=part:bass", nil, nil)
	if code != 200 || len(body) != len(data) {
		t.Fatal("prior set not playable", code, len(body))
	}
	foreign, rid := partUpload(t, b, data)
	want(t, b.do("GET", foreign+"/parts", nil, &v), 200)
	if v.Available || v.Retry || v.State != "queued" {
		t.Fatal("worker offered to another band", v)
	}
	want(t, b.do("POST", foreign+"/parts", nil, nil), 409)
	if p, err := s.st.Parts(ctx, other, rid, 0); err != nil || p.JobID != 0 {
		t.Fatal("queued out-of-scope upload", err)
	}
	path, _ := partUpload(t, a, data)
	want(t, a.do("GET", path+"/parts", nil, &v), 200)
	if !v.Available || v.State != "queued" {
		t.Fatal("worker missing on selected band", v)
	}
	auth["X-Workspace"] = itoa(other)
	code, _, _ = worker.raw("POST", "/claim", []byte("{}"), auth)
	want(t, code, 409)
	auth["X-Workspace"] = itoa(ws)
	code, _, hdr := worker.raw("POST", "/claim", []byte("{}"), auth)
	want(t, code, 200)
	if hdr.Get("X-Workspace") != itoa(ws) {
		t.Fatal("claim omitted workspace confirmation")
	}
}

func TestProcessingWorkerObservation(t *testing.T) {
	b := &stemsBridge{last: time.Now().Add(-91 * time.Second), pauseFile: filepath.Join(t.TempDir(), "paused"), snapshot: &stemload.Status{Model: "ready"}}
	if st, r := b.observation(42); st != nil || r["seen"] != b.last.Unix() || r["workspace"] != int64(42) || r["stale"] != true || r["paused"] != false {
		t.Fatalf("stale worker: %v", r)
	}
	b.last = time.Now()
	if err := os.WriteFile(b.pauseFile, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if st, r := b.observation(42); st != nil || r["paused"] != true || b.status() != nil {
		t.Fatalf("paused worker: %v", r)
	}
}
