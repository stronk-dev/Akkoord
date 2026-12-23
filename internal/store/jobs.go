package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Specs contain identifiers only. Local handlers load the source on demand.
// Chapter is the stable id on the timeline, never a title or a filename.
type JobSpec struct {
	Workspace, Recording, Media int64
	Kind, Chapter               string
	Input                       JobInput
}
type JobInput struct {
	Low bool `json:"low,omitempty"` // mstream also produces a 480p playback copy
	// Alignment base tokens. Rev is reserved for jobs editing recordings.
	Song  int64  `json:"song,omitempty"`
	Sheet int64  `json:"sheet,omitempty"`
	Clock string `json:"clock,omitempty"`
	By    int64  `json:"by,omitempty"`
	Rev   int64  `json:"rev,omitempty"`
	Gen   int64  `json:"gen,omitempty"`
}
type Job struct {
	JobSpec
	ID, Attempt, Failures, Result int64
	State, RunnerID, Error        string
	Reason                        string // the last failure's code (FailReasons)
}

var ErrLease = errors.New("job lease lost")

const MaxJobAttempts = 3
const JobLease = time.Minute

// Runner owns the worker side of a queue, including its identity and
// capabilities. A remote implementation can use the same lease contract.
type Runner interface {
	Claim(context.Context) (Job, error)
	Heartbeat(context.Context, Job) error
	Complete(context.Context, Job, int64) error
	Fail(context.Context, Job, string, bool) error
	Yield(context.Context, Job, time.Duration) error
}

type LocalRunner struct {
	Store      *Store
	Kinds      []string
	ID         string
	Limit      int
	SplitVideo bool // a machine with separate slots for mstream and audio
	// Remote lists the kinds a fresh processing worker advertises right now.
	// The local lane leaves 'auto' jobs of those kinds to the worker until
	// they waited the kind's fallback delay.
	Remote func() []string
	// Worker claims for the processing worker: only kinds placed 'auto' or
	// 'worker', never a media item that stays here (MediaStaysSQL).
	Worker bool
}

const jobColumns = `id, coalesce(workspace_id,0), coalesce(recording_id,0), coalesce(media_id,0), kind, chapter, spec_json, state, runner_id, attempt, failures, result, error, reason`

func scanJob(row interface{ Scan(...any) error }) (Job, error) {
	var j Job
	var spec string
	if err := row.Scan(&j.ID, &j.Workspace, &j.Recording, &j.Media, &j.Kind, &j.Chapter, &spec, &j.State, &j.RunnerID, &j.Attempt, &j.Failures, &j.Result, &j.Error, &j.Reason); err != nil {
		return j, err
	}
	return j, json.Unmarshal([]byte(spec), &j.Input)
}

