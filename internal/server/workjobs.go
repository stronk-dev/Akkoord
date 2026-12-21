package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Derivation jobs on processing machines (DESIGN §9, "Machines"). A machine
// advertises kinds in /status after its own ffmpeg self-check; placement per
// kind and the machine's duties decide whether it may claim them. Bytes flow
// only through the machine link's jobs lane: GET /source (with Range), PUT
// /output/{name} into attempt-scoped temp names, POST /complete with a
// manifest. Installation uses the same store functions as the local lane,
// under the same lease and revision fencing. The worker never learns
// names, titles, bands or visibility.
//
// Audio kinds: peaks, proxy, rlow, short, chapter and publish. A short or a
// chapter comes back as render.webm; a publish job sends each take as
// take-<chapter>.webm with POST /complete?part=<chapter>, which installs
// that take at once, and ends with a POST /complete without part.
//
// Alignment (align, align-vocal): the machine decodes the mix or the
// vocals and returns envelope.f32, one amplitude per 50 ms. It never gets
// the song, its structure or any id of it; this server checks the length
// and matches the envelope against the sheet itself.
//
// Media (mprep, mstream; workmedia.go): only for an item whose location
// was removed here already (store.MediaStaysSQL). Removing it (mclean) and
// reading a fresh upload (probe) stay on this server.

// workKinds are the derivation kinds the worker may claim in this release.
var workKinds = []string{"peaks", "proxy", "rlow", "short", "chapter", "publish", "mstream", "align", "align-vocal", "mprep"}

// mediaKind: the job works on a photo or video, not a recording.
func mediaKind(kind string) bool { return kind == "mprep" || kind == "mstream" }

// workOutputs is the allowlist of output names per kind. A publish job's
// names are take-<chapter>.webm for the chapters of its recipe.
var workOutputs = map[string][]string{
	"peaks":   {"peaks.256", "peaks.1024", "peaks.4096"},
	"proxy":   {"proxy.webm"},
	"rlow":    {"rlow.webm"},
	"short":   {"render.webm"},
	"chapter": {"render.webm"},
	// The envelope as little-endian float32.
	"align":       {"envelope.f32"},
	"align-vocal": {"envelope.f32"},
	"mstream":     {"stream.mp4", "low.mp4"},
	// A HEIC comes back as photo.jpg; a video's poster frame is optional.
	"mprep": {"photo.jpg", "poster.jpg"},
}

// allowed: name is an output this attempt may upload.
func (a *stemAttempt) allowed(name string) bool {
	if a.kind == "publish" {
		ch, ok := strings.CutPrefix(name, "take-")
		ch, ok2 := strings.CutSuffix(ch, ".webm")
		_, planned := a.takes[ch]
		return ok && ok2 && planned
	}
	if a.kind == "mprep" {
		return a.media.Kind == "photo" && name == "photo.jpg" || a.media.Kind == "video" && name == "poster.jpg"
	}
	return slices.Contains(workOutputs[a.kind], name)
}

// workTake is one take in a publish recipe: the source chapter's id and
// how to render it. Times and levels only.
type workTake struct {
	Chapter string                 `json:"chapter"`
	Render  mediaproc.RenderRecipe `json:"render"`
}

// kinds lists the derivation kinds this machine offers on this release's
// recipe version and has the duty for. Caller holds b.mu.
func (w *procMachine) kinds(duties []string) []string {
	st := w.snapshot
	if st == nil || st.Caps == nil || st.Caps.Jobs != version.JobsProtocol || time.Since(w.last) > machineStale {
		return nil
	}
	var out []string
	for _, k := range st.Caps.Kinds {
		if slices.Contains(workKinds, k) && slices.Contains(duties, "job:"+k) {
			out = append(out, k)
		}
	}
	return out
}

// remoteKinds lists the derivation kinds some fresh machine with the duty
// offers right now.
func (s *server) remoteKinds() []string {
	b := s.stems
	if b == nil {
		return nil
	}
	duties := s.duties()
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []string
	for id, w := range b.workers {
		for _, k := range w.kinds(duties[id]) {
			if !slices.Contains(out, k) {
				out = append(out, k)
			}
		}
	}
	slices.SortFunc(out, func(a, b string) int { return slices.Index(workKinds, a) - slices.Index(workKinds, b) })
	return out
}

