package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// ROB-10: DeleteAccount makes the account gone in one short transaction and
// purges the person's own rows in small batches afterwards. Interrupted
// after the short transaction, the purge marker stays and
// ResumeAccountPurges finishes the job; a second run is harmless.
func TestDeleteAccountPurgesInBatchesAndResumes(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "purge.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "Band")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := conn.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	count := func(q string, args ...any) (n int) {
		t.Helper()
		if err := conn.QueryRow(q, args...).Scan(&n); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
		return
	}
	person := func(id int64, name string) {
		exec(`INSERT INTO accounts(id, created_at) VALUES (?, 0)`, id)
		exec(`INSERT INTO members(workspace_id, display_name, tier, account_id) VALUES (?,?,'lid',?)`, ws, name, id)
		exec(`INSERT INTO sessions(token_hash, account_id) VALUES (?, ?)`, []byte(name), id)
		for i := range 23 {
			exec(`INSERT INTO tunebook(account_id, title, artist, song_key, created_at) VALUES (?,?,?,?,0)`, id, "Lied", "Iemand", name+string(rune('a'+i)), 0)
		}
	}
	person(1, "Noor")
	person(2, "Bram") // a bandmate: the band stays writable, nothing of Bram goes
	old := purgeBatch
	purgeBatch = 5 // many small transactions over 23 rows
	t.Cleanup(func() { purgeBatch = old })

	// The purge is interrupted: the short transaction committed, the cleanup did not finish.
	exec(`CREATE TRIGGER rob10_cut BEFORE DELETE ON tunebook WHEN OLD.song_key = 'Noorm' BEGIN SELECT RAISE(ABORT, 'interrupted'); END`)
	if d, err := s.DeleteAccount(ctx, 1, "Noor", DeleteOpts{OrphanOK: true}); err != nil || d.Pending == nil {
		t.Fatalf("an interrupted purge: the account is gone (err %v) and the purge pending (%v)", err, d.Pending)
	}
	if n := count(`SELECT count(*) FROM accounts WHERE id = 1 AND deleted_at IS NOT NULL`); n != 1 {
		t.Fatal("the short transaction did not make the account gone")
	}
	if n := count(`SELECT count(*) FROM sessions WHERE account_id = 1`); n != 0 {
		t.Fatalf("sessions survive the short transaction: %d", n)
	}
	if n := count(`SELECT count(*) FROM members WHERE account_id = 1 AND removed_at IS NULL`); n != 0 {
		t.Fatal("a current membership survives the short transaction")
	}
	if n := count(`SELECT count(*) FROM server_settings WHERE key = 'account_purge:1'`); n != 1 {
		t.Fatal("no purge marker after an interrupted purge")
	}
	left := count(`SELECT count(*) FROM tunebook WHERE account_id = 1`)
	if left == 0 || left == 23 {
		t.Fatalf("the batches did not run up to the cut: %d rows left", left)
	}

	// The next maintenance round finishes it; again is a no-op.
	exec(`DROP TRIGGER rob10_cut`)
	for range 2 {
		if _, err := s.ResumeAccountPurges(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if n := count(`SELECT count(*) FROM tunebook WHERE account_id = 1`); n != 0 {
		t.Fatalf("Noor's rows left after the resume: %d", n)
	}
	if n := count(`SELECT count(*) FROM server_settings WHERE key GLOB 'account_purge:*'`); n != 0 {
		t.Fatal("the marker stays after the purge finished")
	}
	if n := count(`SELECT count(*) FROM tunebook WHERE account_id = 2`); n != 23 {
		t.Fatalf("Bram's rows touched: %d", n)
	}

	// An uninterrupted delete leaves no marker, and other writes never wait long on it.
	stop := make(chan struct{})
	worst := make(chan time.Duration, 1)
	go func() {
		var w time.Duration
		for i := 0; ; i++ {
			select {
			case <-stop:
				worst <- w
				return
			default:
			}
			t0 := time.Now()
			conn.Exec(`INSERT INTO server_settings(key, value) VALUES ('probe', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, i)
			if d := time.Since(t0); d > w {
				w = d
			}
		}
	}()
	if _, err := s.DeleteAccount(ctx, 2, "Bram", DeleteOpts{OrphanOK: true}); err != nil {
		t.Fatal(err)
	}
	close(stop)
	if w := <-worst; w > 2*time.Second {
		t.Fatalf("a bandmate's write waited %s on the account deletion", w)
	}
	if n := count(`SELECT count(*) FROM tunebook WHERE account_id = 2`) + count(`SELECT count(*) FROM server_settings WHERE key GLOB 'account_purge:*'`); n != 0 {
		t.Fatalf("rows or marker left after a full delete: %d", n)
	}
}