// EnqueueJob folds duplicate requests, even during execution. An explicit
// export or a newer selection may replace a finished job. Derivation scans
// must never renew an exhausted retry budget. Attempts only increase.
func (s *Store) EnqueueJob(ctx context.Context, spec JobSpec) (Job, error) {
	b, err := json.Marshal(spec.Input)
	if err != nil {
		return Job{}, err
	}
	now := nowMS()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Job{}, err
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(ctx, `INSERT INTO jobs(workspace_id,recording_id,media_id,kind,chapter,spec_json,created_at,updated_at)
 SELECT ?1,?2,?3,?4,?5,?6,?7,?8 FROM (SELECT ?1 AS workspace_id,?2 AS recording_id,?3 AS media_id,?4 AS kind) AS j
 WHERE (EXISTS(SELECT 1 FROM recordings WHERE workspace_id=?1 AND id=?2)
 OR EXISTS(SELECT 1 FROM media WHERE workspace_id IS ?1 AND id=?3 AND (?1 IS NOT NULL OR card_video))) AND `+jobPermitted("j")+`
 ON CONFLICT DO UPDATE SET state='queued',spec_json=excluded.spec_json,runner_id='',lease_until=0,not_before=0,
 result=0,error='',failures=0,created_at=excluded.created_at,updated_at=excluded.updated_at
 WHERE jobs.workspace_id IS excluded.workspace_id AND (
 (jobs.state IN ('failed','done') AND ?) OR
 (jobs.state='done' AND jobs.kind='mstream' AND json_extract(excluded.spec_json,'$.low')=1 AND json_extract(jobs.spec_json,'$.low') IS NULL) OR
 coalesce(json_extract(excluded.spec_json,'$.rev'),0)>coalesce(json_extract(jobs.spec_json,'$.rev'),0))`,
		nullable(spec.Workspace), nullable(spec.Recording), nullable(spec.Media), spec.Kind, spec.Chapter, string(b), now, now, spec.Input.By != 0)
	if err != nil {
		return Job{}, err
	}
	j, err := scanJob(tx.QueryRowContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE workspace_id IS ? AND recording_id IS ? AND media_id IS ? AND kind=? AND chapter=?`,
		nullable(spec.Workspace), nullable(spec.Recording), nullable(spec.Media), spec.Kind, spec.Chapter))
	if err != nil {
		return j, err
	}
	return j, tx.Commit()
}

// A write first takes SQLite's writer lock. Expired attempts consume the
// same retry budget as explicit failures. Each band gets a turn before the
// last served band, then audio comes before video within a band.
func (r LocalRunner) Claim(ctx context.Context) (Job, error) {
	return r.claim(ctx, false)
}

// ClaimParts excludes long and unknown inputs inside the atomic claim. A
// short-work window must never repeatedly lease and yield the same long job.
func (r LocalRunner) ClaimParts(ctx context.Context, short bool) (Job, error) {
	r.Kinds, r.Worker = []string{"parts"}, true
	return r.claim(ctx, short)
}

func (r LocalRunner) claim(ctx context.Context, short bool) (Job, error) {
	if len(r.Kinds) == 0 || r.ID == "" || r.Limit < 1 {
		return Job{}, sql.ErrNoRows
	}
	tx, err := r.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		return Job{}, err
	}
	defer tx.Rollback()
	if drained, err := updateDraining(ctx, tx, r.Store.clock()); err != nil {
		return Job{}, err
	} else if drained {
		return Job{}, sql.ErrNoRows
	}
	now := nowMS()
	// A restart during an idempotent transfer is not a damaged recording.
	// Reclaim with a new attempt number, even after several interruptions.
	if _, err = tx.ExecContext(ctx, `UPDATE jobs SET state='queued',runner_id='',lease_until=0,not_before=0,updated_at=?
        WHERE kind='storage' AND state='leased' AND lease_until<=?1`, now); err != nil {
		return Job{}, err
	}
	_, err = tx.ExecContext(ctx, `UPDATE jobs SET `+failJob+` WHERE state='leased' AND lease_until<=?1
`, now, "lease expired", true, MaxJobAttempts)
	if err != nil {
		return Job{}, err
	}
	args := []any{now, r.ID, now + JobLease.Milliseconds(), r.Limit}
	for _, kind := range r.Kinds {
		args = append(args, kind)
	}
	remote := "[]"
	if r.Remote != nil {
		if b, err := json.Marshal(r.Remote()); err == nil && string(b) != "null" {
			remote = string(b)
		}
	}
	args = append(args, remote)
	// Placement only concerns kinds with a placement row. Storage
	// transfers run on their own lane.
	// Partijen always run on their own lane (machines or the test stand-in).
	placement := ` AND (q.kind='parts' OR NOT EXISTS(SELECT 1 FROM placement p WHERE p.subject='job:'||q.kind AND p.mode!='app')
 OR EXISTS(SELECT 1 FROM media m WHERE m.id=q.media_id AND (` + MediaStaysSQL + `))
 OR EXISTS(SELECT 1 FROM placement p WHERE p.subject='job:'||q.kind AND p.mode='auto' AND (q.kind NOT IN (SELECT value FROM json_each(?` + strconv.Itoa(len(args)) + `))
  OR q.created_at<=?1-p.fallback_s*1000)))`
	if r.Worker {
		placement = ` AND EXISTS(SELECT 1 FROM placement p WHERE p.subject='job:'||q.kind AND p.mode IN ('auto','worker'))
 AND NOT EXISTS(SELECT 1 FROM media m WHERE m.id=q.media_id AND (` + MediaStaysSQL + `))`
	}
	duration := ""
	if short {
		duration = " AND EXISTS (SELECT 1 FROM recordings r WHERE r.id=q.recording_id AND r.duration>0 AND r.duration<=600)"
	}
	kinds := strings.TrimSuffix(strings.Repeat("?,", len(r.Kinds)), ",")
	duration += placement
	lane := ""
	if r.Worker && r.SplitVideo {
		lane = " AND (kind='mstream')=(q.kind='mstream')"
	}
	j, err := scanJob(tx.QueryRowContext(ctx, `UPDATE jobs SET state='leased',runner_id=?2,lease_until=?3,
 updated_at=?1,attempt=attempt+1,error='',served=(SELECT coalesce(max(served),0)+1 FROM jobs),started_at=?1,
 units=coalesce((SELECT duration FROM recordings WHERE id=jobs.recording_id),(SELECT duration FROM media WHERE id=jobs.media_id),0)
 WHERE id=(
 SELECT q.id FROM jobs q WHERE q.state='queued' AND q.not_before<=?1
 AND (q.kind!='align-vocal' OR NOT EXISTS(SELECT 1 FROM jobs mix WHERE mix.recording_id=q.recording_id
  AND mix.kind='align' AND mix.chapter=q.chapter AND mix.state IN ('queued','leased')))
 AND `+jobPermitted("q")+` AND `+partsRoom("q")+` AND `+notFenced("q")+`
 AND (SELECT count(*) FROM jobs WHERE state='leased' AND runner_id=?2 AND lease_until>?1`+lane+`)<?4
 AND q.kind IN (`+kinds+`)`+duration+`
 ORDER BY (SELECT max(h.served) FROM jobs h WHERE h.workspace_id IS q.workspace_id),
 q.priority DESC, q.media_id IS NOT NULL, q.created_at,q.id LIMIT 1) RETURNING `+jobColumns, args...))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return j, err
	}
	if e := tx.Commit(); e != nil {
		return Job{}, e
	}
	return j, err
}

// MediaStaysSQL holds for a media item m whose work never leaves this
// server: its location could not be removed (warn), or it is a HEIC
// original whose location removal (mclean) has not run yet. This server
// does such an item's jobs whatever their placement; a machine never
// claims them (DESIGN §9, "Location first, then anywhere").
const MediaStaysSQL = `m.warn!='' OR m.ext='heic' AND NOT EXISTS(SELECT 1 FROM jobs c WHERE c.media_id=m.id AND c.kind='mclean' AND c.state='done')`

const failJob = `updated_at=?1,error=?2,lease_until=0,failures=failures+1,
 state=CASE WHEN ?3 AND failures+1<?4 THEN 'queued' ELSE 'failed' END,
 not_before=?1+1000*(1<<failures)`

func (r LocalRunner) finish(ctx context.Context, j Job, set string, args ...any) error {
	args = append([]any{nowMS()}, args...)
	args = append(args, j.ID, j.Attempt, r.ID)
	res, err := r.Store.DB.ExecContext(ctx, `UPDATE jobs SET `+set+` WHERE id=? AND attempt=? AND runner_id=? AND state='leased' AND lease_until>?1`, args...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrLease
	}
	return nil
}
func (r LocalRunner) Heartbeat(ctx context.Context, j Job) error {
	return r.finish(ctx, j, `updated_at=?1,lease_until=?1+?2`, JobLease.Milliseconds())
}
func (r LocalRunner) Complete(ctx context.Context, j Job, result int64) error {
	return r.finish(ctx, j, `updated_at=?1,result=?2,state='done',lease_until=0,reason='',ran_ms=max(0,?1-started_at)`, result)
}
func (r LocalRunner) Fail(ctx context.Context, j Job, msg string, retry bool) error {
	return r.FailReason(ctx, j, msg, ReasonOf(msg), retry)
}

// Failure reasons are a fixed set. Members and the admin console see these
// codes, never ffmpeg's diagnostics.
var FailReasons = []string{"decode", "encode", "input", "gpu", "disk", "timeout", "cancelled", "other"}

// ReasonOf maps a local job error text (jobError) to a reason code.
func ReasonOf(msg string) string {
	switch msg {
	case "timeout", "cancelled":
		return msg
	case "disk full":
		return "disk"
	case "unreadable input":
		return "decode"
	}
	return "other"
}

// FailReason records a failure with its reason code. Retries follow retry
// and the shared budget, as Fail.
func (r LocalRunner) FailReason(ctx context.Context, j Job, msg, reason string, retry bool) error {
	if !slices.Contains(FailReasons, reason) {
		reason = "other"
	}
	return r.finish(ctx, j, failJob+`,reason=?5`, msg, retry, MaxJobAttempts, reason)
}

// Yield releases a lease without charging a failure. The next claim still
// has a new attempt number, fencing a late completion by this worker.
func (r LocalRunner) Yield(ctx context.Context, j Job, delay time.Duration) error {
	return r.finish(ctx, j, `updated_at=?1,state='queued',runner_id='',lease_until=0,not_before=?1+?2,error=''`, max(0, delay.Milliseconds()))
}

type leaseKey struct{}

func WithLease(ctx context.Context, j Job) context.Context {
	return context.WithValue(ctx, leaseKey{}, j)
}

// checkLease runs inside the transaction that installs an output. A lease
// superseded during encoding cannot publish files, rows or stale revisions.
// Browser uploads share some of these writes and have no worker context.
func checkLease(ctx context.Context, tx *sql.Tx) error {
	j, ok := ctx.Value(leaseKey{}).(Job)
	if !ok {
		return nil
	}
	res, err := tx.ExecContext(ctx, `UPDATE jobs SET updated_at=? WHERE id=? AND attempt=? AND runner_id=? AND state='leased'
 AND lease_until>?1 AND (?=0 OR EXISTS(SELECT 1 FROM recordings r WHERE r.id=jobs.recording_id AND r.rev=?5))`,
		nowMS(), j.ID, j.Attempt, j.RunnerID, j.Input.Rev)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrLease
	}
	return nil
}

func CommitJobOutput(ctx context.Context, db *sql.DB, apply func(*sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := checkLease(ctx, tx); err != nil {
		return err
	}
	if err := apply(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) RecordingJobs(ctx context.Context, id, after int64) ([]Job, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE recording_id=? AND kind NOT IN ('storage','parts','align','align-vocal') AND (kind IN ('peaks','proxy') OR updated_at>=? OR state IN ('queued','leased')) ORDER BY id`, id, after)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var js []Job
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		js = append(js, j)
	}
	return js, rows.Err()
}

