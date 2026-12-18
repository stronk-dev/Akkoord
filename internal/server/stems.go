package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// The first real model supersedes the phase-one placeholder generation.
const stemsGeneration = 2
const stemsModel = version.ComputeProtocol

// SHA-256 of the concatenated lowercase export hashes in tools/stems/weights.py.
const stemsWeights = "455a8c456ecd1a6bd6d362636cd775048ded8b13873d9a6029cae810c5edbb2e"

// WithPartsWorkspace limits Partijen to one band (AKKOORD_STEMS_WORKSPACE),
// whichever machine makes them. 0 is every band by its own setting.
func WithPartsWorkspace(workspace int64) Option {
	return func(s *server) { s.st.PartsWorkspace = workspace }
}

// stemsBridge is the jobs lane of the machine link (machines.go): what each
// processing machine last reported and the attempts it holds. Machines are
// identified by their certificate; a lease belongs to one machine.
type stemsBridge struct {
	mu       sync.Mutex
	workers  map[string]*procMachine // by machine id
	attempts map[string]*stemAttempt // by lease
	gone     map[string]time.Time    // leases cancelled with their subject: answer 410
	salt     [32]byte                // checkpoint keys: stable per app, unknown to machines
}

// procMachine is one processing machine's last status report.
type procMachine struct {
	id        string
	snapshot  *stemload.Status
	last      time.Time
	jobsFresh bool // derivation kinds were offered at the last status
}

func newStemsBridge(salt [32]byte) *stemsBridge {
	return &stemsBridge{workers: map[string]*procMachine{}, attempts: map[string]*stemAttempt{}, gone: map[string]time.Time{}, salt: salt}
}

type stemAttempt struct {
	machine  string // the machine holding the lease
	lease    string
	claim    store.Job
	set      store.PartSet
	q        *job
	ctx      context.Context
	size     int64
	duration float64
	probed   bool
	ext      string
	// Derivation kinds (workjobs.go). Parts attempts leave these empty.
	kind     string
	rec      store.Recording
	runner   store.LocalRunner
	deadline time.Time
	outputs  map[string]string      // allowed output name -> staged path
	plan     mediaproc.RenderRecipe // short, chapter: what the worker renders
	takes    map[string]takeWork    // publish: the planned takes by chapter id
}

// attempt finds a lease of this machine in constant time per entry. Caller
// holds b.mu.
func (b *stemsBridge) attempt(machine, lease string) *stemAttempt {
	var found *stemAttempt
	for l, a := range b.attempts {
		if subtle.ConstantTimeCompare([]byte(lease), []byte(l)) == 1 && a.machine == machine {
			found = a
		}
	}
	return found
}

// drop forgets an attempt and its staged outputs. Caller holds b.mu.
func (b *stemsBridge) drop(a *stemAttempt) {
	if b.attempts[a.lease] == a {
		delete(b.attempts, a.lease)
	}
	for _, path := range a.outputs {
		os.Remove(path)
	}
	a.outputs = nil
	a.q.cancel()
}

// partsRunner is a machine's Partijen lane: one lease at a time, kept
// apart from its derivation slots.
func (b *stemsBridge) partsRunner(s *server, machine string) store.LocalRunner {
	return store.LocalRunner{Store: s.st, ID: machine + ":parts", Kinds: []string{"parts"}, Limit: 1, Worker: true}
}

// status: the freshest usable Partijen report of a machine with that duty,
// or nil when none can make Partijen now.
func (b *stemsBridge) status(s *server) *stemload.Status {
	if b == nil {
		return nil
	}
	duties := s.duties()
	b.mu.Lock()
	defer b.mu.Unlock()
	var best *procMachine
	for id, w := range b.workers {
		if slices.Contains(duties[id], "job:parts") && w.available() != nil && (best == nil || w.last.After(best.last)) {
			best = w
		}
	}
	if best == nil {
		return nil
	}
	return best.snapshot
}

// A recent failed preflight is evidence of contact, but must not signal
// availability to the queue. Caller holds b.mu.
func (w *procMachine) available() *stemload.Status {
	if time.Since(w.last) > machineStale || w.snapshot == nil || w.snapshot.Model == "failed" || w.snapshot.Model == "missing" || !w.snapshot.Has("parts") {
		return nil
	}
	return w.snapshot
}

