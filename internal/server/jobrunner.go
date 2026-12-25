package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultcodec"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// SQLite owns the queue. Only progress, heartbeat and cancellation of the
// current local worker belong in memory. Keep the existing one-encoder limit.
type jobRunner struct {
	envelope alignmentEnvelope
	s        *server
	runner   store.Runner
	kinds    []string
	mu       sync.Mutex
	cur      *job
	wake     chan struct{}
	ctx      context.Context
	stop     context.CancelFunc
	wg       sync.WaitGroup
	timeout  func(float64) time.Duration
}

func newJobRunner(s *server) *jobRunner {
	ctx, stop := context.WithCancel(context.Background())
	var kinds []string
	if s.ffEnabled() {
		kinds = []string{"peaks", "proxy", "rlow", "short", "chapter", "publish", "align", "align-vocal"}
		if s.ff.ffprobe != "" {
			kinds = append(kinds, "probe")
		}
	}
	if s.media != nil {
		kinds = append(kinds, "mclean") // HEIC blanking is pure Go
	}
	if s.mediaFF() {
		kinds = append(kinds, "mprep", "mstream")
	}
	// The local lane leaves 'auto' kinds to a fresh worker until their
	// fallback delay passed (job_placement).
	remote := func() []string { return s.remoteKinds() }
	return &jobRunner{s: s, ctx: ctx, stop: stop, kinds: kinds, wake: make(chan struct{}, 1),
		runner:  store.LocalRunner{Store: s.st, ID: "local", Limit: 1, Kinds: kinds, Remote: remote},
		timeout: func(d float64) time.Duration { return jobBaseTimeout + 2*time.Duration(d*float64(time.Second)) }}
}

func (j *jobRunner) close() {
	j.stop()
	if j == j.s.jobs {
		if j.s.transfers != nil {
			j.s.transfers.close()
		}
		if j.s.parts != nil {
			j.s.parts.close()
		}
	}
	j.wg.Wait()
}
func (j *jobRunner) signal() {
	select {
	case j.wake <- struct{}{}:
	default:
	}
}

func viewOf(q store.Job) jobView {
	v := jobView{ID: q.ID, Recording: q.Recording, Media: q.Media, Kind: q.Kind, Chapter: q.Chapter, State: q.State, Error: q.Error, Result: q.Result}
	if v.State == "failed" {
		v.Reason = q.Reason
		if v.Reason == "" {
			v.Reason = store.ReasonOf(q.Error)
		}
	}
	if v.State == "leased" {
		v.State = "running"
	}
	if v.State == "done" {
		v.Progress = 1
	}
	return v
}

func (j *jobRunner) enqueue(spec store.JobSpec) (jobView, error) {
	q, err := j.s.st.EnqueueJob(j.ctx, spec)
	if err != nil {
		return jobView{}, err
	}
	if q.State == "queued" {
		j.signal()
	}
	return viewOf(q), nil
}
func (j *jobRunner) derive(spec store.JobSpec) {
	if _, err := j.enqueue(spec); err != nil && !errors.Is(err, sql.ErrNoRows) && j.ctx.Err() == nil {
		slog.Error("enqueue derivation", "kind", spec.Kind, "err", err)
	}
}

func (j *jobRunner) addMedia(ws, id int64, kind string) {
	var input store.JobInput
	if kind == "mstream" {
		// Upgrade completed pre-480p jobs once, preserving failed jobs'
		// retry budgets on subsequent restarts.
		input.Low = true
	}
	j.derive(store.JobSpec{Workspace: ws, Media: id, Kind: kind, Input: input})
}
func (j *jobRunner) of(id int64) []jobView {
	if !j.s.ffEnabled() && len(j.s.remoteKinds()) == 0 {
		return nil
	}
	return j.recorded(id)
}

func (j *jobRunner) recorded(id int64) []jobView {
	js, err := j.s.st.RecordingJobs(j.ctx, id, time.Now().Add(-jobKeep).UnixMilli())
	if err != nil {
		return nil
	}
	var vs []jobView
	for _, q := range js {
		vs = append(vs, j.live(q))
	}
	return vs
}

// live is a job as members see it, with the progress of a running attempt
// on this server or the processing worker.
func (j *jobRunner) live(q store.Job) jobView {
	v := viewOf(q)
	if w, ok := j.s.workView(q); ok && q.State == "leased" {
		v = w
	}
	j.mu.Lock()
	if j.cur != nil && j.cur.ID == q.ID && j.cur.attempt == q.Attempt && q.State == "leased" {
		v = j.cur.jobView
	}
	j.mu.Unlock()
	return v
}