// AdminJob deliberately omits the subject, its title, paths, editor and
// even its error (ffmpeg diagnostics can identify a private recording).
// Class names only the kind of subject: recording, photo or video.
type AdminJob struct {
	ID       int64  `json:"id"`
	Band     string `json:"band"`
	Kind     string `json:"kind"`
	Class    string `json:"class"`
	State    string `json:"state"`
	Since    int64  `json:"since"`
	Updated  int64  `json:"updated"`
	Started  int64  `json:"started,omitempty"`
	Next     int64  `json:"next,omitempty"` // a queued retry waits until then
	Attempt  int64  `json:"attempt"`
	Failures int64  `json:"failures,omitempty"`
	Retry    bool   `json:"retry"`
	Runner   string `json:"runner,omitempty"` // the machine that ran the last attempt: local | worker | stems | storage | fake-parts
	RanMS    int64  `json:"ran_ms,omitempty"`
	Reason   string `json:"reason,omitempty"`
	Cancel   bool   `json:"cancel,omitempty"` // waiting or running, and not a storage transfer
}

func (s *Store) AdminJobs(ctx context.Context) ([]AdminJob, error) {
	return s.AdminJobsByKind(ctx, "")
}

func (s *Store) AdminJobsByKind(ctx context.Context, kind string) ([]AdminJob, error) {
	return s.AdminJobList(ctx, JobFilter{Kind: kind})
}

