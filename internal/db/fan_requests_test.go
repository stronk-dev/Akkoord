package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// Aanhang worden rebuilds tier_requests (its CHECK on tier): open requests
// and their approval notices survive, and the new tier and columns work.
func TestFanRequestMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrateTo(t.Context(), db, 95); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO workspaces(id,name) VALUES(1,'De Band');
 INSERT INTO members(id,workspace_id,display_name) VALUES(2,1,'Anna'),(3,1,'Kees'),(4,1,'Bas');
 INSERT INTO tier_requests(id,workspace_id,member_id,tier,asked_by,joining,created_at,kind) VALUES(7,1,3,'invaller',2,1,10,'tier');
 INSERT INTO notices(id,member_id,kind,by_member,tier_request_id,created_at) VALUES(101,4,'approval',2,7,11)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	var n int
	var via string
	if err := db.QueryRow(`SELECT count(*), max(q.via) FROM notices n JOIN tier_requests q ON q.id = n.tier_request_id WHERE n.id = 101 AND q.member_id = 3 AND q.tier = 'invaller'`).Scan(&n, &via); err != nil || n != 1 || via != "" {
		t.Fatalf("request and notice after the rebuild: %d %q %v", n, via, err)
	}
	if _, err := db.Exec(`INSERT INTO members(id,workspace_id,display_name) VALUES(5,1,'Lotte');
 INSERT INTO tier_requests(workspace_id,member_id,tier,joining,created_at,via,note) VALUES(1,5,'aanhang',1,12,'page','Ik kom naar elk optreden')`); err != nil {
		t.Fatalf("an aanhang request from the page: %v", err)
	}
	// Cascades still hold: the member goes, the request and its notice go.
	if _, err := db.Exec(`DELETE FROM members WHERE id = 3`); err != nil {
		t.Fatal(err)
	}
	db.QueryRow(`SELECT count(*) FROM notices WHERE id = 101`).Scan(&n)
	if n != 0 {
		t.Fatal("the notice outlived its request")
	}
	var fk int
	rows, _ := db.Query(`PRAGMA foreign_key_check`)
	for rows.Next() {
		fk++
	}
	rows.Close()
	if fk != 0 {
		t.Fatalf("%d foreign key problems", fk)
	}
}