// Foreign keys remove queue entries on subject deletion. When audio is
// replaced the store removes the old entries inside the replacement tx.
func (j *jobRunner) forget(rec int64) {
	j.cancelSubject(rec, 0)
	if j == j.s.jobs && j.s.transfers != nil {
		j.s.transfers.cancelSubject(rec, 0)
	}
	if j == j.s.jobs && j.s.parts != nil {
		j.s.parts.cancelSubject(rec, 0)
	}
	if j == j.s.jobs && j.s.stems != nil {
		j.s.stems.cancelSubject(rec, 0)
	}
}
func (j *jobRunner) forgetMedia(id int64) {
	j.cancelSubject(0, id)
	if j == j.s.jobs && j.s.stems != nil {
		j.s.stems.cancelSubject(0, id)
	}
}
func (j *jobRunner) cancelSubject(rec, media int64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.cur != nil && j.cur.Recording == rec && j.cur.media == media {
		j.cur.cancel()
	}
}

func (j *jobRunner) work() {
	defer j.wg.Done()
	// Only the runner writes objects. Schedule a bounded deletion sweep
	// between claims so a slow bucket cannot monopolize the worker.
	var nextSweep time.Time
	for j.ctx.Err() == nil {
		if j == j.s.transfers && time.Now().After(nextSweep) {
			nextSweep = time.Now().Add(time.Minute)
			j.place(0)
			j.placeMedia(0)
			j.s.cleanRetired(j.ctx)
			j.s.cleanRetiredParts(j.ctx, true)
			j.s.cleanRetiredMedia(j.ctx)
			j.s.returnSweep(j.ctx)
		}
		if j == j.s.jobs && time.Now().After(nextSweep) {
			nextSweep = time.Now().Add(time.Hour)
			j.s.expireVideoCopies(j.ctx)
		}
		if j == j.s.jobs {
			j.s.refreshFeatures(j.ctx)
		}
		if j == j.s.jobs && j.s.alignRuns() {
			more, err := j.s.st.PrepareAlignmentJobs(j.ctx)
			if err != nil && j.ctx.Err() == nil {
				slog.Error("schedule alignment", "err", err)
			}
			if more {
				j.signal()
			}
		}
		claim, err := j.runner.Claim(j.ctx)
		if err == nil {
			j.execute(claim)
			continue
		}
		delay := time.Second
		j.envelope = alignmentEnvelope{}
		if errors.Is(err, sql.ErrNoRows) {
			// Sleep until the next retry or lease expiration. The periodic sweep
			// also picks up queue changes from outside this process.
			delay = 30 * time.Second
			var at sql.NullInt64
			if j.s.st.DB.QueryRowContext(j.ctx, `SELECT min(CASE WHEN state='leased' THEN lease_until ELSE not_before END)
 FROM jobs WHERE state IN ('queued','leased') AND (state='leased' OR not_before>?)`, time.Now().UnixMilli()).Scan(&at) == nil && at.Valid {
				delay = min(delay, max(100*time.Millisecond, time.Until(time.UnixMilli(at.Int64))))
			}
		} else if j.ctx.Err() == nil {
			slog.Error("claim job", "err", err)
		}
		select {
		case <-j.ctx.Done():
			return
		case <-j.wake:
		case <-time.After(delay):
		}
	}
}

