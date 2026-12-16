package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The ffmpeg job queue (DESIGN §9): one job at a time, in order, each with a
// timeout; progress goes out on the live channel (type "job", topic
// "recordings") to the members who may see the recording, and a "changed"
// event when a job changed what the recording offers.
//
//	GET  /api/recordings/caps                        {ffmpeg, ffprobe}
//	GET  /api/recordings/{id}/peaks                  {rate, levels: [{spp, count}]}
//	GET  /api/recordings/{id}/peaks?spp=N&start=I&count=K   K int8 min/max pairs from pair I
//	POST /api/recordings/{id}/render                 {kind: "short" | "chapter", chapter?} -> 202 job
//	GET  /api/recordings/{id}/render/{chapter}       the rendered chapter (Opus in WebM, attachment)
//	GET  /api/recordings/{id}/audio?v=proxy          the listening proxy

const (
	jobKeep        = 10 * time.Minute // finished jobs stay visible this long
	chapterKeep    = 24 * time.Hour   // rendered chapter files are removed after this
	maxPeakRequest = 1 << 16          // pairs per peaks request
	jobBaseTimeout = 10 * time.Minute // plus twice the recording's duration
	progressEvery  = 1 * time.Second  // live progress events per job at most this often
)

type jobView struct {
	ID        int64   `json:"id"`
	Recording int64   `json:"recording"`
	Kind      string  `json:"kind"` // probe | peaks | proxy | short | chapter | publish
	Chapter   string  `json:"chapter,omitempty"`
	State     string  `json:"state"` // queued | running | done | failed
	Progress  float64 `json:"progress"`
	Error     string  `json:"error,omitempty"`
	Result    int64   `json:"result,omitempty"` // publish: takes made so far
}

type job struct {
	jobView
	ws, by  int64
	rev     int64 // publish: the source revision that was selected
	media   int64 // a photo or video job (media.go), not a recording's
	ended   time.Time
	lastPub time.Time
	cancel  context.CancelFunc
}

type jobRunner struct {
	s       *server
	mu      sync.Mutex
	queue   []*job
	cur     *job
	done    []*job
	next    int64
	wake    chan struct{}
	ctx     context.Context
	stop    context.CancelFunc
	timeout func(duration float64) time.Duration
	idle    *sync.Cond // tests wait for an empty queue
}

func newJobRunner(s *server) *jobRunner {
	ctx, stop := context.WithCancel(context.Background())
	j := &jobRunner{s: s, wake: make(chan struct{}, 1), ctx: ctx, stop: stop,
		timeout: func(d float64) time.Duration { return jobBaseTimeout + 2*time.Duration(d*float64(time.Second)) }}
	j.idle = sync.NewCond(&j.mu)
	return j
}

func (s *server) ffEnabled() bool { return s.ff.ffmpeg != "" && s.recDir != "" }

// start runs the worker and queues what existing recordings still miss.
func (j *jobRunner) start() {
	go j.work()
	go j.s.deriveMedia()
	go func() {
		if !j.s.ffEnabled() {
			return
		}
		j.s.sweepRenders()
		us, err := j.s.st.UnderivedRecordings(j.ctx)
		if err != nil {
			slog.Error("recordings to derive", "err", err)
			return
		}
		for _, u := range us {
			j.s.deriveMissing(u)
		}
	}()
}

func (j *jobRunner) close() { j.stop() }

// add queues a job unless the same one is already waiting. by: who asked (0: the server).
func (j *jobRunner) add(ws, rec, by int64, kind, chapter string) jobView {
	return j.addRev(ws, rec, by, 0, kind, chapter)
}

// addRev is add for a job that works on one revision of the edit document.
func (j *jobRunner) addRev(ws, rec, by, rev int64, kind, chapter string) jobView {
	j.mu.Lock()
	defer j.mu.Unlock()
	for _, q := range j.queue {
		if q.Recording == rec && q.Kind == kind && q.Chapter == chapter && q.rev == rev {
			return q.jobView
		}
	}
	if j.cur != nil && kind == "publish" && j.cur.Recording == rec && j.cur.Kind == kind && j.cur.rev == rev {
		return j.cur.jobView // the same selection is being cut right now
	}
	j.next++
	q := &job{jobView: jobView{ID: j.next, Recording: rec, Kind: kind, Chapter: chapter, State: "queued"}, ws: ws, by: by, rev: rev}
	j.queue = append(j.queue, q)
	select {
	case j.wake <- struct{}{}:
	default:
	}
	return q.jobView
}

