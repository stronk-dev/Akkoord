package db

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func TestExistingBackingVoices(t *testing.T) {
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "voices.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := MigrateTo(t.Context(), conn, 157); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'Trio');
 INSERT INTO members(id,workspace_id,display_name,tier) VALUES (1,1,'Noor','lid');
 INSERT INTO member_roles(member_id,role,usual) VALUES (1,'backings',1),(1,'tweede stem',1),(1,'zang',1);`); err != nil {
		t.Fatal(err)
	}
	if err := MigrateTo(t.Context(), conn, 158); err != nil {
		t.Fatal(err)
	}
	check := func(want int) {
		var count, required int
		if err := conn.QueryRow("SELECT count(*),sum(own_part) FROM band_lineup").Scan(&count, &required); err != nil || count != 3 || required != want {
			t.Fatalf("got %d parts with %d required, want %d: %v", count, required, want, err)
		}
	}
	check(3)
	if err := Migrate(t.Context(), conn); err != nil {
		t.Fatal(err)
	}
	check(1)
	var lead bool
	if err := conn.QueryRow("SELECT own_part FROM band_lineup WHERE role='zang'").Scan(&lead); err != nil || !lead {
		t.Fatal("lead voice lost", err)
	}
}

// The planner's Vereist roles become the band's standing line-up, each
// part played by the lid whose usual role it is; a band without required
// roles is seeded from the members’ usual roles.
func TestEventLineupMigration(t *testing.T) {
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	before := 0
	for _, m := range ms {
		if strings.HasSuffix(m.name, "_event_lineup.sql") {
			before = m.version - 1
		}
	}
	if err := migrateTo(t.Context(), conn, before); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO workspaces(id,name) VALUES (1,'De Wolven'),(2,'Los Zand');
 INSERT INTO members(id,workspace_id,display_name,tier) VALUES (1,1,'Noor','lid'),(2,1,'Bram','lid'),(3,1,'Vera','invaller'),(4,2,'Pim','lid');
 INSERT INTO member_roles(member_id,role,usual) VALUES (1,'zang',1),(2,'bas',1),(3,'drums',1),(4,'gitaar',1);
 INSERT INTO required_roles(workspace_id,role) VALUES (1,'zang'),(1,'bas'),(1,'drums'),(1,'toetsen')`); err != nil {
		t.Fatal(err)
	}
	if err := Migrate(t.Context(), conn); err != nil {
		t.Fatal(err)
	}
	rows, err := conn.Query(`SELECT workspace_id, role, coalesce(member_id, 0) FROM band_lineup ORDER BY workspace_id, pos`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []string
	for rows.Next() {
		var ws, m int64
		var role string
		rows.Scan(&ws, &role, &m)
		got = append(got, role+"="+string(rune('0'+m)))
	}
	want := []string{"bas=2", "drums=3", "toetsen=0", "zang=1", "gitaar=4"}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
	var left int
	conn.QueryRow(`SELECT count(*) FROM required_roles`).Scan(&left)
	if left != 0 {
		t.Fatalf("required_roles kept %d rows", left)
	}
}
