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
