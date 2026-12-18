package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Partijen over the machines' jobs lane: only a machine with the duty
// claims, leases are bound to that machine, disk pressure yields without
// burning a retry, and revocation mid-job returns the lease at once.
func TestPartsOverMachineLink(t *testing.T) {
	ctx := t.Context()
	_, fp := FindFFmpeg("none", "")
	var free atomic.Uint64
	free.Store(1 << 30)
	recDir := t.TempDir()
	r := machineSetup(t, WithRecordings(recDir, 1<<20), WithFFmpeg("", fp), func(s *server) {
		s.recFree = func(string) (uint64, bool) { return free.Load(), true }
	})
	s := r.link.s
	ws, err := s.st.CreateWorkspace(ctx, "Test")
	if err != nil {
		t.Fatal(err)
	}
	artist := joined(t, r.ts, s.st, ws, "One")
	data := partFixture()
	path, id := partUpload(t, artist, data)

	kelder, lane := r.fakeMachine("kelder", "parts")
	zolder, other := r.fakeMachine("zolder", "parts", "peaks")
	// Duties need the machine to offer the kind.
	r.duty(kelder, "job:proxy", true, 409)
	r.duty(zolder, "job:peaks", true, 200)
	r.until("zolder lanes", func() bool { return other().Base != "" })
	var lease, sizes, hash string
	call := func(a machine.Assignment, route string, body []byte, code int) []byte {
		t.Helper()
		method := "POST"
		if route == "/source" || route == "/ready" {
			method = "GET"
		}
		got, b := laneCall(t, a, method, "/m/v1/jobs"+route, body, map[string]string{"X-Lease": lease, "X-Model": stemsModel, "X-Sizes": sizes, "X-SHA256": hash})
		if got != code {
			t.Fatalf("%s got %d want %d", route, got, code)
		}
		return b
	}
	// A machine without the Partijen duty claims nothing.
	call(other(), "/status", []byte(`{"device":"cpu","devices":[{"id":"cpu"}],"caps":{"kinds":["parts","peaks"]}}`), 204)
	call(other(), "/claim", []byte("{}"), 204)
	if s.partsAvailable() {
		t.Fatal("Partijen offered without a machine with the duty")
	}
	// The jobs lane is not on the app's own listener.
	res, err := http.Post(r.ts.URL+"/m/v1/jobs/claim", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode < 400 {
		t.Fatal("jobs lane exposed on the app listener")
	}

	r.duty(kelder, "job:parts", true, 200)
	r.until("kelder lanes", func() bool { return lane().Has("job:parts") })
	a := lane()
	var ready struct{ Workspace *int64 }
	if json.Unmarshal(call(a, "/ready", nil, 200), &ready) != nil || ready.Workspace == nil || *ready.Workspace != 0 {
		t.Fatal("default scope must report all bands")
	}
	call(a, "/status", []byte(`{"device":"unexpected"}`), 400)
	call(a, "/status", []byte(`{"version":"private path"}`), 400)
	call(a, "/status", []byte(`{"model":"missing","version":"v2026.12.17.3"}`), 204)
	if st, report := s.stems.observation(s, 0); st != nil || report["model"] != "missing" || report["machine"] != kelder || report["stale"] != false || s.partsAvailable() {
		t.Fatalf("recent failed model preflight: %v", report)
	}
	call(a, "/status", []byte(`{"device":"cpu","devices":[{"id":"cpu"}]}`), 204)
	if totals, e := s.st.PartsQueue(ctx); e != nil || totals["queued"] != 1 {
		t.Fatal(totals, e)
	}
	if !s.partsAvailable() {
		t.Fatal("missing machine status")
	}
	claim := func() string {
		t.Helper()
		raw := call(a, "/claim", []byte("{}"), 200)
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
	free.Store(diskReserve)
	call(a, "/claim", []byte("{}"), 204)
	var attempts int
	if err := s.st.DB.QueryRow("SELECT attempt FROM jobs WHERE kind='parts'").Scan(&attempts); err != nil || attempts != 0 {
		t.Fatalf("low-space claim: attempts=%d, %v", attempts, err)
	}
	free.Store(1 << 30)
	key := claim()
	call(a, "/claim", []byte("{}"), 204)
	// Another machine cannot use this lease.
	call(other(), "/source", nil, 409)
	if !bytes.Equal(call(a, "/source", nil, 200), data) {
		t.Fatal("bad source")
	}
	call(a, "/heartbeat", []byte(`{"progress":0.3}`), 204)
	free.Store(diskReserve)
	call(a, "/heartbeat", []byte("{}"), 507)
	sizes = strings.TrimSuffix(strings.Repeat("64,", len(partNames)), ",")
	hash = strings.Repeat("0", 64)
	call(a, "/complete", make([]byte, 64*len(partNames)), 507)
	call(a, "/yield", nil, 204)
	var failures int
	if err := s.st.DB.QueryRow("SELECT failures FROM jobs WHERE kind='parts'").Scan(&failures); err != nil || failures != 0 {
		t.Fatalf("low-space yield: failures=%d, %v", failures, err)
	}
	free.Store(1 << 30)
	call(a, "/source", nil, 409)
	first := lease
	if _, err = s.st.DB.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts'"); err != nil {
		t.Fatal(err)
	}
	if key != claim() || lease == first {
		t.Fatal("checkpoint key or lease did not rotate correctly")
	}
	current := lease
	lease = first
	call(a, "/heartbeat", []byte("{}"), 409)
	lease = current
	call(a, "/complete", []byte("corrupt"), 422)
	call(a, "/fail", nil, 204)
	if _, err = s.st.DB.Exec("UPDATE jobs SET not_before=0 WHERE kind='parts'"); err != nil {
		t.Fatal(err)
	}
	if key != claim() {
		t.Fatal("job identity changed")
	}
	if ff, _ := FindFFmpeg("", ""); ff != "" {
		file := filepath.Join(t.TempDir(), "audio.m4a")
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
		call(a, "/complete", bundle, 422)
		if p, _ := s.st.Parts(ctx, ws, id, 0); p.Key != "" {
			t.Fatal("corrupt result installed")
		}
		hash = fmt.Sprintf("%x", sha256.Sum256(bundle))
		call(a, "/complete", bundle, 204)
		p := awaitPart(t, s, ws, id, "local")
		if totals, e := s.st.PartsQueue(ctx); e != nil || totals["done"] != 1 || totals["queued"] != 0 {
			t.Fatal(totals, e)
		}
		if len(p.Files) != 8 || p.Model != stemsModel || p.Gen != stemsGeneration || p.Bytes != int64(len(bundle)) {
			t.Fatal("incomplete set")
		}
		call(a, "/complete", bundle, 409)
		anon := newClient(t, r.ts.URL)
		want(t, anon.do("GET", path+"/audio?v=part:bass", nil, nil), 401)
		if _, err = s.st.DB.Exec("UPDATE recordings SET audio_rev=audio_rev+1 WHERE id=?", id); err != nil {
			t.Fatal(err)
		}
		s.scheduleParts(id)
		claim()
	}
	// Revocation mid-job: the lease goes back to the queue at once, the
	// machine's lanes close and Partijen are no longer offered.
	want(t, r.ad.do("POST", "/api/admin/machines/"+kelder+"/revoke", map[string]any{}, nil), 204)
	if totals, e := s.st.PartsQueue(ctx); e != nil || totals["queued"] != 1 || totals["running"] != 0 {
		t.Fatal("revocation left a lease", totals, e)
	}
	if s.partsAvailable() || len(s.duties()[kelder]) > 0 {
		t.Fatal("revoked machine still offered")
	}
	r.until("lanes stopped", func() bool { return lane().Base == "" })
}

// One band only (AKKOORD_STEMS_WORKSPACE): other bands are not queued and
// keep their ready sets.
func TestStemsWorkspace(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	r := machineSetup(t, WithRecordings(t.TempDir(), 1<<20))
	s := r.link.s
	other, err := s.st.CreateWorkspace(ctx, "Other")
	check(err)
	ws, err := s.st.CreateWorkspace(ctx, "Trial")
	check(err)
	s.st.PartsWorkspace = ws
	a := joined(t, r.ts, s.st, ws, "One")
	b := joined(t, r.ts, s.st, other, "Two")
	data := partFixture()
	m, lane := r.fakeMachine("kelder", "parts")
	r.duty(m, "job:parts", true, 200)
	r.until("lanes", func() bool { return lane().Has("job:parts") })
	code, raw := laneCall(t, lane(), "GET", "/m/v1/jobs/ready", nil, nil)
	var status struct{ Workspace int64 }
	check(json.Unmarshal(raw, &status))
	if code != 200 || status.Workspace != ws {
		t.Fatal(code, status)
	}
	code, _ = laneCall(t, lane(), "POST", "/m/v1/jobs/status", []byte(`{"device":"cpu","devices":[{"id":"cpu"}]}`), map[string]string{"X-Model": stemsModel})
	want(t, code, 204)
	var v partStatus
	foreign, rid := partUpload(t, b, data)
	want(t, b.do("GET", foreign+"/parts", nil, &v), 200)
	if v.Available || v.Retry || v.State != "queued" {
		t.Fatal("machine offered to another band", v)
	}
	want(t, b.do("POST", foreign+"/parts", nil, nil), 409)
	if p, err := s.st.Parts(ctx, other, rid, 0); err != nil || p.JobID != 0 {
		t.Fatal("queued out-of-scope upload", err)
	}
	path, _ := partUpload(t, a, data)
	want(t, a.do("GET", path+"/parts", nil, &v), 200)
	if !v.Available || v.State != "queued" {
		t.Fatal("machine missing on selected band", v)
	}
	code, _ = laneCall(t, lane(), "POST", "/m/v1/jobs/claim", []byte("{}"), map[string]string{"X-Model": stemsModel})
	want(t, code, 200)
}

func TestProcessingMachineObservation(t *testing.T) {
	r := machineSetup(t)
	s := r.link.s
	m, _ := r.fakeMachine("kelder", "parts")
	r.duty(m, "job:parts", true, 200)
	b := s.stems
	b.mu.Lock()
	b.workers[m] = &procMachine{id: m, last: time.Now().Add(-91 * time.Second), snapshot: &stemload.Status{Model: "ready"}}
	b.mu.Unlock()
	if st, rep := b.observation(s, 42); st != nil || rep["workspace"] != int64(42) || rep["stale"] != true || rep["machine"] != m {
		t.Fatalf("stale machine: %v", rep)
	}
	// A revoked machine's report is gone.
	if _, err := s.st.RevokeMachine(t.Context(), store.CLI, m, -1); err != nil {
		t.Fatal(err)
	}
	s.release(m)
	if _, rep := b.observation(s, 42); rep["machine"] != nil {
		t.Fatalf("revoked machine still observed: %v", rep)
	}
}
