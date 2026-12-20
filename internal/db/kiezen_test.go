package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// Migration 0133: the archive becomes the status "nietmeer", and every
// proposal to add a song becomes a song on suggestie (or, closed, on Niet
// meer) with its thread, votes and outcome kept.
func TestKiezenMigration(t *testing.T) {
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(t.Context(), conn, 132); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'Band');
 INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna'),(2,1,'Bas');
 INSERT INTO songs(id,workspace_id,title,status,archived_at) VALUES
  (10,1,'Zon','klaar',1700000000),   -- archived from Klaar
  (11,1,'Maan','oefenen',NULL),      -- in the repertoire
  (12,1,'Ster','uitzoeken',1700000500); -- archived, proposed back
 INSERT INTO revisions(id,song_id,author_id,body) VALUES (100,10,1,'Title: Zon'),(101,11,1,'Title: Maan'),(102,12,1,'Title: Ster');
 UPDATE songs SET head_revision_id = id + 90;
 INSERT INTO conversations(id,scope,workspace_id,kind,title,artist,link,created_by,created_at,last_at,closed_at,closed_by,outcome) VALUES
  (1,'internal',1,'add','Vlinder','De Rups','https://example.com/vlinder',2,1700001000000,1700001000000,NULL,NULL,NULL),
  (2,'internal',1,'add','Rups','','',1,1700002000000,1700002000000,1700003000000,1,'closed');
 INSERT INTO conversations(id,scope,workspace_id,kind,title,song_id,created_by,created_at,last_at) VALUES
  (3,'internal',1,'add','Ster terug',12,1,1700004000000,1700004000000),
  (4,'internal',1,'drop','Zon eruit?',10,1,1700000000000,1700000000000);
 INSERT INTO messages(conversation_id,workspace_id,author_id,body,created_at,updated_at) VALUES (1,1,2,'Lekker nummer',1700001000000,1700001000000);
 INSERT INTO conversation_votes(conversation_id,member_id,choice,at) VALUES (1,1,'ja',1700001100000),(2,2,'nee',1700002100000)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), conn); err != nil {
		t.Fatal(err)
	}
	type song struct {
		status, before, title, artist, body string
		archived                            bool
	}
	get := func(id int64) song {
		var s song
		if err := conn.QueryRow(`SELECT s.status, coalesce(s.status_before,''), s.title, s.artist, coalesce(r.body,''), s.archived_at IS NOT NULL
			FROM songs s LEFT JOIN revisions r ON r.id = s.head_revision_id AND r.song_id = s.id WHERE s.id = ?`, id).Scan(&s.status, &s.before, &s.title, &s.artist, &s.body, &s.archived); err != nil {
			t.Fatalf("song %d: %v", id, err)
		}
		return s
	}
	if s := get(10); s.status != "nietmeer" || s.before != "klaar" || !s.archived {
		t.Fatalf("archived song = %+v", s)
	}
	if s := get(11); s.status != "oefenen" || s.archived {
		t.Fatalf("repertoire song = %+v", s)
	}
	if s := get(12); s.status != "suggestie" || s.archived {
		t.Fatalf("an archived song proposed back = %+v", s)
	}
	songOf := func(conv int64) int64 {
		var id sql.NullInt64
		conn.QueryRow(`SELECT song_id FROM conversations WHERE id = ?`, conv).Scan(&id)
		return id.Int64
	}
	open, closed := songOf(1), songOf(2)
	if open == 0 || closed == 0 || open == closed {
		t.Fatalf("proposals without a song got songs %d, %d", open, closed)
	}
	if s := get(open); s.status != "suggestie" || s.title != "Vlinder" || s.artist != "De Rups" || s.archived ||
		s.body != "Title: Vlinder\nArtist: De Rups\nLink: https://example.com/vlinder\n" {
		t.Fatalf("open proposal's song = %+v", s)
	}
	if s := get(closed); s.status != "nietmeer" || s.before != "suggestie" || !s.archived || s.body != "Title: Rups\n" {
		t.Fatalf("closed proposal's song = %+v", s)
	}
	// Nothing of the conversations is lost: thread, votes, outcome, author.
	var msgs, votes int
	var outcome sql.NullString
	var author int64
	conn.QueryRow(`SELECT (SELECT count(*) FROM messages WHERE conversation_id = 1), (SELECT count(*) FROM conversation_votes WHERE conversation_id IN (1,2)),
		(SELECT outcome FROM conversations WHERE id = 2), (SELECT r.author_id FROM revisions r JOIN songs s ON s.head_revision_id = r.id WHERE s.id = ?)`, open).Scan(&msgs, &votes, &outcome, &author)
	if msgs != 1 || votes != 2 || outcome.String != "closed" || author != 2 {
		t.Fatalf("kept: messages=%d votes=%d outcome=%q author=%d", msgs, votes, outcome.String, author)
	}
	if songOf(3) != 12 || songOf(4) != 10 {
		t.Fatal("anchored proposals moved")
	}
	// The new status is allowed from now on.
	if _, err := conn.Exec(`UPDATE songs SET status = 'nietmeer' WHERE id = 11`); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`UPDATE songs SET status = 'weg' WHERE id = 11`); err == nil {
		t.Fatal("an unknown status passed the check")
	}
}