// addMedia queues a photo or video job unless the same one is waiting.
func (j *jobRunner) addMedia(ws, id int64, kind string) {
	j.mu.Lock()
	defer j.mu.Unlock()
	for _, q := range j.queue {
		if q.media == id && q.Kind == kind {
			return
		}
	}
	j.next++
	j.queue = append(j.queue, &job{jobView: jobView{ID: j.next, Kind: kind, State: "queued"}, ws: ws, media: id})
	select {
	case j.wake <- struct{}{}:
	default:
	}
}

// forgetMedia drops the waiting jobs of an item and stops its running one.
func (j *jobRunner) forgetMedia(id int64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.queue = slices.DeleteFunc(j.queue, func(q *job) bool { return q.media == id })
	if j.cur != nil && j.cur.media == id && j.cur.cancel != nil {
		j.cur.cancel()
	}
}

// of lists the jobs of a recording: waiting, running and recently finished.
func (j *jobRunner) of(rec int64) []jobView {
	j.mu.Lock()
	defer j.mu.Unlock()
	var out []jobView
	for _, q := range j.done {
		if q.Recording == rec && q.media == 0 {
			out = append(out, q.jobView)
		}
	}
	if j.cur != nil && j.cur.Recording == rec && j.cur.media == 0 {
		out = append(out, j.cur.jobView)
	}
	for _, q := range j.queue {
		if q.Recording == rec && q.media == 0 {
			out = append(out, q.jobView)
		}
	}
	return out
}

// forget drops the waiting jobs of a recording and stops its running one.
func (j *jobRunner) forget(rec int64) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.queue = slices.DeleteFunc(j.queue, func(q *job) bool { return q.Recording == rec && q.media == 0 })
	if j.cur != nil && j.cur.Recording == rec && j.cur.media == 0 && j.cur.cancel != nil {
		j.cur.cancel()
	}
}

// waitIdle blocks until nothing is queued or running (tests).
func (j *jobRunner) waitIdle() {
	j.mu.Lock()
	defer j.mu.Unlock()
	for len(j.queue) > 0 || j.cur != nil {
		j.idle.Wait()
	}
}

func (j *jobRunner) work() {
	for {
		j.mu.Lock()
		now := time.Now()
		j.done = slices.DeleteFunc(j.done, func(q *job) bool { return now.Sub(q.ended) > jobKeep })
		if len(j.queue) == 0 {
			j.cur = nil
			j.idle.Broadcast()
			j.mu.Unlock()
			select {
			case <-j.wake:
				continue
			case <-j.ctx.Done():
				return
			}
		}
		q := j.queue[0]
		j.queue = j.queue[1:]
		ctx, cancel := context.WithCancel(j.ctx)
		q.cancel, q.State = cancel, "running"
		j.cur = q
		j.mu.Unlock()

		if q.media == 0 {
			j.s.publishJob(q, true)
		}
		var err error
		if q.media != 0 {
			err = j.s.runMediaJob(ctx, q)
		} else {
			err = j.s.runJob(ctx, q)
		}
		cancel()

		j.mu.Lock()
		q.ended = time.Now()
		switch {
		case err == nil:
			q.State, q.Progress = "done", 1
		case errors.Is(err, errGone):
			q.State = "done"
		default:
			q.State, q.Error = "failed", jobError(err)
			if j.ctx.Err() == nil && !errors.Is(err, context.Canceled) { // cancelled: the recording was deleted
				slog.Warn("job failed", "recording", q.Recording, "media", q.media, "kind", q.Kind, "err", err)
			}
		}
		j.done = append(j.done, q)
		j.cur = nil
		j.mu.Unlock()
		if j.ctx.Err() != nil {
			return
		}
		if q.media != 0 {
			j.s.mediaJobDone(q, err)
		} else {
			j.s.publishJob(q, true)
			if err == nil {
				j.s.publishChanged(q.ws, q.Recording)
			}
		}
		j.s.sweepRenders()
	}
}

var errGone = errors.New("recording is gone")

// jobError is what members see: short, no paths.
func jobError(err error) string {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, context.Canceled):
		return "cancelled"
	case errors.Is(err, errDiskFull):
		return "disk full"
	}
	msg := err.Error()
	if len(msg) > 200 {
		msg = msg[:200]
	}
	return msg
}

var errDiskFull = errors.New("not enough disk space")

// progress updates a running job (frac 0..1) and publishes it now and then.
func (s *server) progress(q *job, frac float64) {
	s.jobs.mu.Lock()
	q.Progress = math.Round(min(max(frac, 0), 1)*1000) / 1000
	due := time.Since(q.lastPub) >= progressEvery
	s.jobs.mu.Unlock()
	if due {
		s.publishJob(q, false)
	}
}

