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
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"os"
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

// StemsOption binds a separate socket. Never register worker routes on the
// app, even when the reverse proxy itself runs on loopback.
func StemsOption(addr, path string, fake bool) (Option, error) {
	return ScopedStemsOption(addr, path, fake, 0)
}

// ScopedStemsOption limits the live separator to a single workspace.
func ScopedStemsOption(addr, path string, fake bool, workspace int64) (Option, error) {
	if workspace < 0 || workspace != 0 && addr == "" {
		return nil, errors.New("need a positive workspace and a live Partijen listener")
	}
	if addr == "" && path == "" {
		return func(*server) {}, nil
	}
	ap, err := netip.ParseAddrPort(addr)
	if err != nil || !ap.Addr().IsLoopback() || ap.Addr().Zone() != "" || fake {
		return nil, errors.New("need a literal loopback address and no test separator")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	token := strings.TrimSpace(string(b))
	if len(token) < 32 || len(token) > 512 || strings.ContainsAny(token, " \r\n\t") {
		return nil, errors.New("invalid stems token file")
	}
	ln, err := net.Listen("tcp", ap.String())
	if err != nil {
		return nil, err
	}
	return func(s *server) {
		s.st.PartsWorkspace = workspace
		s.stems = &stemsBridge{listener: ln, pauseFile: os.Getenv("AKKOORD_STEMS_PAUSE_FILE"), auth: sha256.Sum256([]byte("Bearer " + token)),
			attempts: map[string]*stemAttempt{}, gone: map[string]time.Time{}}
	}, nil
}

type stemsBridge struct {
	listener  net.Listener
	pauseFile string
	auth      [32]byte
	mu        sync.Mutex
	last      time.Time
	snapshot  *stemload.Status
	attempts  map[string]*stemAttempt // by lease: one Partijen lease plus derivation slots
	gone      map[string]time.Time    // leases cancelled with their subject: answer 410
	jobsFresh bool                    // derivation kinds were offered at the last status
}

type stemAttempt struct {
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

// attempt finds a lease in constant time per entry. Caller holds b.mu.
func (b *stemsBridge) attempt(lease string) *stemAttempt {
	var found *stemAttempt
	for l, a := range b.attempts {
		if subtle.ConstantTimeCompare([]byte(lease), []byte(l)) == 1 {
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

func (b *stemsBridge) runner(s *server) store.LocalRunner {
	return store.LocalRunner{Store: s.st, ID: "stems", Kinds: []string{"parts"}, Limit: 1}
}
func (b *stemsBridge) status() *stemload.Status {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.available(b.paused())
}

// An operator-managed marker distinguishes an intentional stop from a
// missed heartbeat. Never infer a pause just because registration is stale.
func (b *stemsBridge) paused() bool {
	if b.pauseFile == "" {
		return false
	}
	info, err := os.Stat(b.pauseFile)
	return err == nil && info.Mode().IsRegular()
}

func (b *stemsBridge) observation(workspace int64) (*stemload.Status, map[string]any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	paused := b.paused()
	m := map[string]any{"workspace": workspace, "paused": paused}
	if st := b.snapshot; st != nil {
		m["seen"] = b.last.Unix()
		m["version"] = st.Version
		m["model"] = st.Model
		m["stale"] = time.Since(b.last) > 90*time.Second
		if c := st.Caps; c != nil {
			m["kinds"] = c.Kinds
			m["slots"] = c.Slots
			m["jobs_match"] = c.Jobs == version.JobsProtocol
		}
	}
	return b.available(paused), m
}

// Caller holds b.mu. A recent failed preflight is evidence of contact,
// but must not signal availability to the queue or management scripts.
func (b *stemsBridge) available(paused bool) *stemload.Status {
	if paused || time.Since(b.last) > 90*time.Second || b.snapshot == nil || b.snapshot.Model == "failed" || b.snapshot.Model == "missing" || !b.snapshot.Has("parts") {
		return nil
	}
	return b.snapshot
}

func (s *server) partsAvailable() bool {
	return s.parts != nil && (s.stems == nil || s.stems.status() != nil)
}

func (b *stemsBridge) start(s *server) {
	srv := &http.Server{Handler: http.HandlerFunc(s.stemRequest), ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout: time.Minute, ReadTimeout: time.Hour, WriteTimeout: 2 * time.Hour, MaxHeaderBytes: 8192,
		BaseContext: func(net.Listener) context.Context { return s.parts.ctx }}
	s.parts.wg.Add(2)
	go func() {
		defer s.parts.wg.Done()
		if err := srv.Serve(b.listener); !errors.Is(err, http.ErrServerClosed) {
			slog.Error("parts listener", "err", err)
		}
	}()
	go func() {
		defer s.parts.wg.Done()
		<-s.parts.ctx.Done()
		srv.Close()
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
				b.runner(s).Yield(ctx, a.claim, time.Second)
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

func (s *server) stemRequest(w http.ResponseWriter, r *http.Request) {
	b := s.stems
	w.Header().Set("Cache-Control", "no-store")
	auth := sha256.Sum256([]byte(r.Header.Get("Authorization")))
	if subtle.ConstantTimeCompare(auth[:], b.auth[:]) != 1 || r.Header.Get("Origin") != "" {
		w.WriteHeader(403)
		return
	}
	route := r.Method + " " + r.URL.Path
	scope := strconv.FormatInt(s.st.PartsWorkspace, 10)
	if want := r.Header.Values("X-Workspace"); len(want) != 0 && (len(want) != 1 || want[0] != scope) {
		w.WriteHeader(409)
		return
	}
	switch route {
	case "GET /ready":
		writeJSON(w, 200, map[string]any{"workspace": s.st.PartsWorkspace, "connected": b.status() != nil, "jobs": version.JobsProtocol, "ranges": true})
		return
	case "POST /status":
		var st stemload.Status
		if !stemJSON(r, &st) || !st.Valid() {
			w.WriteHeader(400)
			return
		}
		b.mu.Lock()
		// A worker that went stale and returns counts as new: uploads in
		// between were not queued on an app without its own ffmpeg.
		was := b.jobsFresh && time.Since(b.last) <= 90*time.Second
		b.snapshot = &st
		b.last = time.Now()
		b.jobsFresh = len(b.remoteLocked()) > 0
		now := b.jobsFresh && !was
		b.mu.Unlock()
		if now {
			// A worker that can derive came (back): queue what is missing,
			// even on an app without its own ffmpeg.
			go s.deriveScan()
		}
		w.WriteHeader(204)
		return
	case "POST /claim":
		w.Header().Set("X-Workspace", scope)
		s.claimStem(w, r)
		return
	case "GET /source", "POST /heartbeat", "POST /yield", "POST /complete", "POST /fail":
	default:
		if r.Method != "PUT" || !strings.HasPrefix(r.URL.Path, "/output/") {
			w.WriteHeader(404)
			return
		}
	}
	b.mu.Lock()
	a := b.attempt(r.Header.Get("X-Lease"))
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
	runner := b.runner(s)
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

func (s *server) claimStem(w http.ResponseWriter, r *http.Request) {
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
		s.claimWork(w, r, spec.Kinds)
		return
	}
	if r.Header.Get("X-Model") != stemsModel {
		w.WriteHeader(400)
		return
	}
	b := s.stems
	runner := b.runner(s)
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
	a := &stemAttempt{lease: rand.Text(), claim: c, set: p, q: q, ctx: life, size: rec.Size, duration: rec.Duration, probed: rec.Probed, ext: rec.Ext}
	b.mu.Lock()
	for _, old := range b.attempts {
		if old.kind == "" {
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
	key := sha256.Sum256(fmt.Appendf(nil, "%x/%d/%d/%d/%d/%d/%d", b.auth, c.ID, c.Workspace, c.Recording, p.AudioRev, c.Input.Gen, rec.Size))
	writeJSON(w, 200, map[string]any{"lease": a.lease, "kind": "parts", "key": fmt.Sprintf("%x", key), "size": rec.Size, "duration": rec.Duration})
}
