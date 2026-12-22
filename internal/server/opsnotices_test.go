package server

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type opsNotice struct {
	ID    int64  `json:"id"`
	Kind  string `json:"kind"`
	What  string `json:"what"`
	Band  string `json:"band"`
	Count int    `json:"count"`
	Read  bool   `json:"read"`
	Alert *Alert `json:"alert"`
}

func opsNotices(t *testing.T, c *client) (out []opsNotice) {
	t.Helper()
	var ns []opsNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	for _, n := range ns {
		if n.Kind == "scene-server" {
			out = append(out, n)
		}
	}
	return out
}

func unreadOps(ns []opsNotice, what string) (n int) {
	for _, x := range ns {
		if x.What == what && !x.Read {
			n++
		}
	}
	return n
}

// The server calls its admins (B2): a waiting band request, a report, no
// or a stale backup, a full disk and a machine out of contact each reach
// every admin's bell once, until resolved; members never see them.
func TestOpsNotices(t *testing.T) {
	stamp := filepath.Join(t.TempDir(), "stamp")
	var srv *server
	ts, st := setupWith(t, WithBackupStamp(stamp), func(s *server) { srv = s })
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	bas := joined(t, ts, st, ws, "Bas")
	trusted(t, st, noor, bas)
	clock := time.Now()
	srv.st.Now = func() time.Time { return clock }
	disks := []string{}
	srv.opsMu.Lock()
	srv.opsDisks = func(context.Context) []string { return disks }
	srv.opsMu.Unlock()
	sweep := func() { srv.opsSweep(ctx) }

	// Nothing wrong yet (the stamp is fresh): nothing in the bell.
	if err := os.WriteFile(stamp, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	sweep()
	if ns := opsNotices(t, noor); len(ns) != 0 {
		t.Fatal("no condition, yet notices:", ns)
	}

	// A founder requests a band: one notice, pointing at the request rows.
	request := func(name string) {
		t.Helper()
		if _, err := st.DB.ExecContext(ctx, `INSERT INTO band_requests(status_hash, name, band_name, created_at, expires_at) VALUES (randomblob(16), ?, ?, ?, ?)`,
			name, name+"band", clock.Unix(), clock.Unix()+14*86400); err != nil {
			t.Fatal(err)
		}
	}
	request("Fien")
	sweep()
	ns := opsNotices(t, noor)
	if len(ns) != 1 || ns[0].What != "requests" || ns[0].Alert == nil || ns[0].Alert.Kind != "beheer" ||
		ns[0].Alert.Path != "/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs" || ns[0].Alert.Body != "1 bandaanvraag wacht op je besluit" {
		t.Fatalf("request notice: %+v %+v", ns, ns[0].Alert)
	}
	// A second request while the first waits: no second notice (rate limit).
	request("Gijs")
	sweep()
	sweep()
	if n := len(opsNotices(t, noor)); n != 1 {
		t.Fatal("one notice per condition until resolved, got", n)
	}
	// Members see nothing of it.
	if ns := opsNotices(t, bas); len(ns) != 0 {
		t.Fatal("a member got an operator notice:", ns)
	}
	// Both handled: the notice reads as done; the next request is news again.
	if _, err := st.DB.ExecContext(ctx, `UPDATE band_requests SET state = 'rejected'`); err != nil {
		t.Fatal(err)
	}
	sweep()
	if ns := opsNotices(t, noor); len(ns) != 1 || !ns[0].Read {
		t.Fatal("a resolved condition's notice stays unread:", ns)
	}
	request("Hanna")
	sweep()
	if n := unreadOps(opsNotices(t, noor), "requests"); n != 1 {
		t.Fatal("a new request after the queue emptied is news:", n)
	}

	// A report.
	var me struct{ ID int64 }
	want(t, bas.do("GET", "/api/me", nil, &me), 200)
	want(t, noor.do("POST", "/api/reports", map[string]any{"kind": "member", "id": meIn(t, bas, "").ID, "category": "spam"}, nil), 201)
	sweep()
	ns = opsNotices(t, noor)
	if unreadOps(ns, "reports") != 1 {
		t.Fatal("report notice:", ns)
	}

	// The backup goes stale: one notice; a fresh stamp resolves it.
	clock = clock.Add(backupStale + time.Hour)
	if err := os.Chtimes(stamp, time.Now(), time.Now()); err != nil {
		t.Fatal(err)
	}
	sweep()
	sweep()
	if n := unreadOps(opsNotices(t, noor), "backup_stale"); n != 1 {
		t.Fatal("stale backup notices:", n)
	}
	if err := os.Chtimes(stamp, clock, clock); err != nil {
		t.Fatal(err)
	}
	sweep()
	if n := unreadOps(opsNotices(t, noor), "backup_stale"); n != 0 {
		t.Fatal("a fresh backup resolves the notice:", n)
	}

	// A disk nearly full: one notice per disk, with the disk, never a path.
	disks = []string{"recordings"}
	sweep()
	sweep()
	for _, n := range opsNotices(t, noor) {
		if n.What == "disk" && !n.Read {
			if n.Band != "recordings" || n.Alert.Path != "/beheer?tab=bewaken&focus=admDisk-recordings" || strings.Contains(n.Alert.Body, "/") {
				t.Fatalf("disk notice: %+v %+v", n, n.Alert)
			}
		}
	}
	if n := unreadOps(opsNotices(t, noor), "disk"); n != 1 {
		t.Fatal("disk notices:", n)
	}
	disks = nil

	// A machine with a duty out of contact: only after machineOfflineNotice.
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.ExecContext(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO machines(id, name, cert_not_after, created_at, seen_at) VALUES ('m1', 'NAS van Yusuf', ?, ?, ?)`, clock.Unix()+365*86400, clock.Unix(), clock.Unix()-3600)
	exec(`INSERT OR IGNORE INTO placement(subject, mode) VALUES ('job:parts', 'worker')`)
	exec(`INSERT INTO placement_machines(subject, machine_id, created_at) VALUES ('job:parts', 'm1', ?)`, clock.Unix())
	srv.placementChanged()
	sweep()
	if n := unreadOps(opsNotices(t, noor), "machine"); n != 0 {
		t.Fatal("a machine offline for an hour is no notice yet:", n)
	}
	var ov struct {
		Attention struct {
			Machines []offlineMachine `json:"offline_machines"`
			NoBackup bool             `json:"no_backup"`
		} `json:"attention"`
	}
	want(t, noor.do("GET", "/api/admin", nil, &ov), 200)
	if len(ov.Attention.Machines) != 1 || ov.Attention.Machines[0].Name != "NAS van Yusuf" {
		t.Fatal("Overzicht lists the offline machine at once:", ov.Attention)
	}
	clock = clock.Add(machineOfflineNotice)
	if err := os.Chtimes(stamp, clock, clock); err != nil { // keep the backup fresh
		t.Fatal(err)
	}
	sweep()
	sweep()
	ns = opsNotices(t, noor)
	if unreadOps(ns, "machine") != 1 {
		t.Fatal("machine notice:", ns)
	}
	for _, n := range ns {
		if n.What == "machine" && (n.Alert.Body != "NAS van Yusuf is offline" || n.Alert.Path != "/beheer?tab=machines&focus=admMachSummary") {
			t.Fatalf("machine notice: %+v", n.Alert)
		}
	}

	// No longer an admin: the notices are gone from the bell.
	makeAdmin(t, st, bas)
	if err := st.SetAdmin(ctx, store.CLI, accountOf(t, noor), false); err != nil {
		t.Fatal(err)
	}
	if ns := opsNotices(t, noor); len(ns) != 0 {
		t.Fatal("a former admin still sees operator notices:", ns)
	}
}

// No backup at all: Overzicht says so at once (never "Alles bijgewerkt"),
// the admins hear of it after a day, and the hand-over check agrees.
func TestOpsNoBackup(t *testing.T) {
	var srv *server
	ts, st := setupWith(t, func(s *server) { srv = s })
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	clock := time.Now()
	srv.opsMu.Lock()
	srv.st.Now = func() time.Time { return clock }
	srv.opsDisks = func(context.Context) []string { return nil }
	srv.opsMu.Unlock()
	var ov struct {
		Attention struct {
			NoBackup bool `json:"no_backup"`
			Stale    bool `json:"stale_backup"`
		} `json:"attention"`
	}
	want(t, noor.do("GET", "/api/admin", nil, &ov), 200)
	if !ov.Attention.NoBackup || ov.Attention.Stale {
		t.Fatal("no backup set up must be an attention point:", ov.Attention)
	}
	srv.opsSweep(ctx)
	if n := len(opsNotices(t, noor)); n != 0 {
		t.Fatal("a new server gets a day before the notice:", n)
	}
	clock = clock.Add(backupNoneNotice)
	srv.opsSweep(ctx)
	srv.opsSweep(ctx)
	ns := opsNotices(t, noor)
	if unreadOps(ns, "backup_none") != 1 || ns[0].Alert.Body != "Er is geen back-up ingesteld" || ns[0].Alert.Path != "/beheer?tab=bewaken&focus=admBackup" {
		t.Fatal("no-backup notice:", ns)
	}
	for _, c := range srv.handoverChecks(ctx) {
		if c.Key == "backup" && c.OK {
			t.Fatal("the hand-over check passes without a backup")
		}
	}
}

// One backup truth: a fresh stamp with a confirmed recovery sheet passes
// the hand-over check and Overzicht alike; a stale one fails both.
func TestBackupTruthShared(t *testing.T) {
	stamp := filepath.Join(t.TempDir(), "stamp")
	var srv *server
	setupWith(t, WithBackupStamp(stamp), func(s *server) { srv = s })
	ctx := context.Background()
	check := func() (handover bool, need string) {
		for _, c := range srv.handoverChecks(ctx) {
			if c.Key == "backup" {
				handover = c.OK
			}
		}
		return handover, srv.backupTruth(ctx).need()
	}
	if ok, need := check(); ok || need != "stale" {
		t.Fatal("a stamp that does not exist yet:", ok, need)
	}
	if err := os.WriteFile(stamp, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	// Fresh, but the recovery sheet is not confirmed: not yet (E20).
	if ok, need := check(); ok || need != "sheet" {
		t.Fatal("a fresh stamp without the recovery sheet:", ok, need)
	}
	k, err := srv.backupKey(true)
	if err != nil {
		t.Fatal(err)
	}
	if err := srv.st.RecoveryConfirm(ctx, store.CLI, k.ID()); err != nil {
		t.Fatal(err)
	}
	if ok, need := check(); !ok || need != "" {
		t.Fatal("a fresh stamp:", ok, need)
	}
	old := time.Now().Add(-backupStale - time.Hour)
	os.Chtimes(stamp, old, old)
	if ok, need := check(); ok || need != "stale" {
		t.Fatal("a stale stamp:", ok, need)
	}
}

// A backup runs but nobody kept the recovery sheet (E20): after a day every
// admin hears of it once, with the way to the sheet; confirming the sheet
// resolves it.
func TestOpsRecoverySheet(t *testing.T) {
	stamp := filepath.Join(t.TempDir(), "stamp")
	os.WriteFile(stamp, nil, 0o600)
	var srv *server
	ts, st := setupWith(t, WithBackupStamp(stamp), func(s *server) { srv = s })
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	makeAdmin(t, st, noor)
	clock := time.Now()
	srv.opsMu.Lock()
	srv.st.Now = func() time.Time { return clock }
	srv.opsDisks = func(context.Context) []string { return nil }
	srv.opsMu.Unlock()
	srv.opsSweep(ctx)
	if n := unreadOps(opsNotices(t, noor), "backup_sheet"); n != 0 {
		t.Fatal("the sheet notice comes at once:", n)
	}
	clock = clock.Add(backupNoneNotice)
	os.Chtimes(stamp, clock, clock)
	srv.opsSweep(ctx)
	srv.opsSweep(ctx)
	ns := opsNotices(t, noor)
	if unreadOps(ns, "backup_sheet") != 1 {
		t.Fatal("sheet notices:", ns)
	}
	for _, n := range ns {
		if n.What == "backup_sheet" && (n.Alert.Body != "Bewaar het herstelblad: zonder de sleutels gaat geen back-up open" || n.Alert.Path != "/beheer?tab=bewaken&focus=admBackup&row=recovery") {
			t.Fatalf("sheet notice: %+v", n.Alert)
		}
	}
	var sheet struct{ Check string }
	want(t, noor.do("GET", "/api/admin/backups/recovery", nil, &sheet), 200)
	want(t, noor.do("POST", "/api/admin/backups/recovery", map[string]any{"check": sheet.Check}, nil), 200)
	srv.opsSweep(ctx)
	if n := unreadOps(opsNotices(t, noor), "backup_sheet"); n != 0 {
		t.Fatal("a confirmed sheet does not resolve the notice:", n)
	}
}
