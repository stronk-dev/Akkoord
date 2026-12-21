package server

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The musician's view of processing (DESIGN §9, "Verwerking"): per
// recording and photo or video what waits, runs or failed, roughly how long
// it takes, and a retry for those who may change the subject. Members never
// learn where a job runs, how many jobs wait or whose they are: an estimate
// is one rounded number, and only when measured runs ground it.
//
//	POST /api/recordings/{id}/jobs/{kind}/retry   uploader and helpers -> 202 job
//	POST /api/media/{id}/retry                    the uploader -> 202 {media, kind}

// etaSamples is how many finished runs of a kind an estimate needs.
const etaSamples = 5

// retryEvery limits a member's retry of one job.
const retryEvery = 10 * time.Minute

// etaBuckets are the rounded estimates members see, in seconds. Longer
// waits round up to whole hours.
var etaBuckets = []int64{60, 120, 300, 600, 900, 1800, 3600}

// bucketETA rounds a duration up to the next bucket.
func bucketETA(d time.Duration) int64 {
	s := int64(math.Ceil(d.Seconds()))
	for _, b := range etaBuckets {
		if s <= b {
			return b
		}
	}
	return (s + 3599) / 3600 * 3600
}

// jobRate is what measured runs say about one kind: the 80th percentile
// of milliseconds per second of media, and of whole runs (for subjects
// without a duration, such as photos). n counts the samples behind each.
type jobRate struct {
	perUnit, flat float64
	nUnit, nFlat  int
}

func p80(xs []float64) float64 {
	sort.Float64s(xs)
	return xs[min(len(xs)-1, int(math.Ceil(0.8*float64(len(xs))))-1)]
}

func ratesOf(samples map[string][]store.JobSample) map[string]jobRate {
	out := map[string]jobRate{}
	for k, xs := range samples {
		var unit, flat []float64
		for _, x := range xs {
			flat = append(flat, float64(x.RanMS))
			if x.Units > 0 {
				unit = append(unit, float64(x.RanMS)/x.Units)
			}
		}
		r := jobRate{nUnit: len(unit), nFlat: len(flat)}
		if len(unit) > 0 {
			r.perUnit = p80(unit)
		}
		if len(flat) > 0 {
			r.flat = p80(flat)
		}
		out[k] = r
	}
	return out
}

// duration is how long a whole run of kind over units seconds of media
// takes, if enough runs were measured.
func (r jobRate) duration(units float64) (time.Duration, bool) {
	if units > 0 && r.nUnit >= etaSamples {
		return time.Duration(units * r.perUnit * float64(time.Millisecond)), true
	}
	if units <= 0 && r.nFlat >= etaSamples {
		return time.Duration(r.flat * float64(time.Millisecond)), true
	}
	return 0, false
}

// etaJob is one waiting or running job as the estimate sees it.
type etaJob struct {
	ID       int64
	Kind     string
	Running  bool
	Held     bool // cannot start anywhere now: no estimate, and no place in the lane
	Units    float64
	Elapsed  time.Duration
	Progress float64
}

// estimates gives each job's time until done: running jobs from their
// observed progress (or measured rates early on), waiting jobs after
// everything ahead of them in the shared lane. Once one job in the lane
// is not grounded, nothing behind it is either.
func estimates(jobs []etaJob, rates map[string]jobRate) map[int64]time.Duration {
	out := map[int64]time.Duration{}
	var busy time.Duration // until the running jobs are done (they run side by side)
	grounded := true
	for _, j := range jobs {
		if !j.Running || j.Held {
			continue
		}
		var left time.Duration
		ok := false
		if j.Progress > 0.05 && j.Elapsed > 0 {
			left, ok = time.Duration((1-j.Progress)/j.Progress*float64(j.Elapsed)), true
		} else if d, rated := rates[j.Kind].duration(j.Units); rated && d > j.Elapsed {
			left, ok = d-j.Elapsed, true
		}
		if !ok {
			grounded = false
			continue
		}
		out[j.ID] = left
		busy = max(busy, left)
	}
	at := busy
	for _, j := range jobs {
		if j.Running || j.Held {
			continue
		}
		d, ok := rates[j.Kind].duration(j.Units)
		grounded = grounded && ok
		if !grounded {
			continue
		}
		at += d
		out[j.ID] = at
	}
	return out
}

