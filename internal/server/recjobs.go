package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The ffmpeg job queue (DESIGN §9): one job at a time, rotating bands, each with a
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
//	GET  /api/recordings/{id}/audio?v=rlow           low-data copy if available

const (
	jobKeep        = 10 * time.Minute // display window for transient steps
	chapterKeep    = 24 * time.Hour   // rendered chapter files are removed after this
	maxPeakRequest = 1 << 16          // pairs per peaks request
	jobBaseTimeout = 10 * time.Minute // plus twice the recording's duration
	progressEvery  = 1 * time.Second  // live progress events per job at most this often
)

type jobView struct {
	ID        int64   `json:"id"`
	Recording int64   `json:"recording"`
	Kind      string  `json:"kind"` // probe | peaks | proxy | rlow | short | chapter | publish
	Chapter   string  `json:"chapter,omitempty"`
	State     string  `json:"state"` // queued | running | done | failed
	Progress  float64 `json:"progress"`
	Error     string  `json:"error,omitempty"`
	Result    int64   `json:"result,omitempty"` // publish: takes made so far
	Media     int64   `json:"media,omitempty"`  // a photo or video job instead of a recording's
	Reason    string  `json:"reason,omitempty"` // failed: a fixed code (store.FailReasons), never a diagnostic
	ETA       int64   `json:"eta_s,omitempty"`  // seconds until done, rounded up to a bucket; absent when not grounded in measured runs
	Held      bool    `json:"held,omitempty"`   // waiting: placed where nothing can run it right now
}

type job struct {
	jobView
	ws, by            int64
	rev               int64 // publish: the source revision that was selected
	media             int64 // a photo or video job (media.go), not a recording's
	attempt, failures int64
	lastPub           time.Time
	cancel            context.CancelFunc
}

func (s *server) ffEnabled() bool { return s.ff.ffmpeg != "" && s.recDir != "" }

