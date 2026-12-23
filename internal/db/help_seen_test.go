package db

import (
	"database/sql"
	"path/filepath"
	"testing"
)

// Hoe werkt dit? (F17): the accounts that exist when the help tables land
// get "Uitleg bij het eerste bezoek" off (leader, 22 Dec 2026: the
// explanation opens by itself only for new accounts); an account made
// afterwards has no row and so the default, on.
func TestHelpSeenMigrationKeepsExistingAccountsQuiet(t *testing.T) {
	ms, err := migrations()
	if err != nil {
		t.Fatal(err)
	}
	at := 0
	for _, m := range ms {
		if m.name[5:] == "help_seen.sql" {
			at = m.version
		}
	}
	if at == 0 {
		t.Fatal("no help_seen migration")
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "upgrade.db")+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = migrateTo(t.Context(), db, at-1); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`INSERT INTO accounts(id) VALUES(10),(20)`); err != nil {
		t.Fatal(err)
	}
	if err = Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`INSERT INTO accounts(id) VALUES(30)`); err != nil {
		t.Fatal(err)
	}
	var n, off int
	if err = db.QueryRow(`SELECT count(*), coalesce(sum(auto = 0), 0) FROM help_pref`).Scan(&n, &off); err != nil || n != 2 || off != 2 {
		t.Fatalf("existing accounts: %d rows, %d off (%v); want 2 and 2", n, off, err)
	}
	var newer int
	db.QueryRow(`SELECT count(*) FROM help_pref WHERE account_id = 30`).Scan(&newer)
	if newer != 0 {
		t.Fatal("a new account got a setting row: it should have the default (on)")
	}
	if _, err = db.Exec(`INSERT INTO help_seen(account_id, place, seen_at) VALUES (10, 'liedjes', 1); DELETE FROM accounts WHERE id = 10`); err != nil {
		t.Fatal(err)
	}
	db.QueryRow(`SELECT (SELECT count(*) FROM help_seen) + (SELECT count(*) FROM help_pref WHERE account_id = 10)`).Scan(&n)
	if n != 0 {
		t.Fatal("deleting an account keeps its help rows")
	}
}
