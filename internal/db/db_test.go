package db

import (
	"context"
	"database/sql"
	"fmt"
	"os"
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
 AND (SELECT count(*) FROM accounts a JOIN sessions s ON s.account_id=a.id WHERE a.recovery_hash=x'4567' AND s.ref='stable')=?`, !legacy, legacy).Scan(&ok); err != nil || !ok {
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
	if err := migrateTo(ctx, conn, 15); err != nil {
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

// 0018 moves threads, messages, votes, reads and the recordings' timed
// comments into conversations and messages, and gives every band two channels.
func TestConversationsMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 17); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO workspaces(id, name) VALUES (1, 'B'), (2, 'C')`,
		`INSERT INTO members(id, workspace_id, display_name, created_at) VALUES (1, 1, 'Anna', 0), (2, 1, 'Bas', 0)`,
		`INSERT INTO songs(id, workspace_id, title) VALUES (1, 1, 'Zon')`,
		`INSERT INTO threads(id, workspace_id, kind, title, song_id, created_by, created_at, last_at) VALUES (7, 1, 'topic', 'Intro', 1, 1, 100, 300), (8, 1, 'add', 'Vlinder', NULL, 2, 110, 110)`,
		`INSERT INTO comments(id, workspace_id, thread_id, song_id, author_id, body, created_at, edited_at) VALUES (11, 1, 7, 1, 1, 'sneller', 200, NULL), (12, 1, 7, 1, 2, 'ja', 300, 350)`,
		`INSERT INTO thread_votes(thread_id, member_id, choice, at) VALUES (8, 1, 'ja', 120)`,
		`INSERT INTO thread_reads(member_id, thread_id, seen_at) VALUES (2, 7, 250)`,
		`INSERT INTO recordings(id, workspace_id, name, day, uploaded_by, ext, mime, size, state, created_at, updated_at) VALUES (5, 1, 'Repetitie', '2026-12-01', 1, 'mp3', 'audio/mpeg', 10, 'published', 1000, 1000)`,
		`INSERT INTO recording_comments(id, workspace_id, recording_id, member_id, parent_id, at, body, deleted, created_at, updated_at) VALUES
			(1, 1, 5, 1, NULL, 30.5, 'overgang', 0, 2000, 2000), (2, 1, 5, 2, 1, 30.5, 'klopt', 0, 2010, 2100), (3, 1, 5, 1, NULL, 60, '', 1, 2020, 2030)`,
	} {
		if _, err := conn.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var kind, title string
	var song, last int64
	conn.QueryRow(`SELECT kind, title, song_id, last_at FROM conversations WHERE id = 7`).Scan(&kind, &title, &song, &last)
	if kind != "topic" || title != "Intro" || song != 1 || last != 300 {
		t.Fatalf("thread 7 = %s %s %d %d", kind, title, song, last)
	}
	var n, edited int64
	conn.QueryRow(`SELECT count(*), sum(edited_at IS NOT NULL) FROM messages WHERE conversation_id = 7`).Scan(&n, &edited)
	if n != 2 || edited != 1 {
		t.Fatalf("thread messages %d, edited %d", n, edited)
	}
	var votes, reads int
	conn.QueryRow(`SELECT count(*) FROM conversation_votes WHERE conversation_id = 8 AND choice = 'ja'`).Scan(&votes)
	conn.QueryRow(`SELECT count(*) FROM conversation_reads WHERE conversation_id = 7 AND seen_at = 250`).Scan(&reads)
	if votes != 1 || reads != 1 {
		t.Fatalf("votes %d, reads %d", votes, reads)
	}
	// The recording's comments: one conversation, positions kept, the reply under its parent.
	var conv int64
	if err := conn.QueryRow(`SELECT id FROM conversations WHERE recording_id = 5`).Scan(&conv); err != nil {
		t.Fatal(err)
	}
	rows, err := conn.Query(`SELECT m.body, m.at, coalesce(p.body, ''), m.deleted, m.created_at, m.edited_at IS NOT NULL FROM messages m
		LEFT JOIN messages p ON p.id = m.parent_id WHERE m.conversation_id = ? ORDER BY m.created_at`, conv)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for rows.Next() {
		var body, parent string
		var at float64
		var del, created int64
		var ed bool
		rows.Scan(&body, &at, &parent, &del, &created, &ed)
		got = append(got, fmt.Sprintf("%s@%g<%s>%d/%d/%v", body, at, parent, del, created, ed))
	}
	rows.Close()
	want := "[overgang@30.5<>0/2000000/false klopt@30.5<overgang>0/2010000/true @60<>1/2020000/true]"
	if fmt.Sprint(got) != want {
		t.Fatalf("recording messages = %v\nwant %s", got, want)
	}
	var channels int
	conn.QueryRow(`SELECT count(*) FROM conversations WHERE kind = 'channel' AND ((scope = 'band' AND title IN ('Algemeen', 'Kroeg')) OR (scope = 'aanhang' AND title = 'Aanhang'))`).Scan(&channels)
	if channels != 6 {
		t.Fatalf("channels = %d, want 3 per band", channels)
	}
	var scopes string
	conn.QueryRow(`SELECT group_concat(scope) FROM (SELECT scope FROM conversations WHERE id IN (7, 8) ORDER BY id)`).Scan(&scopes)
	if scopes != "band,internal" {
		t.Fatalf("thread scopes = %s (a topic is for the band, a proposal internal)", scopes)
	}
	var old int
	conn.QueryRow(`SELECT count(*) FROM sqlite_schema WHERE name IN ('threads', 'comments', 'thread_reads', 'thread_votes', 'recording_comments')`).Scan(&old)
	if old != 0 {
		t.Fatalf("%d old tables left", old)
	}
}