// Older machines share one derivation pool. A worker reporting a video
// slot requests mstream separately so audio cannot consume its lease.
func (b *stemsBridge) workSlots(machine string, kinds []string) (int, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	w := b.workers[machine]
	if w == nil || w.snapshot == nil || w.snapshot.Caps == nil {
		return 0, false
	}
	slots := w.snapshot.Caps.Slots
	video, split := slots["video"]
	if split && slices.Contains(kinds, "mstream") {
		if len(kinds) != 1 {
			return 0, true
		}
		return video, true
	}
	n, ok := slots["audio"]
	if !ok && !split {
		return 1, false
	}
	return n, split
}

// localKind: this server's own tools can make a job kind.
func (s *server) localKind(kind string) bool {
	switch kind {
	case "mprep", "mstream":
		return s.mediaFF()
	case "probe":
		return s.ffEnabled() && s.ff.ffprobe != ""
	}
	return s.ffEnabled()
}

// derives reports whether a job kind can run anywhere its placement allows:
// on this server's own tools unless the kind runs only on machines, or on a
// fresh machine with the duty unless it runs only here. Every availability
// shown to bands and admins follows this, never this server's ffmpeg alone.
func (s *server) derives(kind string) bool {
	if media := mediaKind(kind); media && s.media == nil || !media && s.recDir == "" {
		return false
	}
	mode := s.jobMode(kind)
	if s.localKind(kind) && mode != "worker" {
		return true
	}
	return mode != "app" && slices.Contains(s.remoteKinds(), kind)
}

// videoRuns: uploaded videos get prepared and a playback copy somewhere.
func (s *server) videoRuns() bool { return s.derives("mprep") && s.derives("mstream") }

// alignRuns: automatic alignment can run somewhere.
func (s *server) alignRuns() bool { return s.derives("align") }

// serverRenders: every audio kind the recording page relies on can run.
// The browser does the rest (DESIGN §9) when this is false.
func (s *server) serverRenders() bool {
	for _, k := range []string{"peaks", "proxy", "short", "chapter", "publish"} {
		if !s.derives(k) {
			return false
		}
	}
	return true
}

// deriveScan queues the derivations existing recordings still miss.
func (s *server) deriveScan() {
	us, err := s.st.UnderivedRecordings(s.jobs.ctx)
	if err != nil {
		if s.jobs.ctx.Err() == nil {
			slog.Error("recordings to derive", "err", err)
		}
		return
	}
	for _, u := range us {
		s.deriveMissing(u)
	}
}

// cancelSubject stops the worker's derivation attempts for a subject that
// was deleted or replaced. Its staged outputs go at once; the worker's
// next request gets 410.
func (b *stemsBridge) cancelSubject(rec, media int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, a := range b.attempts {
		if a.kind != "" && a.claim.Recording == rec && a.claim.Media == media {
			b.gone[a.lease] = time.Now()
			b.drop(a)
		}
	}
}

// cancelJob drops the worker's attempt of job id after an admin cancel.
// A derivation lease answers 410 from now on; a Partijen lease is simply
// unknown (409), which old workers already handle.
func (b *stemsBridge) cancelJob(id int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, a := range b.attempts {
		if a.claim.ID == id {
			if a.kind != "" {
				b.gone[a.lease] = time.Now()
			}
			b.drop(a)
		}
	}
}

// prune forgets attempts whose lease the queue no longer holds (worker
// gone, lease expired) and old 410 markers. Caller holds b.mu.
func (b *stemsBridge) prune(ctx context.Context, db *sql.DB) {
	for l, at := range b.gone {
		if time.Since(at) > 10*time.Minute {
			delete(b.gone, l)
		}
	}
	for _, a := range b.attempts {
		if a.kind == "" {
			continue
		}
		var n int
		err := db.QueryRowContext(ctx, `SELECT count(*) FROM jobs WHERE id=? AND attempt=? AND state='leased' AND runner_id=?`, a.claim.ID, a.claim.Attempt, a.runner.ID).Scan(&n)
		if err == nil && n == 0 {
			b.drop(a)
		}
	}
}

// workRunner is a machine's derivation lane; its runner id is the machine id.
func (s *server) workRunner(machine string, slots int) store.LocalRunner {
	return store.LocalRunner{Store: s.st, ID: machine, Limit: slots, Worker: true}
}

