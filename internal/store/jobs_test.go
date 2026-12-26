package store

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

func jobFixture(t *testing.T) (*Store, LocalRunner, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "jobs.db")
	conn, err := dbtest.Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	for i := 1; i <= 2; i++ {
		ws, err := s.CreateWorkspace(context.Background(), "Band")
		if err != nil {
			t.Fatal(err)
		}
		for n := 0; n < 2; n++ {
			if _, err := s.DB.Exec(`INSERT INTO recordings(workspace_id,day,name,state,size,ext) VALUES(?,'2026-01-02','SECRET','draft',500,'wav')`, ws); err != nil {
				t.Fatal(err)
			}
		}
	}
	return s, LocalRunner{Store: s, Kinds: []string{"peaks", "proxy", "publish"}, ID: "local", Limit: 1}, path
}
func mustJob(t *testing.T, s *Store, spec JobSpec) Job {
	t.Helper()
	j, err := s.EnqueueJob(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	return j
}

func TestJobRotationAndLimit(t *testing.T) {
	ctx := context.Background()
	s, r, _ := jobFixture(t)
	for i := int64(1); i <= 4; i++ {
		spec := JobSpec{Workspace: (i + 1) / 2, Recording: i, Kind: "proxy"}
		j := mustJob(t, s, spec)
		if x := mustJob(t, s, spec); x.ID != j.ID {
			t.Fatal("not deduplicated")
		}
	}
	for _, want := range []int64{1, 3, 2, 4} {
		j, err := r.Claim(ctx)
		if err != nil || j.Recording != want {
			t.Fatalf("claim, want %d got %+v: %v", want, j, err)
		}
		if x := mustJob(t, s, j.JobSpec); x.ID != j.ID || x.State != "leased" {
			t.Fatal("a duplicate displaced the lease")
		}
		if _, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("limit: %v", err)
		}
		if err := r.Complete(ctx, j, 1); err != nil {
			t.Fatal(err)
		}
		if err := r.Complete(ctx, j, 2); !errors.Is(err, ErrLease) {
			t.Fatal("completed twice")
		}
	}
}

func TestJobRestartAndLease(t *testing.T) {
	ctx := context.Background()
	s, r, path := jobFixture(t)
	spec := JobSpec{Workspace: 1, Recording: 1, Kind: "publish", Input: JobInput{By: 1, Rev: 1}}
	mustJob(t, s, spec)
	old, err := r.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	impostor := r
	impostor.ID = "other"
	if !errors.Is(impostor.Complete(ctx, old, 4), ErrLease) {
		t.Fatal("wrong owner")
	}
	if err := r.Heartbeat(ctx, old); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec("UPDATE jobs SET lease_until=0"); err != nil {
		t.Fatal(err)
	}
	s.DB.Close()
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	s.DB = conn
	if _, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("expiry should back off: %v", err)
	}
	var at int64
	if err := s.DB.QueryRow(`SELECT not_before FROM jobs WHERE state='queued'`).Scan(&at); err != nil || at <= nowMS() {
		t.Fatal("no backoff", at, err)
	}
	if _, err := s.DB.Exec("UPDATE jobs SET not_before=0"); err != nil {
		t.Fatal(err)
	}
	j, err := r.Claim(ctx)
	if err != nil || j.Attempt != old.Attempt+1 || j.ID != old.ID || j.JobSpec != spec {
		t.Fatal("durable claim", j, err)
	}
	for _, err := range []error{
		r.Complete(ctx, old, 2), r.Fail(ctx, old, "old", true), r.Heartbeat(ctx, old),
		CommitJobOutput(WithLease(ctx, old), s.DB, func(*sql.Tx) error { t.Fatal("late file install"); return nil }),
	} {
		if !errors.Is(err, ErrLease) {
			t.Fatalf("late attempt: %v", err)
		}
	}
	if err := CommitJobOutput(WithLease(ctx, j), s.DB, func(*sql.Tx) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec("UPDATE recordings SET rev=2 WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	if !errors.Is(CommitJobOutput(WithLease(ctx, j), s.DB, func(*sql.Tx) error { t.Fatal("stale revision install"); return nil }), ErrLease) {
		t.Fatal("stale revision")
	}
	spec.Input.Rev = 2
	newer := mustJob(t, s, spec)
	if newer.State != "queued" || !errors.Is(r.Complete(ctx, j, 2), ErrLease) {
		t.Fatal("revision superseded")
	}
}

