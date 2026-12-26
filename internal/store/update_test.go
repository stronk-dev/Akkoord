package store

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/version"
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
	c.UpdateOffer = UpdateOffer{Installation: "fixture", Tag: "v2031.01.01.2", Commit: strings.Repeat("a", 64), Manifest: strings.Repeat("b", 64), Artifact: strings.Repeat("c", 64), Targets: []string{"app", "disk"}, Expires: now.Add(8 * time.Hour).Unix(), Newer: true}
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
	conn, err := dbtest.Open(ctx, path)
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

func TestUpdateSwitchDeadline(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	now := time.Date(2031, 4, 1, 1, 20, 0, 0, time.UTC)
	s.Now = func() time.Time { return now }
	c := UpdateCommand{UpdateOffer: UpdateOffer{Tag: "v2031.04.01", Installation: "k", Commit: strings.Repeat("0", 40), Manifest: strings.Repeat("a", 64), Artifact: strings.Repeat("b", 64), Targets: []string{"app"}, Expires: now.Add(4 * time.Minute).Unix()}}
	invoke := func(action string) any {
		t.Helper()
		c.Action = action
		if err := s.UpdatePulse(ctx, func() string { return "" }); err != nil {
			t.Fatal(err)
		}
		v, err := s.Update(ctx, CLI, c)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	c.Plan = invoke("publish").(UpdateStatus).Plan
	invoke("approve")
	c.Target = "app"
	reserve := func() {
		t.Helper()
		g := invoke("reserve").(UpdateGrant)
		if !g.Ready || g.SwitchBy != 0 {
			t.Fatal("reservation is not a switch", g)
		}
		c.Reservation = g.Reservation
	}
	deny := func(reason string) {
		t.Helper()
		g := invoke("confirm").(UpdateGrant)
		if g.Ready || g.SwitchBy != 0 || g.Reason != reason {
			t.Fatalf("expected %s, got %+v", reason, g)
		}
	}
	reserve()
	now = now.Add(-time.Second)
	deny("unknown")
	now = now.Add(time.Second)
	deny("busy")
	reserve()
	now = now.Add(90 * time.Second)
	deny("busy")
	now = time.Unix(c.Expires-30, 0)
	reserve()
	now = now.Add(11 * time.Second)
	deny("expired")
	c.Expires = now.Add(time.Minute).Unix()
	c.Plan = invoke("publish").(UpdateStatus).Plan
	invoke("approve")
	reserve()
	now = now.Add(40 * time.Second)
	g := invoke("confirm").(UpdateGrant)
	if !g.Ready || g.SwitchBy != now.Unix()+20 || g.SwitchBy != c.Expires {
		t.Fatal("wrong deadline", g)
	}
	now = time.Unix(g.SwitchBy-1, 0)
	if err := s.AdmitActivity(ctx, "recording"); !errors.Is(err, ErrUpdateBusy) {
		t.Fatal("premature admission", err)
	}
	now = now.Add(time.Second)
	if err := s.AdmitActivity(ctx, "recording"); err != nil {
		t.Fatal("expired gate blocked a recording", err)
	}
}

// The Compose helper's request, its reports and the admin notes of an offer.
func TestUpdateRequestHelperAndAdminNotes(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	now := time.Date(2031, 1, 1, 23, 10, 0, 0, time.UTC)
	s.Now = func() time.Time { return now }
	run := func(a Actor, c UpdateCommand) (UpdateStatus, error) {
		v, err := s.Update(ctx, a, c)
		st, _ := v.(UpdateStatus)
		return st, err
	}
	var admin int64
	if err := s.DB.QueryRow(`INSERT INTO accounts DEFAULT VALUES RETURNING id`).Scan(&admin); err != nil {
		t.Fatal(err)
	}
	s.DB.Exec(`UPDATE accounts SET admin_at=1 WHERE id=?`, admin)
	web := Actor{Account: admin}
	// Only the designated admin may ask for a release.
	if _, err := run(web, UpdateCommand{UpdateRequest: UpdateRequest{Action: "request", Version: "v2031.01.02"}}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("an undesignated admin cannot ask: %v", err)
	}
	st, _ := run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "designate"}, Account: admin})
	if _, err := run(web, UpdateCommand{UpdateRequest: UpdateRequest{Action: "request", Version: "latest", Rev: st.Rev}}); !errors.Is(err, ErrUpdateRequest) {
		t.Fatalf("only a release tag: %v", err)
	}
	st, err := run(web, UpdateCommand{UpdateRequest: UpdateRequest{Action: "request", Version: "v2031.01.02", Rev: st.Rev}})
	if err != nil || st.Request != "v2031.01.02" {
		t.Fatalf("the request is recorded: %+v %v", st, err)
	}
	// A helper report keeps the revision, so an open confirmation stays valid.
	rev := st.Rev
	st, err = run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "helper"}, Helper: &HelperReport{Step: "pulling", Running: "v2031.01.01"}})
	if err != nil || st.Rev != rev || st.Helper == nil || !st.Helper.Connected || st.Helper.Step != "pulling" || st.Request == "" {
		t.Fatalf("the helper is seen: %+v %v", st, err)
	}
	if _, err := run(web, UpdateCommand{UpdateRequest: UpdateRequest{Action: "helper"}, Helper: &HelperReport{Step: "idle"}}); err == nil {
		t.Fatal("the browser cannot pose as the helper")
	}
	if _, err := run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "helper"}, Helper: &HelperReport{Step: "idle", Problem: "anything"}}); !errors.Is(err, ErrUpdateRequest) {
		t.Fatalf("only known problems: %v", err)
	}
	// A problem with the asked release answers the request.
	st, _ = run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "helper"}, Helper: &HelperReport{Step: "idle", Problem: "pull", Tag: "v2031.01.02"}})
	if st.Request != "" || st.Helper.Problem != "pull" {
		t.Fatalf("the request is answered: %+v", st)
	}
	now = now.Add(3 * time.Minute)
	if st, _ = run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "status"}}); st.Helper.Connected || st.Helper.Ago != 180 {
		t.Fatalf("a helper not heard from for two minutes is not connected: %+v", st.Helper)
	}
	// Offers: admin notes up to the offered tag, Dutch required, bounded.
	offer := UpdateOffer{Installation: "compose", Tag: "v2031.01.02", Manifest: strings.Repeat("b", 64), Artifact: strings.Repeat("c", 64),
		Targets: []string{"app"}, Expires: now.Add(time.Hour).Unix(), Newer: true}
	note := func(v, nl string) version.AdminNote {
		return version.AdminNote{Version: v, Text: map[string]string{"nl": nl}}
	}
	for _, bad := range [][]version.AdminNote{
		{note("v2031.01.03", "Later dan het aanbod.")},
		{note("v2031.01.02", "")},
		{note("Onuitgebracht", "Geen versie.")},
		{note("v2031.01.02", strings.Repeat("x", version.MaxNoteRunes+1))},
		{{Version: "v2031.01.02", Text: map[string]string{"nl": "x", "es": "y"}}},
	} {
		o := offer
		o.AdminNotes = bad
		if _, err := run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "publish"}, UpdateOffer: o}); !errors.Is(err, ErrUpdateRequest) {
			t.Fatalf("%+v is refused: %v", bad, err)
		}
	}
	offer.AdminNotes = []version.AdminNote{{Version: "v2031.01.02", Action: true, Text: map[string]string{"nl": "Eerst de back-up.", "en": "Backup first."}}}
	st, err = run(CLI, UpdateCommand{UpdateRequest: UpdateRequest{Action: "publish"}, UpdateOffer: offer})
	if err != nil || len(st.AdminNotes) != 1 || !st.AdminNotes[0].Action || st.AdminNotes[0].Text["en"] != "Backup first." {
		t.Fatalf("the notes reach Beheer without a commit (the helper knows the image): %+v %v", st, err)
	}
	if st, _ = run(web, UpdateCommand{UpdateRequest: UpdateRequest{Action: "request", Version: "v2031.01.02", Rev: st.Rev}}); st.Request != "" {
		t.Fatalf("asking for the offered version records nothing: %+v", st)
	}
}

