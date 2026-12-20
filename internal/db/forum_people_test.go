package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// Verify an upgrade with real moderator rows. The longest-standing band
// member has no role and the pending offer goes to a different account.
func TestForumPeopleMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrateTo(t.Context(), db, 148); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO accounts(id) VALUES(10),(20),(30),(40);
 INSERT INTO workspaces(id,name) VALUES(1,'Wolven'),(2,'Uilen');
 INSERT INTO members(id,workspace_id,display_name,account_id,tier) VALUES
 (1,1,'Kim',10,'lid'),(2,1,'Rik',20,'lid'),(3,1,'Mina',30,'invaller'),(4,2,'Bo',40,'lid');
 INSERT INTO spaces(id,name,created_at) VALUES(101,'Folk',1);
 INSERT INTO pleinen(id,space_id,title,kind,owner_ws,proposed_by,offer_member,created_at)
 VALUES(100,101,'Folk','genre',1,2,4,1);
 INSERT INTO plein_moderators(plein_id,member_id) VALUES(100,2),(100,3);`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	var ok bool
	if err := db.QueryRow(`SELECT owner_ws IS NULL AND proposer=20 AND offered_to=40 AND offer_profile=4
 AND (SELECT count(*) FROM forum_moderators WHERE plein_id=100)=2
 AND EXISTS(SELECT 1 FROM forum_moderators WHERE plein_id=100 AND person=20 AND profile=2 AND label='Rik')
 AND EXISTS(SELECT 1 FROM forum_moderators WHERE plein_id=100 AND person=30 AND profile=3 AND label='Mina')
 FROM pleinen WHERE id=100`).Scan(&ok); err != nil || !ok {
		t.Fatalf("moderators or pending handover changed: %v", err)
	}
}