func TestJobRetryAndDelete(t *testing.T) {
	ctx := context.Background()
	s, r, _ := jobFixture(t)
	spec := JobSpec{Workspace: 1, Recording: 1, Kind: "peaks"}
	j := mustJob(t, s, spec)
	for a := 1; a <= MaxJobAttempts; a++ {
		c, err := r.Claim(ctx)
		if err != nil || c.ID != j.ID || int(c.Attempt) != a {
			t.Fatal(c, err)
		}
		if err := r.Fail(ctx, c, "bad", true); err != nil {
			t.Fatal(err)
		}
		if _, err := s.DB.Exec("UPDATE jobs SET not_before=0"); err != nil {
			t.Fatal(err)
		}
	}
	if x := mustJob(t, s, spec); x.State != "failed" {
		t.Fatal("automatic scan requeued exhausted retries", x)
	}
	if err := s.RetryJob(ctx, j.ID, Actor{}, r.Kinds); err != nil {
		t.Fatal(err)
	}
	if err := s.RetryJob(ctx, j.ID, Actor{}, r.Kinds); !errors.Is(err, ErrStale) {
		t.Fatal("retried twice", err)
	}
	c, err := r.Claim(ctx)
	if err != nil || c.Attempt != MaxJobAttempts+1 || c.Failures != 0 {
		t.Fatal(c, err)
	}
	if _, err := s.DB.Exec("DELETE FROM recordings WHERE id=1"); err != nil {
		t.Fatal(err)
	}
	if !errors.Is(r.Complete(ctx, c, 2), ErrLease) {
		t.Fatal("completed a deleted recording")
	}
	if jobs, err := s.AdminJobs(ctx); err != nil || len(jobs) > 0 {
		t.Fatal(jobs, err)
	}
}