// JobFilter narrows the admin job list: one kind, one machine (the runner
// of the last attempt; jobs no machine took yet have none), only failures.
// View picks one of the Taken views: running, queued, failed or today
// (done since Since, a Unix time in ms). A view without a kind leaves the
// storage transfers out: they are the progress of the recordings copy.
type JobFilter struct {
	Kind    string
	Runners []string
	Failed  bool
	View    string
	Since   int64
}

// JobViews are the Taken views in the order the page shows them.
var JobViews = []string{"running", "queued", "failed", "today"}

const adminJobsFrom = ` FROM jobs j JOIN workspaces w ON w.id=j.workspace_id
 WHERE (?1='' OR j.kind=?1) AND (?2='[]' OR j.runner_id IN (SELECT value FROM json_each(?2)))
 AND (j.state IN ('leased','done') OR ` + "%s" + `)`

func (f JobFilter) args() (string, []any) {
	runners, _ := json.Marshal(f.Runners)
	if f.Runners == nil {
		runners = []byte("[]")
	}
	return fmt.Sprintf(adminJobsFrom, jobPermitted("j")), []any{f.Kind, string(runners)}
}

// viewSQL is the condition of one view; ?3 is the start of today.
func viewSQL(view string) string {
	switch view {
	case "running":
		return `j.state='leased'`
	case "queued":
		return `j.state='queued'`
	case "failed":
		return `j.state='failed'`
	case "today":
		return `j.state='done' AND j.updated_at>=?3`
	}
	return `1`
}