// claimWork leases one derivation job of the requested kinds to machine m:
// only kinds it offers and has the duty for.
func (s *server) claimWork(w http.ResponseWriter, r *http.Request, m store.Machine, asked []string) {
	b := s.stems
	if r.Header.Get("X-Jobs") != version.JobsProtocol {
		w.WriteHeader(400)
		return
	}
	duties := s.duties()[m.ID]
	b.mu.Lock()
	var offered []string
	if pm := b.workers[m.ID]; pm != nil {
		offered = pm.kinds(duties)
	}
	b.mu.Unlock()
	var kinds []string
	for _, k := range asked {
		// A kind needs its folder here: recordings or media.
		if slices.Contains(offered, k) && !slices.Contains(kinds, k) && (mediaKind(k) && s.media != nil || !mediaKind(k) && s.recDir != "") {
			kinds = append(kinds, k)
		}
	}
	slots, split := b.workSlots(m.ID, kinds)
	// A paused machine gets no new work; this server takes its kinds over
	// after their fallback delay.
	if len(kinds) == 0 || slots < 1 || s.paused(m.ID) {
		w.WriteHeader(204)
		return
	}
	ctx := r.Context()
	b.mu.Lock()
	b.prune(ctx, s.st.DB)
	b.mu.Unlock()
	space, err := s.recordingSpace(ctx)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if space.Paused {
		w.WriteHeader(204)
		return
	}
	runner := s.workRunner(m.ID, slots)
	runner.Kinds = kinds
	runner.SplitVideo = split
	c, err := runner.Claim(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(204)
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if c.Media != 0 {
		s.claimMedia(w, ctx, m, runner, c)
		return
	}
	rec, err := s.st.Recording(ctx, c.Workspace, c.Recording)
	if errors.Is(err, store.ErrNotFound) || err == nil && (rec.State == "uploading" || rec.Parent != 0) {
		runner.FailReason(ctx, c, "processing failed", "input", false)
		w.WriteHeader(204)
		return
	}
	if err != nil {
		runner.Yield(ctx, c, time.Minute)
		w.WriteHeader(503)
		return
	}
	if c.Input.Rev != 0 && rec.Rev != c.Input.Rev {
		runner.FailReason(ctx, c, "stale", "input", false)
		w.WriteHeader(204)
		return
	}
	need := int64(max(rec.Duration, 60) * 24000)
	if c.Kind == "peaks" {
		need /= 10
	}
	if !space.canDerive(need) {
		runner.Yield(ctx, c, time.Minute)
		w.WriteHeader(204)
		return
	}
	// The recipe carries numbers only: never a name, title, band or uploader.
	var meta probeMeta
	json.Unmarshal(rec.Meta, &meta)
	recipe := map[string]any{"channels": meta.Channels}
	var plan mediaproc.RenderRecipe
	takes := map[string]takeWork{}
	size := rec.Size
	var src func(context.Context, int64) (io.Reader, func(), error)
	switch c.Kind {
	case "align", "align-vocal":
		src, size, err = s.alignSource(ctx, c, rec)
		if alignmentRetired(err) {
			runner.Complete(ctx, c, 0) // the replacement, if any, is queued already
			w.WriteHeader(204)
			return
		}
		if err != nil {
			runner.Yield(ctx, c, time.Minute)
			w.WriteHeader(503)
			return
		}
		// The step only: no song, no structure, no id.
		recipe = map[string]any{"step": envelopeStep}
	case "short", "chapter":
		if plan, err = renderPlan(rec, c.Kind, c.Chapter); err != nil {
			runner.FailReason(ctx, c, "processing failed", "input", false)
			w.WriteHeader(204)
			return
		}
		recipe["render"] = plan
	case "publish":
		todo, err := s.takesPlan(ctx, c.Workspace, rec, c.Chapter)
		if err != nil {
			runner.Yield(ctx, c, time.Minute)
			w.WriteHeader(503)
			return
		}
		if len(todo) == 0 {
			// Every take is in place already (an earlier attempt finished them).
			runner.Complete(ctx, c, 0)
			q := &job{jobView: viewOf(c), ws: c.Workspace, cancel: func() {}}
			q.State, q.Progress = "done", 1
			s.publishJob(q, true)
			w.WriteHeader(204)
			return
		}
		list := make([]workTake, 0, len(todo))
		for _, wk := range todo {
			takes[wk.c.ID] = wk
			list = append(list, workTake{Chapter: wk.c.ID, Render: wk.recipe})
		}
		recipe["takes"] = list
	}
	life, cancel := context.WithCancel(s.parts.ctx)
	q := &job{jobView: viewOf(c), ws: c.Workspace, attempt: c.Attempt, failures: c.Failures, rev: c.Input.Rev, by: c.Input.By, cancel: cancel}
	a := &stemAttempt{machine: m.ID, lease: rand.Text(), claim: c, q: q, ctx: life, size: size, duration: rec.Duration, probed: rec.Probed, ext: rec.Ext,
		kind: c.Kind, rec: rec, runner: runner, deadline: time.Now().Add(s.jobs.timeout(rec.Duration)), outputs: map[string]string{}, plan: plan, takes: takes, src: src}
	s.handOut(w, a, recipe, rec.Rev)
}

// handOut registers the attempt and answers the claim.
func (s *server) handOut(w http.ResponseWriter, a *stemAttempt, recipe map[string]any, rev int64) {
	b := s.stems
	b.mu.Lock()
	b.attempts[a.lease] = a
	b.mu.Unlock()
	s.publishJob(a.q, true)
	c := a.claim
	key := sha256.Sum256(fmt.Appendf(nil, "%x/%s/%d/%d/%d/%d", b.salt, a.machine, c.ID, c.Attempt, rev, a.size))
	w.Header().Set("X-Jobs", version.JobsProtocol)
	writeJSON(w, 200, map[string]any{"lease": a.lease, "kind": c.Kind, "key": fmt.Sprintf("%x", key), "size": a.size, "duration": a.duration,
		"recipe": recipe, "deadline_s": int(time.Until(a.deadline).Seconds())})
}

// outputLimit caps one uploaded output (DESIGN §4 of the processing design).
func outputLimit(a *stemAttempt, name string) int64 {
	if strings.HasPrefix(name, "peaks.") {
		spp, _ := strconv.Atoi(strings.TrimPrefix(name, "peaks."))
		// Unmeasured (no ffprobe here, or the browser's guess): the longest recording.
		d := a.duration
		if !a.probed || d <= 0 {
			d = maxRecDuration
		}
		return 2*mediaproc.PeakPairs(int64(max(d, 1)*2*peakRate), max(spp, 1)) + 1024
	}
	switch name {
	case "envelope.f32":
		return 4 * int64(maxRecDuration/envelopeStep+2)
	case "photo.jpg":
		return 4*a.size + 64<<20
	case "poster.jpg":
		return 32 << 20
	}
	return 3*a.size + 64<<20
}

func (s *server) workTarget(a *stemAttempt, name string) string {
	if a.claim.Media != 0 {
		// Next to the item's files, never one of them: an output is
		// checked and rewritten before it becomes one (workmedia.go).
		return s.media.Path(strconv.FormatInt(a.media.ID, 10) + ".w." + name)
	}
	return s.derivedPath(a.rec.ID, name)
}

type workManifest struct {
	Outputs []struct {
		Name   string `json:"name"`
		Size   int64  `json:"size"`
		SHA256 string `json:"sha256"`
	} `json:"outputs"`
	Meta struct {
		Samples  int64   `json:"samples"`
		Duration float64 `json:"duration"`
		// mprep of a video: what ffprobe said on the machine.
		Width  int    `json:"width"`
		Height int    `json:"height"`
		Codec  string `json:"codec"`
		PixFmt string `json:"pix_fmt"`
		HDR    bool   `json:"hdr"`
		Audio  string `json:"audio"`
	} `json:"meta"`
}

var errInvariant = errors.New("output failed a check")

func (s *server) workRequest(w http.ResponseWriter, r *http.Request, a *stemAttempt, route string) {
	b := s.stems
	gone := func(code int) {
		b.mu.Lock()
		b.drop(a)
		b.mu.Unlock()
		w.WriteHeader(code)
	}
	if a.ctx.Err() != nil {
		gone(410)
		return
	}
	ctx, cancel := context.WithCancel(store.WithLease(r.Context(), a.claim))
	defer cancel()
	stop := context.AfterFunc(a.ctx, cancel)
	defer stop()
	if time.Now().After(a.deadline) {
		// The app owns the deadline. Timeouts do not retry, as locally.
		a.runner.FailReason(ctx, a.claim, "timeout", "timeout", false)
		s.workFinished(a, "failed", "timeout")
		gone(410)
		return
	}
	if err := a.runner.Heartbeat(ctx, a.claim); err != nil {
		var n int
		if s.st.DB.QueryRowContext(ctx, `SELECT count(*) FROM jobs WHERE id=?`, a.claim.ID).Scan(&n) == nil && n == 0 {
			gone(410) // the subject was deleted or replaced
			return
		}
		gone(409)
		return
	}
	switch {
	case route == "GET /source":
		s.workSource(ctx, w, r, a)
		return
	case route == "POST /heartbeat":
		var v struct{ Progress float64 }
		if !stemJSON(r, &v) || v.Progress < 0 || v.Progress > 1 {
			w.WriteHeader(400)
			return
		}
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
	case r.Method == "PUT":
		name := strings.TrimPrefix(r.URL.Path, "/output/")
		if !a.allowed(name) {
			w.WriteHeader(400)
			return
		}
		limit := outputLimit(a, name)
		if r.ContentLength > limit {
			w.WriteHeader(413)
			return
		}
		if a.claim.Media != 0 {
			if free, ok := s.media.Free(); ok && free < uint64(max(r.ContentLength, 0))+diskReserve {
				w.WriteHeader(507)
				return
			}
		} else if err := s.roomFor(max(r.ContentLength, 0)); err != nil {
			w.WriteHeader(507)
			return
		}
		tmp := a.q.temp(s.workTarget(a, name))
		b.mu.Lock()
		if a.outputs == nil {
			b.mu.Unlock()
			w.WriteHeader(410)
			return
		}
		a.outputs[name] = tmp
		b.mu.Unlock()
		f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		n, err := io.Copy(f, io.LimitReader(r.Body, limit+1))
		if cerr := f.Close(); err == nil {
			err = cerr
		}
		if err != nil || n > limit {
			os.Remove(tmp)
			if n > limit {
				w.WriteHeader(413)
			} else {
				w.WriteHeader(503)
			}
			return
		}
		w.WriteHeader(204)
		return
	case route == "POST /complete":
		var m workManifest
		if !stemJSON(r, &m) {
			w.WriteHeader(400)
			return
		}
		part, isPart := r.URL.Query().Get("part"), r.URL.Query().Has("part")
		var err error
		if isPart {
			err = s.workTakeInstall(ctx, a, part, m)
		} else {
			err = s.workInstall(ctx, a, m)
		}
		switch {
		case err == nil && isPart:
			w.WriteHeader(204)
			return
		case err == nil:
		case errors.Is(err, store.ErrStale), errors.Is(err, store.ErrLease):
			gone(409)
			return
		case errors.Is(err, errDiskFull), errors.Is(err, recstore.ErrUnavailable):
			w.WriteHeader(507)
			return
		case errors.Is(err, errChecksum), errors.Is(err, errInvariant):
			w.WriteHeader(422)
			return
		case errors.Is(err, errGone):
			gone(410)
			return
		default:
			slog.Warn("install worker output", "kind", a.kind, "err", err)
			w.WriteHeader(503)
			return
		}
		s.jobs.mu.Lock()
		result := a.q.Result
		s.jobs.mu.Unlock()
		if err := a.runner.Complete(ctx, a.claim, result); err != nil {
			w.WriteHeader(409)
			return
		}
		s.workFinished(a, "done", "")
		if a.claim.Media != 0 {
			s.mediaJobDone(a.q, nil)
		} else {
			s.publishChanged(a.claim.Workspace, a.rec.ID)
		}
		if a.kind == "chapter" {
			s.sweepRenders()
		}
		gone(204)
		return
	case route == "POST /yield":
		if err := a.runner.Yield(ctx, a.claim, 30*time.Second); err != nil {
			w.WriteHeader(409)
			return
		}
		s.workFinished(a, "queued", "")
		gone(204)
		return
	case route == "POST /fail":
		var v struct{ Reason string }
		stemJSON(r, &v) // an older body is empty: other, retried
		if !slices.Contains(store.FailReasons, v.Reason) {
			v.Reason = "other"
		}
		retry := v.Reason != "input" && v.Reason != "timeout" && v.Reason != "cancelled"
		if err := a.runner.FailReason(ctx, a.claim, "processing failed", v.Reason, retry); err != nil {
			w.WriteHeader(409)
			return
		}
		state := "failed"
		if retry && a.claim.Failures+1 < store.MaxJobAttempts {
			state = "queued"
		}
		s.workFinished(a, state, "processing failed")
		gone(204)
		return
	}
	w.WriteHeader(404)
}

// workFinished updates the live view of the attempt's job.
func (s *server) workFinished(a *stemAttempt, state, msg string) {
	s.jobs.mu.Lock()
	a.q.State = state
	a.q.Progress = 0
	if state == "done" {
		a.q.Progress = 1
	}
	if state == "failed" {
		a.q.Error = msg
	}
	s.jobs.mu.Unlock()
	s.publishJob(a.q, true)
}

// workSource streams the source. A Range of the form bytes=N- resumes.
func (s *server) workSource(ctx context.Context, w http.ResponseWriter, r *http.Request, a *stemAttempt) {
	var from int64
	if rg := r.Header.Get("Range"); rg != "" {
		v, ok := strings.CutPrefix(rg, "bytes=")
		v, ok2 := strings.CutSuffix(v, "-")
		n, err := strconv.ParseInt(v, 10, 64)
		if !ok || !ok2 || err != nil || n < 0 || n >= a.size {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", a.size))
			w.WriteHeader(416)
			return
		}
		from = n
	}
	open := a.src
	if open == nil {
		open = func(ctx context.Context, from int64) (io.Reader, func(), error) {
			src, err := s.original(ctx, a.rec.ID, a.ext)
			if err != nil {
				return nil, nil, err
			}
			if _, err := src.Seek(from, io.SeekStart); err != nil {
				src.Close()
				return nil, nil, err
			}
			return src, func() { src.Close() }, nil
		}
	}
	src, done, err := open(ctx, from)
	if errors.Is(err, recstore.ErrUnavailable) {
		w.WriteHeader(507)
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer done()
	if err = a.runner.Heartbeat(ctx, a.claim); err != nil {
		w.WriteHeader(409)
		return
	}
	subject := "recording"
	if a.claim.Media != 0 {
		subject = "media"
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Subject", subject)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Content-Length", strconv.FormatInt(a.size-from, 10))
	if from > 0 {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", from, a.size-1, a.size))
		w.WriteHeader(206)
	}
	io.CopyN(w, src, a.size-from)
}

// workInstall checks the manifest against what was uploaded and installs
// it through the same functions as the local lane.
func (s *server) workInstall(ctx context.Context, a *stemAttempt, m workManifest) error {
	s.stems.mu.Lock()
	staged := map[string]string{}
	for k, v := range a.outputs {
		staged[k] = v
	}
	s.stems.mu.Unlock()
	want := workOutputs[a.kind]
	if a.kind == "mstream" {
		// Older processing machines only deliver the normal stream.
		main, low := s.streamTargets(ctx, a.media, a.claim.Input.By)
		if _, ok := staged["low.mp4"]; !ok || !low {
			want = []string{"stream.mp4"}
		} else if !main {
			want = []string{"low.mp4"}
		}
	}
	if a.kind == "mprep" {
		// A HEIC needs its JPEG; a video's poster may be missing.
		switch {
		case a.media.Kind == "photo":
			want = []string{"photo.jpg"}
		case len(m.Outputs) > 0:
			want = []string{"poster.jpg"}
		default:
			want = nil
		}
	}
	if err := verifyOutputs(staged, want, m); err != nil {
		return err
	}
	if a.claim.Media != 0 {
		return s.workMediaInstall(ctx, a, m, staged)
	}
	rec, err := s.st.Recording(ctx, a.claim.Workspace, a.rec.ID)
	if errors.Is(err, store.ErrNotFound) {
		return errGone
	}
	if err != nil {
		return err
	}
	switch a.kind {
	case "peaks":
		n := m.Meta.Samples
		if n <= 0 || float64(n) > (maxRecDuration+1)*peakRate {
			return errInvariant
		}
		for _, spp := range peakLevels {
			st, err := os.Stat(staged["peaks."+strconv.Itoa(spp)])
			if err != nil || st.Size() != 2*mediaproc.PeakPairs(n, spp) {
				return errInvariant
			}
		}
		if err := s.measured(ctx, a.claim.Workspace, rec.ID, roundMS(float64(n)/peakRate)); err != nil {
			return err
		}
		return s.st.SetPeakRate(ctx, rec.ID, peakRate, func() error {
			for _, spp := range peakLevels {
				name := "peaks." + strconv.Itoa(spp)
				if err := os.Rename(staged[name], s.workTarget(a, name)); err != nil {
					return err
				}
			}
			return nil
		})
	case "short", "chapter":
		path := staged["render.webm"]
		if err := s.checkWebM(ctx, path, a.plan.Length()); err != nil {
			return err
		}
		return s.renderInstall(ctx, a.claim.Workspace, a.claim.Input.By, a.rec, a.kind, a.claim.Chapter, a.plan, path)
	case "publish":
		// Every take was installed with its own part; none may be missing.
		if len(m.Outputs) != 0 {
			return errChecksum
		}
		todo, err := s.takesPlan(ctx, a.claim.Workspace, rec, a.claim.Chapter)
		if err != nil {
			return err
		}
		if len(todo) != 0 {
			return errInvariant
		}
		return nil
	case "proxy", "rlow":
		path := staged[a.kind+".webm"]
		if !isWebM(path) {
			return errInvariant
		}
		d := m.Meta.Duration
		if s.ff.ffprobe != "" {
			if pd, _, err := s.ff.probe(ctx, path); err == nil && pd > 0 {
				d = pd
			}
		}
		if rec.Probed && rec.Duration > 0 && d > 0 && math.Abs(d-rec.Duration) > 0.5 {
			return errInvariant
		}
		if a.kind == "rlow" {
			return s.st.SetLowCopy(ctx, rec, func() error { return os.Rename(path, s.workTarget(a, "rlow.webm")) })
		}
		return s.st.SetProxy(ctx, rec.ID, "webm", func() error { return os.Rename(path, s.workTarget(a, "proxy.webm")) })
	case "align", "align-vocal":
		return s.workAlignInstall(ctx, a, rec, staged["envelope.f32"])
	}
	return errChecksum
}

// verifyOutputs checks that the manifest names exactly want, each staged
// with the size and SHA-256 it claims.
func verifyOutputs(staged map[string]string, want []string, m workManifest) error {
	if len(m.Outputs) != len(want) {
		return errChecksum
	}
	seen := make(map[string]bool, len(want))
	for _, o := range m.Outputs {
		path, ok := staged[o.Name]
		if !ok || seen[o.Name] || !slices.Contains(want, o.Name) {
			return errChecksum
		}
		seen[o.Name] = true
		f, err := os.Open(path)
		if err != nil {
			return errChecksum
		}
		h := sha256.New()
		n, err := io.Copy(h, f)
		f.Close()
		if err != nil || n != o.Size || !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), o.SHA256) {
			return errChecksum
		}
	}
	return nil
}

