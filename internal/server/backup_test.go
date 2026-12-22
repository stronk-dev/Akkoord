package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// A machine that holds backups, over the real machine link (E22: one
// backup scope for a folder and a machine): nothing is stored before the
// duty; with it, a sealed snapshot and every recordings and media file land
// in the backups/ folder of its store, incrementally; retention deletes on
// the machine; Hersteltest restores a disposable copy, opens every file and
// runs check-recordings on it, naming a missing or a wrong original with its
// band; a copy of the machine's folder and backup.key restore every file
// without a running server; a damaged snapshot is refused and Beheer warns
// when the last good backup is too old.
func TestMachineBackups(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	recDir, mediaDir := filepath.Join(t.TempDir(), "rec"), filepath.Join(t.TempDir(), "media")
	r := machineSetup(t, WithRecordings(recDir, 1<<30), WithMedia(mediaDir, 1<<30, 0, ""))
	s := r.link.s
	data, _ := s.backupPaths()
	check(os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600))
	recID := recordWith(t, r.ad, "Repetitie", mp3('r', 9000), true)
	check(os.MkdirAll(mediaDir, 0o700))
	check(os.WriteFile(filepath.Join(mediaDir, "7.o.jpg"), []byte("fixture-photo-original"), 0o600))
	// The machine target (the only one here).
	mach := func(st backupStatus) targetStatus {
		if len(st.Machines) == 0 {
			return targetStatus{}
		}
		return st.Machines[0]
	}
	// wait for a background run or check to finish.
	wait := func(what string) backupStatus {
		t.Helper()
		var st backupStatus
		r.until(what, func() bool {
			st = s.backupState(ctx)
			m := mach(st)
			return !m.Running && !m.Checking
		})
		return st
	}

	var st backupStatus
	want(t, r.ad.do("GET", "/api/admin/backups", nil, &st), 200)
	if st.Copies > 0 || st.Policy != dbbackup.DefaultPolicy {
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
	r.until("backups pool connected", func() bool { return mach(s.backupState(ctx)).Connected })
	if _, err := os.Stat(filepath.Join(root, vaultdisk.BackupsDir, ".akkoord-vault")); err != nil {
		t.Fatal("backups folder not marked", err)
	}
	if _, err := os.Stat(filepath.Join(root, ".akkoord-vault")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("a backups duty marked the recordings store", err)
	}
	// Recordings can still be given later in the same folder.
	check(vaultdisk.Init(vaultdisk.Config{Root: root, ID: "0123456789abcdef0123456789abcdef"}))
	check(os.Remove(filepath.Join(root, ".akkoord-vault")))

	// "Nu back-up maken": in the background, like the folder.
	before := mach(wait("a run by itself")).Count
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{}, nil), 202)
	runSt := wait("Nu back-up maken")
	run := mach(runSt)
	if run.Count != before+1 || run.Last == nil || !strings.HasPrefix(run.Last.Key, "akb-") || run.Last.Schema != db.Latest() || run.Stale || runSt.KeyID == "" || run.Error != "" {
		t.Fatalf("run: %+v\n%s", run, r.logs.String())
	}
	// The same scope as a folder: the recording, its derived files and the photo.
	if run.Files < 2 || run.FileBytes <= 0 || len(runSt.Classes) != 2 {
		t.Fatalf("scope: %d files, %d bytes, %v", run.Files, run.FileBytes, run.Classes)
	}
	pooled := func() []string {
		got, _ := filepath.Glob(filepath.Join(root, vaultdisk.BackupsDir, "ako-*.object"))
		return got
	}
	firstObjects := pooled()
	if len(firstObjects) < 2 {
		t.Fatalf("files on the machine: %v", firstObjects)
	}
	for _, p := range append(firstObjects, filepath.Join(root, vaultdisk.BackupsDir, run.Last.Key+".object")) {
		raw, err := os.ReadFile(p)
		check(err)
		for _, secret := range []string{"provider-secret-fixture", "SQLite format 3", "Wolven", "fixture-photo"} {
			if bytes.Contains(raw, []byte(secret)) {
				t.Fatalf("%q readable on the machine in %s", secret, p)
			}
		}
	}
	raw, err := os.ReadFile(filepath.Join(root, vaultdisk.BackupsDir, run.Last.Key+".object"))
	check(err)
	// Incremental: a second run sends no file again.
	stamp := map[string]time.Time{}
	for _, p := range firstObjects {
		fi, _ := os.Stat(p)
		stamp[p] = fi.ModTime()
	}
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{}, nil), 202)
	if again := mach(wait("second run")); again.Count != run.Count+1 || len(pooled()) != len(firstObjects) {
		t.Fatalf("second run: %d snapshots, %d objects", again.Count, len(pooled()))
	}
	for _, p := range firstObjects {
		if fi, _ := os.Stat(p); !fi.ModTime().Equal(stamp[p]) {
			t.Fatal("unchanged file sent again", p)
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
		_, err := s.destNow(ctx, kindMachine)
		check(err)
	}
	st = s.backupState(ctx)
	objects, _ := filepath.Glob(filepath.Join(root, vaultdisk.BackupsDir, "akb-*.object"))
	if mach(st).Count != 2 || len(objects) != 2 {
		t.Fatalf("retention: %d rows, %d objects", mach(st).Count, len(objects))
	}
	newest := mach(st).Last.Key

	// Hersteltest on a disposable copy: every file whole, and
	// check-recordings finds the recording's original in the backup.
	drill := func(what string) restoreCheck {
		t.Helper()
		want(t, r.ad.do("POST", "/api/admin/backups/drill", map[string]any{}, nil), 202)
		st := mach(wait(what))
		if st.Check == nil {
			t.Fatalf("%s: no result", what)
		}
		return *st.Check
	}
	c := drill("Hersteltest")
	if !c.OK || c.Key != newest || c.Schema != db.Latest() || c.Files < 2 || c.Recordings == nil || c.Recordings.Originals != 1 || c.Recordings.Verified+c.Recordings.NoDigest != 1 || len(c.Recordings.Bad) != 0 {
		t.Fatalf("Hersteltest: %+v %+v", c, c.Recordings)
	}
	if left, _ := os.ReadDir(filepath.Join(data, ".akkoord-backup")); len(left) != 0 {
		t.Fatal("drill left files behind", len(left))
	}

	// Without a running server: a copy of the machine's backups/ folder and
	// backup.key bring back the database and every file, byte for byte.
	back := filepath.Join(t.TempDir(), "back")
	got, err := backupdir.Restore(ctx, filepath.Join(root, vaultdisk.BackupsDir), k, "", back, db.Latest())
	check(err)
	if got.Files < 2 {
		t.Fatalf("offline restore: %+v", got)
	}
	for dir, class := range map[string]string{recDir: "recordings", mediaDir: "media"} {
		for name, sum := range sums(t, dir) {
			if b, err := os.ReadFile(filepath.Join(back, class, name)); err != nil || hex.EncodeToString(sha256Of(b)) != sum {
				t.Fatalf("offline restore lost %s/%s: %v", class, name, err)
			}
		}
	}

	// A wrong original: the file on this host was cut short, so it no
	// longer matches the size the database registered. The backup copies
	// what is there; Hersteltest names it, with its band.
	var ext, token string
	check(s.st.DB.QueryRowContext(ctx, `SELECT ext, local_token FROM recordings WHERE id=?`, recID).Scan(&ext, &token))
	name := localKey(recID, ext, token)
	orig, err := os.ReadFile(filepath.Join(recDir, name))
	check(err)
	check(os.WriteFile(filepath.Join(recDir, name), orig[:len(orig)/2], 0o600))
	_, err = s.destNow(ctx, kindMachine)
	check(err)
	c = drill("Hersteltest, wrong original")
	if c.OK || c.Error != "recordings_bad" || c.Recordings == nil || len(c.Recordings.Bad) != 1 || c.Recordings.Bad[0].Name != name || c.Recordings.Bad[0].Issue != "size_mismatch" || c.Recordings.Bad[0].Band != "Wolven" {
		t.Fatalf("wrong original not named: %+v %+v", c, c.Recordings)
	}
	check(os.WriteFile(filepath.Join(recDir, name), orig, 0o600))
	_, err = s.destNow(ctx, kindMachine)
	check(err)

	// A missing original: its sealed copy is gone from the machine.
	// Hersteltest names it, and the next run sends it again.
	var obj string
	check(s.st.DB.QueryRowContext(ctx, `SELECT obj FROM backup_files WHERE dest=? AND class='recordings' AND name=?`, mid, name).Scan(&obj))
	check(os.Remove(filepath.Join(root, vaultdisk.BackupsDir, backupdir.ObjectKey(obj)+".object")))
	c = drill("Hersteltest, missing original")
	if c.OK || c.Recordings == nil || len(c.Recordings.Bad) != 1 || c.Recordings.Bad[0].Issue != "missing" || c.Recordings.Bad[0].Name != name || !slices.Contains(c.Bad, "recordings/"+name) {
		t.Fatalf("missing original not named: %+v %+v", c, c.Recordings)
	}
	wait("the run after a damaged file")
	if _, err := os.Stat(filepath.Join(root, vaultdisk.BackupsDir, backupdir.ObjectKey(obj)+".object")); err != nil {
		t.Fatal("the missing original was not sent again", err)
	}
	if c = drill("Hersteltest after the repair"); !c.OK {
		t.Fatalf("after the repair: %+v %+v", c, c.Recordings)
	}
	newest = mach(s.backupState(ctx)).Last.Key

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
	if p, _ := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(req.Detail)), "provider.key")); m.Schema != db.Latest() || len(m.Files) < 1 || len(m.Objects) < 2 || string(p) != "provider-secret-fixture\n" {
		t.Fatalf("manifest %+v", m)
	}
	os.Remove(req.Detail)

	// A snapshot damaged on the machine is refused, never restored.
	objects, _ = filepath.Glob(filepath.Join(root, vaultdisk.BackupsDir, newest+".object"))
	raw, err = os.ReadFile(objects[0])
	check(err)
	raw[len(raw)-100] ^= 0xff
	check(os.WriteFile(objects[0], raw, 0o600))
	if c = drill("Hersteltest, damaged snapshot"); c.OK || c.Error != "corrupt" {
		t.Fatalf("damaged snapshot passed: %+v", c)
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
	if st.Copies > 0 {
		t.Fatal("still configured")
	}
}

func sha256Of(b []byte) []byte { h := sha256.Sum256(b); return h[:] }