// AdminJobList filters before the shared limit so a busy queue cannot hide
// another role.
func (s *Store) AdminJobList(ctx context.Context, f JobFilter) ([]AdminJob, error) {
	from, args := f.args()
	cond := viewSQL(f.View)
	if f.Failed {
		cond = viewSQL("failed")
	}
	if f.View != "" && f.Kind == "" {
		cond += ` AND j.kind!='storage'`
	}
	order := `CASE j.state WHEN 'failed' THEN 0 WHEN 'leased' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END,j.updated_at DESC,j.id DESC`
	if f.View == "queued" {
		order = `j.priority DESC,j.created_at,j.id` // the order they will run in
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT j.id,w.name,j.kind,
 CASE WHEN j.media_id IS NOT NULL THEN coalesce((SELECT CASE WHEN md.kind='video' THEN 'video' ELSE 'photo' END FROM media md WHERE md.id=j.media_id),'photo') ELSE 'recording' END,
 j.state,j.created_at,j.updated_at,j.started_at,CASE WHEN j.state='queued' AND j.not_before>?4 THEN j.not_before ELSE 0 END,j.attempt,j.failures,j.runner_id,j.ran_ms,j.reason,
 j.state='failed' AND (coalesce(json_extract(j.spec_json,'$.rev'),0)=0 OR
 EXISTS(SELECT 1 FROM recordings WHERE id=j.recording_id AND rev=json_extract(j.spec_json,'$.rev'))),
 j.state IN ('queued','leased') AND j.kind!='storage'`+from+` AND `+cond+`
 ORDER BY `+order+` LIMIT 50`, append(args, f.Since, nowMS())...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	js := []AdminJob{}
	for rows.Next() {
		var j AdminJob
		if err := rows.Scan(&j.ID, &j.Band, &j.Kind, &j.Class, &j.State, &j.Since, &j.Updated, &j.Started, &j.Next, &j.Attempt, &j.Failures, &j.Runner, &j.RanMS, &j.Reason, &j.Retry, &j.Cancel); err != nil {
			return nil, err
		}
		if j.State != "leased" && j.State != "done" && j.State != "failed" {
			j.Started = 0
		}
		js = append(js, j)
	}
	return js, rows.Err()
}

// AdminJobCounts counts each view under the same filter (kind, machine,
// start of today) as AdminJobList, without its limit.
func (s *Store) AdminJobCounts(ctx context.Context, f JobFilter) (map[string]int, error) {
	from, args := f.args()
	noCopy := `1`
	if f.Kind == "" {
		noCopy = `j.kind!='storage'`
	}
	var c [4]int
	err := s.DB.QueryRowContext(ctx, `SELECT
 coalesce(sum(`+viewSQL("running")+`),0),coalesce(sum(`+viewSQL("queued")+`),0),
 coalesce(sum(`+viewSQL("failed")+`),0),coalesce(sum(`+viewSQL("today")+`),0)`+from+` AND `+noCopy, append(args, f.Since)...).Scan(&c[0], &c[1], &c[2], &c[3])
	if err != nil {
		return nil, err
	}
	out := map[string]int{}
	for i, v := range JobViews {
		out[v] = c[i]
	}
	return out, nil
}

// CancelJob stops one waiting or running job for the admin: it fails with
// reason "cancelled" (no retry is charged or scheduled) and an audit
// entry. A running attempt loses its lease at once, so a late completion
// installs nothing. Storage transfers keep their own lane and cannot be
// cancelled here. ErrStale when the job is not waiting or running.
func (s *Store) CancelJob(ctx context.Context, id int64, a Actor) (Job, error) {
	var j Job
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var err error
		j, err = scanJob(tx.QueryRowContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE id=? AND state IN ('queued','leased') AND kind!='storage'`, id))
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE jobs SET state='failed',error='cancelled',reason='cancelled',lease_until=0,not_before=0,updated_at=? WHERE id=?`, nowMS(), id); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "job_cancel", strconv.FormatInt(id, 10), j.Kind)
	})
	return j, err
}

func (s *Store) RetryJob(ctx context.Context, id int64, a Actor, kinds []string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var kind string
		err := tx.QueryRowContext(ctx, `UPDATE jobs AS j SET state='queued',failures=0,error='',reason='',runner_id='',not_before=0,updated_at=?
 WHERE id=? AND state='failed' AND `+jobPermitted("j")+` AND (coalesce(json_extract(spec_json,'$.rev'),0)=0 OR
 EXISTS(SELECT 1 FROM recordings WHERE id=j.recording_id AND rev=json_extract(j.spec_json,'$.rev')))
 RETURNING kind`, nowMS(), id).Scan(&kind)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		if !slices.Contains(kinds, kind) {
			return ErrStale
		}
		return s.logTx(ctx, tx, a, "job_retry", strconv.FormatInt(id, 10), kind)
	})
}

// ActiveJob is a queued or running derivation with what an estimate needs.
// Units are seconds of media: measured at the claim, else the subject's
// current duration.
type ActiveJob struct {
	Job
	Units     float64
	StartedAt int64
	Mode      string // placement mode, "" for a kind without a row
}

// ActiveJobs lists the derivations that wait or run on any lane, running
// first, then in arrival order. Partijen and storage transfers have their
// own lanes and are left out.
func (s *Store) ActiveJobs(ctx context.Context) ([]ActiveJob, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+jobColumns+`,
 CASE WHEN state='leased' AND units>0 THEN units ELSE coalesce((SELECT duration FROM recordings WHERE id=jobs.recording_id),(SELECT duration FROM media WHERE id=jobs.media_id),0) END,
 started_at, coalesce((SELECT mode FROM placement p WHERE p.subject='job:'||jobs.kind),'')
 FROM jobs WHERE state IN ('queued','leased') AND kind NOT IN ('parts','storage')
 ORDER BY state='leased' DESC, created_at, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ActiveJob
	for rows.Next() {
		var a ActiveJob
		var spec string
		if err := rows.Scan(&a.ID, &a.Workspace, &a.Recording, &a.Media, &a.Kind, &a.Chapter, &spec, &a.State, &a.RunnerID, &a.Attempt, &a.Failures, &a.Result, &a.Error, &a.Reason,
			&a.Units, &a.StartedAt, &a.Mode); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(spec), &a.Input)
		out = append(out, a)
	}
	return out, rows.Err()
}

