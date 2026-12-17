package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// The bell schema is referenced by linked_night_gone, which rewrites judge
// destinations on event deletion. Exercise the trigger after rebuilding it.
func TestEventNoticeMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrateTo(t.Context(), db, 80); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO workspaces(id,name) VALUES(1,'De Band');
 INSERT INTO members(id,workspace_id,display_name) VALUES(2,1,'Jos');
 INSERT INTO events(id,workspace_id,day,part,kind) VALUES(31,1,'2026-03-10','avond','optreden');
 INSERT INTO night_links(workspace_id,old_key,new_key,event_id)
 VALUES(1,'n2026-03-10_avond_0','n2026-03-10_avond_31',31);
 INSERT INTO notices(id,member_id,kind,what,created_at,read_at)
 VALUES(101,2,'judge','n2026-03-10_avond_31',41,42),
 (102,2,'event','moved:optreden',51,NULL)`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`DELETE FROM events WHERE id=31;
 INSERT INTO notices(member_id,kind,created_at) VALUES(2,'reminder',53)`); err != nil {
		t.Fatal(err)
	}
	var ok bool
	err = db.QueryRow(`SELECT EXISTS(SELECT 1 FROM notices WHERE id=101 AND what='n2026-03-10_avond_0' AND read_at=42)
 AND EXISTS(SELECT 1 FROM notices WHERE id=102 AND what='moved:optreden' AND read_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("existing notices or night links changed: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO notices(member_id,kind,what,created_at) VALUES(2,'judge','n2026-03-10_avond_0',54)`); err == nil {
		t.Fatal("lost unique judge index")
	}
}
