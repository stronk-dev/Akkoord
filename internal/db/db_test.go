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

// 0015 moves the song comments and agenda notes of 0011 into threads and drops the polls.
func TestThreadsMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 13); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO workspaces(id, name) VALUES (1, 'B')`,
		`INSERT INTO members(id, workspace_id, display_name, created_at) VALUES (1, 1, 'Anna', 0), (2, 1, 'Bas', 0)`,
		`INSERT INTO songs(id, workspace_id, title) VALUES (1, 1, 'Zon')`,
		`INSERT INTO events(id, workspace_id, day, part, kind) VALUES (1, 1, '2026-12-20', 'avond', 'repetitie')`,
		`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES (1, 1, '{"items":[{"id":"a1","song":1},{"id":"a2","topic":"Covers kiezen"}]}')`,
		`INSERT INTO comments(id, workspace_id, song_id, section, author_id, body, created_at) VALUES
			(1, 1, 1, '', 1, 'algemeen', 10), (2, 1, 1, 'Brug', 2, 'brug', 20), (3, 1, 1, '', 2, 'nog eens', 30)`,
		`INSERT INTO comments(id, workspace_id, song_id, section, event_id, item, author_id, body, created_at) VALUES
			(4, 1, 1, 'Refrein', 1, 'a1', 1, 'te snel', 40), (5, 1, NULL, '', 1, 'a2', 2, 'drie stuks', 50), (6, 1, NULL, '', 1, 'a2', 1, 'ok', 60)`,
		`INSERT INTO comment_reads(member_id, song_id, seen_at) VALUES (1, 1, 35)`,
		`INSERT INTO polls(id, workspace_id, question, options_json, quorum) VALUES (1, 1, '?', '[]', 'iedereen')`,
	} {
		if _, err := conn.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	type row struct {
		title, section, item string
		song, event, n, last int64
	}
	rows, err := conn.Query(`SELECT t.title, t.section, t.item, coalesce(t.song_id, 0), coalesce(t.event_id, 0), count(c.id), t.last_at
		FROM threads t LEFT JOIN comments c ON c.thread_id = t.id GROUP BY t.id ORDER BY t.id`)
	if err != nil {
		t.Fatal(err)
	}
	var got []row
	for rows.Next() {
		var r row
		rows.Scan(&r.title, &r.section, &r.item, &r.song, &r.event, &r.n, &r.last)
		got = append(got, r)
	}
	rows.Close()
	want := []row{
		{"Repetitienotities", "Refrein", "a1", 1, 1, 1, 40},
		{"Covers kiezen", "", "a2", 0, 1, 2, 60},
		{"Algemeen", "", "", 1, 0, 2, 30},
		{"Brug", "Brug", "", 1, 0, 1, 20},
	}
	if len(got) != len(want) {
		t.Fatalf("threads = %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("thread %d = %+v, want %+v", i, got[i], want[i])
		}
	}
	var orphans, reads, polls int
	conn.QueryRow(`SELECT count(*) FROM comments WHERE thread_id IS NULL`).Scan(&orphans)
	conn.QueryRow(`SELECT count(*) FROM thread_reads WHERE member_id = 1 AND seen_at = 35`).Scan(&reads)
	conn.QueryRow(`SELECT count(*) FROM sqlite_schema WHERE name IN ('polls', 'poll_votes', 'comment_reads')`).Scan(&polls)
	if orphans != 0 || reads != 3 || polls != 0 {
		t.Fatalf("orphans %d, reads %d, old tables %d", orphans, reads, polls)
	}
	// Deleting the rehearsal takes the topic thread along; the song's stays.
	if _, err := conn.Exec(`DELETE FROM events WHERE id = 1`); err != nil {
		t.Fatal(err)
	}
	var n, notes int
	conn.QueryRow(`SELECT count(*) FROM threads`).Scan(&n)
	conn.QueryRow(`SELECT count(*) FROM comments`).Scan(&notes)
	if n != 3 || notes != 4 {
		t.Fatalf("after deleting the rehearsal: %d threads, %d comments", n, notes)
	}
}

func TestPrivateLegacyRecordings(t *testing.T) {
	ctx := context.Background()
	c, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if err = migrateTo(ctx, c, 16); err != nil {
		t.Fatal(err)
	}
	_, err = c.Exec(`INSERT INTO workspaces(name) VALUES ('Test');
 INSERT INTO members(workspace_id,display_name) VALUES(1,'A');
 INSERT INTO recordings(workspace_id,day,uploaded_by,state,size,received,rev)
 VALUES (1,'2026-01-01',1,'published',128,128,5),(1,'2026-02-01',1,'draft',256,256,2);`)
	if err != nil {
		t.Fatal(err)
	}
	if err = Migrate(ctx, c); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = c.QueryRow(`SELECT count(*) FROM recordings WHERE state='draft' AND uploaded_by=1 AND source_id IS NULL AND ((id=1 AND rev=6 AND received=128) OR (id=2 AND rev=2 AND received=256))`).Scan(&n); err != nil || n != 2 {
		t.Fatal(n, err)
	}
	if _, err = c.Exec("UPDATE recordings SET state='published' WHERE id=1"); err == nil {
		t.Fatal("raw file publication allowed")
	}
}
