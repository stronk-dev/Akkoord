package db

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

// ownerRows puts one row by member m in every table of OwnerColumns
// (each member column of a table names m), with ids from base.
func ownerRows(t *testing.T, conn *sql.DB, base, m int) {
	t.Helper()
	if _, err := conn.Exec(`
		INSERT INTO conversations(id, scope, workspace_id, kind, title, created_by, created_at, last_at) VALUES (?1, 'band', 1, 'topic', 'Onderwerp', ?2, 1, 1);
		INSERT INTO messages(id, conversation_id, workspace_id, author_id, body, created_at, updated_at) VALUES (?1, ?1, 1, ?2, 'Hallo', 1, 1);
		INSERT INTO message_reactions(message_id, member_id, reaction, at) VALUES (?1, ?2, 'duim', 1);
		INSERT INTO recordings(id, workspace_id, day, uploaded_by, state, size, received, visibility) VALUES (?1, 1, '2026-01-01', ?2, 'draft', 8, 8, 'private');
		INSERT INTO media(id, workspace_id, day, uploader_id, size, created_at, updated_at) VALUES (?1, 1, '2026-01-01', ?2, 8, 1, 1);
		INSERT INTO songs(id, workspace_id) VALUES (?1, 1);
		INSERT INTO revisions(id, song_id, author_id, body) VALUES (?1, ?1, ?2, '[Couplet]');
		INSERT INTO wbw_expenses(id, day, description, amount, payer, created_by, created_at, updated_at) VALUES (?1, '2026-01-01', 'Pizza', 100, ?2, ?2, 1, 1);
		INSERT INTO wbw_parts(expense_id, member_id, amount) VALUES (?1, ?2, 100);
		INSERT INTO wbw_payments(id, from_member, to_member, amount, created_by, created_at) VALUES (?1, ?2, ?2, 100, ?2, 1);
		INSERT INTO wbw_log(id, expense_id, by_member, action, at) VALUES (?1, ?1, ?2, 'aangemaakt', 1);`, base, m); err != nil {
		t.Fatal(err)
	}
}

func ownerOf(t *testing.T, conn *sql.DB, c OwnerColumn, member int) []sql.NullInt64 {
	t.Helper()
	rows, err := conn.Query(`SELECT `+c.Account+` FROM `+c.Table+` WHERE `+c.Member+` = ?`, member)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []sql.NullInt64
	for rows.Next() {
		var a sql.NullInt64
		if err := rows.Scan(&a); err != nil {
			t.Fatal(err)
		}
		out = append(out, a)
	}
	return out
}

func missingNone(t *testing.T, conn *sql.DB, when string) {
	t.Helper()
	miss, err := MissingOwners(context.Background(), conn)
	if err != nil {
		t.Fatal(err)
	}
	if len(miss) > 0 {
		t.Fatalf("%s: rows without their author's account: %v", when, miss)
	}
}

// Ownership step 2: every person-made table gets its account column,
// filled from the member's account for every row whose member has one, and
// kept filled by the triggers on insert, on a member merge and on a reclaim.
// A member row that goes leaves the account in place.
func TestOwnerAccountsMigration(t *testing.T) {
	ctx := context.Background()
	conn, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "old.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := migrateTo(ctx, conn, 107); err != nil {
		t.Fatal(err)
	}
	// Anna and Bram have accounts, Cas (an old member) has none.
	if _, err := conn.Exec(`INSERT INTO accounts(id) VALUES (10), (20), (30), (40);
		INSERT INTO workspaces(id, name) VALUES (1, 'Band');
		INSERT INTO members(id, workspace_id, display_name, account_id) VALUES (1, 1, 'Anna', 10), (2, 1, 'Bram', 20), (3, 1, 'Cas', NULL);`); err != nil {
		t.Fatal(err)
	}
	ownerRows(t, conn, 100, 1)
	ownerRows(t, conn, 200, 2)
	ownerRows(t, conn, 300, 3)
	if err := Migrate(ctx, conn); err != nil {
		t.Fatal(err)
	}
	missingNone(t, conn, "after the backfill")
	for _, c := range OwnerColumns {
		for member, want := range map[int]int64{1: 10, 2: 20, 3: 0} {
			got := ownerOf(t, conn, c, member)
			if len(got) == 0 {
				t.Fatalf("%s: no fixture row for member %d", c.Table, member)
			}
			for _, a := range got {
				if a.Int64 != want || a.Valid != (want != 0) {
					t.Fatalf("%s.%s of member %d = %v, want %d", c.Table, c.Account, member, a, want)
				}
			}
		}
	}

	// Every insert path that names only the member gets the account.
	if _, err := conn.Exec(`INSERT INTO members(id, workspace_id, display_name, account_id) VALUES (4, 1, 'Dirk', 30)`); err != nil {
		t.Fatal(err)
	}
	ownerRows(t, conn, 400, 4)
	missingNone(t, conn, "after new rows")
	for _, c := range OwnerColumns {
		if got := ownerOf(t, conn, c, 4); got[0].Int64 != 30 {
			t.Fatalf("new %s row: %v", c.Table, got)
		}
	}

	// A member merge moves rows to another member: the account follows.
	for _, c := range OwnerColumns {
		if _, err := conn.Exec(`UPDATE OR IGNORE ` + c.Table + ` SET ` + c.Member + ` = 2 WHERE ` + c.Member + ` = 4`); err != nil {
			t.Fatal(err)
		}
	}
	missingNone(t, conn, "after a member merge")

	// A reclaim moves a member to another account: its rows follow.
	if _, err := conn.Exec(`UPDATE members SET account_id = 40 WHERE id = 1`); err != nil {
		t.Fatal(err)
	}
	missingNone(t, conn, "after a reclaim")
	for _, c := range OwnerColumns {
		if got := ownerOf(t, conn, c, 1); got[0].Int64 != 40 {
			t.Fatalf("%s after a reclaim: %v", c.Table, got)
		}
	}

	// The member row goes (the member columns with a foreign key become
	// NULL): the person stays the owner.
	if _, err := conn.Exec(`DELETE FROM message_reactions WHERE member_id = 2; DELETE FROM members WHERE id = 2`); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`SELECT count(*) FROM messages WHERE id = 200 AND author_id IS NULL AND author_account = 20`,
		`SELECT count(*) FROM recordings WHERE id = 200 AND uploaded_by IS NULL AND owner_account = 20`,
		`SELECT count(*) FROM media WHERE id = 200 AND uploader_id IS NULL AND owner_account = 20`,
		`SELECT count(*) FROM revisions WHERE id = 200 AND author_id IS NULL AND author_account = 20`,
		`SELECT count(*) FROM conversations WHERE id = 200 AND created_by IS NULL AND owner_account = 20`,
		`SELECT count(*) FROM wbw_expenses WHERE id = 200 AND payer_account = 20 AND created_account = 20`,
	} {
		var n int
		if err := conn.QueryRow(q).Scan(&n); err != nil || n != 1 {
			t.Fatalf("%s: %d %v", q, n, err)
		}
	}
	var bad bool
	if err := conn.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)`).Scan(&bad); err != nil || bad {
		t.Fatalf("foreign key check: %v %v", bad, err)
	}
	var ok string
	if err := conn.QueryRow(`PRAGMA integrity_check`).Scan(&ok); err != nil || ok != "ok" {
		t.Fatalf("integrity: %s %v", ok, err)
	}
}
