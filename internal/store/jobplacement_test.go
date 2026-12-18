package store

import (
	"context"
	"database/sql"
	"errors"
	"testing"
)

// Placement per kind decides which lane may lease a derivation job.
func TestJobPlacementClaims(t *testing.T) {
	ctx := context.Background()
	s, local, _ := jobFixture(t)
	var remote []string
	local.Remote = func() []string { return remote }
	worker := LocalRunner{Store: s, Kinds: []string{"peaks", "proxy", "mprep"}, ID: "worker", Limit: 2, Worker: true}
	set := func(mode string, fallback int64) {
		t.Helper()
		var rev int64
		s.DB.QueryRow(`SELECT rev FROM job_placement WHERE kind='peaks'`).Scan(&rev)
		if _, err := s.SetJobPlacement(ctx, Actor{}, "peaks", mode, fallback, rev); err != nil {
			t.Fatal(err)
		}
	}
	none := func(r LocalRunner, why string) {
		t.Helper()
		if j, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("%s: claimed %+v %v", why, j, err)
		}
	}
	claims := func(r LocalRunner, why string) Job {
		t.Helper()
		j, err := r.Claim(ctx)
		if err != nil || j.Kind != "peaks" {
			t.Fatalf("%s: %+v %v", why, j, err)
		}
		if err := r.Yield(ctx, j, 0); err != nil {
			t.Fatal(err)
		}
		return j
	}
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "peaks"})

	set("app", 60)
	remote = []string{"peaks"}
	none(worker, "app: the worker")
	claims(local, "app: this server")

	set("worker", 60)
	remote = nil
	none(local, "worker: this server, no worker")
	claims(worker, "worker: the worker")

	set("auto", 60)
	remote = []string{"peaks"}
	none(local, "auto with a fresh worker: this server waits")
	j := claims(worker, "auto: the worker")
	if j.RunnerID != "worker" {
		t.Fatalf("runner %q", j.RunnerID)
	}
	remote = nil
	claims(local, "auto with the worker stale: this server at once")

	// The worker stays fresh but busy: this server takes over after the delay.
	remote = []string{"peaks"}
	none(local, "auto, busy worker, before the delay")
	s.DB.Exec(`UPDATE jobs SET created_at=created_at-61000 WHERE kind='peaks'`)
	claims(local, "auto, busy worker, after the delay")

	// A stale revision is refused.
	if _, err := s.SetJobPlacement(ctx, Actor{}, "peaks", "app", 60, 1); !errors.Is(err, ErrStale) {
		t.Fatalf("stale rev: %v", err)
	}
	if _, err := s.SetJobPlacement(ctx, Actor{}, "peaks", "elsewhere", 60, 99); !errors.Is(err, ErrBadPlacement) {
		t.Fatalf("bad mode: %v", err)
	}
	var logged int
	s.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action='job_placement'`).Scan(&logged)
	if logged != 3 {
		t.Fatalf("audit entries %d", logged)
	}
}

// A photo whose location could not be removed never leaves this server.
func TestWarnMediaStaysLocal(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO media(id,workspace_id,day,kind,state,size,warn,created_at,updated_at) VALUES(7,1,'2026-01-02','photo','processing',10,'meta',0,0)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(`UPDATE job_placement SET mode='worker' WHERE kind='mprep'`); err != nil {
		t.Fatal(err)
	}
	mustJob(t, s, JobSpec{Workspace: 1, Media: 7, Kind: "mprep"})
	worker := LocalRunner{Store: s, Kinds: []string{"mprep"}, ID: "worker", Limit: 1, Worker: true}
	if j, err := worker.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("offered a Warn item to the worker: %+v %v", j, err)
	}
	s.DB.Exec(`UPDATE media SET warn='' WHERE id=7`)
	if j, err := worker.Claim(ctx); err != nil || j.Media != 7 {
		t.Fatalf("clean item: %+v %v", j, err)
	}
}

// Run data and reason codes are recorded for estimates and the console.
func TestJobRunData(t *testing.T) {
	ctx := context.Background()
	s, r, _ := jobFixture(t)
	s.DB.Exec(`UPDATE recordings SET duration=42 WHERE id=1`)
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "proxy"})
	j, err := r.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.FailReason(ctx, j, "processing failed", "decode", true); err != nil {
		t.Fatal(err)
	}
	var units float64
	var reason string
	var started int64
	s.DB.QueryRow(`SELECT units,reason,started_at FROM jobs WHERE id=?`, j.ID).Scan(&units, &reason, &started)
	if units != 42 || reason != "decode" || started == 0 {
		t.Fatalf("units %v reason %q started %d", units, reason, started)
	}
	rows, _ := s.AdminJobs(ctx)
	if len(rows) != 1 || rows[0].Reason != "decode" || rows[0].Runner != "local" {
		t.Fatalf("admin %+v", rows)
	}
}