func (j *jobRunner) execute(c store.Job) {
	ctx, cancel := context.WithCancel(store.WithLease(j.ctx, c))
	q := &job{jobView: viewOf(c), ws: c.Workspace, media: c.Media, attempt: c.Attempt, failures: c.Failures, rev: c.Input.Rev, by: c.Input.By, cancel: cancel}
	j.mu.Lock()
	j.cur = q
	j.mu.Unlock()
	defer func() { j.mu.Lock(); j.cur = nil; j.mu.Unlock() }()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		t := time.NewTicker(store.JobLease / 4)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := j.runner.Heartbeat(ctx, c); err != nil {
					cancel()
					return
				}
			}
		}
	}()
	var err error
	alignment := q.Kind == "align" || q.Kind == "align-vocal"
	if alignment {
		j.s.publishJob(q, true)
		_, err = j.s.runAlignment(ctx, c)
	} else if q.Kind == "storage" && q.media != 0 {
		err = j.s.runMediaStorage(ctx, q)
	} else if q.Kind == "storage" {
		err = j.s.runStorage(ctx, q)
	} else if q.Kind == "parts" {
		err = j.s.runParts(ctx, c, q)
	} else if q.media != 0 {
		j.s.publishJob(q, true)
		err = j.s.runMediaJob(ctx, q)
	} else {
		j.s.publishJob(q, true)
		err = j.s.runJob(ctx, q)
	}
	cancel()
	<-stopped
	if j.ctx.Err() != nil {
		return
	} // interrupted lease is reclaimed after restart
	if q.Kind == "storage" {
		j.s.noteStorage(err)
	}
	var finish error
	if err == nil {
		finish = j.runner.Complete(j.ctx, c, q.Result)
		j.mu.Lock()
		q.State, q.Progress = "done", 1
		j.mu.Unlock()
	} else if errors.Is(err, errAlignmentBusy) {
		finish = j.runner.Yield(j.ctx, c, 15*time.Second)
		j.mu.Lock()
		q.State, q.Progress = "queued", 0
		j.mu.Unlock()
	} else if errors.Is(err, errDiskFull) || errors.Is(err, syscall.ENOSPC) {
		finish = j.runner.Yield(j.ctx, c, time.Minute)
		j.mu.Lock()
		q.State, q.Progress = "queued", 0
		j.mu.Unlock()
	} else if q.Kind == "storage" && errors.Is(err, store.ErrRecordingBusy) {
		finish = j.runner.Yield(j.ctx, c, 5*time.Second)
	} else if errors.Is(err, recstore.ErrUnavailable) || errors.Is(err, recstore.ErrFull) || q.Kind == "storage" && errors.Is(err, context.DeadlineExceeded) {
		// Persist the next attempt without exhausting a recording's failure
		// budget during a long destination outage. One transfer at a time.
		delay := min(5*time.Minute, time.Second<<min(c.Attempt, 9))
		finish = j.runner.Yield(j.ctx, c, delay)
		j.mu.Lock()
		q.State, q.Progress = "queued", 0
		j.mu.Unlock()
	} else if q.Kind == "parts" && errors.Is(err, store.ErrStale) {
		// A policy move won the race to install. Re-read the current
		// placement on the next attempt without charging a model failure.
		finish = j.runner.Yield(j.ctx, c, time.Second)
		j.mu.Lock()
		q.State, q.Progress = "queued", 0
		j.mu.Unlock()
	} else {
		msg := jobError(err)
		if q.Kind == "storage" {
			switch {
			case errors.Is(err, recstore.ErrAccess), errors.Is(err, vaultcodec.ErrKey):
				msg = "storage access"
			case errors.Is(err, errChecksum), errors.Is(err, vaultlink.ErrIntegrity), errors.Is(err, vaultcodec.ErrIntegrity):
				msg = "storage checksum"
			case errors.Is(err, store.ErrStale):
				msg = "storage generation"
			case errors.Is(err, errTarget):
				msg = "storage target"
			}
		}
		retry := !errors.Is(err, recstore.ErrAccess) && !errors.Is(err, errTarget) && !errors.Is(err, errFakeInput) && !errors.Is(err, errGone) && !errors.Is(err, context.DeadlineExceeded) && !errors.Is(err, store.ErrLease) && (q.Kind == "storage" || !errors.Is(err, store.ErrStale))
		finish = j.runner.Fail(j.ctx, c, msg, retry)
		if finish == nil {
			j.mu.Lock()
			q.State, q.Error, q.Reason = "failed", msg, store.ReasonOf(msg)
			if retry && c.Failures+1 < store.MaxJobAttempts {
				q.State, q.Progress, q.Error, q.Reason = "queued", 0, "", ""
			}
			j.mu.Unlock()
			slog.Warn("job attempt failed", "job", q.ID, "kind", q.Kind, "attempt", c.Attempt, "err", err)
			if q.State == "failed" {
				j.s.opsKick() // the admins hear of a job that gave up (opsnotices.go)
			}
		}
	}
	if finish != nil {
		if !errors.Is(finish, store.ErrLease) {
			slog.Error("finish job", "err", finish)
		}
		return
	}
	if alignment {
		j.s.publishJob(q, true)
		return
	}
	if q.Kind == "storage" {
		// A part bundle can be published between the last check and Complete.
		if err == nil && q.media != 0 {
			j.placeMedia(q.media)
		} else if err == nil {
			j.place(q.Recording)
		}
		return
	}
	if q.media != 0 {
		j.s.publishJob(q, true)
		j.s.mediaJobDone(q, err)
	} else {
		j.s.publishJob(q, true)
		if q.Kind == "parts" {
			return
		}
		if err == nil {
			j.s.publishChanged(q.ws, q.Recording)
		}
	}
	j.s.sweepRenders()
}

func (s *server) retryKinds() []string {
	kinds := slices.Clone(s.jobs.kinds)
	for _, k := range s.remoteKinds() {
		if !slices.Contains(kinds, k) {
			kinds = append(kinds, k)
		}
	}
	if s.transfers != nil {
		kinds = append(kinds, "storage")
	}
	if s.partsAvailable() {
		kinds = append(kinds, "parts")
	}
	return kinds
}