// Migration 0133 step 2: a proposal whose band already added the sheet gets
// that song, not an empty twin. Matching ignores spacing and case, needs the
// same artist only when both have one, prefers a song that is not on Niet
// meer and then the oldest, and brings an archived match back to Suggestie
// for an open proposal.
func TestKiezenMigrationLinksTheSheet(t *testing.T) {
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(t.Context(), conn, 132); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'Band'),(2,'Ander');
 INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna'),(2,1,'Bas'),(3,2,'Cor');
 INSERT INTO songs(id,workspace_id,title,artist,status,archived_at,created_at,deleted_at) VALUES
  (20,1,'Vlinder','De Rups','suggestie',NULL,100,NULL),     -- the sheet for proposal 1
  (21,1,'Vlinder','','uitzoeken',NULL,200,NULL),            -- a newer one: not chosen
  (22,1,'Maan','','klaar',1700000000,100,NULL),             -- archived, proposed again
  (23,1,'Ster','Iemand Anders','suggestie',NULL,100,NULL),  -- another artist
  (24,1,'Wolk','','suggestie',NULL,100,1700000000),         -- deleted
  (25,2,'Regen','','suggestie',NULL,100,NULL);              -- another band
 INSERT INTO revisions(id,song_id,author_id,body) VALUES (120,20,1,'Title: Vlinder'),(121,21,1,'Title: Vlinder'),(122,22,1,'Title: Maan'),(123,23,1,'Title: Ster'),(124,24,1,'Title: Wolk'),(125,25,3,'Title: Regen');
 UPDATE songs SET head_revision_id = id + 100;
 INSERT INTO conversations(id,scope,workspace_id,kind,title,artist,link,created_by,created_at,last_at) VALUES
  (1,'internal',1,'add','  vlinder ','De Rups','',2,1700001000000,1700001000000),
  (2,'internal',1,'add','Maan','','',2,1700001000000,1700001000000),
  (3,'internal',1,'add','Ster','De Rups','',2,1700001000000,1700001000000),
  (4,'internal',1,'add','Wolk','','',2,1700001000000,1700001000000),
  (5,'internal',1,'add','Regen','','',2,1700001000000,1700001000000);
 INSERT INTO conversation_votes(conversation_id,member_id,choice,at) VALUES (1,1,'ja',1700001100000)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), conn); err != nil {
		t.Fatal(err)
	}
	songOf := func(conv int64) int64 {
		var id sql.NullInt64
		conn.QueryRow(`SELECT song_id FROM conversations WHERE id = ?`, conv).Scan(&id)
		return id.Int64
	}
	if songOf(1) != 20 || songOf(2) != 22 {
		t.Fatalf("matched proposals on songs %d, %d; want 20, 22", songOf(1), songOf(2))
	}
	for _, c := range []int64{3, 4, 5} {
		if s := songOf(c); s < 26 {
			t.Fatalf("proposal %d took song %d, want a new one", c, s)
		}
	}
	var status string
	var archived bool
	conn.QueryRow(`SELECT status, archived_at IS NOT NULL FROM songs WHERE id = 22`).Scan(&status, &archived)
	if status != "suggestie" || archived {
		t.Fatalf("archived match for an open proposal = %s archived=%v", status, archived)
	}
	var vlinders, votes int
	conn.QueryRow(`SELECT count(*) FROM songs WHERE workspace_id = 1 AND lower(title) = 'vlinder'`).Scan(&vlinders)
	conn.QueryRow(`SELECT count(*) FROM conversation_votes v JOIN conversations c ON c.id = v.conversation_id WHERE c.song_id = 20`).Scan(&votes)
	if vlinders != 2 || votes != 1 {
		t.Fatalf("vlinder songs=%d (want the two that were there), votes on the sheet=%d", vlinders, votes)
	}
}

