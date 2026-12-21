package db

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

// The plan notice kind rebuilds the bell table: existing notices, its
// indexes and the two triggers that write into it must survive unchanged.
func TestPlanNoticeMigration(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := migrateTo(t.Context(), db, 88); err != nil {
		t.Fatal(err)
	}
	schema := func() map[string]string {
		rows, err := db.Query(`SELECT name, sql FROM sqlite_master WHERE type IN ('trigger','index') AND sql IS NOT NULL AND (tbl_name='notices' OR sql LIKE '%notices%')`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]string{}
		for rows.Next() {
			var n, s string
			rows.Scan(&n, &s)
			out[n] = s
		}
		return out
	}
	before := schema()
	if _, err := db.Exec(`INSERT INTO workspaces(id,name) VALUES(1,'De Band');
 INSERT INTO members(id,workspace_id,display_name) VALUES(2,1,'Jos');
 INSERT INTO notices(id,member_id,kind,what,created_at,read_at) VALUES(101,2,'judge','n2026-03-10_avond_0',41,42),(102,2,'crew','ended',51,NULL)`); err != nil {
		t.Fatal(err)
	}
	// Inspect the bell rebuild at its own boundary. Migration 193 later
	// separates account-only crew notices from member notices.
	if err := migrateTo(t.Context(), db, 89); err != nil {
		t.Fatal(err)
	}
	after := schema()
	for name, s := range before {
		if name == "notices_pending_actions" { // now with plan notices
			s = strings.Replace(s, "('crew','reminder')", "('crew','reminder','plan')", 1)
		}
		if after[name] != s {
			t.Errorf("%s changed or lost:\n%s\n---\n%s", name, s, after[name])
		}
	}
	// Existing read state, foreign keys and uniqueness must still hold
	// after all later migrations.
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	var ok bool
	if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM notices WHERE id=101 AND kind='judge' AND read_at=42)
 AND EXISTS(SELECT 1 FROM notices WHERE id=102 AND kind='crew' AND read_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)`).Scan(&ok); err != nil || !ok {
		t.Fatalf("existing notices changed: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO notices(member_id,kind,what,created_at) VALUES(2,'plan','ending:1800000000',60)`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO notices(member_id,kind,what,created_at) VALUES(2,'plan','ending:1800000000',61)`); err == nil {
		t.Fatal("a plan notice can be recorded twice")
	}
}
