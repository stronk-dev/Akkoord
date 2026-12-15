package db

import (
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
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

// Exercise both version-8 releases and every restart point up to version 13.
func TestRecoveryUpgrade(t *testing.T) {
	ctx := context.Background()
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	for _, legacy := range []bool{false, true} {
		for version := 8; version <= 12; version++ {
			t.Run(fmt.Sprintf("legacy=%t/v%d", legacy, version), func(t *testing.T) {
				file := filepath.Join(t.TempDir(), "app.db")
				c, err := sql.Open("sqlite", "file:"+file+"?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)")
				if err != nil {
					t.Fatal(err)
				}
				defer c.Close()
				exec := func(q string) {
					t.Helper()
					if _, err := c.Exec(q); err != nil {
						t.Fatal(err)
					}
				}
				for _, m := range ms[:version] {
					name := m.name
					if legacy && m.version == 8 {
						name = "0013_recovery.sql"
					}
					body, err := migrationFS.ReadFile("migrations/" + name)
					if err != nil {
						t.Fatal(err)
					}
					exec(string(body))
				}
				exec(fmt.Sprintf("PRAGMA user_version=%d", version))
				exec(`INSERT INTO workspaces(name) VALUES('Band');
 INSERT INTO members(workspace_id,display_name) VALUES(1,'Test');
 INSERT INTO sessions(member_id,token_hash) VALUES(1,x'0123');`)
				if legacy {
					exec(`UPDATE members SET recovery_hash=x'4567'; UPDATE sessions SET ref='stable'`)
				} else {
					exec(`INSERT INTO played(workspace_id,day,kind) VALUES(1,'2026-01-03','optreden')`)
				}
				if err := CheckUpgrade(ctx, file); err != nil {
					t.Fatal(err)
				}
				var v int
				if err := c.QueryRow("PRAGMA user_version").Scan(&v); err != nil || v != version {
					t.Fatalf("preflight changed source: %d %v", v, err)
				}
				for range 2 {
					if err := Migrate(ctx, c); err != nil {
						t.Fatal(err)
					}
				}
				var ok bool
				if err := c.QueryRow(`SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash=x'0123' AND ref IS NOT NULL)
 AND (SELECT count(*) FROM sqlite_schema WHERE name IN ('played','played_day','played_songs','played_songs_song','session_ref','recovery_lookup'))=6
 AND (SELECT count(*) FROM played)=?
 AND (SELECT count(*) FROM members m JOIN sessions s ON s.member_id=m.id WHERE m.recovery_hash=x'4567' AND s.ref='stable')=?`, !legacy, legacy).Scan(&ok); err != nil || !ok {
					t.Fatalf("migration lost data: %v", err)
				}
			})
		}
	}
}

func TestCheckRejectsUnknownSchema(t *testing.T) {
	file := filepath.Join(t.TempDir(), "broken.db")
	c, err := sql.Open("sqlite", "file:"+file)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if _, err = c.Exec("CREATE TABLE members(recovery_hash BLOB); CREATE TABLE sessions(ref TEXT); PRAGMA user_version=12"); err != nil {
		t.Fatal(err)
	}
	if err := CheckUpgrade(context.Background(), file); err == nil || !strings.Contains(err.Error(), "unexpected played/recovery schema") {
		t.Fatalf("partial schema was not detected: %v", err)
	}
}