// publishJob tells the members who may see the recording how the job is doing.
func (s *server) publishJob(q *job, force bool) {
	s.jobs.mu.Lock()
	if !force && time.Since(q.lastPub) < progressEvery {
		s.jobs.mu.Unlock()
		return
	}
	q.lastPub = time.Now()
	v := q.jobView
	s.jobs.mu.Unlock()
	rec, err := s.st.Recording(context.Background(), q.ws, q.Recording)
	if err != nil {
		return
	}
	data, _ := json.Marshal(v)
	path := "/api/recordings/" + strconv.FormatInt(q.Recording, 10)
	s.hub.publishTo(q.ws, liveEvent{Type: "job", Topic: "recordings", Path: path, Data: data}, s.audienceOf(context.Background(), q.ws, rec))
}

// publishChanged: the recording offers something new (a duration, peaks, a proxy, a condensed version).
func (s *server) publishChanged(ws, id int64) {
	rec, err := s.st.Recording(context.Background(), ws, id)
	if err != nil {
		return
	}
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/" + strconv.FormatInt(id, 10)}, s.audienceOf(context.Background(), ws, rec))
}

// ---------- what runs when ----------

// derive queues the derivations of a freshly completed recording.
func (s *server) derive(ws, id int64) { s.deriveMissing(store.Underived{ID: id, Workspace: ws}) }

func (s *server) deriveMissing(u store.Underived) {
	if !s.ffEnabled() {
		return
	}
	if !u.Probed && s.ff.ffprobe != "" {
		s.jobs.add(u.Workspace, u.ID, 0, "probe", "")
	}
	if !u.Peaks || !u.Probed {
		s.jobs.add(u.Workspace, u.ID, 0, "peaks", "") // also measures the exact duration
	}
	if !u.Proxy {
		s.jobs.add(u.Workspace, u.ID, 0, "proxy", "")
	}
}

func (s *server) derivedPath(id int64, suffix string) string {
	return filepath.Join(s.recDir, strconv.FormatInt(id, 10)+"."+suffix)
}

func chapterFile(chapter string) string { return "chapter-" + chapter + ".webm" }

// removeFiles removes a recording's audio and everything derived from it,
// and stops its jobs.
func (s *server) removeFiles(rec store.Recording) {
	s.jobs.forget(rec.ID)
	os.Remove(s.partPath(rec.ID))
	if rec.Ext != "" {
		os.Remove(s.audioPath(rec.ID, rec.Ext))
	}
	matches, _ := filepath.Glob(filepath.Join(s.recDir, strconv.FormatInt(rec.ID, 10)+".*"))
	for _, f := range matches {
		os.Remove(f)
	}
}

// sweepRenders removes rendered chapter files older than a day (they are
// downloads, made again on request).
func (s *server) sweepRenders() {
	if s.recDir == "" {
		return
	}
	matches, _ := filepath.Glob(filepath.Join(s.recDir, "*.chapter-*.webm*"))
	for _, f := range matches {
		if st, err := os.Stat(f); err == nil && time.Since(st.ModTime()) > chapterKeep {
			os.Remove(f)
		}
	}
}

// roomFor fails when the disk cannot take about bytes more.
func (s *server) roomFor(bytes int64) error {
	if free, ok := diskFree(s.recDir); ok && free < uint64(bytes)+diskReserve {
		return errDiskFull
	}
	return nil
}

