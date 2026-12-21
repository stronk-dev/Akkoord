package store

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
)

func TestUpdateAdmission(t *testing.T) {
	ctx := t.Context()
	s, runner, _ := jobFixture(t)
	now := time.Date(2031, 1, 1, 23, 10, 0, 0, time.UTC)
	s.Now = func() time.Time { return now }
	var c UpdateCommand
	command := func(action string) any {
		t.Helper()
		c.Action = action
		v, err := s.Update(ctx, CLI, c)
		if err != nil {
			t.Fatalf("%s: %v", action, err)
		}
		return v
	}
	c.UpdatePolicy = UpdatePolicy{From: "22:00", Until: "05:00", Timezone: "UTC"}
	command("policy")
	c.UpdateOffer = UpdateOffer{Installation: "fixture", Tag: "v2031.01.01.2", Commit: strings.Repeat("a", 40), Manifest: strings.Repeat("b", 64), Artifact: strings.Repeat("c", 64), Targets: []string{"app", "disk"}, Expires: now.Add(8 * time.Hour).Unix(), Newer: true}
	c.Plan = command("publish").(UpdateStatus).Plan
	c.Target = "app"
	deny := func(reason string) {
		t.Helper()
		if g := command("reserve").(UpdateGrant); g.Ready || g.Reason != reason || g.Reservation != "" {
			t.Fatalf("expected %s, got %+v", reason, g)
		}
	}
	deny("approval")
	command("approve")
	deny("unknown")
	pulse := func(state string) {
		t.Helper()
		if err := s.UpdatePulse(ctx, func() string { return state }); err != nil {
			t.Fatal(err)
		}
	}
	pulse("session")
	deny("session")
	pulse("recording")
	deny("recording")
	pulse("")
	sqlRun := func(q string) {
		t.Helper()
		if _, err := s.DB.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	sqlRun("INSERT INTO events(workspace_id,day,part,kind) VALUES(1,'2031-01-02','middag','optreden')")
	deny("gig")
	sqlRun("UPDATE events SET state='geschrapt'")
	sqlRun("UPDATE recordings SET state='uploading' WHERE id=1")
	deny("upload")
	sqlRun("UPDATE recordings SET state='draft' WHERE id=1")
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "peaks"})
	j, err := runner.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	deny("work")
	if err = runner.Complete(ctx, j, 1); err != nil {
		t.Fatal(err)
	}
	reserve := func() {
		t.Helper()
		g := command("reserve").(UpdateGrant)
		if !g.Ready || g.Reservation == "" {
			t.Fatalf("reserve: %+v", g)
		}
		c.Reservation = g.Reservation
		deny("busy")
	}
	reserve()
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "proxy"})
	if _, err := runner.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("drain allowed work", err)
	}
	if err = s.AdmitActivity(ctx, "recording"); err != nil {
		t.Fatal(err)
	}
	if command("confirm").(UpdateGrant).Ready {
		t.Fatal("recording lost admission race")
	}
	now = now.Add(41 * time.Second)
	deny("unknown")
	pulse("")
	reserve()
	pulse("session")
	if command("confirm").(UpdateGrant).Ready {
		t.Fatal("late active session ignored")
	}
	pulse("")
	reserve()
	if !command("confirm").(UpdateGrant).Ready || command("confirm").(UpdateGrant).Ready {
		t.Fatal("switch must be granted once")
	}
	if err = s.AdmitActivity(ctx, "session"); !errors.Is(err, ErrUpdateBusy) {
		t.Fatal("new admission after switch", err)
	}
	c.Results = []UpdateResult{{Target: c.Target, State: "done"}}
	command("finish")
	c.Target = "disk"
	reserve()
	if !command("confirm").(UpdateGrant).Ready {
		t.Fatal("second target")
	}
	now = now.Add(16 * time.Minute)
	v := command("status").(UpdateStatus)
	if v.Reason != "partial" || v.Targets[0].State != "done" || v.Targets[1].State != "failed" {
		t.Fatalf("lost receipt %+v", v)
	}
	command("retry")
	pulse("")
	reserve()
	c.Results = []UpdateResult{{Target: c.Target, State: "offline"}}
	if command("finish").(UpdateStatus).Reason != "partial" {
		t.Fatal("offline target hidden")
	}
	command("retry")
	reserve()
	if !command("confirm").(UpdateGrant).Ready {
		t.Fatal("retry switch")
	}
	c.Results[0].State = "done"
	if command("finish").(UpdateStatus).Reason != "complete" {
		t.Fatal("completion")
	}
}