// isWebM: the file starts with the EBML magic.
func isWebM(path string) bool {
	head := make([]byte, 4)
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	_, err = io.ReadFull(f, head)
	f.Close()
	return err == nil && bytes.Equal(head, []byte{0x1a, 0x45, 0xdf, 0xa3})
}

// checkWebM: a render from the worker is WebM and, when this server can
// measure it, as long as its recipe says (within half a second).
func (s *server) checkWebM(ctx context.Context, path string, want float64) error {
	if !isWebM(path) {
		return errInvariant
	}
	if s.ff.ffprobe != "" {
		if d, _, err := s.ff.probe(ctx, path); err == nil && d > 0 && math.Abs(d-want) > 0.5 {
			return errInvariant
		}
	}
	return nil
}

// workTakeInstall installs one take of a publish job (POST
// /complete?part=<chapter>) through the same path as the local lane and
// bumps the job's result. A take that is in place already (an earlier
// attempt) is accepted without installing anything again.
func (s *server) workTakeInstall(ctx context.Context, a *stemAttempt, chapter string, m workManifest) error {
	if a.kind != "publish" {
		return errChecksum
	}
	claimed, ok := a.takes[chapter]
	if !ok {
		return errChecksum
	}
	name := "take-" + chapter + ".webm"
	s.stems.mu.Lock()
	staged := map[string]string{}
	if p, ok := a.outputs[name]; ok {
		staged[name] = p
	}
	s.stems.mu.Unlock()
	if err := verifyOutputs(staged, []string{name}, m); err != nil {
		return err
	}
	path := staged[name]
	if err := s.checkWebM(ctx, path, claimed.recipe.Length()); err != nil {
		return err
	}
	src, err := s.st.Recording(ctx, a.claim.Workspace, a.rec.ID)
	if errors.Is(err, store.ErrNotFound) {
		return errGone
	}
	if err != nil {
		return err
	}
	if src.Rev != a.claim.Input.Rev {
		return store.ErrStale
	}
	todo, err := s.takesPlan(ctx, a.claim.Workspace, src, a.claim.Chapter)
	if err != nil {
		return err
	}
	i := slices.IndexFunc(todo, func(wk takeWork) bool { return wk.c.ID == chapter })
	if i >= 0 {
		wk := todo[i]
		now, _ := json.Marshal(wk.recipe)
		then, _ := json.Marshal(claimed.recipe)
		if !bytes.Equal(now, then) {
			return store.ErrStale
		}
		if err := s.takeInstall(ctx, a.claim.Workspace, a.claim.Input.By, src, wk, path); err != nil {
			return err
		}
		s.jobs.mu.Lock()
		a.q.Result++
		s.jobs.mu.Unlock()
		s.publishJob(a.q, true)
	}
	s.stems.mu.Lock()
	if a.outputs != nil {
		delete(a.outputs, name)
	}
	s.stems.mu.Unlock()
	os.Remove(path)
	return nil
}

