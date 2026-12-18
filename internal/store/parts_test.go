package store

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"
)

func TestPartsSchedulingAndYield(t *testing.T) {
	ctx := t.Context()
	s, encoder, _ := jobFixture(t)
	if _, err := s.DB.Exec(`UPDATE recordings SET kind='original' WHERE id=2;
 UPDATE recordings SET source_rev=1,state='published' WHERE id=4;
 INSERT INTO recordings(workspace_id,day,state,size,parent_id) VALUES(1,'2026-01-02','draft',1,1);
 INSERT INTO recordings(workspace_id,day,state,size) VALUES(1,'2026-01-02','uploading',1)`); err != nil {
		t.Fatal(err)
	}
	if err := s.ScheduleParts(ctx, 0, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := encoder.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("encoder claimed parts: %v", err)
	}
	r := LocalRunner{Store: s, Kinds: []string{"parts"}, ID: "bands", Limit: 1}
	claim := func(want int64) Job {
		t.Helper()
		j, err := r.Claim(ctx)
		if err != nil || j.Recording != want || j.Input.Gen != 1 {
			t.Fatalf("want %d: %+v %v", want, j, err)
		}
		return j
	}
	// Band fairness still comes first, then short sources before sessions.
	first := claim(4)
	if err := r.Yield(ctx, first, time.Hour); err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{2, 3, 1} {
		if err := r.Complete(ctx, claim(id), 0); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("claimed upload, short or delayed attempt: %v", err)
	}
	if _, err := s.DB.Exec("UPDATE jobs SET not_before=0"); err != nil {
		t.Fatal(err)
	}
	j := claim(4)
	if j.Failures != 0 || j.Attempt <= first.Attempt {
		t.Fatalf("yield %+v", j)
	}
	if err := r.Complete(ctx, first, 0); !errors.Is(err, ErrLease) {
		t.Fatalf("late completion %v", err)
	}
	if err := r.Yield(ctx, first, 0); !errors.Is(err, ErrLease) {
		t.Fatalf("late yield %v", err)
	}
	if err := r.Fail(ctx, j, "failure", false); err != nil {
		t.Fatal(err)
	}
	if err := s.ScheduleParts(ctx, 4, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("backfill reset a failed attempt")
	}
}

func TestPartsReplacementFences(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	r := LocalRunner{Store: s, Kinds: []string{"parts"}, ID: "bands", Limit: 1}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	stage := func(gen int64, key string) (context.Context, PartSet) {
		check(s.ScheduleParts(ctx, 1, gen))
		j, err := r.Claim(ctx)
		check(err)
		lease := WithLease(ctx, j)
		p, err := s.Parts(ctx, 1, 1, 0)
		check(err)
		p.Gen, p.Key, p.Policy, p.Bytes, p.Model = gen, key, p.WantedPolicy, 123, "test"
		check(s.ReserveParts(lease, &p, ""))
		return lease, p
	}
	current := func(want string) {
		t.Helper()
		p, err := s.Parts(ctx, 1, 1, 0)
		check(err)
		if p.Key != want {
			t.Fatalf("want %s, got %+v", want, p)
		}
	}
	c1, p1 := stage(1, "one")
	check(s.InstallParts(c1, p1, ""))
	c2, p2 := stage(2, "two")
	current("one")
	c3, p3 := stage(3, "three")
	if err := s.InstallParts(c2, p2, "one"); !errors.Is(err, ErrLease) {
		t.Fatal("superseded attempt committed", err)
	}
	current("one")
	_, err := s.DB.Exec("UPDATE recordings SET rev=rev+1 WHERE id=1")
	check(err)
	check(s.InstallParts(c3, p3, "one"))
	current("three")
	// A stale restore receipt must never retire a live bundle.
	_, err = s.DB.Exec("INSERT INTO part_retirements(object_key,workspace_id,target,sweep_at) VALUES('three',1,'',0)")
	check(err)
	stale, err := s.RetiredParts(ctx, "")
	check(err)
	for _, key := range stale {
		if key.Key == "three" {
			t.Fatal("current bundle scheduled for deletion")
		}
	}
	_, err = s.DB.Exec("DELETE FROM part_retirements WHERE object_key='three'")
	check(err)
	c4, p4 := stage(4, "four")
	_, err = s.DB.Exec("UPDATE recordings SET audio_rev=audio_rev+1 WHERE id=1")
	check(err)
	if err := s.InstallParts(c4, p4, "three"); !errors.Is(err, ErrLease) {
		t.Fatal("stale audio published", err)
	}
	current("")
	retired, err := s.RetiredParts(ctx, "")
	check(err)
	if len(retired) != 2 || s.BandPartBytes(ctx, 1) != 0 {
		t.Fatal("replaced generations not retired", retired)
	}
}

func TestPartsRetroactiveAndFreshPriority(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	r := LocalRunner{Store: s, ID: "stems", Limit: 1}
	// One band with both a historic track and a full session.
	if _, err := s.DB.Exec("DELETE FROM recordings WHERE id>2;UPDATE recordings SET duration=120,kind='original' WHERE id=1; UPDATE recordings SET duration=3600 WHERE id=2"); err != nil {
		t.Fatal(err)
	}
	schedule := func(id int64) {
		t.Helper()
		if err := s.ScheduleParts(ctx, id, 2); err != nil {
			t.Fatal(err)
		}
	}
	schedule(0)
	schedule(0)
	var count int
	if err := s.DB.QueryRow("SELECT count(*) FROM jobs WHERE kind='parts'").Scan(&count); err != nil || count != 2 {
		t.Fatal(count, err)
	}
	if _, err := s.DB.Exec("INSERT INTO recordings(workspace_id,day,state,size,duration) VALUES(1,'2026-01-03','draft',500,0)"); err != nil {
		t.Fatal(err)
	}
	var latest int64
	if err := s.DB.QueryRow("SELECT max(id) FROM recordings").Scan(&latest); err != nil {
		t.Fatal(err)
	}
	schedule(latest)
	schedule(0)
	j, err := r.ClaimParts(ctx, true)
	if err != nil || j.Recording != 1 {
		t.Fatal(j, err)
	}
	if err = r.Complete(ctx, j, 0); err != nil {
		t.Fatal(err)
	}
	if _, err = r.ClaimParts(ctx, true); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("short window claimed long or unknown input", err)
	}
	j, err = r.ClaimParts(ctx, false)
	if err != nil || j.Recording != latest || j.Attempt != 1 {
		t.Fatal(j, err)
	}
	if err = r.Complete(ctx, j, 0); err != nil {
		t.Fatal(err)
	}
	j, err = r.ClaimParts(ctx, false)
	if err != nil || j.Recording != 2 || j.Attempt != 1 {
		t.Fatal(j, err)
	}
}

