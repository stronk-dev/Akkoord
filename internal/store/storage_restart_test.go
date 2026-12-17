package store

import (
	"errors"
	"testing"
)

func TestStorageExpiredLeases(t *testing.T) {
	s, r, _ := jobFixture(t)
	ctx := t.Context()
	r.ID = "storage"
	r.Kinds = []string{"storage"}
	if err := s.SetPlacement(ctx, Actor{}, 1, "local+s3"); err != nil {
		t.Fatal(err)
	}
	if err := s.ScheduleStorage(ctx, 1); err != nil {
		t.Fatal(err)
	}
	var old Job
	for i := 1; i <= 5; i++ {
		j, err := r.Claim(ctx)
		if err != nil || j.Failures != 0 || j.Attempt != int64(i) {
			t.Fatalf("attempt %d: %+v %v", i, j, err)
		}
		if i > 1 && !errors.Is(r.Complete(ctx, old, 0), ErrLease) {
			t.Fatal("old lease committed")
		}
		if _, err = s.DB.Exec("UPDATE jobs SET lease_until=1 WHERE id=?", j.ID); err != nil {
			t.Fatal(err)
		}
		old = j
	}
}

func TestStorageStageFollowsSourceAndLease(t *testing.T) {
	ctx := t.Context()
	s, r, _ := jobFixture(t)
	r.ID, r.Kinds = "storage", []string{"storage"}
	if err := s.SetPlacement(ctx, CLI, 1, "local+s3"); err != nil {
		t.Fatal(err)
	}
	if err := s.ScheduleStorage(ctx, 1); err != nil {
		t.Fatal(err)
	}
	stage := func(source, target, fresh, want string) Job {
		t.Helper()
		j, err := r.Claim(ctx)
		if err != nil {
			t.Fatal(err)
		}
		p := PartSet{Workspace: 1, Recording: 1, Target: target, Key: fresh}
		if err := s.ReserveParts(WithLease(ctx, j), &p, source); err != nil || p.Key != want {
			t.Fatalf("stage %q: %q, %v", want, p.Key, err)
		}
		if err := r.Yield(ctx, j, 0); err != nil {
			t.Fatal(err)
		}
		return j
	}
	old := stage("one", "bucket", "A", "A")
	stage("one", "bucket", "B", "A")
	stage("two", "bucket", "C", "C")
	stage("two", "different", "D", "D")
	if _, err := s.DB.Exec("UPDATE part_retirements SET sweep_at=0 WHERE object_key='D'"); err != nil {
		t.Fatal(err)
	}
	stage("two", "different", "E", "E")
	p := PartSet{Workspace: 1, Recording: 1, Target: "different", Key: "F"}
	if err := s.ReserveParts(WithLease(ctx, old), &p, "two"); !errors.Is(err, ErrLease) {
		t.Fatalf("expired writer: %v", err)
	}
}

func TestStorageReportFailures(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	if err := s.SetPlacement(ctx, CLI, 0, "local+s3"); err != nil {
		t.Fatal(err)
	}
	if err := s.ScheduleStorage(ctx, 0); err != nil {
		t.Fatal(err)
	}
	for i, reason := range []string{"storage checksum", "storage access", "storage target", "storage generation"} {
		if _, err := s.DB.Exec("UPDATE jobs SET state='failed',error=? WHERE recording_id=?", reason, i+1); err != nil {
			t.Fatal(err)
		}
	}
	report, err := s.PlacementReport(ctx, "target")
	want := TransferCounts{Checksum: 1, Access: 1, Target: 1, Generation: 1}
	if err != nil || report.Transfers != want {
		t.Fatal(report.Transfers, err)
	}
}

func TestStorageRetirementWaitsForLocalReader(t *testing.T) {
	ctx := t.Context()
	s, encoder, _ := jobFixture(t)
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "proxy"})
	j, err := encoder.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.SetPlacement(ctx, CLI, 1, "s3"); err != nil {
		t.Fatal(err)
	}
	if err = s.ScheduleStorage(ctx, 1); err != nil {
		t.Fatal(err)
	}
	mover := LocalRunner{Store: s, ID: "storage", Kinds: []string{"storage"}, Limit: 1}
	m, err := mover.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	lease := WithLease(ctx, m)
	p := Placement{Key: "one", Digest: "digest", Target: "fixture", Policy: "s3", Remote: true}
	if err = s.ReserveCopy(lease, 1, 1, p); err != nil {
		t.Fatal(err)
	}
	removed := false
	retire := func() error { removed = true; return nil }
	if err = s.UpdateCopy(lease, 1, p, retire); !errors.Is(err, ErrRecordingBusy) || removed {
		t.Fatal("reader lost local file", err)
	}
	if err = encoder.Complete(ctx, j, 0); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdateCopy(lease, 1, p, retire); err != nil || !removed {
		t.Fatal("retirement blocked", err)
	}
}