// brokenKiezen is a database in the state the first 0133 left: proposals on
// an empty stub song next to the band's own sheet with the same title.
func brokenKiezen(t *testing.T) *sql.DB {
	t.Helper()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := migrateTo(t.Context(), conn, 133); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'Band');
 INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna'),(2,1,'Bas');
 -- the sheets
 INSERT INTO songs(id,workspace_id,title,artist,status,created_at,status_before,archived_at) VALUES
  (23,1,'Vlinder','De Rups','suggestie',100,NULL,NULL),
  (24,1,'Maan','','nietmeer',100,'oefenen',1700000000),
  (30,1,'Ster','','suggestie',100,NULL,NULL),
  (31,1,'Ster','','suggestie',150,NULL,NULL),
  (40,1,'Zon','','suggestie',100,NULL,NULL);
 INSERT INTO revisions(id,song_id,author_id,body) VALUES
  (230,23,1,'Title: Vlinder'),(231,23,1,'Title: Vlinder' || char(10) || '[Verse]' || char(10) || 'C G Am F'),
  (240,24,1,'Title: Maan' || char(10) || 'Artist: ' || char(10) || '[Intro]' || char(10) || 'Am'),
  (300,30,1,'Title: Ster'),(301,30,1,'Title: Ster' || char(10) || '[Verse]'),
  (310,31,1,'Title: Ster'),(311,31,1,'Title: Ster' || char(10) || '[Chorus]'),
  (400,40,1,'Title: Zon'),(401,40,1,'Title: Zon' || char(10) || '[Verse]');
 UPDATE songs SET head_revision_id = (SELECT max(id) FROM revisions r WHERE r.song_id = songs.id) WHERE id IN (23,24,30,31,40);
 -- the stubs the first 0133 made, one per proposal
 INSERT INTO songs(id,workspace_id,title,artist,status,created_at,updated_at) VALUES
  (50,1,'Vlinder','De Rups','suggestie',1700001000,1700001000),
  (51,1,'Maan','','suggestie',1700002000,1700002000),
  (52,1,'Ster','','suggestie',1700003000,1700003000),
  (53,1,'Zon','','suggestie',1700004000,1700004000),
  (54,1,'Regen','','suggestie',1700005000,1700005000);
 INSERT INTO revisions(id,song_id,author_id,body,created_at) VALUES
  (500,50,2,'Title: Vlinder' || char(10) || 'Artist: De Rups' || char(10) || 'Link: https://example.com/v' || char(10),1700001000),
  (510,51,2,'Title: Maan' || char(10),1700002000),
  (520,52,2,'Title: Ster' || char(10),1700003000),
  (530,53,2,'Title: Zon' || char(10),1700004000),
  (540,54,2,'Title: Regen' || char(10),1700005000);
 UPDATE songs SET head_revision_id = id * 10 WHERE id BETWEEN 50 AND 54;
 INSERT INTO conversations(id,scope,workspace_id,kind,title,artist,link,song_id,created_by,created_at,last_at) VALUES
  (17,'internal',1,'add','Vlinder','De Rups','https://example.com/v',50,2,1700001000000,1700001000000),
  (18,'internal',1,'add','Maan','','',51,2,1700002000000,1700002000000),
  (19,'internal',1,'add','Ster','','',52,2,1700003000000,1700003000000),
  (20,'internal',1,'add','Zon','','',53,2,1700004000000,1700004000000),
  (21,'internal',1,'add','Regen','','',54,2,1700005000000,1700005000000);
 -- the song page opened an empty proposal on the sheet after the update
 INSERT INTO conversations(id,scope,workspace_id,kind,title,song_id,created_by,created_at,last_at) VALUES
  (22,'internal',1,'add','Vlinder',23,1,1700009000000,1700009000000);
 INSERT INTO messages(conversation_id,workspace_id,author_id,body,created_at,updated_at) VALUES (17,1,2,'Lekker nummer',1700001000000,1700001000000);
 INSERT INTO conversation_votes(conversation_id,member_id,choice,at) VALUES (17,1,'ja',1700001100000),(17,2,'ja',1700001200000),(18,1,'nee',1700002100000);
 -- someone already put the Zon stub on the practice list: it stays
 INSERT INTO practice_log(workspace_id,member_id,song_id,kind,at) VALUES (1,1,53,'drill',1700004100000)`); err != nil {
		t.Fatal(err)
	}
	return conn
}

// Migration 0134 repairs it: each proposal moves to the sheet, the stub goes,
// votes and thread follow; a stub without a twin, or with anything else on
// it, stays.
func TestKiezenTwinsRepair(t *testing.T) {
	conn := brokenKiezen(t)
	if err := Migrate(t.Context(), conn); err != nil {
		t.Fatal(err)
	}
	songOf := func(conv int64) int64 {
		var id sql.NullInt64
		conn.QueryRow(`SELECT song_id FROM conversations WHERE id = ?`, conv).Scan(&id)
		return id.Int64
	}
	exists := func(song int64) bool {
		var n int
		conn.QueryRow(`SELECT count(*) FROM songs WHERE id = ?`, song).Scan(&n)
		return n == 1
	}
	// Vlinder: on the sheet with its votes and message; the stub and the
	// empty proposal the song page opened are gone.
	if songOf(17) != 23 || exists(50) || songOf(22) != 0 {
		t.Fatalf("vlinder: proposal on %d, stub there=%v, empty proposal on %d", songOf(17), exists(50), songOf(22))
	}
	var votes, msgs, vlinders int
	conn.QueryRow(`SELECT (SELECT count(*) FROM conversation_votes v JOIN conversations c ON c.id = v.conversation_id WHERE c.song_id = 23 AND c.kind = 'add'),
		(SELECT count(*) FROM messages WHERE conversation_id = 17),
		(SELECT count(*) FROM songs WHERE workspace_id = 1 AND title = 'Vlinder')`).Scan(&votes, &msgs, &vlinders)
	if votes != 2 || msgs != 1 || vlinders != 1 {
		t.Fatalf("vlinder: votes=%d messages=%d songs=%d", votes, msgs, vlinders)
	}
	// Maan: the sheet was on Niet meer; the open proposal makes it a suggestie.
	var status string
	var archived bool
	conn.QueryRow(`SELECT status, archived_at IS NOT NULL FROM songs WHERE id = 24`).Scan(&status, &archived)
	if songOf(18) != 24 || exists(51) || status != "suggestie" || archived {
		t.Fatalf("maan: proposal on %d, stub there=%v, sheet %s archived=%v", songOf(18), exists(51), status, archived)
	}
	// Ster: two twins; the oldest takes the proposal.
	if songOf(19) != 30 || exists(52) || !exists(31) {
		t.Fatalf("ster: proposal on %d, stub there=%v", songOf(19), exists(52))
	}
	// Zon: the stub is on a practice list, so nothing moves.
	if songOf(20) != 53 || !exists(53) {
		t.Fatalf("zon: proposal on %d, stub there=%v", songOf(20), exists(53))
	}
	// Regen: no twin, the stub is its song.
	if songOf(21) != 54 || !exists(54) {
		t.Fatalf("regen: proposal on %d, stub there=%v", songOf(21), exists(54))
	}
	var temps int
	conn.QueryRow(`SELECT count(*) FROM sqlite_temp_master WHERE name LIKE 'kiezen%'`).Scan(&temps)
	if temps != 0 {
		t.Fatalf("%d temp objects left", temps)
	}
}
