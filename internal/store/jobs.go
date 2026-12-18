package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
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
	Store *Store
	Kinds []string
	ID    string
	Limit int
}

const jobColumns = `id, workspace_id, coalesce(recording_id,0), coalesce(media_id,0), kind, chapter, spec_json, state, runner_id, attempt, failures, result, error`

func scanJob(row interface{ Scan(...any) error }) (Job, error) {
	var j Job
	var spec string
	if err := row.Scan(&j.ID, &j.Workspace, &j.Recording, &j.Media, &j.Kind, &j.Chapter, &spec, &j.State, &j.RunnerID, &j.Attempt, &j.Failures, &j.Result, &j.Error); err != nil {
		return j, err
	}
	return j, json.Unmarshal([]byte(spec), &j.Input)
}

// EnqueueJob folds duplicate requests, even during execution. An explicit
// export or a newer selection may replace a finished job. Derivation scans
// must never renew an exhausted retry budget. Attempts only increase.
func (s *Store) EnqueueJob(ctx context.Context, spec JobSpec) (Job, error) {
	if spec.Kind == "parts" && !s.PartsAllowed(spec.Workspace) {
		return Job{}, sql.ErrNoRows
	}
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
 OR EXISTS(SELECT 1 FROM media WHERE workspace_id=?1 AND id=?3)) AND `+jobPermitted("j")+`
 ON CONFLICT DO UPDATE SET state='queued',spec_json=excluded.spec_json,runner_id='',lease_until=0,not_before=0,
 result=0,error='',failures=0,created_at=excluded.created_at,updated_at=excluded.updated_at
 WHERE jobs.workspace_id=excluded.workspace_id AND (
 (jobs.state IN ('failed','done') AND ?) OR
 coalesce(json_extract(excluded.spec_json,'$.rev'),0)>coalesce(json_extract(jobs.spec_json,'$.rev'),0))`,
		spec.Workspace, nullable(spec.Recording), nullable(spec.Media), spec.Kind, spec.Chapter, string(b), now, now, spec.Input.By != 0)
	if err != nil {
		return Job{}, err
	}
	j, err := scanJob(tx.QueryRowContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE workspace_id=? AND recording_id IS ? AND media_id IS ? AND kind=? AND chapter=?`,
		spec.Workspace, nullable(spec.Recording), nullable(spec.Media), spec.Kind, spec.Chapter))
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
	r.Kinds = []string{"parts"}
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
	now := nowMS()
	// Leave other bands' old parts attempts intact, even when the ordinary
	// encoder sweeps expired leases. They can resume if scope changes.
	scope := r.Store.PartsWorkspace
	// A restart during an idempotent transfer is not a damaged recording.
	// Reclaim with a new attempt number, even after several interruptions.
	if _, err = tx.ExecContext(ctx, `UPDATE jobs SET state='queued',runner_id='',lease_until=0,not_before=0,updated_at=?
        WHERE kind='storage' AND state='leased' AND lease_until<=?1`, now); err != nil {
		return Job{}, err
	}
	_, err = tx.ExecContext(ctx, `UPDATE jobs SET `+failJob+` WHERE state='leased' AND lease_until<=?1
 AND (?5=0 OR kind!='parts' OR workspace_id=?5)`, now, "lease expired", true, MaxJobAttempts, scope)
	if err != nil {
		return Job{}, err
	}
	args := []any{now, r.ID, now + JobLease.Milliseconds(), r.Limit, scope}
	for _, kind := range r.Kinds {
		args = append(args, kind)
	}
	duration := ""
	if short {
		duration = " AND EXISTS (SELECT 1 FROM recordings r WHERE r.id=q.recording_id AND r.duration>0 AND r.duration<=600)"
	}
	kinds := strings.TrimSuffix(strings.Repeat("?,", len(r.Kinds)), ",")
	j, err := scanJob(tx.QueryRowContext(ctx, `UPDATE jobs SET state='leased',runner_id=?2,lease_until=?3,
 updated_at=?1,attempt=attempt+1,error='',served=(SELECT coalesce(max(served),0)+1 FROM jobs)
 WHERE id=(
 SELECT q.id FROM jobs q WHERE q.state='queued' AND q.not_before<=?1
 AND (q.kind!='align-vocal' OR NOT EXISTS(SELECT 1 FROM jobs mix WHERE mix.recording_id=q.recording_id
  AND mix.kind='align' AND mix.chapter=q.chapter AND mix.state IN ('queued','leased')))
 AND (q.kind!='parts' OR ?5=0 OR q.workspace_id=?5) AND `+jobPermitted("q")+` AND `+partsRoom("q")+`
 AND (SELECT count(*) FROM jobs WHERE state='leased' AND runner_id=?2 AND lease_until>?1)<?4
 AND q.kind IN (`+kinds+`)`+duration+`
 ORDER BY (SELECT max(h.served) FROM jobs h WHERE h.workspace_id=q.workspace_id),
 q.priority DESC, q.media_id IS NOT NULL, q.created_at,q.id LIMIT 1) RETURNING `+jobColumns, args...))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return j, err
	}
	if e := tx.Commit(); e != nil {
		return Job{}, e
	}
	return j, err
}