func TestUpdatePolicyWindow(t *testing.T) {
	s, _, _ := jobFixture(t)
	ctx := t.Context()
	c := UpdateCommand{UpdateOffer: UpdateOffer{Tag: "v2031.04.01", Installation: "k", Commit: strings.Repeat("0", 40), Manifest: strings.Repeat("a", 64), Artifact: strings.Repeat("b", 64), Targets: []string{"app"}}}
	// Summer time in Amsterdam. Check both ends of a visit, including
	// a confirmation close enough to run beyond the selected window.
	now := time.Date(2031, 4, 1, 0, 59, 59, 0, time.UTC)
	s.Now = func() time.Time { return now }
	c.Expires = now.Add(2 * time.Hour).Unix()
	c.Action = "publish"
	v, err := s.Update(ctx, CLI, c)
	if err != nil {
		t.Fatal(err)
	}
	c.Plan = v.(UpdateStatus).Plan
	c.Action = "approve"
	if _, err = s.Update(ctx, CLI, c); err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"window", "", "window", "expired"} {
		now = time.Date(2031, 4, 1, 0, 59, 59, 0, time.UTC).Add([]time.Duration{0, time.Second, time.Hour, 2 * time.Hour}[i])
		if err = s.UpdatePulse(ctx, func() string { return "" }); err != nil {
			t.Fatal(err)
		}
		c.Action = "status"
		v, err = s.Update(ctx, CLI, c)
		if err != nil || v.(UpdateStatus).Reason != want {
			t.Fatalf("%v: want %q got %v %v", now, want, v, err)
		}
	}
}

// A second process may read the same database while the app starts music.
// Whichever writer reaches SQLite first, the two cannot both win.
func TestUpdateAdmissionRace(t *testing.T) {
	ctx := t.Context()
	s, _, path := jobFixture(t)
	conn, err := db.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	now := time.Date(2031, 4, 1, 1, 30, 0, 0, time.UTC)
	s.Now = func() time.Time { return now }
	operator := &Store{DB: conn, Now: s.Now}
	c := UpdateCommand{UpdateOffer: UpdateOffer{Tag: "v2031.04.01", Installation: "k", Commit: strings.Repeat("0", 40), Manifest: strings.Repeat("a", 64), Artifact: strings.Repeat("b", 64), Targets: []string{"app"}, Expires: now.Add(time.Hour).Unix()}}
	invoke := func(action string) any {
		t.Helper()
		c.Action = action
		v, err := operator.Update(ctx, CLI, c)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	c.Plan = invoke("publish").(UpdateStatus).Plan
	invoke("approve")
	c.Target = "app"
	if err = s.UpdatePulse(ctx, func() string { return "" }); err != nil {
		t.Fatal(err)
	}
	g := invoke("reserve").(UpdateGrant)
	if !g.Ready {
		t.Fatal("not reserved", g.Reason)
	}
	c.Reservation = g.Reservation
	ch := make(chan error, 1)
	go func() { ch <- s.AdmitActivity(ctx, "session") }()
	granted := invoke("confirm").(UpdateGrant).Ready
	err = <-ch
	if granted && !errors.Is(err, ErrUpdateBusy) || !granted && err != nil {
		t.Fatalf("granted %t, admission %v", granted, err)
	}
}