func (s *server) runJob(ctx context.Context, q *job) (err error) {
	defer func() {
		if err != nil && ctx.Err() != nil && !errors.Is(err, errGone) {
			err = ctx.Err() // killed for running too long, or the recording went
		}
	}()
	rec, err := s.st.Recording(ctx, q.ws, q.Recording)
	if errors.Is(err, store.ErrNotFound) || err == nil && (rec.State == "uploading" || rec.Parent != 0) {
		return errGone
	}
	if err != nil {
		return err
	}
	tctx, cancel := context.WithTimeout(ctx, s.jobs.timeout(rec.Duration))
	defer cancel()
	ctx = tctx
	file := s.audioPath(rec.ID, rec.Ext)
	if _, err := os.Stat(file); err != nil {
		return errGone
	}
	// ~24 kB/s covers a 96 kb/s Opus file and the peaks with room to spare.
	need := int64(max(rec.Duration, 60) * 24000)
	switch q.Kind {
	case "probe":
		dur, meta, err := s.ff.probe(ctx, file)
		if err != nil {
			return err
		}
		b, _ := json.Marshal(meta)
		if err := s.st.SetMeta(ctx, rec.ID, b); err != nil {
			return err
		}
		if dur > 0 {
			return s.measured(ctx, q.ws, rec.ID, dur)
		}
		return nil
	case "peaks":
		if err := s.roomFor(need / 10); err != nil {
			return err
		}
		est := float64(max(rec.Duration, 1) * peakRate)
		n, err := s.ff.peaks(ctx, file, func(spp int) string { return s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp)) },
			func(samples int64) { s.progress(q, float64(samples)/est) })
		if err != nil {
			return err
		}
		if n == 0 {
			return errors.New("no audio decoded")
		}
		if err := s.measured(ctx, q.ws, rec.ID, roundMS(float64(n)/peakRate)); err != nil {
			return err
		}
		return s.st.SetPeakRate(ctx, rec.ID, peakRate)
	case "proxy":
		if err := s.roomFor(need); err != nil {
			return err
		}
		var meta probeMeta
		json.Unmarshal(rec.Meta, &meta)
		out := s.derivedPath(rec.ID, "proxy.webm")
		if err := s.ff.proxy(ctx, file, out, meta.Channels, func(sec float64) { s.progress(q, sec/max(rec.Duration, 1)) }); err != nil {
			return err
		}
		if _, err := s.st.Recording(ctx, q.ws, rec.ID); err != nil { // deleted meanwhile
			os.Remove(out)
			return errGone
		}
		return s.st.SetProxy(ctx, rec.ID, "webm")
	case "short", "chapter":
		if err := s.roomFor(need); err != nil {
			return err
		}
		return s.renderJob(ctx, q, rec, file)
	case "publish":
		return s.takesJob(ctx, q, rec, file)
	}
	return fmt.Errorf("unknown job %q", q.Kind)
}

// measured stores a duration the server measured, clamps chapters and skips
// the browser placed past it and stretches those that reached the browser's
// end to the measured one (recReq.anchor; without a rev bump: see store.SetSpans).
func (s *server) measured(ctx context.Context, ws, id int64, dur float64) error {
	dur = roundMS(dur)
	for try := 0; try < 5; try++ {
		rec, err := s.st.Recording(ctx, ws, id)
		if err != nil {
			return err
		}
		var q recReq
		json.Unmarshal(rec.Chapters, &q.Chapters)
		json.Unmarshal(rec.Skips, &q.Skips)
		nc, ns := len(q.Chapters), len(q.Skips)
		before, _ := json.Marshal([]any{q.Chapters, q.Skips})
		q.anchor(rec.Duration, dur)
		after, _ := json.Marshal([]any{q.Chapters, q.Skips})
		if nc == len(q.Chapters) && ns == len(q.Skips) && string(before) == string(after) {
			break
		}
		ch, _ := json.Marshal(q.Chapters)
		sk, _ := json.Marshal(q.Skips)
		if ok, err := s.st.SetSpans(ctx, id, rec.Rev, ch, sk); err != nil || ok {
			if err != nil {
				return err
			}
			break
		}
	}
	return s.st.SetMeasured(ctx, id, dur)
}

// renderJob makes the condensed version (a child recording the band then
// streams) or one chapter's file, from the edit document as it is now.
func (s *server) renderJob(ctx context.Context, q *job, rec store.Recording, file string) error {
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(rec.Chapters, &chs)
	json.Unmarshal(rec.Skips, &skips)
	from, to := 0.0, rec.Duration
	if q.Kind == "chapter" {
		i := slices.IndexFunc(chs, func(c recChapter) bool { return c.ID == q.Chapter })
		if i < 0 {
			return errors.New("no such chapter")
		}
		from, to = chs[i].Start, min(chs[i].End, rec.Duration)
	}
	keeps := keepSpansOf(skips, from, to)
	if len(keeps) == 0 {
		return errors.New("nothing left to render")
	}
	c := newCondenser(keeps, chs, rec.Duration, renderRate, 2)
	c.setRecGain(rec.Gain)
	// Boosted somewhere (the recording, or a chapter on top of it): a limiter keeps the peaks in.
	limiter := rec.Gain > 0 || slices.ContainsFunc(chs, func(c recChapter) bool { return rec.Gain+c.Gain > 0 })
	progress := func(f float64) { s.progress(q, f) }
	if q.Kind == "chapter" {
		out := s.derivedPath(rec.ID, chapterFile(q.Chapter))
		return s.ff.render(ctx, file, out, c, renderOpts{norm: rec.Norm, limiter: limiter}, progress)
	}
	tmp := s.derivedPath(rec.ID, "short.webm")
	if err := s.ff.render(ctx, file, tmp, c, renderOpts{norm: rec.Norm, limiter: limiter}, progress); err != nil {
		return err
	}
	st, err := os.Stat(tmp)
	if err != nil {
		return err
	}
	short := store.Recording{Ext: "webm", Mime: "audio/webm", Size: st.Size(), Duration: roundMS(float64(c.total) / renderRate)}
	short.Cuts, _ = json.Marshal(cutsOfKeeps(keeps, rec.Duration))
	id, err := s.st.CompleteShort(ctx, q.ws, rec.ID, q.by, short)
	if err != nil {
		os.Remove(tmp)
		if errors.Is(err, store.ErrNotFound) {
			return errGone
		}
		return err
	}
	if err := os.Rename(tmp, s.audioPath(id, "webm")); err != nil {
		s.st.DeleteRecording(ctx, q.ws, id)
		return err
	}
	s.dropShorts(ctx, q.ws, rec.ID, id)
	return nil
}

