package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The CLI for long-unused accounts: the threshold, the list and a deletion
// with the typed word; an account that wrote recently is refused.
func TestAdminInactiveCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	old := time.Now().AddDate(-4, 0, 0).Unix()
	conn.Exec(`INSERT INTO accounts(id, created_at) VALUES (7, ?), (8, ?)`, old, old)
	conn.Exec(`INSERT INTO members(id, workspace_id, display_name, account_id) VALUES (70, ?, 'Anna', 7), (80, ?, 'Bas', 8)`, ws, ws)
	conn.Exec(`INSERT INTO songs(id, workspace_id, title) VALUES (1, ?, 'Haven')`, ws)
	if _, err := conn.Exec(`INSERT INTO revisions(song_id, author_id, body) VALUES (1, 80, 'x')`); err != nil {
		t.Fatal(err)
	}
	if as, err := st.InactiveAccounts(ctx, 0); err != nil || len(as) != 1 || as[0].ID != 7 {
		t.Fatalf("inactive = %+v %v", as, err)
	}
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	if err := run("set", "-inactive-months", "2"); err == nil {
		t.Fatal("2 months accepted")
	}
	if err := run("set", "-inactive-months", "36"); err != nil {
		t.Fatal(err)
	}
	if err := run("inactive", "-months", "12"); err != nil {
		t.Fatal(err)
	}
	if err := run("delete-inactive", "-account", "7"); err == nil {
		t.Fatal("deleted without -confirm")
	}
	if err := run("delete-inactive", "-account", "8", "-confirm", "verwijderen"); err != store.ErrNotInactive {
		t.Fatalf("Bas wrote today: %v", err)
	}
	if err := run("delete-inactive", "-account", "7", "-confirm", "verwijderen"); err != nil {
		t.Fatal(err)
	}
	conn, _ = dbtest.Open(ctx, path)
	defer conn.Close()
	st = &store.Store{DB: conn}
	if st.InactiveMonths(ctx) != 36 {
		t.Fatal("threshold not saved")
	}
	var gone bool
	conn.QueryRow(`SELECT deleted_at IS NOT NULL FROM accounts WHERE id = 7`).Scan(&gone)
	if !gone {
		t.Fatal("Anna not deleted")
	}
	var actor string
	conn.QueryRow(`SELECT actor_name FROM admin_log WHERE action = 'account_delete_inactive'`).Scan(&actor)
	if actor != store.CLI.Name {
		t.Fatalf("audit actor = %q", actor)
	}
}
