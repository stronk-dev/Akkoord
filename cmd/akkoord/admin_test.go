package main

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The CLI: grant, revoke (never the last admin), list, claim, pauses and the
// audit log ("CLI").
func TestAdminCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := db.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	conn.Exec(`INSERT INTO accounts(id) VALUES (7), (8)`)
	conn.Exec(`INSERT INTO members(workspace_id, display_name, account_id) VALUES (?, 'Anna', 7), (?, 'Bas', 8)`, ws, ws)
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	if err := run("grant", "-account", "7"); err != nil {
		t.Fatal(err)
	}
	if err := run("grant", "-account", "8"); err != nil {
		t.Fatal(err)
	}
	if err := run("revoke", "-account", "8"); err != nil {
		t.Fatal(err)
	}
	if err := run("revoke", "-account", "7"); err != store.ErrLastAdmin {
		t.Fatalf("last admin = %v", err)
	}
	if err := run("list", "-q", "anna"); err != nil {
		t.Fatal(err)
	}
	if err := run("claim"); err != nil {
		t.Fatal(err)
	}
	if err := run("pause", "-what", "invites", "-message", "Even dicht"); err != nil {
		t.Fatal(err)
	}
	if err := run("pause", "-what", "nope"); err == nil {
		t.Fatal("unknown pause accepted")
	}
	if err := run("band", "-id", "1", "-status", "readonly", "-reason", "plan", "-note", "Plan verlopen"); err != nil {
		t.Fatal(err)
	}
	if err := run("band", "-id", "1", "-status", "kapot"); err == nil {
		t.Fatal("bad status accepted")
	}
	if c, err := db.Open(ctx, path); err == nil {
		l, _ := (&store.Store{DB: c}).BandLimits(ctx, 1)
		c.Close()
		if l.Status.State != "readonly" || l.Status.Reason != "plan" || l.Status.Note != "Plan verlopen" {
			t.Fatalf("status = %+v", l.Status)
		}
	}
	if err := run("band", "-id", "1", "-unpause"); err != nil {
		t.Fatal(err)
	}
	if err := run("band", "-id", "1", "-badges", "officieel", "-allow", "-plan", "plus"); err != nil {
		t.Fatal(err)
	}
	conn, _ = db.Open(ctx, path)
	defer conn.Close()
	st = &store.Store{DB: conn}
	if !st.IsAdmin(ctx, 7) || st.IsAdmin(ctx, 8) {
		t.Fatal("admin flags wrong")
	}
	if on, msg := st.Paused(ctx, store.PauseInvites); !on || msg != "Even dicht" {
		t.Fatal("pause not set")
	}
	if l, _ := st.BandLimits(ctx, 1); !l.Allowed || l.Plan.Key != "plus" || l.Status.State != "active" {
		t.Fatalf("band = %+v", l)
	}
	log, _ := st.AdminLog(ctx, 50)
	acts := map[string]bool{}
	for _, e := range log {
		if e.Actor != "CLI" {
			t.Fatalf("actor = %q", e.Actor)
		}
		acts[e.Action] = true
	}
	for _, a := range []string{"admin_grant", "admin_revoke", "admin_claim_code", "pause", "band_badges", "band_allow", "band_plan", "band_status"} {
		if !acts[a] {
			t.Fatalf("log lacks %s: %+v", a, log)
		}
	}
}
