package db

import (
	"context"
	"database/sql"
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
