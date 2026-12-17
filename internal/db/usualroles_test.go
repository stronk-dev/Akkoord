package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestUsualRolesMigration(t *testing.T) {
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(t.Context(), conn, 78); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'Band');
 INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna'),(2,1,'Pim');
 INSERT INTO member_roles(member_id,role) VALUES (1,'bas'),(1,'zang'),(2,'zang')`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), conn); err != nil {
		t.Fatal(err)
	}
	var pending, single int
	if err := conn.QueryRow(`SELECT sum(member_id = 1 AND usual IS NULL), sum(member_id = 2 AND usual = 1) FROM member_roles`).Scan(&pending, &single); err != nil || pending != 2 || single != 1 {
		t.Fatalf("pending=%d single=%d err=%v", pending, single, err)
	}
}