// machineStale: a processing report older than this no longer counts. The
// lane reports every 30 s.
const machineStale = 90 * time.Second

// observation is the Partijen machine's state for the health page: the
// freshest machine with the Partijen duty.
func (b *stemsBridge) observation(s *server, workspace int64) (*stemload.Status, map[string]any) {
	duties := s.duties()
	names := s.machineNames(context.Background())
	b.mu.Lock()
	defer b.mu.Unlock()
	m := map[string]any{"workspace": workspace, "paused": false}
	var best *procMachine
	for id, w := range b.workers {
		if slices.Contains(duties[id], "job:parts") && (best == nil || w.last.After(best.last)) {
			best = w
		}
	}
	if best == nil {
		return nil, m
	}
	st := best.snapshot
	m["machine"] = best.id
	m["name"] = names[best.id]
	m["seen"] = best.last.Unix()
	m["version"] = st.Version
	m["model"] = st.Model
	m["stale"] = time.Since(best.last) > machineStale
	if c := st.Caps; c != nil {
		m["kinds"] = c.Kinds
		m["slots"] = c.Slots
		m["jobs_match"] = c.Jobs == version.JobsProtocol
	}
	return best.available(), m
}

func (s *server) partsAvailable() bool {
	return s.parts != nil && (s.fakeParts || s.stems == nil || s.stems.status(s) != nil)
}

// forget drops a machine (revoked or lost its duties): its attempts end and
// its leases go back to the queue at once, without charging a failure.
func (b *stemsBridge) forget(s *server, machine string, keepStatus bool) {
	if b == nil {
		return
	}
	b.mu.Lock()
	var mine []*stemAttempt
	for _, a := range b.attempts {
		if a.machine == machine {
			mine = append(mine, a)
			b.gone[a.lease] = time.Now()
			b.drop(a)
		}
	}
	if !keepStatus {
		delete(b.workers, machine)
	}
	b.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	for _, a := range mine {
		r := a.runner
		if a.kind == "" {
			r = b.partsRunner(s, machine)
		}
		r.Yield(ctx, a.claim, 0)
		s.parts.mu.Lock()
		if s.parts.cur == a.q {
			s.parts.cur = nil
		}
		s.parts.mu.Unlock()
		a.q.State, a.q.Progress = "queued", 0
		s.publishJob(a.q, true)
	}
	if len(mine) > 0 {
		s.jobs.signal()
		if s.parts != nil {
			s.parts.signal()
		}
	}
}

func (b *stemsBridge) start(s *server) {
	s.parts.wg.Add(1)
	go func() {
		defer s.parts.wg.Done()
		<-s.parts.ctx.Done()
		// A planned restart should not consume an attempt for private jobs.
		b.mu.Lock()
		var all []*stemAttempt
		for _, a := range b.attempts {
			all = append(all, a)
		}
		b.mu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		for _, a := range all {
			if a.kind == "" {
				b.partsRunner(s, a.machine).Yield(ctx, a.claim, time.Second)
			} else {
				a.runner.Yield(ctx, a.claim, time.Second)
			}
		}
	}()
}

func stemJSON(r *http.Request, dst any) bool {
	data, err := io.ReadAll(io.LimitReader(r.Body, 65537))
	return err == nil && len(data) <= 65536 && json.Unmarshal(data, dst) == nil
}