// rateCache keeps the measured rates for a minute.
type rateCache struct {
	mu    sync.Mutex
	at    time.Time
	rates map[string]jobRate
}

func (s *server) jobRates(ctx context.Context) map[string]jobRate {
	c := &s.rates
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.rates != nil && time.Since(c.at) < time.Minute {
		return c.rates
	}
	samples, err := s.st.JobSamples(ctx)
	if err != nil {
		return c.rates
	}
	c.rates, c.at = ratesOf(samples), time.Now()
	return c.rates
}

// annotate adds each view's rounded estimate and whether it is held back.
// The estimate covers every band's jobs ahead, so only the rounded number
// leaves this function: never a count, an id or a name.
func (s *server) annotate(ctx context.Context, vs []jobView) {
	if len(vs) == 0 || s.jobs == nil {
		return
	}
	active, err := s.st.ActiveJobs(ctx)
	if err != nil {
		return
	}
	remote := s.remoteKinds()
	now := time.Now().UnixMilli()
	held := map[int64]bool{}
	in := make([]etaJob, 0, len(active))
	for _, a := range active {
		e := etaJob{ID: a.ID, Kind: a.Kind, Running: a.State == "leased", Units: a.Units}
		// Placed only on the processing worker while none can take it.
		e.Held = !e.Running && a.Mode == "worker" && !slices.Contains(remote, a.Kind)
		held[a.ID] = e.Held
		if e.Running {
			e.Progress = s.jobs.live(a.Job).Progress
			if a.StartedAt > 0 {
				e.Elapsed = time.Duration(now-a.StartedAt) * time.Millisecond
			}
		}
		in = append(in, e)
	}
	eta := estimates(in, s.jobRates(ctx))
	for i := range vs {
		v := &vs[i]
		v.ETA, v.Held = 0, false
		if v.State != "queued" && v.State != "running" {
			continue
		}
		v.Held = held[v.ID]
		if d, ok := eta[v.ID]; ok {
			v.ETA = bucketETA(d)
		}
	}
}

// timingSteps is called only on an authorised recording detail. The replay
// of progress after a refresh must be as narrow as the live event. In
// particular, no song, chapter, worker diagnostic or recipe is selected.
func (s *server) timingSteps(ctx context.Context, ws, rec int64) []jobView {
	rows, err := s.st.DB.QueryContext(ctx, `SELECT id,kind,state,attempt,reason FROM jobs
		WHERE workspace_id=? AND recording_id=? AND kind IN ('align','align-vocal') ORDER BY id`, ws, rec)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []jobView
	for rows.Next() {
		q := store.Job{JobSpec: store.JobSpec{Recording: rec, Workspace: ws}}
		if rows.Scan(&q.ID, &q.Kind, &q.State, &q.Attempt, &q.Reason) != nil {
			return nil
		}
		v := s.jobs.live(q)
		v.Chapter, v.Error, v.Result = "", "", 0
		out = append(out, v)
	}
	if rows.Err() != nil {
		return nil
	}
	return out
}

// retried remembers members' retries, one per job per retryEvery.
type retryLimit struct {
	mu sync.Mutex
	at map[int64]time.Time
}

func (l *retryLimit) allow(id int64) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.at == nil {
		l.at = map[int64]time.Time{}
	}
	for k, t := range l.at {
		if time.Since(t) >= retryEvery {
			delete(l.at, k)
		}
	}
	if _, ok := l.at[id]; ok {
		return false
	}
	l.at[id] = time.Now()
	return true
}

// retryRecordingJob: the uploader or a helper starts a failed derivation of
// the recording's current revision again. Someone who may not see the
// recording gets 404, a bandmate who may only listen 403.
func (s *server) retryRecordingJob(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !partsEditor(rec, m.ID) {
		writeErr(w, http.StatusForbidden, "only the uploader and helpers can retry")
		return
	}
	kind := r.PathValue("kind")
	s.retrySubject(w, r, m.Workspace.ID, rec.ID, 0, kind)
}