// start runs the worker and queues what existing recordings still miss.
func (j *jobRunner) start() {
	j.wg.Add(3)
	go j.work()
	go func() { defer j.wg.Done(); j.s.deriveMedia() }()
	go func() {
		defer j.wg.Done()
		j.s.sweepRenders() // the worker may have made chapter files too
		if !j.s.ffEnabled() {
			return
		}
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
	if errors.Is(err, store.ErrLease) || errors.Is(err, store.ErrStale) {
		return "stale"
	}
	// ffmpeg gave up on the file, or found nothing to decode in it.
	var exit *exec.ExitError
	if errors.As(err, &exit) || errors.Is(err, errNoAudio) {
		return "unreadable input"
	}
	return "processing failed"
}

var errNoAudio = errors.New("no audio decoded")

var errDiskFull = errors.New("not enough disk space")

// progress updates a running job (frac 0..1) and publishes it now and then.
func (s *server) progress(q *job, frac float64) {
	j := s.jobLane(q)
	j.mu.Lock()
	q.Progress = math.Round(min(max(frac, 0), 1)*1000) / 1000
	due := time.Since(q.lastPub) >= progressEvery
	j.mu.Unlock()
	if due {
		s.publishJob(q, false)
	}
}

// publishJob tells the members who may see the recording how the job is doing.
func (s *server) publishJob(q *job, force bool) {
	j := s.jobLane(q)
	j.mu.Lock()
	if !force && time.Since(q.lastPub) < progressEvery {
		j.mu.Unlock()
		return
	}
	q.lastPub = time.Now()
	v := q.jobView
	j.mu.Unlock()
	if q.Kind != "parts" {
		vs := []jobView{v}
		s.annotate(context.Background(), vs)
		v = vs[0]
	}
	if q.media != 0 {
		s.publishMediaJob(q.ws, q.media, v)
		return
	}
	rec, err := s.st.Recording(context.Background(), q.ws, q.Recording)
	if err != nil {
		return
	}
	path := "/api/recordings/" + strconv.FormatInt(q.Recording, 10)
	if v.Kind == "align" || v.Kind == "align-vocal" {
		v.Chapter, v.Error, v.Result = "", "", 0
		path += "/timing"
	}
	data, _ := json.Marshal(v)
	audience := s.audienceOf(context.Background(), q.ws, rec)
	if q.Kind == "parts" {
		path += "/parts"
		if v.State == "failed" {
			// Others may have a progress indicator to clear. Send a
			// refresh only, without the failure or its details.
			if rec.Visibility == "band" {
				s.hub.publishTo(q.ws, liveEvent{Type: "changed", Topic: "recordings", Path: path}, func(id int64) bool { return !partsEditor(rec, id) })
			}
			audience = func(id int64) bool { return partsEditor(rec, id) }
		}
	}
	s.hub.publishTo(q.ws, liveEvent{Type: "job", Topic: "recordings", Path: path, Data: data, aanhang: forAanhang(rec) && q.Kind != "parts"}, audience)
}

// publishChanged: the recording offers something new (a duration, peaks, a proxy, a condensed version).
func (s *server) publishChanged(ws, id int64) {
	rec, err := s.st.Recording(context.Background(), ws, id)
	if err != nil {
		return
	}
	s.hub.publishTo(ws, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/" + strconv.FormatInt(id, 10), aanhang: forAanhang(rec)}, s.audienceOf(context.Background(), ws, rec))
}

// ---------- what runs when ----------

// derive queues the derivations of a freshly completed recording.
func (s *server) derive(ws, id int64) {
	s.deriveMissing(store.Underived{ID: id, Workspace: ws})
	s.jobs.place(id)
	s.scheduleParts(id)
}

// The waveform and listening copy are queued when this server's ffmpeg or
// a fresh processing worker can make them; probe needs the local ffprobe.
func (s *server) deriveMissing(u store.Underived) {
	if !u.Probed && s.ffEnabled() && s.ff.ffprobe != "" {
		s.jobs.derive(store.JobSpec{Workspace: u.Workspace, Recording: u.ID, Kind: "probe"})
	}
	if (!u.Peaks || !u.Probed) && s.derives("peaks") {
		s.jobs.derive(store.JobSpec{Workspace: u.Workspace, Recording: u.ID, Kind: "peaks"}) // also measures the exact duration
	}
	if !u.Proxy && s.derives("proxy") {
		s.jobs.derive(store.JobSpec{Workspace: u.Workspace, Recording: u.ID, Kind: "proxy"})
	}
	if !u.RLow && s.derives("rlow") {
		s.jobs.derive(store.JobSpec{Workspace: u.Workspace, Recording: u.ID, Kind: "rlow"})
	}
}

func (s *server) derivedPath(id int64, suffix string) string {
	return filepath.Join(s.recDir, strconv.FormatInt(id, 10)+"."+suffix)
}

// A chapter ID survives edits. Only the exact edit's export may be served,
// even when a crash prevents removal of an earlier download.
func chapterFile(rev int64, chapter string) string {
	return fmt.Sprintf("rev-%d.chapter-%s.webm", rev, chapter)
}

// removeFiles removes a recording's audio and everything derived from it,
// and stops its jobs.
func (s *server) removeFiles(rec store.Recording) {
	s.cleanupRecordings(s.jobs.ctx, []int64{rec.ID})
	s.cleanRetiredParts(s.jobs.ctx, false)
}

// sweepRenders removes rendered chapter files older than a day (they are
// downloads, made again on request).
func (s *server) sweepRenders() {
	if s.recDir == "" {
		return
	}
	matches, _ := filepath.Glob(filepath.Join(s.recDir, "*.chapter-*.webm*"))
	for _, f := range matches {
		if !chapterRender.MatchString(filepath.Base(f)) {
			continue
		}
		if st, err := os.Lstat(f); err == nil && st.Mode().IsRegular() && time.Since(st.ModTime()) > chapterKeep {
			os.Remove(f)
		}
	}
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
	if q.rev != 0 && rec.Rev != q.rev {
		return store.ErrStale
	}
	tctx, cancel := context.WithTimeout(ctx, s.jobs.timeout(rec.Duration))
	defer cancel()
	ctx = tctx
	file := filepath.Join(s.recDir, localKey(rec.ID, rec.Ext, rec.LocalToken))
	if _, err := os.Stat(file); err != nil {
		p, e := s.st.Placement(ctx, rec.ID)
		if e != nil || !p.Remote {
			return errGone
		}
		file, e = s.stage(ctx, p, rec.Size)
		if e != nil {
			return e
		}
		defer os.Remove(file)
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
		peak := func(spp int) string { return s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp)) }
		for _, spp := range peakLevels {
			defer os.Remove(q.temp(peak(spp)))
			defer os.Remove(q.temp(peak(spp)) + ".part")
		}
		n, err := s.ff.peaks(ctx, file, func(spp int) string { return q.temp(peak(spp)) },
			func(samples int64) { s.progress(q, float64(samples)/est) })
		if err != nil {
			return err
		}
		if n == 0 {
			return errNoAudio
		}
		if err := s.measured(ctx, q.ws, rec.ID, roundMS(float64(n)/peakRate)); err != nil {
			return err
		}
		return s.st.SetPeakRate(ctx, rec.ID, peakRate, func() error {
			for _, spp := range peakLevels {
				if err := os.Rename(q.temp(peak(spp)), peak(spp)); err != nil {
					return err
				}
			}
			return nil
		})
	case "proxy", "rlow":
		if err := s.roomFor(need); err != nil {
			return err
		}
		var meta probeMeta
		json.Unmarshal(rec.Meta, &meta)
		out := s.derivedPath(rec.ID, q.Kind+".webm")
		defer os.Remove(q.temp(out))
		if err := s.ff.mp().ListeningCopy(ctx, file, q.temp(out), meta.Channels, q.Kind == "rlow", func(sec float64) { s.progress(q, sec/max(rec.Duration, 1)) }); err != nil {
			return err
		}
		if q.Kind == "rlow" {
			return s.st.SetLowCopy(ctx, rec, func() error { return os.Rename(q.temp(out), out) })
		}
		return s.st.SetProxy(ctx, rec.ID, "webm", func() error { return os.Rename(q.temp(out), out) })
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
	plan, err := renderPlan(rec, q.Kind, q.Chapter)
	if err != nil {
		return err
	}
	tmp := q.temp(s.derivedPath(rec.ID, "render.webm"))
	defer os.Remove(tmp)
	if err := s.ff.mp().RenderRecipe(ctx, file, tmp, plan, func(f float64) { s.progress(q, f) }); err != nil {
		return err
	}
	return s.renderInstall(ctx, q.ws, q.by, rec, q.Kind, q.Chapter, plan, tmp)
}

// renderPlan is the recipe of a short (chapter "") or one chapter's file.
// The local lane and the processing worker run the same recipe.
func renderPlan(rec store.Recording, kind, chapter string) (mediaproc.RenderRecipe, error) {
	var chs []recChapter
	var skips []recSpan
	json.Unmarshal(rec.Chapters, &chs)
	json.Unmarshal(rec.Skips, &skips)
	from, to := 0.0, rec.Duration
	if kind == "chapter" {
		i := slices.IndexFunc(chs, func(c recChapter) bool { return c.ID == chapter })
		if i < 0 {
			return mediaproc.RenderRecipe{}, errors.New("no such chapter")
		}
		from, to = chs[i].Start, min(chs[i].End, rec.Duration)
	}
	keeps := keepSpansOf(skips, from, to)
	if len(keeps) == 0 {
		return mediaproc.RenderRecipe{}, errors.New("nothing left to render")
	}
	return mediaproc.RenderRecipe{Keeps: spans(keeps), Gains: chapterGains(chs), Duration: rec.Duration, RecGain: rec.Gain, Norm: rec.Norm,
		// Boosted somewhere (the recording, or a chapter on top of it): a limiter keeps the peaks in.
		Limiter: rec.Gain > 0 || slices.ContainsFunc(chs, func(c recChapter) bool { return rec.Gain+c.Gain > 0 })}, nil
}

// renderInstall puts a rendered file in place: a chapter's download under
// the edit's revision, or the condensed version as a child recording that
// replaces older ones. tmp is linked or renamed, never left half-installed.
func (s *server) renderInstall(ctx context.Context, ws, by int64, rec store.Recording, kind, chapter string, plan mediaproc.RenderRecipe, tmp string) error {
	if kind == "chapter" {
		out := s.derivedPath(rec.ID, chapterFile(rec.Rev, chapter))
		return store.CommitJobOutput(ctx, s.st.DB, func(*sql.Tx) error { return os.Rename(tmp, out) })
	}
	st, err := os.Stat(tmp)
	if err != nil {
		return err
	}
	short := store.Recording{Ext: "webm", Mime: "audio/webm", Size: st.Size(), Duration: roundMS(plan.Length())}
	short.Cuts, _ = json.Marshal(cutsOfKeeps(recSpans(plan.Keeps), rec.Duration))
	id, err := s.st.CompleteShort(ctx, ws, rec.ID, by, short, s.linkRender(tmp, short.Ext))
	if err != nil {
		os.Remove(tmp)
		if errors.Is(err, store.ErrNotFound) {
			return errGone
		}
		return err
	}
	s.dropShorts(ctx, ws, rec.ID, id)
	return nil
}

// ---------- handlers ----------

func (s *server) recCaps(w http.ResponseWriter, r *http.Request) {
	ws := member(r).Workspace.ID
	f, err := s.st.Features(r.Context(), ws)
	if err != nil {
		serverErr(w, err)
		return
	}
	f.Live = f.Live && s.liveReady() // the plan's flag within what this server can run
	maxFile, err := s.st.MaxFile(r.Context(), ws, s.recMax)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"capabilities": f, "max_file": maxFile, "ffmpeg": s.serverRenders(), "ffprobe": s.ffEnabled() && s.ff.ffprobe != ""})
}

func (s *server) recordingPeaks(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	if rec.PeakRate == 0 && q.Get("spp") == "" {
		// No server levels (no ffmpeg, or not derived yet): an answer, not an
		// error; the waveform keeps its stored overview.
		writeJSON(w, http.StatusOK, map[string]any{"rate": 0, "levels": []any{}})
		return
	}
	if rec.PeakRate == 0 {
		writeErr(w, http.StatusNotFound, "no peaks")
		return
	}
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
	if !s.derives(q.Kind) {
		writeErr(w, http.StatusServiceUnavailable, "no ffmpeg on this server or its processing worker")
		return
	}
	m := member(r)
	s.recAudience(w, r, rec)
	v, err := s.jobs.enqueue(store.JobSpec{Workspace: m.Workspace.ID, Recording: rec.ID, Kind: q.Kind, Chapter: q.Chapter, Input: store.JobInput{By: m.ID, Rev: rec.Rev}})
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, v)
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
	f, err := os.Open(s.derivedPath(rec.ID, chapterFile(rec.Rev, ch)))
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
