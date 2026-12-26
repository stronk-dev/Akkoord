package main

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The CLI: grant, revoke (never the last admin), list, claim, pauses and the
// audit log ("CLI").
func TestAdminCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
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
	if c, err := dbtest.Open(ctx, path); err == nil {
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
	conn, _ = dbtest.Open(ctx, path)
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

// The moderation CLI: the queue, an action with its statement of reasons and
// mod_log, lifting probation and a freeze.
func TestModerationCLI(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	conn.Exec(`INSERT INTO accounts(id) VALUES (7), (8)`)
	conn.Exec(`INSERT INTO members(id, workspace_id, display_name, account_id) VALUES (70, ?, 'Anna', 7), (80, ?, 'Bas', 8)`, ws, ws)
	id, err := st.AddReport(ctx, store.Report{Kind: "member", Target: 80, TargetLabel: "Bas · Wolven", Reporter: "Anna · Wolven", Category: "spam", TargetAccount: 8, TargetMember: 80, TargetWS: ws, ReporterAcct: 7})
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	for _, args := range [][]string{{"reports"}, {"report", "-id", itoa(id), "-action", "freeze", "-days", "3", "-why", "reclame"},
		{"modlog"}, {"trust", "-account", "8", "-lift-probation", "-unfreeze"}, {"invites"}} {
		if err := run(args...); err != nil {
			t.Fatalf("%v: %v", args, err)
		}
	}
	if err := run("report", "-id", itoa(id)); err == nil {
		t.Fatal("report without -action accepted")
	}
	conn, _ = dbtest.Open(ctx, path)
	defer conn.Close()
	st = &store.Store{DB: conn}
	if st.FrozenUntil(ctx, 8) != 0 || st.ProbationUntil(ctx, 8) != 0 {
		t.Fatal("trust -lift-probation -unfreeze did nothing")
	}
	log, _ := st.ModLog(ctx, 10)
	if len(log) != 3 || log[2].Action != "freeze" || log[2].Actor != "CLI" || log[2].Reason != "reclame" {
		t.Fatalf("modlog = %+v", log)
	}
	alerts, _ := st.Alerts(ctx, 8, "")
	if len(alerts) == 0 || alerts[len(alerts)-1].Kind != "mod_action" {
		t.Fatalf("alerts = %+v", alerts)
	}
}

func itoa(n int64) string { return fmt.Sprint(n) }

// set push off|on: browser notifications through push services, server-wide.
func TestAdminSetPush(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	if err := run("set", "push", "maybe"); err == nil {
		t.Fatal("set push maybe accepted")
	}
	if err := run("set", "push", "off"); err != nil {
		t.Fatal(err)
	}
	c, _ := dbtest.Open(ctx, path)
	st := &store.Store{DB: c}
	if !st.PushOff(ctx) || st.Config(ctx).Push {
		t.Fatal("push still on")
	}
	c.Close()
	if err := run("set", "push", "on"); err != nil {
		t.Fatal(err)
	}
	c, _ = dbtest.Open(ctx, path)
	defer c.Close()
	if (&store.Store{DB: c}).PushOff(ctx) {
		t.Fatal("push still off")
	}
}

// set version_check on|off: the optional version check, off by default.
func TestAdminSetVersionCheck(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if (&store.Store{DB: conn}).VersionCheckOn(ctx) {
		t.Fatal("on by default")
	}
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	if err := run("set", "version_check", "daily"); err == nil {
		t.Fatal("set version_check daily accepted")
	}
	for _, v := range []string{"on", "off"} {
		if err := run("set", "version_check", v); err != nil {
			t.Fatal(err)
		}
		c, _ := dbtest.Open(ctx, path)
		on := (&store.Store{DB: c}).VersionCheckOn(ctx)
		c.Close()
		if on != (v == "on") {
			t.Fatalf("set %s: on=%v", v, on)
		}
	}
}

// set public_agenda off|on: the public agenda and its feeds, server-wide.
func TestAdminSetPublicAgenda(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	run := func(args ...string) error { return admin(append(args, "-data", path)) }
	if err := run("set", "public_agenda", "maybe"); err == nil {
		t.Fatal("set public_agenda maybe accepted")
	}
	if err := run("set", "public_agenda", "off"); err != nil {
		t.Fatal(err)
	}
	c, _ := dbtest.Open(ctx, path)
	st := &store.Store{DB: c}
	if !st.PublicAgendaOff(ctx) || st.Config(ctx).PublicAgenda {
		t.Fatal("public agenda still on")
	}
	c.Close()
	if err := run("set", "public_agenda", "on"); err != nil {
		t.Fatal(err)
	}
	c, _ = dbtest.Open(ctx, path)
	defer c.Close()
	if (&store.Store{DB: c}).PublicAgendaOff(ctx) {
		t.Fatal("public agenda still off")
	}
}

func TestAdminSetMusicianPages(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "t.db")
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	for _, value := range []string{"off", "on"} {
		if err := admin([]string{"set", "musician_pages", value, "-data", path}); err != nil {
			t.Fatal(err)
		}
		conn, err := dbtest.Open(ctx, path)
		if err != nil {
			t.Fatal(err)
		}
		got := (&store.Store{DB: conn}).MusicianPagesOn(ctx)
		conn.Close()
		if got != (value == "on") {
			t.Fatalf("set %s: got %v", value, got)
		}
	}
}