// 0021: published takes and keepers. Existing recordings keep their round
// and stay whole (unlike the private-draft model it replaces, nothing is
// demoted); one published take per source chapter, more takes per source;
// a take's link to its source is severed, not cascaded, when the source goes.
func TestRecordingTakesMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 20); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id, name) VALUES (1, 'Band');
		INSERT INTO members(id, workspace_id, display_name) VALUES (1, 1, 'Anna');
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, rev, visibility)
		VALUES (1, 1, '2026-01-01', 1, 'published', 128, 128, 5, 'band'), (2, 1, '2026-02-01', 1, 'draft', 256, 256, 2, 'private');`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := conn.QueryRow(`SELECT count(*) FROM recordings WHERE source_id IS NULL AND source_chapter = '' AND source_rev = 0 AND source_spec = '' AND kept = 0 AND
		((id = 1 AND state = 'published' AND visibility = 'band' AND rev = 5) OR (id = 2 AND state = 'draft' AND visibility = 'private' AND rev = 2))`).Scan(&n); err != nil || n != 2 {
		t.Fatalf("existing recordings changed: %d %v", n, err)
	}
	take := `INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility, source_id, source_chapter, source_rev)
		VALUES (?, 1, '2026-02-01', 1, ?, 64, 64, 'band', 2, ?, 2)`
	for _, row := range []struct {
		id        int
		state, ch string
		ok        bool
	}{{3, "published", "a", true}, {4, "published", "b", true}, {5, "published", "a", false}, {6, "draft", "a", true}, {7, "uploading", "a", true}} {
		_, err := conn.Exec(take, row.id, row.state, row.ch)
		if (err == nil) != row.ok {
			t.Fatalf("take %d (%s, chapter %s): %v", row.id, row.state, row.ch, err)
		}
	}
	if _, err := conn.Exec(`UPDATE recordings SET state = 'published' WHERE id = 2`); err != nil {
		t.Fatalf("sharing a whole recording is still allowed: %v", err)
	}
	if _, err := conn.Exec(`DELETE FROM recordings WHERE id = 2`); err != nil {
		t.Fatal(err)
	}
	var src sql.NullInt64
	var ch string
	var rev int64
	if err := conn.QueryRow(`SELECT source_id, source_chapter, source_rev FROM recordings WHERE id = 3`).Scan(&src, &ch, &rev); err != nil || src.Valid || ch != "a" || rev != 2 {
		t.Fatalf("take after deleting its source: %v %q %d %v", src, ch, rev, err)
	}
}

// A database from the editions branch (0017_recording_editions, deployed before
// recording rounds took version 17) upgrades to the current schema: the same
// recordings columns as a fresh database, recordings and comments kept, the
// band sees old recordings again and an edition stays a plain band recording.
func TestEditionsUpgrade(t *testing.T) {
	ctx := context.Background()
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	editions, err := os.ReadFile("testdata/0017_recording_editions.sql")
	if err != nil {
		t.Fatal(err)
	}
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
	for _, m := range ms[:16] {
		body, err := migrationFS.ReadFile("migrations/" + m.name)
		if err != nil {
			t.Fatal(err)
		}
		exec(string(body))
	}
	exec(`INSERT INTO workspaces(name) VALUES('Band');
 INSERT INTO members(workspace_id,display_name) VALUES(1,'Anna');
 INSERT INTO recordings(id,workspace_id,name,day,size,state) VALUES(1,1,'Repetitie','2026-12-01',10,'published');
 INSERT INTO recording_comments(workspace_id,recording_id,member_id,at,body,created_at,updated_at) VALUES(1,1,1,12.5,'mooi stuk',1,1);`)
	exec(string(editions))
	exec(`INSERT INTO recordings(id,workspace_id,name,day,size,state,source_id,source_rev) VALUES(2,1,'Editie','2026-12-01',5,'published',1,2);
 PRAGMA user_version=17`)
	if err := CheckUpgrade(ctx, file); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := Migrate(ctx, c); err != nil {
			t.Fatal(err)
		}
	}
	cols := func(db *sql.DB) string {
		t.Helper()
		var s string
		if err := db.QueryRow(`SELECT group_concat(name || ' ' || type || ' ' || "notnull" || ' ' || coalesce(dflt_value,''), ',') FROM (SELECT * FROM pragma_table_info('recordings') ORDER BY name)`).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	fresh, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "fresh.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer fresh.Close()
	if err := Migrate(ctx, fresh); err != nil {
		t.Fatal(err)
	}
	if a, b := cols(c), cols(fresh); a != b {
		t.Fatalf("recordings columns differ:\n upgraded %s\n fresh    %s", a, b)
	}
	var ok bool
	if err := c.QueryRow(`SELECT
 (SELECT count(*) FROM sqlite_schema WHERE name IN ('no_raw_publication','recording_edition'))=0
 AND (SELECT count(*) FROM recordings WHERE visibility='band' AND source_id IS NULL AND source_rev=0)=2
 AND (SELECT count(*) FROM sqlite_schema WHERE name='recording_helpers')=1
 AND (SELECT count(*) FROM messages m JOIN conversations v ON v.id=m.conversation_id WHERE v.recording_id=1 AND m.body='mooi stuk' AND m.at=12.5)=1`).Scan(&ok); err != nil || !ok {
		t.Fatalf("editions not undone or rounds missing: %v", err)
	}
	// The old recording can be shared again (the trigger is gone).
	exec(`UPDATE recordings SET state='published' WHERE id=1`)
}

func TestEditionsUpgradeRejectsPartial(t *testing.T) {
	file := filepath.Join(t.TempDir(), "broken.db")
	c, err := sql.Open("sqlite", "file:"+file)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range ms[:16] {
		body, _ := migrationFS.ReadFile("migrations/" + m.name)
		if _, err := c.Exec(string(body)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = c.Exec("ALTER TABLE recordings ADD COLUMN source_id INTEGER; PRAGMA user_version=17"); err != nil {
		t.Fatal(err)
	}
	if err := CheckUpgrade(context.Background(), file); err == nil || !strings.Contains(err.Error(), "unexpected recordings schema") {
		t.Fatalf("partial editions layout accepted: %v", err)
	}
}

// 0024: every member becomes its own account with the same id; sessions,
// settings, recovery and personal collecties follow; bands get unique slugs.
func TestAccountsMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 23); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO workspaces(id, name) VALUES (1, 'De Wolven'), (2, 'De Wolven'), (3, 'Café Ü')`,
		`INSERT INTO members(id, workspace_id, display_name, recovery_hash) VALUES (1, 1, 'Anna', x'01'), (2, 2, 'Anna', NULL), (3, 3, 'Bas', NULL)`,
		`UPDATE members SET removed_at = 1 WHERE id = 3`,
		`INSERT INTO sessions(token_hash, member_id, ref) VALUES (x'aa', 1, 'r1'), (x'bb', 2, 'r2'), (x'cc', 3, 'r3')`,
		`INSERT INTO member_settings(member_id, body_json, rev, updated_at) VALUES (2, '{"lefty":true}', 4, 1)`,
		`INSERT INTO voicing_sheets(workspace_id, name, owner_id) VALUES (1, 'Mijn', 1)`,
	} {
		if _, err := conn.Exec(q); err != nil {
			t.Fatal(q, err)
		}
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var ok bool
	err = conn.QueryRow(`SELECT
		(SELECT count(*) FROM accounts) = 3
		AND (SELECT count(*) FROM members WHERE account_id = id) = 3
		AND (SELECT recovery_hash FROM accounts WHERE id = 1) = x'01'
		AND (SELECT count(*) FROM members WHERE recovery_hash IS NOT NULL) = 0
		AND (SELECT account_id || '/' || last_ws FROM sessions WHERE token_hash = x'aa') = '1/1'
		AND (SELECT account_id FROM sessions WHERE token_hash = x'bb') = 2
		AND NOT EXISTS (SELECT 1 FROM sessions WHERE token_hash = x'cc')
		AND (SELECT rev FROM account_settings WHERE account_id = 2) = 4
		AND (SELECT owner_account FROM voicing_sheets WHERE name = 'Mijn') = 1
		AND (SELECT group_concat(slug, ',') FROM (SELECT slug FROM workspaces ORDER BY id)) = 'de-wolven,de-wolven-2,cafe-u'`).Scan(&ok)
	if err != nil || !ok {
		var dump string
		conn.QueryRow(`SELECT group_concat(slug, ',') FROM workspaces`).Scan(&dump)
		t.Fatalf("accounts migration: %v (slugs %s)", err, dump)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(name, slug) VALUES ('X', 'de-wolven')`); err == nil {
		t.Fatal("slugs are not unique")
	}
}

// A server and several invite commands can start against the same empty file.
func TestConcurrentStartup(t *testing.T) {
	file := filepath.Join(t.TempDir(), "t.db")
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	const clients = 4
	done := make(chan error, clients)
	for range clients {
		go func() {
			<-start
			db, err := Open(context.Background(), file)
			if err == nil {
				var version int
				err = db.QueryRow("PRAGMA user_version").Scan(&version)
				if err == nil && version != len(ms) {
					err = fmt.Errorf("schema version %d", version)
				}
				db.Close()
			}
			done <- err
		}()
	}
	close(start)
	for range clients {
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
}

// Band transitions widen two CHECK constraints in place (widenChecks): the
// data before stays, the new values are accepted, anything else is not, and
// no row is lost to a cascade.
func TestBandTransitionsWidenChecks(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ms, _ := migrations()
	at := 0
	for i, m := range ms {
		if strings.HasSuffix(m.name, "_band_transitions.sql") {
			at = i
		}
	}
	if at == 0 {
		t.Fatal("no band transitions migration")
	}
	if err := migrateTo(ctx, conn, at); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO workspaces(id, name) VALUES (1, 'Wolven')`,
		`INSERT INTO members(id, workspace_id, display_name, tier) VALUES (1, 1, 'Anna', 'lid')`,
		`INSERT INTO songs(id, workspace_id, title) VALUES (1, 1, 'Lied')`,
		`INSERT INTO ink(song_id, layer, strokes, updated_by, updated_at) VALUES (1, 1, '[]', 1, 0)`,
	} {
		if _, err := conn.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if _, err := conn.Exec(`UPDATE members SET tier = 'oud-lid'`); err == nil {
		t.Fatal("oud-lid accepted before the migration")
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`UPDATE members SET tier = 'oud-lid' WHERE id = 1`); err != nil {
		t.Fatalf("oud-lid: %v", err)
	}
	if _, err := conn.Exec(`UPDATE workspaces SET status = 'readonly', status_reason = 'rustend' WHERE id = 1`); err != nil {
		t.Fatalf("rustend: %v", err)
	}
	if _, err := conn.Exec(`UPDATE members SET tier = 'baas' WHERE id = 1`); err == nil {
		t.Fatal("an unknown tier is accepted")
	}
	if _, err := conn.Exec(`UPDATE workspaces SET status_reason = 'zomaar' WHERE id = 1`); err == nil {
		t.Fatal("an unknown reason is accepted")
	}
	var n int
	conn.QueryRow(`SELECT (SELECT count(*) FROM members) + (SELECT count(*) FROM ink)`).Scan(&n)
	var ok string
	conn.QueryRow(`PRAGMA integrity_check`).Scan(&ok)
	if n != 2 || ok != "ok" {
		t.Fatalf("rows %d, integrity %q", n, ok)
	}
}

// Revisions from before grips were kept: kind "text", no label, grips NULL
// (unknown), so restoring them keeps the current grips (docs/UX.md §4b3 (edit model)).
func TestRevisionKindsMigration(t *testing.T) {
	ctx := context.Background()
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	v := 0
	for _, m := range ms {
		if strings.HasSuffix(m.name, "_revision_kinds.sql") {
			v = m.version
		}
	}
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, v-1); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO workspaces(id, name, slug) VALUES (1, 'Band', 'band')`,
		`INSERT INTO songs(id, workspace_id) VALUES (1, 1)`,
		`INSERT INTO revisions(id, song_id, body) VALUES (1, 1, 'Title: Oud')`,
	} {
		if _, err := conn.Exec(q); err != nil {
			t.Fatal(q, err)
		}
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var ok bool
	if err := conn.QueryRow(`SELECT kind = 'text' AND label = '' AND sheet_json IS NULL FROM revisions WHERE id = 1`).Scan(&ok); err != nil || !ok {
		t.Fatalf("old revision after migration: %v %v", ok, err)
	}
	if _, err := conn.Exec(`UPDATE revisions SET kind = 'nope' WHERE id = 1`); err == nil {
		t.Fatal("unknown kind accepted")
	}
}

// 0043 drops the rights feature of 0037 (removed by the band leader): a
// database that ran 0037 with rows in its tables migrates cleanly and keeps
// none of them, nor their indexes.
func TestDropRightsMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 43); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id, name) VALUES (1, 'Band');
		INSERT INTO members(id, workspace_id, display_name) VALUES (1, 1, 'Anna');
		INSERT INTO played(id, workspace_id, day, kind) VALUES (1, 1, '2026-12-01', 'optreden');
		INSERT INTO played_buma(played_id, state, by_member, at) VALUES (1, 'ingediend', 1, 1);`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var n int
	conn.QueryRow(`SELECT count(*) FROM sqlite_schema WHERE name IN ('song_rights', 'credit_sets', 'credit_lines', 'credit_accepts', 'take_rights', 'played_buma', 'credit_sets_song', 'credit_lines_member')`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d rights tables or indexes left", n)
	}
	conn.QueryRow(`SELECT count(*) FROM played`).Scan(&n)
	if n != 1 {
		t.Fatalf("played rows = %d, want 1 (only the rights tables go)", n)
	}
}

