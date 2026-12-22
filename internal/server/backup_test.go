package server

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// A machine that holds database backups, over the real machine link:
// nothing is stored before the duty; with it, a sealed snapshot lands in
// the backups/ folder of its store, retention deletes on the machine, the restore drill opens and
// verifies a disposable copy, a damaged snapshot is refused and Beheer
// warns when the last good backup is too old.
func TestMachineBackups(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	r := machineSetup(t)
	s := r.link.s
	data, _ := s.backupPaths()
	check(os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600))

	var st backupStatus
	want(t, r.ad.do("GET", "/api/admin/backups", nil, &st), 200)
	if st.Configured || st.Policy != dbbackup.DefaultPolicy {
		t.Fatalf("configured without a machine: %+v", st)
	}
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{}, nil), 409)

	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 64}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("backups offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"backups"`) })
	time.Sleep(150 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(root, vaultdisk.BackupsDir)); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("backups folder made without the duty", err)
	}
	r.duty(mid, "class:backups", true, 200)
	r.until("backups pool connected", func() bool { return s.backupState(ctx).Connected })
	if _, err := os.Stat(filepath.Join(root, vaultdisk.BackupsDir, ".akkoord-vault")); err != nil {
		t.Fatal("backups folder not marked", err)
	}
	if _, err := os.Stat(filepath.Join(root, ".akkoord-vault")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("a backups duty marked the recordings store", err)
	}
	// Recordings can still be given later in the same folder.
	check(vaultdisk.Init(vaultdisk.Config{Root: root, ID: "0123456789abcdef0123456789abcdef"}))
	check(os.Remove(filepath.Join(root, ".akkoord-vault")))

	// "Nu back-up maken".
	var run struct {
		Key    string
		Status backupStatus
	}
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{}, &run), 200)
	if !strings.HasPrefix(run.Key, "akb-") || run.Status.Count != 1 || run.Status.Last == nil || run.Status.Last.Schema != db.Latest() || run.Status.Stale || run.Status.KeyID == "" {
		t.Fatalf("run: %+v", run)
	}
	object := filepath.Join(root, vaultdisk.BackupsDir, run.Key+".object")
	raw, err := os.ReadFile(object)
	check(err)
	for _, secret := range []string{"provider-secret-fixture", "SQLite format 3", "Wolven"} {
		if bytes.Contains(raw, []byte(secret)) {
			t.Fatalf("%q readable on the machine", secret)
		}
	}
	if fi, err := os.Stat(filepath.Join(data, dbbackup.KeyFile)); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatal("backup.key", err)
	}
	k, err := s.backupKey(false)
	check(err)
	if bytes.Contains(raw, []byte(k.PoolID())) || st.KeyID != "" && bytes.Contains(raw, k) {
		t.Fatal("key material on the machine")
	}

	// Retention: keep 2, delete the rest on the machine first.
	pol := dbbackup.Policy{IntervalMin: 15, Keep: 2, Daily: 0, Weekly: 0, BudgetMiB: 64}
	want(t, r.ad.do("PUT", "/api/admin/backups/policy", map[string]any{"interval_min": 1}, nil), 400)
	want(t, r.ad.do("PUT", "/api/admin/backups/policy", pol, nil), 200)
	for range 3 {
		_, err := s.backupNow(ctx)
		check(err)
	}
	st = s.backupState(ctx)
	objects, _ := filepath.Glob(filepath.Join(root, vaultdisk.BackupsDir, "*.object"))
	if st.Count != 2 || len(objects) != 2 {
		t.Fatalf("retention: %d rows, %d objects", st.Count, len(objects))
	}
	newest := st.Snapshots[0].Key

	// Restore drill on a disposable copy.
	var drill struct{ Drill backupDrill }
	want(t, r.ad.do("POST", "/api/admin/backups/drill", map[string]any{}, &drill), 200)
	if !drill.Drill.OK || drill.Drill.Key != newest || drill.Drill.Schema != db.Latest() {
		t.Fatalf("drill: %+v", drill.Drill)
	}
	if left, _ := os.ReadDir(filepath.Join(data, ".akkoord-backup")); len(left) != 0 {
		t.Fatal("drill left files behind", len(left))
	}

	// The CLI's fetch request, answered by the server's loop; the CLI then
	// opens the copy with backup.key.
	id, err := s.st.QueueBackupRequest(ctx, "fetch", newest)
	check(err)
	s.backupPass(ctx)
	req, err := s.st.GetBackupRequest(ctx, id)
	check(err)
	if req.State != "done" || !strings.HasSuffix(req.Detail, newest+".akbak") {
		t.Fatalf("fetch request: %+v", req)
	}
	m, err := restoreFile(ctx, req.Detail, k, filepath.Join(t.TempDir(), "restored"))
	check(err)
	if p, _ := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(req.Detail)), "provider.key")); m.Schema != db.Latest() || len(m.Files) != 1 || string(p) != "provider-secret-fixture\n" {
		t.Fatalf("manifest %+v", m)
	}
	os.Remove(req.Detail)

	// A snapshot damaged on the machine is refused, never restored.
	objects, _ = filepath.Glob(filepath.Join(root, vaultdisk.BackupsDir, newest+".object"))
	raw, err = os.ReadFile(objects[0])
	check(err)
	raw[len(raw)-100] ^= 0xff
	check(os.WriteFile(objects[0], raw, 0o600))
	want(t, r.ad.do("POST", "/api/admin/backups/drill", map[string]any{"key": newest}, &drill), 409)
	if drill.Drill.OK || drill.Drill.Error != "corrupt" {
		t.Fatalf("damaged snapshot passed: %+v", drill.Drill)
	}
	if _, err := os.Stat(filepath.Join(data, "backup-restore", newest+".akbak")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("damaged copy kept")
	}
	if _, err := s.backupFetch(ctx, "akb-unknown-snapshot-key"); !errors.Is(err, store.ErrNotFound) {
		t.Fatal("unknown snapshot", err)
	}

	// Health: fresh now, stale once the last good backup is too old.
	var health struct{ Backup map[string]any }
	want(t, r.ad.do("GET", "/api/admin/health", nil, &health), 200)
	if health.Backup["configured"] != true || health.Backup["machine"] != "kelder" || health.Backup["stale"] != false {
		t.Fatalf("health: %+v", health.Backup)
	}
	r.skip(2 * time.Hour)
	want(t, r.ad.do("GET", "/api/admin/health", nil, &health), 200)
	if health.Backup["stale"] != true {
		t.Fatalf("not stale after 2 h: %+v", health.Backup)
	}

	// Taking the duty away is allowed: the copies are only copies.
	r.duty(mid, "class:backups", false, 200)
	want(t, r.ad.do("GET", "/api/admin/backups", nil, &st), 200)
	if st.Configured {
		t.Fatal("still configured")
	}
}