// Wie beslist over updates (A2 OPR-12): while nobody decides, any admin
// takes it from a fresh session, also with more admins and without the
// helper; the one who decides hands it to another admin, who confirms; the
// one asked hears it in the bell; every admin sees who decides.
func TestUpdateWhoDecides(t *testing.T) {
	ctx := t.Context()
	s, _, _ := jobFixture(t)
	now := time.Date(2031, 1, 1, 23, 10, 0, 0, time.UTC)
	s.Now = func() time.Time { return now }
	run := func(a Actor, c UpdateCommand) (UpdateStatus, error) {
		v, err := s.Update(ctx, a, c)
		st, _ := v.(UpdateStatus)
		return st, err
	}
	newAdmin := func(name string) Actor {
		var id int64
		if err := s.DB.QueryRow(`INSERT INTO accounts(admin_at, username) VALUES (1, ?) RETURNING id`, name).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return Actor{Account: id, Name: name}
	}
	status := func(a Actor) UpdateStatus {
		t.Helper()
		st, err := run(a, UpdateCommand{UpdateRequest: UpdateRequest{Action: "status"}})
		if err != nil {
			t.Fatal(err)
		}
		return st
	}
	act := func(a Actor, action string, rev, admin int64) (UpdateStatus, error) {
		return run(a, UpdateCommand{UpdateRequest: UpdateRequest{Action: action, Rev: rev, Admin: admin}})
	}
	robin, kim := newAdmin("robin"), newAdmin("kim")
	// Nobody decides yet: both may take it, no helper needed; each sees the other to ask.
	st := status(robin)
	if st.Claim != "self" || st.Decider != nil || len(st.Admins) != 1 || st.Admins[0].Name != "kim" {
		t.Fatalf("nobody decides: %+v", st)
	}
	if _, err := act(robin, "propose", st.Rev, robin.Account); !errors.Is(err, ErrNotFound) {
		t.Fatalf("asking yourself is taking it: %v", err)
	}
	// Robin asks Kim. Kim hears it in the bell; Robin cannot accept for Kim.
	st, err := act(robin, "propose", st.Rev, kim.Account)
	if err != nil || st.Proposal == nil || !st.Proposal.ByMe || st.Proposal.To.Name != "kim" {
		t.Fatalf("asked: %+v %v", st, err)
	}
	var bell int
	s.DB.QueryRow(`SELECT count(*) FROM scene_notices WHERE account_id=? AND kind='server' AND what='update_ask' AND band_name='robin' AND read_at IS NULL`, kim.Account).Scan(&bell)
	if bell != 1 {
		t.Fatalf("Kim's bell: %d", bell)
	}
	if _, err := act(robin, "accept", st.Rev, 0); !errors.Is(err, ErrNotFound) {
		t.Fatalf("only the one asked accepts: %v", err)
	}
	ks := status(kim)
	if ks.Proposal == nil || !ks.Proposal.Mine || ks.Proposal.By.Name != "robin" {
		t.Fatalf("Kim sees the question: %+v", ks)
	}
	ks, err = act(kim, "accept", ks.Rev, 0)
	if err != nil || !ks.Designated || ks.Proposal != nil || ks.Claim != "" || ks.Decider == nil || ks.Decider.Name != "kim" {
		t.Fatalf("Kim decides: %+v %v", ks, err)
	}
	s.DB.QueryRow(`SELECT count(*) FROM scene_notices WHERE kind='server' AND what='update_ask' AND read_at IS NULL`).Scan(&bell)
	if bell != 0 {
		t.Fatal("the question stays in the bell after the answer")
	}
	// Robin sees who decides, may not take it over or ask someone else.
	st = status(robin)
	if st.Designated || st.Claim != "" || st.Decider == nil || st.Decider.Name != "kim" || len(st.Admins) != 0 {
		t.Fatalf("Robin sees Kim decides: %+v", st)
	}
	if _, err := act(robin, "claim", st.Rev, 0); !errors.Is(err, ErrNotFound) {
		t.Fatalf("no taking over: %v", err)
	}
	if _, err := act(robin, "propose", st.Rev, robin.Account); !errors.Is(err, ErrNotFound) {
		t.Fatalf("no asking while Kim decides: %v", err)
	}
	// Kim hands it back; Robin declines; Kim still decides.
	ks, err = act(kim, "propose", st.Rev, robin.Account)
	if err != nil || ks.Proposal == nil {
		t.Fatalf("Kim asks Robin: %+v %v", ks, err)
	}
	if _, err := act(robin, "decline", ks.Rev, 0); err != nil {
		t.Fatal(err)
	}
	if ks = status(kim); !ks.Designated || ks.Proposal != nil {
		t.Fatalf("declined: Kim still decides: %+v", ks)
	}
	// Kim is no longer an admin: nobody decides, Robin may take it.
	s.DB.Exec(`UPDATE accounts SET admin_at=NULL WHERE id=?`, kim.Account)
	st = status(robin)
	if st.Claim != "self" || st.Decider != nil {
		t.Fatalf("the one who decided left: %+v", st)
	}
	if _, err := act(robin, "claim", st.Rev+1, 0); !errors.Is(err, ErrStale) {
		t.Fatalf("a stale revision: %v", err)
	}
	st, err = act(robin, "claim", st.Rev, 0)
	if err != nil || !st.Designated || st.Claim != "" || st.Auto {
		t.Fatalf("Robin decides: %+v %v", st, err)
	}
	var n int
	s.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action IN ('update_claim','update_propose','update_accept','update_decline')`).Scan(&n)
	if n != 5 {
		t.Fatalf("audit lines: %d", n)
	}
	if _, err := act(CLI, "claim", st.Rev, 0); err == nil {
		t.Fatal("the CLI designates, it does not claim")
	}
}
