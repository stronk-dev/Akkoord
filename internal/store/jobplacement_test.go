package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
	"testing"
)

// Placement per kind decides which lane may lease a derivation job.
func TestJobPlacementClaims(t *testing.T) {
	ctx := context.Background()
	s, local, _ := jobFixture(t)
	var remote []string
	local.Remote = func() []string { return remote }
	worker := LocalRunner{Store: s, Kinds: []string{"peaks", "proxy", "mprep"}, ID: "worker", Limit: 2, Worker: true}
	// The mode follows from the holders (SetDuty); here it is set directly
	// to test the claim rule per mode, and the delay through SetJobReserve.
	set := func(mode string, fallback int64) {
		t.Helper()
		var rev int64
		s.DB.Exec(`UPDATE placement SET mode=? WHERE subject='job:peaks'`, mode)
		s.DB.QueryRow(`SELECT rev FROM placement WHERE subject='job:peaks'`).Scan(&rev)
		if _, err := s.SetJobReserve(ctx, Actor{}, "peaks", fallback, rev); err != nil {
			t.Fatal(err)
		}
	}
	none := func(r LocalRunner, why string) {
		t.Helper()
		if j, err := r.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
			t.Fatalf("%s: claimed %+v %v", why, j, err)
		}
	}
	claims := func(r LocalRunner, why string) Job {
		t.Helper()
		j, err := r.Claim(ctx)
		if err != nil || j.Kind != "peaks" {
			t.Fatalf("%s: %+v %v", why, j, err)
		}
		if err := r.Yield(ctx, j, 0); err != nil {
			t.Fatal(err)
		}
		return j
	}
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "peaks"})

	set("app", 60)
	remote = []string{"peaks"}
	none(worker, "app: the worker")
	claims(local, "app: this server")

	set("worker", 60)
	remote = nil
	none(local, "worker: this server, no worker")
	claims(worker, "worker: the worker")

	set("auto", 60)
	remote = []string{"peaks"}
	none(local, "auto with a fresh worker: this server waits")
	j := claims(worker, "auto: the worker")
	if j.RunnerID != "worker" {
		t.Fatalf("runner %q", j.RunnerID)
	}
	remote = nil
	claims(local, "auto with the worker stale: this server at once")

	// The worker stays fresh but busy: this server takes over after the delay.
	remote = []string{"peaks"}
	none(local, "auto, busy worker, before the delay")
	s.DB.Exec(`UPDATE jobs SET created_at=created_at-61000 WHERE kind='peaks'`)
	claims(local, "auto, busy worker, after the delay")

	// A stale revision is refused.
	if _, err := s.SetJobReserve(ctx, Actor{}, "peaks", 60, 1); !errors.Is(err, ErrStale) {
		t.Fatalf("stale rev: %v", err)
	}
	if _, err := s.SetJobReserve(ctx, Actor{}, "peaks", -5, 99); !errors.Is(err, ErrBadPlacement) {
		t.Fatalf("bad delay: %v", err)
	}
	var logged int
	s.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action='job_placement'`).Scan(&logged)
	if logged != 3 {
		t.Fatalf("audit entries %d", logged)
	}
}

// A photo whose location could not be removed never leaves this server.
func TestWarnMediaStaysLocal(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO media(id,workspace_id,day,kind,state,size,warn,created_at,updated_at) VALUES(7,1,'2026-01-02','photo','processing',10,'meta',0,0)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.Exec(`UPDATE placement SET mode='worker' WHERE subject='job:mprep'`); err != nil {
		t.Fatal(err)
	}
	mustJob(t, s, JobSpec{Workspace: 1, Media: 7, Kind: "mprep"})
	worker := LocalRunner{Store: s, Kinds: []string{"mprep"}, ID: "worker", Limit: 1, Worker: true}
	if j, err := worker.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("offered a Warn item to the worker: %+v %v", j, err)
	}
	s.DB.Exec(`UPDATE media SET warn='' WHERE id=7`)
	if j, err := worker.Claim(ctx); err != nil || j.Media != 7 {
		t.Fatalf("clean item: %+v %v", j, err)
	}
}

// Run data and reason codes are recorded for estimates and the console.
func TestJobRunData(t *testing.T) {
	ctx := context.Background()
	s, r, _ := jobFixture(t)
	s.DB.Exec(`UPDATE recordings SET duration=42 WHERE id=1`)
	mustJob(t, s, JobSpec{Workspace: 1, Recording: 1, Kind: "proxy"})
	j, err := r.Claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.FailReason(ctx, j, "processing failed", "decode", true); err != nil {
		t.Fatal(err)
	}
	var units float64
	var reason string
	var started int64
	s.DB.QueryRow(`SELECT units,reason,started_at FROM jobs WHERE id=?`, j.ID).Scan(&units, &reason, &started)
	if units != 42 || reason != "decode" || started == 0 {
		t.Fatalf("units %v reason %q started %d", units, reason, started)
	}
	rows, _ := s.AdminJobs(ctx)
	if len(rows) != 1 || rows[0].Reason != "decode" || rows[0].Runner != "local" {
		t.Fatalf("admin %+v", rows)
	}
}

// Duties: one machine per data class, rev fencing, a class in use stays,
// a job duty turns "this server" into "automatic", revocation drops all.
func TestMachineDuties(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	for _, id := range []string{"m_kelder", "m_zolder"} {
		if _, err := s.DB.Exec(`INSERT INTO machines(id,name,created_at) VALUES(?,?,1)`, id, id[2:]); err != nil {
			t.Fatal(err)
		}
	}
	rev := func(id string) (r int64) {
		s.DB.QueryRow(`SELECT rev FROM machines WHERE id=?`, id).Scan(&r)
		return
	}
	free := func(*sql.Tx) (bool, error) { return false, nil }
	busy := func(*sql.Tx) (bool, error) { return true, nil }
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "class:recordings", true, rev("m_kelder")+1, nil); !errors.Is(err, ErrStale) {
		t.Fatal("stale rev accepted", err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "class:media", true, -1, nil); !errors.Is(err, ErrDuty) {
		t.Fatal("unknown class accepted", err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "class:recordings", true, rev("m_kelder"), nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_zolder", "class:recordings", true, -1, nil); !errors.Is(err, ErrDutyHeld) {
		t.Fatal("second holder of a class", err)
	}
	if h, _ := s.ClassHolder(ctx, "recordings"); h != "m_kelder" {
		t.Fatal("holder", h)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "class:recordings", false, -1, busy); !errors.Is(err, ErrDutyInUse) {
		t.Fatal("removed a class in use", err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "class:recordings", false, -1, free); err != nil {
		t.Fatal(err)
	}
	var mode string
	s.DB.QueryRow(`SELECT mode FROM placement WHERE subject='class:recordings'`).Scan(&mode)
	if mode != "app" {
		t.Fatal("class back on this server", mode)
	}
	for _, id := range []string{"m_kelder", "m_zolder"} {
		if _, err := s.SetDuty(ctx, CLI, id, "job:peaks", true, -1, nil); err != nil {
			t.Fatal(err)
		}
	}
	s.DB.QueryRow(`SELECT mode FROM placement WHERE subject='job:peaks'`).Scan(&mode)
	if mode != "auto" {
		t.Fatal("a job duty should make the kind automatic", mode)
	}
	ps, _ := s.JobPlacements(ctx)
	for _, p := range ps {
		if p.Kind == "peaks" && strings.Join(p.Machines, ",") != "app,m_kelder,m_zolder" {
			t.Fatal("this server and both machines listed", p)
		}
	}
	if _, err := s.RevokeMachine(ctx, CLI, "m_kelder", -1); err != nil {
		t.Fatal(err)
	}
	d, _ := s.Duties(ctx)
	if len(d["m_kelder"]) != 0 || len(d["m_zolder"]) != 1 || len(d[AppMachine]) == 0 {
		t.Fatal("revocation keeps duties", d)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:peaks", true, -1, nil); err == nil {
		t.Fatal("a revoked machine got a duty")
	}
}

// Pausing keeps a machine's duties, is fenced on its revision, survives a
// reopened database, and resumes with one call.
func TestMachinePause(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO machines(id,name,created_at) VALUES('m_kelder','kelder',1)`); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:peaks", true, -1, nil); err != nil {
		t.Fatal(err)
	}
	m, _ := s.MachineByID(ctx, "m_kelder")
	if _, err := s.PauseMachine(ctx, CLI, "m_kelder", true, m.Rev+1); !errors.Is(err, ErrStale) {
		t.Fatalf("stale rev: %v", err)
	}
	if _, err := s.PauseMachine(ctx, CLI, "m_nobody", true, -1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown: %v", err)
	}
	rev, err := s.PauseMachine(ctx, CLI, "m_kelder", true, m.Rev)
	if err != nil || rev != m.Rev+1 {
		t.Fatalf("pause %d %v", rev, err)
	}
	// Pausing twice changes nothing.
	if again, err := s.PauseMachine(ctx, CLI, "m_kelder", true, -1); err != nil || again != rev {
		t.Fatalf("pause again %d %v", again, err)
	}
	// What a restart reads: the same database, a fresh store.
	s2 := &Store{DB: s.DB}
	if p, err := s2.PausedMachines(ctx); err != nil || !p["m_kelder"] {
		t.Fatalf("paused after reopen %v %v", p, err)
	}
	if m, _ := s2.MachineByID(ctx, "m_kelder"); m.Paused == 0 {
		t.Fatal("machine shows no pause")
	}
	if d, _ := s2.Duties(ctx); len(d["m_kelder"]) != 1 || d["m_kelder"][0] != "job:peaks" {
		t.Fatalf("duties while paused %v", d)
	}
	if _, err := s2.PauseMachine(ctx, CLI, "m_kelder", false, -1); err != nil {
		t.Fatal(err)
	}
	if p, _ := s2.PausedMachines(ctx); len(p) != 0 {
		t.Fatalf("still paused %v", p)
	}
	if d, _ := s2.Duties(ctx); len(d["m_kelder"]) != 1 {
		t.Fatalf("duties after resume %v", d)
	}
	var logged int
	s.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action IN ('machine paused','machine resumed')`).Scan(&logged)
	if logged != 2 {
		t.Fatalf("audit entries %d", logged)
	}
	// A revoked machine cannot be paused, and is never listed as paused.
	if _, err := s.PauseMachine(ctx, CLI, "m_kelder", true, -1); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RevokeMachine(ctx, CLI, "m_kelder", -1); err != nil {
		t.Fatal(err)
	}
	if p, _ := s.PausedMachines(ctx); len(p) != 0 {
		t.Fatalf("revoked listed as paused %v", p)
	}
	if _, err := s.PauseMachine(ctx, CLI, "m_kelder", false, -1); !errors.Is(err, ErrStale) {
		t.Fatalf("resume revoked: %v", err)
	}
}

// Deze server is the built-in machine "app": a job kind's mode follows from
// its holders, the last holder cannot be taken away (except for Partijen),
// revocation hands a kind no one else does back to this server, and the
// built-in row cannot be revoked or paused.
func TestDerivedModes(t *testing.T) {
	ctx := context.Background()
	s, _, _ := jobFixture(t)
	if _, err := s.DB.Exec(`INSERT INTO machines(id,name,created_at) VALUES('m_kelder','kelder',1)`); err != nil {
		t.Fatal(err)
	}
	mode := func(kind string) (m string) {
		s.DB.QueryRow(`SELECT mode FROM placement WHERE subject='job:'||?`, kind).Scan(&m)
		return
	}
	if mode("peaks") != "app" || mode("parts") != "worker" {
		t.Fatal("defaults", mode("peaks"), mode("parts"))
	}
	if d, _ := s.Duties(ctx); !slices.Contains(d[AppMachine], "job:peaks") || slices.Contains(d[AppMachine], "job:parts") {
		t.Fatal("this server holds the kinds it runs, never Partijen", d[AppMachine])
	}
	if _, err := s.SetDuty(ctx, CLI, AppMachine, "job:peaks", false, -1, nil); !errors.Is(err, ErrDutyLast) {
		t.Fatal("the last holder was taken away", err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:peaks", true, -1, nil); err != nil || mode("peaks") != "auto" {
		t.Fatal("this server and a machine: auto", mode("peaks"), err)
	}
	if _, err := s.SetDuty(ctx, CLI, AppMachine, "job:peaks", false, -1, nil); err != nil || mode("peaks") != "worker" {
		t.Fatal("a machine only: worker", mode("peaks"), err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:peaks", false, -1, nil); !errors.Is(err, ErrDutyLast) {
		t.Fatal("the machine was the last holder", err)
	}
	if _, err := s.SetDuty(ctx, CLI, AppMachine, "job:peaks", true, -1, nil); err != nil || mode("peaks") != "auto" {
		t.Fatal("this server back as reserve", mode("peaks"), err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:peaks", false, -1, nil); err != nil || mode("peaks") != "app" {
		t.Fatal("this server alone: app", mode("peaks"), err)
	}
	// Partijen may lose their last holder: they wait.
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:parts", true, -1, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetDuty(ctx, CLI, "m_kelder", "job:parts", false, -1, nil); err != nil || mode("parts") != "worker" {
		t.Fatal("Partijen without holder", mode("parts"), err)
	}
	// Revocation: a kind only the machine did goes back to this server.
	s.SetDuty(ctx, CLI, "m_kelder", "job:proxy", true, -1, nil)
	if _, err := s.SetDuty(ctx, CLI, AppMachine, "job:proxy", false, -1, nil); err != nil || mode("proxy") != "worker" {
		t.Fatal("proxy on the machine only", mode("proxy"), err)
	}
	if _, err := s.RevokeMachine(ctx, CLI, "m_kelder", -1); err != nil {
		t.Fatal(err)
	}
	if d, _ := s.Duties(ctx); mode("proxy") != "app" || !slices.Contains(d[AppMachine], "job:proxy") {
		t.Fatal("revocation hands proxy back", mode("proxy"), d[AppMachine])
	}
	if _, err := s.RevokeMachine(ctx, CLI, AppMachine, -1); !errors.Is(err, ErrBuiltin) {
		t.Fatal("this server was revoked", err)
	}
	if _, err := s.PauseMachine(ctx, CLI, AppMachine, true, -1); !errors.Is(err, ErrBuiltin) {
		t.Fatal("this server was paused", err)
	}
	if _, err := s.SetJobReserve(ctx, CLI, "peaks", 300, 0); !errors.Is(err, ErrStale) {
		t.Fatal("stale reserve", err)
	}
}