// A band can have a recording and video with identical numeric IDs.
func TestJobMediaPriorityAndScope(t *testing.T) {
	ctx := context.Background()
	s, r, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO media(workspace_id,day,kind,size,created_at,updated_at)
 VALUES(1,'2026-01-02','video',42,1,1)`); err != nil {
		t.Fatal(err)
	}
	r.Kinds = append(r.Kinds, "mprep")
	video := mustJob(t, s, JobSpec{Workspace: 1, Media: 1, Kind: "mprep"})
	audio := mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "proxy"})
	if _, err := s.EnqueueJob(ctx, JobSpec{Workspace: 2, Recording: 1, Kind: "peaks"}); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("cross-band enqueue", err)
	}
	c, err := r.Claim(ctx)
	if err != nil || c.ID != audio.ID {
		t.Fatal("audio should run first", c, err)
	}
	if err := r.Complete(ctx, c, 0); err != nil {
		t.Fatal(err)
	}
	c, err = r.Claim(ctx)
	if err != nil || c.ID != video.ID {
		t.Fatal("media missing", c, err)
	}
	if _, err := s.DB.Exec("DELETE FROM media"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveProcessedMedia(WithLease(ctx, c), Media{ID: 1}, func(*Media) error {
		t.Fatal("installed a deleted video's outputs")
		return nil
	}); !errors.Is(err, ErrLease) {
		t.Fatal(err)
	}
}

// The Taken views split the list by state; Klaar vandaag stops at the start
// of the day, storage transfers stay out unless asked for by kind, and a
// row names only the kind of subject.
func TestAdminJobViews(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO media(workspace_id,day,kind,size,created_at,updated_at) VALUES(1,'2026-01-02','video',42,1,1)`); err != nil {
		t.Fatal(err)
	}
	day := int64(1_000_000)
	set := func(spec JobSpec, q string, args ...any) int64 {
		j := mustJob(t, s, spec)
		if _, err := s.DB.Exec(`UPDATE jobs SET `+q+` WHERE id=?`, append(args, j.ID)...); err != nil {
			t.Fatal(err)
		}
		return j.ID
	}
	running := set(JobSpec{Workspace: 1, Recording: 1, Kind: "peaks"}, `state='leased',attempt=2,failures=1,started_at=?,runner_id='m_1'`, day+5)
	queued := set(JobSpec{Workspace: 1, Recording: 1, Kind: "proxy"}, `state='queued',not_before=?`, nowMS()+60_000)
	failed := set(JobSpec{Workspace: 1, Media: 1, Kind: "mstream"}, `state='failed',attempt=3,failures=3,reason='timeout'`)
	today := set(JobSpec{Workspace: 1, Recording: 2, Kind: "peaks"}, `state='done',attempt=1,ran_ms=4000,updated_at=?`, day+10)
	set(JobSpec{Workspace: 1, Recording: 2, Kind: "proxy"}, `state='done',updated_at=?`, day-10)
	set(JobSpec{Workspace: 1, Recording: 2, Kind: "storage"}, `state='queued'`)
	if _, err := s.DB.Exec(`UPDATE workspaces SET cap_overrides='{"video":1}' WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	one := func(view, kind string) []AdminJob {
		t.Helper()
		rows, err := s.AdminJobList(ctx, JobFilter{View: view, Kind: kind, Since: day})
		if err != nil {
			t.Fatal(err)
		}
		return rows
	}
	if r := one("running", ""); len(r) != 1 || r[0].ID != running || r[0].Started != day+5 || r[0].Failures != 1 || r[0].Class != "recording" {
		t.Fatal("running", r)
	}
	if r := one("queued", ""); len(r) != 1 || r[0].ID != queued || r[0].Next == 0 {
		t.Fatal("queued without the transfer, with its next attempt", r)
	}
	if r := one("queued", "storage"); len(r) != 1 || r[0].Kind != "storage" {
		t.Fatal("transfers by kind", r)
	}
	if r := one("failed", ""); len(r) != 1 || r[0].ID != failed || r[0].Class != "video" || r[0].Reason != "timeout" {
		t.Fatal("failed", r)
	}
	if r := one("today", ""); len(r) != 1 || r[0].ID != today || r[0].RanMS != 4000 {
		t.Fatal("today", r)
	}
	c, err := s.AdminJobCounts(ctx, JobFilter{Since: day})
	if err != nil || c["running"] != 1 || c["queued"] != 1 || c["failed"] != 1 || c["today"] != 1 {
		t.Fatal(c, err)
	}
	if c, _ := s.AdminJobCounts(ctx, JobFilter{Since: day, Runners: []string{"m_1"}}); c["running"] != 1 || c["queued"]+c["failed"]+c["today"] != 0 {
		t.Fatal("by machine", c)
	}
	if all, _ := s.AdminJobs(ctx); len(all) != 6 {
		t.Fatal("no view lists everything", len(all))
	}
}

func TestVideoLanePlacement(t *testing.T) {
	ctx := t.Context()
	s, r, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO media(workspace_id,day,kind,size,created_at,updated_at)
 VALUES(1,'2026-01-02','video',42,1,1),(1,'2026-01-02','video',42,1,1);
 UPDATE placement SET mode='auto' WHERE subject IN ('job:peaks','job:mstream')`); err != nil {
		t.Fatal(err)
	}
	audio := mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "peaks"})
	video := mustJob(t, s, JobSpec{Workspace: 1, Media: 1, Kind: "mstream"})
	mustJob(t, s, JobSpec{Workspace: 1, Media: 2, Kind: "mstream"})
	r.ID, r.Worker = "machine", true
	r.Kinds = []string{"peaks"}
	if j, err := r.Claim(ctx); err != nil || j.ID != audio.ID {
		t.Fatal(j, err)
	}
	r.Kinds = []string{"mstream"}
	none := func() {
		t.Helper()
		if j, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
			t.Fatal("unexpected claim", j, err)
		}
	}
	none() // Older machines share one audio and video slot.
	r.SplitVideo = true
	if _, err := s.DB.Exec(`UPDATE media SET warn='location'`); err != nil {
		t.Fatal(err)
	}
	none() // An unsafe original never leaves the app.
	if _, err := s.DB.Exec(`UPDATE media SET warn=''`); err != nil {
		t.Fatal(err)
	}
	if j, err := r.Claim(ctx); err != nil || j.ID != video.ID {
		t.Fatal(j, err)
	}
	none() // A second video is still blocked.
}