// ---------- handlers ----------

func (s *server) recCaps(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ffmpeg": s.ffEnabled(), "ffprobe": s.ffEnabled() && s.ff.ffprobe != ""})
}

func (s *server) recordingPeaks(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	if rec.PeakRate == 0 {
		writeErr(w, http.StatusNotFound, "no peaks")
		return
	}
	q := r.URL.Query()
	if q.Get("spp") == "" {
		type level struct {
			SPP   int   `json:"spp"`
			Count int64 `json:"count"`
		}
		levels := []level{}
		for _, spp := range peakLevels {
			if st, err := os.Stat(s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp))); err == nil {
				levels = append(levels, level{spp, st.Size() / 2})
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"rate": rec.PeakRate, "levels": levels})
		return
	}
	spp, _ := strconv.Atoi(q.Get("spp"))
	start, err1 := strconv.ParseInt(q.Get("start"), 10, 64)
	count, err2 := strconv.ParseInt(q.Get("count"), 10, 64)
	if !slices.Contains(peakLevels, spp) || err1 != nil || err2 != nil || start < 0 || count <= 0 || count > maxPeakRequest {
		writeErr(w, http.StatusBadRequest, "spp must be a stored level, start >= 0, 0 < count <= 65536")
		return
	}
	f, err := os.Open(s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp)))
	if err != nil {
		writeErr(w, http.StatusNotFound, "no peaks")
		return
	}
	defer f.Close()
	buf := make([]byte, count*2)
	n, _ := f.ReadAt(buf, start*2) // past the end: fewer (or no) pairs
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Write(buf[:n-n%2])
}

func (s *server) renderRecording(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Kind    string `json:"kind"`
		Chapter string `json:"chapter"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	if !s.ffEnabled() {
		writeErr(w, http.StatusServiceUnavailable, "no ffmpeg on this server")
		return
	}
	if rec.State == "uploading" || rec.Parent != 0 {
		writeErr(w, http.StatusBadRequest, "not a complete recording")
		return
	}
	switch q.Kind {
	case "short":
		q.Chapter = ""
	case "chapter":
		var chs []recChapter
		json.Unmarshal(rec.Chapters, &chs)
		if q.Chapter == "" || !slices.ContainsFunc(chs, func(c recChapter) bool { return c.ID == q.Chapter }) {
			writeErr(w, http.StatusBadRequest, "no chapter with that id")
			return
		}
	default:
		writeErr(w, http.StatusBadRequest, "kind must be short or chapter")
		return
	}
	m := member(r)
	s.recAudience(w, r, rec)
	writeJSON(w, http.StatusAccepted, s.jobs.add(m.Workspace.ID, rec.ID, m.ID, q.Kind, q.Chapter))
}

func (s *server) renderedChapter(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	ch := r.PathValue("chapter")
	var chs []recChapter
	json.Unmarshal(rec.Chapters, &chs)
	i := slices.IndexFunc(chs, func(c recChapter) bool { return c.ID == ch })
	if !validChapterID(ch) || i < 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	f, err := os.Open(s.derivedPath(rec.ID, chapterFile(ch)))
	if err != nil {
		writeErr(w, http.StatusNotFound, "not rendered")
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	name := strings.TrimSpace(fmt.Sprintf("%s %d %s", rec.Name, i+1, chs[i].Title))
	name = strings.Map(func(c rune) rune {
		if c < 32 || strings.ContainsRune(`/\:*?"<>|`, c) {
			return '-'
		}
		return c
	}, name) + ".webm"
	w.Header().Set("Content-Type", "audio/webm")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
	http.ServeContent(w, r, "", st.ModTime(), f)
}