// jobsLane serves one request of machine m on the jobs lane (paths relative
// to /m/v1/jobs). The machine listener authenticated m; a lease is only
// ever answered for the machine that holds it.
func (s *server) jobsLane(w http.ResponseWriter, r *http.Request, m store.Machine) {
	b := s.stems
	w.Header().Set("Cache-Control", "no-store")
	if b == nil || s.parts == nil {
		w.WriteHeader(503)
		return
	}
	route := r.Method + " " + r.URL.Path
	switch route {
	case "GET /ready":
		writeJSON(w, 200, map[string]any{"workspace": s.st.PartsWorkspace, "connected": true, "jobs": version.JobsProtocol, "ranges": true})
		return
	case "POST /status":
		var st stemload.Status
		if !stemJSON(r, &st) || !st.Valid() {
			w.WriteHeader(400)
			return
		}
		duties := s.duties()[m.ID]
		b.mu.Lock()
		pm := b.workers[m.ID]
		if pm == nil {
			pm = &procMachine{id: m.ID}
			b.workers[m.ID] = pm
		}
		// A machine that went stale and returns counts as new: uploads in
		// between were not queued on an app without its own ffmpeg.
		was := pm.jobsFresh && time.Since(pm.last) <= machineStale
		pm.snapshot = &st
		pm.last = time.Now()
		pm.jobsFresh = len(pm.kinds(duties)) > 0
		now := pm.jobsFresh && !was
		b.mu.Unlock()
		if now {
			// A machine that can derive came (back): queue what is
			// missing, even on an app without its own ffmpeg.
			go s.deriveScan()
		}
		if s.parts != nil && slices.Contains(duties, "job:parts") {
			s.parts.signal()
		}
		w.WriteHeader(204)
		return
	case "POST /claim":
		w.Header().Set("X-Workspace", strconv.FormatInt(s.st.PartsWorkspace, 10))
		s.claimStem(w, r, m)
		return
	case "GET /source", "POST /heartbeat", "POST /yield", "POST /complete", "POST /fail":
	default:
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/output/") {
			w.WriteHeader(404)
			return
		}
	}
	b.mu.Lock()
	a := b.attempt(m.ID, r.Header.Get("X-Lease"))
	_, gone := b.gone[r.Header.Get("X-Lease")]
	b.mu.Unlock()
	if a == nil && gone {
		w.WriteHeader(410)
		return
	}
	if a != nil && a.kind != "" {
		s.workRequest(w, r, a, route)
		return
	}
	if r.Method == "PUT" {
		w.WriteHeader(409)
		return
	}
	if a == nil || !s.st.PartsAllowed(a.claim.Workspace) || a.ctx.Err() != nil || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Lease")), []byte(a.lease)) != 1 {
		w.WriteHeader(409)
		return
	}
	ctx, cancel := context.WithCancel(store.WithLease(r.Context(), a.claim))
	defer cancel()
	stop := context.AfterFunc(a.ctx, cancel)
	defer stop()
	runner := b.partsRunner(s, m.ID)
	if err := runner.Heartbeat(ctx, a.claim); err != nil {
		w.WriteHeader(409)
		return
	}
	switch route {
	case "GET /source":
		src, err := s.original(ctx, a.claim.Recording, a.ext)
		if errors.Is(err, recstore.ErrUnavailable) {
			// On the private protocol 507 means yield and keep checkpoints.
			w.WriteHeader(507)
			return
		}
		if err != nil {
			w.WriteHeader(503)
			return
		}
		defer src.Close()
		// Opening the file may race with publication of replacement audio.
		if err = runner.Heartbeat(ctx, a.claim); err != nil {
			w.WriteHeader(409)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Length", fmt.Sprint(a.size))
		io.CopyN(w, src, a.size)
		return
	case "POST /heartbeat":
		var v struct{ Progress float64 }
		if !stemJSON(r, &v) || v.Progress < 0 || v.Progress > 1 {
			w.WriteHeader(400)
			return
		}
		// 507 tells the worker to retain checkpoints and return the lease
		// via /yield, just as when the completed bundle no longer fits.
		if err := s.roomFor(0); err != nil {
			if errors.Is(err, errDiskFull) {
				w.WriteHeader(507)
			} else {
				w.WriteHeader(503)
			}
			return
		}
		s.progress(a.q, v.Progress)
		w.WriteHeader(204)
		return
	case "POST /complete":
		if err := s.stemOutput(ctx, r, a); err != nil {
			switch {
			case errors.Is(err, store.ErrStale), errors.Is(err, store.ErrLease):
				runner.Yield(ctx, a.claim, time.Second)
				w.WriteHeader(409)
			case errors.Is(err, errDiskFull), errors.Is(err, syscall.ENOSPC), errors.Is(err, recstore.ErrUnavailable):
				w.WriteHeader(507)
			case errors.Is(err, errChecksum):
				w.WriteHeader(422)
			default:
				w.WriteHeader(503)
			}
			return
		}
	}
	var err error
	state := "queued"
	switch route {
	case "POST /complete":
		err = runner.Complete(ctx, a.claim, 0)
		state = "done"
	case "POST /yield":
		err = runner.Yield(ctx, a.claim, 30*time.Second)
	case "POST /fail":
		err = runner.Fail(ctx, a.claim, "processing failed", true)
		if a.claim.Failures+1 >= store.MaxJobAttempts {
			state = "failed"
		}
	}
	if err != nil {
		w.WriteHeader(409)
		return
	}
	s.parts.mu.Lock()
	a.q.State = state
	a.q.Progress = 0
	if state == "done" {
		a.q.Progress = 1
	}
	if s.parts.cur == a.q {
		s.parts.cur = nil
	}
	s.parts.mu.Unlock()
	b.mu.Lock()
	b.drop(a)
	b.mu.Unlock()
	s.publishJob(a.q, true)
	w.WriteHeader(204)
}