// JobSample is one finished run: how long it took and how many seconds of
// media it covered.
type JobSample struct {
	RanMS int64
	Units float64
}

// JobSamples returns the last 50 successful runs of each derivation kind.
func (s *Store) JobSamples(ctx context.Context) (map[string][]JobSample, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT kind,ran_ms,units FROM (SELECT kind,ran_ms,units,
 row_number() OVER (PARTITION BY kind ORDER BY updated_at DESC,id DESC) AS n
 FROM jobs WHERE state='done' AND ran_ms>0 AND kind NOT IN ('parts','storage')) WHERE n<=50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]JobSample{}
	for rows.Next() {
		var k string
		var x JobSample
		if err := rows.Scan(&k, &x.RanMS, &x.Units); err != nil {
			return nil, err
		}
		out[k] = append(out[k], x)
	}
	return out, rows.Err()
}

// MediaJobs lists the derivations of media items that wait, run or
// failed, for the album's per-item state.
func (s *Store) MediaJobs(ctx context.Context, ids []int64) ([]Job, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	b, _ := json.Marshal(ids)
	rows, err := s.DB.QueryContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE media_id IN (SELECT value FROM json_each(?))
 AND kind IN ('mclean','mprep','mstream') AND state IN ('queued','leased','failed') ORDER BY id`, string(b))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var js []Job
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		js = append(js, j)
	}
	return js, rows.Err()
}

// MemberRetryKinds are the automatic derivations a recording's uploader and
// helpers may start again. Exports and publishing have their own buttons.
var MemberRetryKinds = []string{"probe", "peaks", "proxy", "rlow", "short", "mprep", "mstream"}

// RetrySubjectJob queues one failed derivation of a recording or a media
// item again, for the subject's current revision only. ErrStale when there
// is no such failed job (already queued, finished, or made for an older
// revision). A media item loses its failure mark so it can be processed.
func (s *Store) RetrySubjectJob(ctx context.Context, ws, rec, media int64, kind string, kinds []string) (int64, error) {
	if !slices.Contains(MemberRetryKinds, kind) || !slices.Contains(kinds, kind) {
		return 0, ErrStale
	}
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `UPDATE jobs AS j SET state='queued',failures=0,error='',reason='',runner_id='',lease_until=0,not_before=0,updated_at=?
 WHERE workspace_id=? AND recording_id IS ? AND media_id IS ? AND kind=? AND chapter='' AND state='failed' AND `+jobPermitted("j")+`
 AND (coalesce(json_extract(spec_json,'$.rev'),0)=0 OR EXISTS(SELECT 1 FROM recordings WHERE id=j.recording_id AND rev=json_extract(j.spec_json,'$.rev')))
 RETURNING id`, nowMS(), ws, nullable(rec), nullable(media), kind).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		if media != 0 {
			_, err = tx.ExecContext(ctx, `UPDATE media SET error='',state=CASE WHEN state='failed' THEN 'processing' ELSE state END WHERE id=? AND workspace_id=?`, media, ws)
		}
		return err
	})
	return id, err
}