// placeRunners are the runner ids of one place in the job list filter:
// "app" is this server's lanes, any other value a linked machine's id with
// its derivation lane ("<id>") and its Partijen lane ("<id>:parts").
func placeRunners(place string) []string {
	if place == "app" {
		return []string{"local", "storage", "fake-parts"}
	}
	return []string{place, place + ":parts"}
}

// jobFilter reads the job list's filter: ?kind=, ?place= (app or a
// machine id), ?runner= (comma-separated runners of the last attempt),
// ?failed=1, ?view= (running, queued, failed, today) and ?since= (the
// start of the admin's day in ms; this server's midnight without it).
func jobFilter(r *http.Request) (store.JobFilter, bool) {
	q := r.URL.Query()
	f := store.JobFilter{Kind: q.Get("kind"), Failed: q.Get("failed") == "1", View: q.Get("view")}
	if f.View != "" && !slices.Contains(store.JobViews, f.View) {
		return f, false
	}
	if v := q.Get("runner"); v != "" {
		f.Runners = strings.Split(v, ",")
	}
	if v := q.Get("place"); v != "" {
		f.Runners = append(f.Runners, placeRunners(v)...)
	}
	now := time.Now()
	f.Since = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).UnixMilli()
	if v, err := strconv.ParseInt(q.Get("since"), 10, 64); err == nil && v > now.Add(-48*time.Hour).UnixMilli() && v <= now.UnixMilli() {
		f.Since = v
	}
	return f, true
}

// adminJobs lists jobs without subjects, filtered by jobFilter.
func (s *server) adminJobs(w http.ResponseWriter, r *http.Request) {
	f, ok := jobFilter(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "unknown view")
		return
	}
	rows, err := s.st.AdminJobList(r.Context(), f)
	if err != nil {
		serverErr(w, err)
		return
	}
	// An admin looked at the failed jobs: the failed-jobs notice is answered
	// until the next failure (opsnotices.go, S86).
	if q := r.URL.Query(); q.Get("view") == "failed" && q.Get("kind") == "" && q.Get("place") == "" && q.Get("runner") == "" {
		if err := s.st.SeeFailedJobs(r.Context()); err == nil {
			s.opsKick()
		}
	}
	kinds := s.retryKinds()
	names := s.machineNames(r.Context())
	for i := range rows {
		rows[i].Retry = rows[i].Retry && slices.Contains(kinds, rows[i].Kind)
		// A machine's runner id shows as its name ("m_…:parts" too).
		if id, _, _ := strings.Cut(rows[i].Runner, ":"); names[id] != "" {
			rows[i].Runner = "machine:" + names[id]
		} else if strings.HasPrefix(rows[i].Runner, "m_") {
			rows[i].Runner = "worker"
		}
	}
	writeJSON(w, http.StatusOK, rows)
}

// adminJobCounts counts the Taken views (running, queued, failed, today)
// under the same kind, place and day as the list.
func (s *server) adminJobCounts(w http.ResponseWriter, r *http.Request) {
	f, _ := jobFilter(r)
	c, err := s.st.AdminJobCounts(r.Context(), f)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *server) adminRetryJob(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	err := s.st.RetryJob(r.Context(), id, s.actor(r), s.retryKinds())
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "cannot retry")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.jobs.signal()
	if s.transfers != nil {
		s.transfers.signal()
	}
	if s.parts != nil {
		s.parts.signal()
	}
	w.WriteHeader(http.StatusNoContent)
}

// adminCancelJob stops a waiting or running job. A local attempt is
// cancelled in place; the processing worker's next request for its lease
// gets 410 (Partijen: 409, as for any lost lease). Those who see the
// subject learn it stopped, as for any failure.
func (s *server) adminCancelJob(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	j, err := s.st.CancelJob(r.Context(), id, s.actor(r))
	if errors.Is(err, store.ErrStale) {
		writeErr(w, http.StatusConflict, "not waiting or running")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, lane := range []*jobRunner{s.jobs, s.parts} {
		if lane != nil {
			lane.cancelJob(id)
		}
	}
	if s.stems != nil {
		s.stems.cancelJob(id)
	}
	j.State, j.Reason, j.Error = "failed", "cancelled", "cancelled"
	q := &job{jobView: viewOf(j), ws: j.Workspace, media: j.Media}
	s.publishJob(q, true)
	w.WriteHeader(http.StatusNoContent)
}

// cancelJob stops this lane's running attempt of job id, if any.
func (j *jobRunner) cancelJob(id int64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.cur != nil && j.cur.ID == id {
		j.cur.cancel()
	}
}

// temp isolates simultaneous attempts. ffmpeg writes its own .part
// underneath this name until the store transaction installs the result.
func (q *job) temp(path string) string { return fmt.Sprintf("%s.job-%d-%d", path, q.ID, q.attempt) }