func (s *server) claimStem(w http.ResponseWriter, r *http.Request, m store.Machine) {
	var spec struct {
		Short bool
		Kinds []string
	}
	if !stemJSON(r, &spec) {
		w.WriteHeader(400)
		return
	}
	// A worker that names kinds claims derivation jobs. Without kinds it
	// is the Partijen lane, as every older worker is.
	if len(spec.Kinds) != 0 {
		s.claimWork(w, r, m, spec.Kinds)
		return
	}
	if r.Header.Get("X-Model") != stemsModel {
		w.WriteHeader(400)
		return
	}
	b := s.stems
	if !slices.Contains(s.duties()[m.ID], "job:parts") || s.paused(m.ID) {
		// No Partijen duty (any more), or paused: nothing to claim.
		w.WriteHeader(204)
		return
	}
	runner := b.partsRunner(s, m.ID)
	ctx := r.Context()
	space, err := s.recordingSpace(ctx)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if space.Paused {
		w.WriteHeader(204)
		return
	}
	c, err := runner.ClaimParts(ctx, spec.Short)
	if errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(204)
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	p, err := s.st.Parts(ctx, c.Workspace, c.Recording, 0)
	if err != nil || p.JobID != c.ID || p.Attempt != c.Attempt || c.Input.Gen != stemsGeneration {
		runner.Yield(ctx, c, time.Minute)
		w.WriteHeader(409)
		return
	}
	if p.Gen >= c.Input.Gen {
		// Previous worker committed the object before losing its connection.
		runner.Complete(ctx, c, 0)
		w.WriteHeader(204)
		return
	}
	rec, err := s.st.Recording(ctx, c.Workspace, c.Recording)
	if err != nil {
		runner.Yield(ctx, c, time.Minute)
		w.WriteHeader(409)
		return
	}
	// Estimate two copies of each 128 kbit/s output (stage + install).
	// Unknown durations still get the exact byte check at /complete.
	if !space.canDerive(int64(rec.Duration * 16_000 * float64(len(partNames)) * 2)) {
		if err := runner.Yield(ctx, c, time.Minute); err != nil {
			w.WriteHeader(409)
			return
		}
		w.WriteHeader(204)
		return
	}
	life, cancel := context.WithCancel(s.parts.ctx)
	q := &job{jobView: viewOf(c), ws: c.Workspace, attempt: c.Attempt, cancel: cancel}
	a := &stemAttempt{machine: m.ID, lease: rand.Text(), claim: c, set: p, q: q, ctx: life, size: rec.Size, duration: rec.Duration, probed: rec.Probed, ext: rec.Ext}
	b.mu.Lock()
	for _, old := range b.attempts {
		if old.kind == "" && old.machine == m.ID {
			b.drop(old)
		}
	}
	b.attempts[a.lease] = a
	b.mu.Unlock()
	s.parts.mu.Lock()
	s.parts.cur = q
	s.parts.mu.Unlock()
	s.publishJob(q, true)
	// The job's AUTOINCREMENT id survives yield, never reuse checkpoints
	// across replacements, installations or generations. The worker also hashes the source bytes.
	key := sha256.Sum256(fmt.Appendf(nil, "%x/%s/%d/%d/%d/%d/%d/%d", b.salt, m.ID, c.ID, c.Workspace, c.Recording, p.AudioRev, c.Input.Gen, rec.Size))
	writeJSON(w, 200, map[string]any{"lease": a.lease, "kind": "parts", "key": fmt.Sprintf("%x", key), "size": rec.Size, "duration": rec.Duration})
}