// retryMedia: the uploader starts a failed photo or video step again.
func (s *server) retryMedia(w http.ResponseWriter, r *http.Request) {
	it, v, ok := s.item(w, r)
	if !ok {
		return
	}
	if it.Uploader != v.id {
		writeErr(w, http.StatusForbidden, "only the uploader can retry")
		return
	}
	js, err := s.st.MediaJobs(r.Context(), []int64{it.ID})
	if err != nil {
		serverErr(w, err)
		return
	}
	kind := ""
	for _, j := range js {
		if j.State == "failed" {
			kind = j.Kind
		}
	}
	s.retrySubject(w, r, v.ws, 0, it.ID, kind)
}

func (s *server) retrySubject(w http.ResponseWriter, r *http.Request, ws, rec, media int64, kind string) {
	key := int64(-1)
	if js, err := s.subjectJob(r.Context(), rec, media, kind); err == nil {
		key = js
	}
	if key < 0 {
		writeErr(w, http.StatusConflict, "nothing to retry")
		return
	}
	if !s.retries.allow(key) {
		writeErr(w, http.StatusTooManyRequests, "retried recently")
		return
	}
	id, err := s.st.RetrySubjectJob(r.Context(), ws, rec, media, kind, s.retryKinds())
	if errors.Is(err, store.ErrStale) {
		s.retries.forget(key)
		writeErr(w, http.StatusConflict, "nothing to retry")
		return
	}
	if err != nil {
		s.retries.forget(key)
		serverErr(w, err)
		return
	}
	s.jobs.signal()
	vs := []jobView{{ID: id, Recording: rec, Media: media, Kind: kind, State: "queued"}}
	s.annotate(r.Context(), vs)
	v := vs[0]
	q := &job{jobView: v, ws: ws, media: media}
	if media != 0 {
		if it, err := s.st.MediaByID(r.Context(), ws, media); err == nil {
			s.announce(nil, it)
		}
	} else {
		s.publishJob(q, true)
	}
	writeJSON(w, http.StatusAccepted, v)
}

// subjectJob finds the failed job a retry is about, for the rate limit.
func (s *server) subjectJob(ctx context.Context, rec, media int64, kind string) (int64, error) {
	var id int64
	err := s.st.DB.QueryRowContext(ctx, `SELECT id FROM jobs WHERE recording_id IS ? AND media_id IS ? AND kind=? AND chapter='' AND state='failed'`,
		nullID(rec), nullID(media), kind).Scan(&id)
	return id, err
}

func nullID(id int64) any {
	if id == 0 {
		return nil
	}
	return id
}

func (l *retryLimit) forget(id int64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.at, id)
}

// mediaWork is the state of an item's processing for one viewer: what
// waits or runs for everyone who sees the item, a failure only for its
// uploader (who alone can retry).
func (s *server) mediaWork(ctx context.Context, v *viewer, items []mediaView) {
	if len(items) == 0 {
		return
	}
	ids := make([]int64, len(items))
	for i, it := range items {
		ids[i] = it.ID
	}
	js, err := s.st.MediaJobs(ctx, ids)
	if err != nil || len(js) == 0 {
		return
	}
	var vs []jobView
	for _, q := range js {
		vs = append(vs, s.jobs.live(q))
	}
	s.annotate(ctx, vs)
	for i := range items {
		for _, jv := range vs {
			if jv.Media != items[i].ID || jv.State == "failed" && items[i].Uploader != v.id {
				continue
			}
			jv := jv
			jv.Error = ""
			items[i].Work = &jv
		}
	}
}

// publishMediaJob tells those who see the item how its processing goes. A
// failure reaches only the uploader, the one who can retry it.
func (s *server) publishMediaJob(ws, id int64, v jobView) {
	it, err := s.st.MediaByID(context.Background(), ws, id)
	if err != nil {
		return
	}
	v.Error = ""
	data, _ := json.Marshal(v)
	allow := s.mediaAudience(context.Background(), ws, it)
	if v.State == "failed" {
		allow = func(m int64) bool { return m == it.Uploader }
	}
	s.hub.publishTo(ws, liveEvent{Type: "job", Topic: "media", Path: "/api/media/" + strconv.FormatInt(id, 10), Data: data}, allow)
}
