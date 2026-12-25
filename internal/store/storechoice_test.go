package store

import (
	"database/sql"
	"errors"
	"testing"
)

// Store choices with both stores (M65): the binding check accepts the
// other open store's copies, a choice queues a check for exactly the
// originals it covers, and the machine counts as in use only while a
// choice can still send originals there.
func TestStoreChoiceAndTargets(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(q string, args ...any) { t.Helper(); _, err := s.DB.ExecContext(ctx, q, args...); check(err) }
	// Recordings 1, 2 in band 1; 3, 4 in band 2. One copy on the machine,
	// one in S3.
	exec(`INSERT INTO recording_copies(workspace_id,recording_id,object_key,target,digest,local_ok,s3_ok) VALUES(1,1,'k1','worker-a','d1',1,1),(2,3,'k3','s3x','d3',1,1)`)

	// Without the other store, a copy elsewhere is a conflict.
	if err := s.CheckTarget(ctx, "worker-a"); !errors.Is(err, ErrConflict) {
		t.Fatalf("machine without S3 beside it: %v", err)
	}
	check(s.CheckTarget(ctx, "worker-a", "s3x"))
	if s.WorkerBinding(ctx) != "worker-a" {
		t.Fatal("binding not kept")
	}
	if err := s.CheckTarget(ctx, "s3x"); !errors.Is(err, ErrConflict) {
		t.Fatalf("S3 replacing a machine in use: %v", err)
	}
	check(s.CheckTarget(ctx, "s3x", "worker-a"))
	if s.WorkerBinding(ctx) != "worker-a" {
		t.Fatal("the bucket beside the machine cleared its binding")
	}
	// A different machine beside S3 still conflicts with the old one's copies.
	if err := s.CheckTarget(ctx, "worker-b", "s3x"); !errors.Is(err, ErrConflict) {
		t.Fatalf("a second machine: %v", err)
	}

	for _, bad := range []struct {
		ws     int64
		choice string
	}{{0, ""}, {1, "nas"}, {-1, "s3"}} {
		if err := s.SetStoreChoice(ctx, CLI, bad.ws, bad.choice); !errors.Is(err, ErrConflict) {
			t.Fatalf("choice %+v accepted: %v", bad, err)
		}
	}
	jobs := func() map[int64]int {
		t.Helper()
		out := map[int64]int{}
		rows, err := s.DB.QueryContext(ctx, `SELECT recording_id FROM jobs WHERE kind='storage' AND state='queued'`)
		check(err)
		defer rows.Close()
		for rows.Next() {
			var id int64
			check(rows.Scan(&id))
			out[id]++
		}
		return out
	}
	check(s.SetStoreChoice(ctx, CLI, 2, StoreS3))
	if j := jobs(); len(j) != 1 || j[3] != 1 {
		t.Fatalf("band 2's choice queues its copy only: %v", j)
	}
	if s.StoreFor(ctx, 2) != StoreS3 || s.StoreFor(ctx, 1) != "" {
		t.Fatal("effective choices")
	}
	p, err := s.Placement(ctx, 3)
	check(err)
	if p.Store != StoreS3 || p.Target != "s3x" {
		t.Fatalf("placement: %+v", p)
	}
	check(s.SetStoreChoice(ctx, CLI, 0, StoreMachine))
	if j := jobs(); len(j) != 2 || j[1] != 1 {
		t.Fatalf("the server's choice covers band 1, not band 2's own: %v", j)
	}
	if p, _ := s.Placement(ctx, 1); p.Store != StoreMachine {
		t.Fatalf("band 1 follows the server: %+v", p)
	}
	def, bands, err := s.StoreChoices(ctx)
	check(err)
	if def != StoreMachine || len(bands) != 1 || bands[2] != StoreS3 {
		t.Fatalf("choices: %q %v", def, bands)
	}
	var logged int
	check(s.DB.QueryRowContext(ctx, `SELECT count(*) FROM admin_log WHERE action='storage_store'`).Scan(&logged))
	if logged != 2 {
		t.Fatalf("%d choices logged", logged)
	}

	// The machine is in use while a choice can send originals there.
	check(s.SetPlacement(ctx, CLI, 0, "local+s3"))
	if !s.RecordingsRemoteOn(ctx, true) || !s.RecordingsRemoteOn(ctx, false) {
		t.Fatal("the server's choice names the machine")
	}
	check(s.SetStoreChoice(ctx, CLI, 0, StoreS3))
	if s.RecordingsRemoteOn(ctx, true) {
		t.Fatal("everything goes to S3, yet the machine counts as named")
	}
	if !s.RecordingsRemoteOn(ctx, false) {
		t.Fatal("without S3 beside it the old rule holds")
	}
	check(s.SetStoreChoice(ctx, CLI, 1, StoreOverflow))
	if !s.RecordingsRemoteOn(ctx, true) {
		t.Fatal("band 1's overflow choice names the machine")
	}
	check(s.SetStoreChoice(ctx, CLI, 1, ""))
	inUse := false
	check(s.tx(ctx, func(tx *sql.Tx) error {
		var err error
		inUse, err = RecordingsInUseOn(ctx, true)(tx)
		return err
	}))
	if !inUse {
		t.Fatal("a copy still on the machine keeps it in use")
	}

	// A copy is retired for a move only while this server holds the original.
	exec(`UPDATE recording_copies SET local_ok=0 WHERE object_key='k3'`)
	if err := s.RetireCopy(ctx, 3, "k3"); !errors.Is(err, ErrStale) {
		t.Fatalf("retired without a local original: %v", err)
	}
	check(s.RetireCopy(ctx, 1, "k1"))
	var retired int64
	check(s.DB.QueryRowContext(ctx, `SELECT retired_id FROM recording_copies WHERE object_key='k1' AND recording_id IS NULL`).Scan(&retired))
	if retired != 1 {
		t.Fatal("tombstone without its recording")
	}
}
