package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// Migration 0132 folds the Leerlijst into the werklijst: every learn item
// becomes a work item of its list with its tick (ms to seconds), the
// member's own items stay as they were, nothing is merged away, and the
// learn_items table is gone.
func TestOnePracticeListMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrateTo(t.Context(), db, 131); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO workspaces(id,name) VALUES(1,'De Band');
 INSERT INTO members(id,workspace_id,display_name,tier) VALUES(2,1,'Vera','invaller'),(3,1,'Sanne','lid'),(4,1,'Bram','lid');
 INSERT INTO songs(id,workspace_id,title) VALUES(10,1,'Een'),(11,1,'Twee'),(12,1,'Drie');
 INSERT INTO work_items(id,workspace_id,member_id,song_id,section,note,pos,created_at,done_at) VALUES
   (50,1,2,11,'','bridge',1,1700000000,NULL),
   (51,1,2,12,'Refrein','',2,1700000001,1700000500),
   (52,1,4,10,'','',1,1700000002,NULL);
 INSERT INTO learn_lists(id,workspace_id,member_id,made_by,share,created_at) VALUES(7,1,2,3,1,1700000000123),(8,1,4,3,0,1700000100000);
 INSERT INTO learn_items(list_id,song_id,pos,done_at) VALUES(7,10,0,1700000900999),(7,11,1,NULL),(8,12,0,NULL)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	type row struct {
		member, song int64
		section      string
		note         string
		pos          int
		created      int64
		done         sql.NullInt64
		learn        sql.NullInt64
	}
	got := map[int64]row{}
	rows, err := db.Query(`SELECT id,member_id,song_id,section,note,pos,created_at,done_at,learn_list FROM work_items ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id int64
		var r row
		if err := rows.Scan(&id, &r.member, &r.song, &r.section, &r.note, &r.pos, &r.created, &r.done, &r.learn); err != nil {
			t.Fatal(err)
		}
		got[id] = r
	}
	rows.Close()
	if len(got) != 6 {
		t.Fatalf("want 3 own and 3 learn items, got %d: %+v", len(got), got)
	}
	// Own items untouched.
	if r := got[50]; r.note != "bridge" || r.done.Valid || r.learn.Valid {
		t.Fatalf("own item changed: %+v", r)
	}
	if r := got[51]; r.section != "Refrein" || r.done.Int64 != 1700000500 || r.learn.Valid {
		t.Fatalf("own done item changed: %+v", r)
	}
	learn := map[[2]int64]row{}
	for id, r := range got {
		if id >= 50 && id <= 52 {
			continue
		}
		if !r.learn.Valid {
			t.Fatalf("new item without its list: %+v", r)
		}
		learn[[2]int64{r.learn.Int64, r.song}] = r
	}
	if r := learn[[2]int64{7, 10}]; r.member != 2 || r.done.Int64 != 1700000900 || r.created != 1700000000 || r.pos != 0 {
		t.Fatalf("ticked learn item: %+v", r)
	}
	if r := learn[[2]int64{7, 11}]; r.member != 2 || r.done.Valid || r.pos != 1 {
		t.Fatalf("open learn item (also on the own list, kept apart): %+v", r)
	}
	if r := learn[[2]int64{8, 12}]; r.member != 4 || r.done.Valid {
		t.Fatalf("second member's learn item: %+v", r)
	}
	var gone, fk int
	db.QueryRow(`SELECT count(*) FROM sqlite_master WHERE name='learn_items'`).Scan(&gone)
	db.QueryRow(`SELECT count(*) FROM pragma_foreign_key_check`).Scan(&fk)
	if gone != 0 || fk != 0 {
		t.Fatalf("learn_items left: %d, foreign key problems: %d", gone, fk)
	}
	// One song once per list.
	if _, err := db.Exec(`INSERT INTO work_items(workspace_id,member_id,song_id,learn_list,pos,created_at) VALUES(1,2,10,7,5,1)`); err == nil {
		t.Fatal("a song can be on a Leerlijst twice")
	}
	// A deleted list detaches its items instead of losing them.
	if _, err := db.Exec(`DELETE FROM learn_lists WHERE id=7`); err != nil {
		t.Fatal(err)
	}
	var left int
	db.QueryRow(`SELECT count(*) FROM work_items WHERE member_id=2 AND learn_list IS NULL`).Scan(&left)
	if left != 4 {
		t.Fatalf("items after the list went: %d", left)
	}
}
