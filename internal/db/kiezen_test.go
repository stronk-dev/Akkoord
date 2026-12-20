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
