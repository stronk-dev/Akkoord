package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestSongWorkMigration(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "songwork.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = migrateTo(ctx, db, 194); err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'De Bógen');
 INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna');
 INSERT INTO songs(id,workspace_id,title,artist) VALUES
 (1,1,'Nachtvlinder','DE BOGEN'),(2,1,'Regen','Koper'),(3,1,'Ochtend','Koper'),(4,1,'Brug',''),(5,1,'Sluis','');
 INSERT INTO recordings(id,workspace_id,day,uploaded_by,state,size,received,visibility,kind,song_id,own_work) VALUES
 (1,1,'2026-01-02',1,'draft',1,1,'band','home',1,0),
 (3,1,'2026-01-02',1,'draft',1,1,'band','home',3,0),
 (4,1,'2026-01-02',1,'draft',1,1,'band','home',4,1);
 INSERT INTO recordings(id,workspace_id,day,uploaded_by,state,size,received,visibility,source_rev,chapters_json) VALUES
 (5,1,'2026-01-02',1,'published',1,1,'band',1,'[{"song":5}]');
 INSERT INTO band_page_takes(recording_id,workspace_id,own_work,marked_at) VALUES (5,1,1,1);
 INSERT INTO releases(id,workspace_id,recording_id,title,day,state,own_work,created_at,updated_at) VALUES
 (1,1,1,'Nachtvlinder','2026-01-02','live',0,1,1),
 (3,1,3,'Ochtend','2026-01-02','withdrawn',1,1,1),
 (5,1,5,'Sluis','2026-01-02','live',0,1,1)`)
	if err != nil {
		t.Fatal(err)
	}
	if err = migrateTo(ctx, db, 195); err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"", "cover", "own", "own", "own"} {
		var work, makers string
		err = db.QueryRow("SELECT work, makers FROM songs WHERE id=?", i+1).Scan(&work, &makers)
		if err != nil || work != want || ((i == 1) != (makers == "Koper")) {
			t.Errorf("song %d work=%q makers=%q: %v", i+1, work, makers, err)
		}
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM releases WHERE song_id=recording_id AND own_work=(id<>1)").Scan(&n); err != nil || n != 3 {
		t.Fatalf("linked releases: %d %v", n, err)
	}
	_, err = db.Exec(`UPDATE releases SET download=1,audience='public' WHERE id=5;
 UPDATE band_page_takes SET public=1 WHERE recording_id=5;
 UPDATE songs SET work='cover',makers='Koper' WHERE id=5`)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow("SELECT count(*) FROM releases WHERE id=5 AND own_work=0 AND download=0 AND state='live'").Scan(&n); err != nil || n != 1 {
		t.Fatalf("cover safety: %d %v", n, err)
	}
	// The band page take of the same song follows the answer: no longer
	// own work and no longer on the public band page.
	if err = db.QueryRow("SELECT count(*) FROM band_page_takes WHERE recording_id=5 AND own_work=0 AND public=0").Scan(&n); err != nil || n != 1 {
		t.Fatalf("band page take after cover: %d %v", n, err)
	}
	// An original released before the question, without the old tick, is
	// unknown: never shown as a cover, so no cover-only limit.
	var work string
	if err = db.QueryRow("SELECT s.work FROM releases x JOIN songs s ON s.id=x.song_id WHERE x.id=1").Scan(&work); err != nil || work != "" {
		t.Fatalf("unticked original: work=%q %v", work, err)
	}
}

// Schedules made before announcements existed stay private until their
// moment: the migration gives them announce 0, never a public countdown.
func TestReleaseAnnounceMigration(t *testing.T) {
	ctx := context.Background()
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "announce.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = migrateTo(ctx, db, 199); err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'De Bogen');
 INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna');
 INSERT INTO recordings(id,workspace_id,day,uploaded_by,state,size,received,visibility) VALUES
 (1,1,'2026-01-02',1,'published',1,1,'band'),(2,1,'2026-01-02',1,'published',1,1,'band');
 INSERT INTO releases(id,workspace_id,recording_id,title,day,state,created_at,updated_at,release_at) VALUES
 (1,1,1,'Morgen','2026-01-02','live',1,1,4102444800000),(2,1,2,'Al uit','2026-01-02','live',1,1,NULL)`)
	if err != nil {
		t.Fatal(err)
	}
	if err = migrateTo(ctx, db, 200); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM releases WHERE announce=0").Scan(&n); err != nil || n != 2 {
		t.Fatalf("announce after migration: %d %v", n, err)
	}
	if err = db.QueryRow("SELECT count(*) FROM releases INDEXED BY release_upcoming WHERE release_at IS NOT NULL AND announce=1 AND state='live' AND mod_hidden=0").Scan(&n); err != nil || n != 0 {
		t.Fatalf("upcoming after migration: %d %v", n, err)
	}
}