// 0051: every band, existing ones too, starts with one lid deciding
// (second_lid 0); open tier requests stay as they were (kind 'tier').
func TestSecondLidMigration(t *testing.T) {
	ctx := context.Background()
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	v := 0
	for _, m := range ms {
		if strings.HasSuffix(m.name, "_second_lid.sql") {
			v = m.version
		}
	}
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "t.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, v-1); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id, name, slug) VALUES (1, 'Band', 'band');
		INSERT INTO members(id, workspace_id, display_name, tier) VALUES (1, 1, 'Anna', 'lid'), (2, 1, 'Yuri', 'wacht');
		INSERT INTO tier_requests(workspace_id, member_id, tier, asked_by, joining, created_at) VALUES (1, 2, 'invaller', 1, 1, 1);`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	var on bool
	var kind string
	if err := conn.QueryRow(`SELECT w.second_lid, q.kind FROM workspaces w, tier_requests q WHERE w.id = 1 AND q.member_id = 2`).Scan(&on, &kind); err != nil || on || kind != "tier" {
		t.Fatalf("existing band after 0053: second_lid %v, kind %q, %v", on, kind, err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id, name, slug) VALUES (2, 'Nieuw', 'nieuw')`); err != nil {
		t.Fatal(err)
	}
	if conn.QueryRow(`SELECT second_lid FROM workspaces WHERE id = 2`).Scan(&on); on {
		t.Fatal("a new band starts with a second lid")
	}
}