// workView overlays the progress of a worker attempt on a job row.
func (s *server) workView(q store.Job) (jobView, bool) {
	if s.stems == nil {
		return jobView{}, false
	}
	s.stems.mu.Lock()
	defer s.stems.mu.Unlock()
	for _, a := range s.stems.attempts {
		if a.kind != "" && a.claim.ID == q.ID && a.claim.Attempt == q.Attempt {
			s.jobs.mu.Lock()
			defer s.jobs.mu.Unlock()
			return a.q.jobView, true
		}
	}
	return jobView{}, false
}

// medianRun is the median of finished runs in milliseconds, and per hour
// of media when the runs covered a measured duration.
func medianRun(xs []store.JobSample) (p50, perHour int64) {
	if len(xs) == 0 {
		return 0, 0
	}
	var flat, unit []float64
	for _, x := range xs {
		flat = append(flat, float64(x.RanMS))
		if x.Units > 0 {
			unit = append(unit, float64(x.RanMS)/x.Units*3600)
		}
	}
	med := func(v []float64) int64 {
		slices.Sort(v)
		return int64(math.Round(v[len(v)/2]))
	}
	p50 = med(flat)
	if len(unit) > 0 {
		perHour = med(unit)
	}
	return p50, perHour
}

// adminJobPlacement shows and changes where each kind may run.
//
//	GET /api/admin/job-placement          {kinds:[{kind,mode,fallback_s,rev,queued,leased,failed,running,p50_ms,p50_hour_ms}], worker:[kinds], names:{id:name}, paused:[ids]}
//	PUT /api/admin/job-placement/{kind}   {fallback_s, rev} -> 200 {rev} | 409 stale | 409 {reason:"duties"} for another mode
func (s *server) adminJobPlacement(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		ps, err := s.st.JobPlacements(r.Context())
		if err != nil {
			serverErr(w, err)
			return
		}
		worker := s.remoteKinds()
		if worker == nil {
			worker = []string{}
		}
		if samples, err := s.st.JobSamples(r.Context()); err == nil {
			for i := range ps {
				ps[i].P50, ps[i].PerHour = medianRun(samples[ps[i].Kind])
			}
		}
		local := s.jobs.kinds
		if local == nil {
			local = []string{}
		}
		paused := []string{}
		if p, err := s.st.PausedMachines(r.Context()); err == nil {
			for id := range p {
				paused = append(paused, id)
			}
			slices.Sort(paused)
		}
		writeJSON(w, http.StatusOK, map[string]any{"kinds": ps, "worker": worker, "local": local, "supported": workKinds, "names": s.machineNames(r.Context()), "paused": paused})
		return
	}
	var q struct {
		Mode     string `json:"mode"`
		Fallback int64  `json:"fallback_s"`
		Rev      int64  `json:"rev"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	kind := r.PathValue("kind")
	// The mode follows from the holders (Beheer → Machines, a duty per
	// machine, Deze server included); only the reserve delay is set here.
	if q.Mode != "" && q.Mode != s.jobMode(kind) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the mode follows from the machines that do this kind", "reason": "duties"})
		return
	}
	rev, err := s.st.SetJobReserve(r.Context(), s.actor(r), kind, q.Fallback, q.Rev)
	switch {
	case errors.Is(err, store.ErrBadPlacement):
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "changed elsewhere, reload")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.placementChanged()
	s.jobs.signal()
	writeJSON(w, http.StatusOK, map[string]any{"rev": rev})
}