const failJob = `updated_at=?1,error=?2,lease_until=0,failures=failures+1,
 state=CASE WHEN ?3 AND failures+1<?4 THEN 'queued' ELSE 'failed' END,
 not_before=?1+1000*(1<<failures)`

func (r LocalRunner) finish(ctx context.Context, j Job, set string, args ...any) error {
	args = append([]any{nowMS()}, args...)
	args = append(args, j.ID, j.Attempt, r.ID, r.Store.PartsWorkspace, r.Store.PartsWorkspace)
	res, err := r.Store.DB.ExecContext(ctx, `UPDATE jobs SET `+set+` WHERE id=? AND attempt=? AND runner_id=? AND state='leased' AND lease_until>?1 AND (?=0 OR kind!='parts' OR workspace_id=?)`, args...)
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
	return r.finish(ctx, j, `updated_at=?1,result=?2,state='done',lease_until=0`, result)
}
func (r LocalRunner) Fail(ctx context.Context, j Job, msg string, retry bool) error {
	return r.finish(ctx, j, failJob, msg, retry, MaxJobAttempts)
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
	rows, err := s.DB.QueryContext(ctx, `SELECT `+jobColumns+` FROM jobs WHERE recording_id=? AND kind NOT IN ('storage','parts','align','align-vocal') AND (updated_at>=? OR state IN ('queued','leased')) ORDER BY id`, id, after)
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
type AdminJob struct {
	ID      int64  `json:"id"`
	Band    string `json:"band"`
	Kind    string `json:"kind"`
	State   string `json:"state"`
	Since   int64  `json:"since"`
	Attempt int64  `json:"attempt"`
	Retry   bool   `json:"retry"`
}

func (s *Store) AdminJobs(ctx context.Context) ([]AdminJob, error) {
	return s.AdminJobsByKind(ctx, "")
}

// Filter before the shared limit so a busy queue cannot hide another role.
func (s *Store) AdminJobsByKind(ctx context.Context, kind string) ([]AdminJob, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT j.id,w.name,j.kind,j.state,j.created_at,j.attempt,
 j.state='failed' AND (coalesce(json_extract(j.spec_json,'$.rev'),0)=0 OR
 EXISTS(SELECT 1 FROM recordings WHERE id=j.recording_id AND rev=json_extract(j.spec_json,'$.rev')))
 FROM jobs j JOIN workspaces w ON w.id=j.workspace_id
 WHERE (?2='' OR j.kind=?2) AND (j.kind!='parts' OR ?1=0 OR j.workspace_id=?1) AND (j.state IN ('leased','done') OR `+jobPermitted("j")+`)
 ORDER BY CASE j.state WHEN 'failed' THEN 0 WHEN 'leased' THEN 1 WHEN 'queued' THEN 2 ELSE 3 END,j.updated_at DESC,j.id DESC LIMIT 50`, s.PartsWorkspace, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	js := []AdminJob{}
	for rows.Next() {
		var j AdminJob
		if err := rows.Scan(&j.ID, &j.Band, &j.Kind, &j.State, &j.Since, &j.Attempt, &j.Retry); err != nil {
			return nil, err
		}
		js = append(js, j)
	}
	return js, rows.Err()
}

func (s *Store) RetryJob(ctx context.Context, id int64, a Actor, kinds []string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var kind string
		err := tx.QueryRowContext(ctx, `UPDATE jobs AS j SET state='queued',failures=0,error='',runner_id='',not_before=0,updated_at=?
 WHERE id=? AND state='failed' AND (kind!='parts' OR ?3=0 OR workspace_id=?3) AND `+jobPermitted("j")+` AND (coalesce(json_extract(spec_json,'$.rev'),0)=0 OR
 EXISTS(SELECT 1 FROM recordings WHERE id=j.recording_id AND rev=json_extract(j.spec_json,'$.rev')))
 RETURNING kind`, nowMS(), id, s.PartsWorkspace).Scan(&kind)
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
