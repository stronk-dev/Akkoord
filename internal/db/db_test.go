package db

import (
	"context"
	"path/filepath"
	"testing"
)

func TestMigrateFreshAndIdempotent(t *testing.T) {
	ctx := context.Background()
	p := filepath.Join(t.TempDir(), "t.db")

	conn, err := Open(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	ms, _ := migrations()
	var v int
	conn.QueryRow("PRAGMA user_version").Scan(&v)
	if v != len(ms) {
		t.Fatalf("user_version = %d, want %d", v, len(ms))
	}
	var mode string
	conn.QueryRow("PRAGMA journal_mode").Scan(&mode)
	if mode != "wal" {
		t.Errorf("journal_mode = %q, want wal", mode)
	}
	for _, tbl := range []string{"workspaces", "members", "invites", "sessions", "songs", "revisions", "voicing_sheets", "setlists", "share_links"} {
		var n int
		conn.QueryRow("SELECT count(*) FROM sqlite_schema WHERE type='table' AND name=?", tbl).Scan(&n)
		if n != 1 {
			t.Errorf("table %s missing", tbl)
		}
	}
	conn.Close()

	// Reopening must not re-apply anything.
	conn, err = Open(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
}

func TestForeignKeysEnforced(t *testing.T) {
	conn, err := Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.Exec("INSERT INTO members(workspace_id, display_name) VALUES (999, 'x')"); err == nil {
		t.Fatal("expected foreign key violation")
	}
}