// A job and a revision save can run on separate pooled connections. The
// writer must wait before reading its base while a reader may proceed.
func TestWriterReservesBeforeReading(t *testing.T) {
	ctx := t.Context()
	db, err := Open(ctx, filepath.Join(t.TempDir(), "jobs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	other, err := db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if _, err := other.ExecContext(ctx, "PRAGMA busy_timeout=1"); err != nil {
		t.Fatal(err)
	}
	save, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer save.Rollback()
	read, err := other.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	var n int
	if err := read.QueryRowContext(ctx, "SELECT count(*) FROM songs").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if err := read.Commit(); err != nil {
		t.Fatal(err)
	}
	if job, err := other.BeginTx(ctx, nil); err == nil {
		job.Rollback()
		t.Fatal("second writer started before the first finished")
	} else if !strings.Contains(err.Error(), "SQLITE_BUSY") {
		t.Fatal(err)
	}
	if err := save.Commit(); err != nil {
		t.Fatal(err)
	}
	job, err := other.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	job.Rollback()
}

func TestTakeFileOwnerUpgrade(t *testing.T) {
	ctx := t.Context()
	p := filepath.Join(t.TempDir(), "upgrade.db")
	c, err := sql.Open("sqlite", "file:"+p+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if err := migrateTo(ctx, c, 75); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Exec(`INSERT INTO workspaces(id,name,slug) VALUES(8,'Rehearsal','rehearsal');
 INSERT INTO recordings(id,workspace_id,day,source_rev,state,size,ext) VALUES(42,8,'2026-01-02',1,'published',3,'wav')`); err != nil {
		t.Fatal(err)
	}
	if err := migrateTo(ctx, c, 76); err != nil {
		t.Fatal(err)
	}
	// Neither a reused number nor an absent recording proves old ownership.
	if _, err := c.Exec(`INSERT INTO take_file_cleanup VALUES(42,'','wav',0),(43,'interrupted','wav',123)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(ctx, c); err != nil {
		t.Fatal(err)
	}
	var legacy, active, preserved int
	err = c.QueryRow(`SELECT (SELECT count(*) FROM take_file_unattributed WHERE
 (recording_id=42 AND token='' AND due=0) OR (recording_id=43 AND token='interrupted' AND due=123)),
 (SELECT count(*) FROM take_file_cleanup),
 (SELECT count(*) FROM recordings WHERE id=42 AND workspace_id=8 AND local_token='')`).Scan(&legacy, &active, &preserved)
	if err != nil || legacy != 2 || active != 0 || preserved != 1 {
		t.Fatalf("legacy=%d active=%d preserved=%d err=%v", legacy, active, preserved, err)
	}
	if _, err := c.Exec("INSERT INTO take_file_cleanup(recording_id,token,ext,due) VALUES(42,'','wav',0)"); err == nil {
		t.Fatal("accepted a receipt without an owner")
	}
}

func TestPleinArchiveMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "forum.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err = MigrateTo(ctx, conn, 144); err != nil {
		t.Fatal(err)
	}
	if _, err = conn.Exec(`
 INSERT INTO spaces(id,name,created_at) VALUES(81,'Bas',1),(82,'Utrecht',1);
 INSERT INTO pleinen(id,space_id,title,kind,created_at) VALUES (41,81,'Bas','instrument',1),(42,82,'Utrecht','regio',1);
 INSERT INTO conversations(id,scope,space_id,kind,title,created_at,last_at) VALUES (51,'space',81,'channel','Bas',1,1),(52,'space',82,'channel','Utrecht',1,1);
 INSERT INTO messages(id,conversation_id,body,created_at,updated_at) VALUES(71,51,'Snaren',1,1),(72,52,'Ruimte',1,1);`); err != nil {
		t.Fatal(err)
	}
	if err = MigrateTo(ctx, conn, 145); err != nil {
		t.Fatal(err)
	}
	var ok bool
	if err = conn.QueryRow(`SELECT EXISTS(SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id=c.id
   WHERE c.id=51 AND m.id=71 AND c.plein_id=41 AND c.kind='topic' AND c.title='Archief' AND c.archived_at IS NOT NULL AND m.body='Snaren')
   AND EXISTS(SELECT 1 FROM conversations WHERE id=52 AND kind='channel' AND archived_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)`).Scan(&ok); err != nil || !ok {
		t.Fatal(ok, err)
	}
}
