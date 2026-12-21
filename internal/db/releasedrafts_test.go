package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestReleaseDraftMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "drafts.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = migrateTo(t.Context(), db, 196); err != nil {
		t.Fatal(err)
	}
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO workspaces(id,name) VALUES(1,'Golfslag');
 INSERT INTO members(id,workspace_id,display_name) VALUES(1,1,'Anna');
 INSERT INTO recordings(id,workspace_id,day,uploaded_by,state,size,received,visibility,kind)
 VALUES(1,1,'2026-01-02',1,'draft',1,1,'band','home');
 INSERT INTO releases(id,workspace_id,recording_id,title,day,state,own_work,created_at,updated_at)
 VALUES(1,1,1,'Licht','2026-01-02','live',1,1,1);
 INSERT INTO accounts(id) VALUES(11);
 INSERT INTO musician_cards(id,account_id,name,shown,updated_at) VALUES(8,11,'Vogeltrek',1,10);
 INSERT INTO release_credits(id,release_id,card_id,role,consent_at,public_at) VALUES(9,1,8,'bas',1,2);`)
	if err = Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM release_credits WHERE id=9 AND card_id=8 AND member_id IS NULL AND name IS NULL AND consent_at=1 AND public_at=2 AND role='bas'").Scan(&n); err != nil || n != 1 {
		t.Fatal("card credit changed", err, n)
	}
	if _, err = db.Exec("INSERT INTO release_credits(release_id,member_id,name) VALUES(1,1,'Joris')"); err == nil {
		t.Fatal("ambiguous credit accepted")
	}
	var aud string
	var followers bool
	if err = db.QueryRow("SELECT audience,include_followers FROM releases WHERE id=1").Scan(&aud, &followers); err != nil || aud != "aanhang" || followers {
		t.Fatal("historical audience changed", aud, followers, err)
	}
	const draft = `INSERT INTO release_drafts(workspace_id,created_by,source_kind,source_id,fields,updated_at) VALUES(1,1,'recording',1,'{}',1);`
	for _, q := range []string{"UPDATE releases SET mod_hidden=1 WHERE id=1", "DELETE FROM recordings WHERE id=1"} {
		exec(draft + q)
		var ok bool
		if err = db.QueryRow("SELECT NOT EXISTS(SELECT 1 FROM release_drafts) AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&ok); err != nil || !ok {
			t.Fatal(q, ok, err)
		}
	}
}
