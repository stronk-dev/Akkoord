package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The CLI equivalents of Beheer → Inrichten → Server overdragen of stoppen: plan,
// show and cancel a shutdown; export the settings; hand admin over.
func TestAdminShutdownCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	conn.Exec(`INSERT INTO accounts(id, created_at) VALUES (7, unixepoch()), (8, unixepoch())`)
	conn.Exec(`INSERT INTO members(id, workspace_id, display_name, account_id) VALUES (70, ?, 'Anna', 7), (80, ?, 'Bas', 8)`, ws, ws)
	if err := st.SetAdmin(ctx, store.CLI, 7, true); err != nil {
		t.Fatal(err)
	}
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	day := func(d int) string { return time.Now().AddDate(0, 0, d).Format(time.DateOnly) }

	if err := run("shutdown", "-readonly", day(-1), "-final", day(30), "-message", "Wij stoppen"); err == nil {
		t.Fatal("a read-only date in the past was accepted")
	}
	if err := run("shutdown", "-readonly", day(10), "-final", day(30), "-message", "Wij stoppen"); err != nil {
		t.Fatal(err)
	}
	for _, c := range []string{"shutdown", "status", "handover-check", "card", "export-settings"} {
		if err := run(c); err != nil {
			t.Fatalf("%s: %v", c, err)
		}
	}
	if err := run("handover", "-account", "8"); err == nil {
		t.Fatal("handover without -from accepted")
	}
	if err := run("handover", "-account", "8", "-from", "7"); err != nil {
		t.Fatal(err)
	}
	if err := run("shutdown", "-cancel"); err != nil {
		t.Fatal(err)
	}

	conn, _ = dbtest.Open(ctx, path)
	defer conn.Close()
	st = &store.Store{DB: conn}
	if st.ShutdownPlan(ctx) != nil {
		t.Fatal("still planned after -cancel")
	}
	if st.IsAdmin(ctx, 7) || !st.IsAdmin(ctx, 8) {
		t.Fatal("handover did not move admin")
	}
	log, _ := st.AdminLog(ctx, 10)
	seen := map[string]bool{}
	for _, e := range log {
		if e.Actor == "CLI" {
			seen[e.Action] = true
		}
	}
	for _, a := range []string{"shutdown", "shutdown_cancel", "admin_handover"} {
		if !seen[a] {
			t.Fatalf("no %s by CLI in the log: %+v", a, log)
		}
	}
}
