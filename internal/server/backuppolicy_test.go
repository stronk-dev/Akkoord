package server

import (
	"bytes"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/recstore/s3fake"
)

// Backups as a policy (DESIGN §9): the admin picks any mix of targets, here
// a folder on this server, the server's S3 bucket and two machines with the
// duty Backups, and every one keeps the same scope sealed under backup.key.
// Each has its own Hersteltest; Basis counts a backup only while every
// target is fresh; a target that stops answering turns stale at once and
// stays chosen (never a silently dropped copy); a copy of the bucket's
// prefix restores without a server.
func TestBackupPolicyCopies(t *testing.T) {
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
	bucketDir := t.TempDir()
	fake, err := s3fake.Start(bucketDir, "e2e")
	check(err)
	t.Cleanup(func() { fake.Close() })
	remote, err := recstore.NewS3(recstore.Config{Endpoint: fake.URL, Bucket: "e2e", Region: "garage", Access: "test", Secret: "secret-fixture"})
	check(err)
	recDir, mediaDir, usb := filepath.Join(t.TempDir(), "rec"), filepath.Join(t.TempDir(), "media"), t.TempDir()
	r := machineSetup(t, WithRecordings(recDir, 1<<30), WithMedia(mediaDir, 1<<30, 0, ""), WithS3(remote))
	s := r.link.s
	data, _ := s.backupPaths()
	check(os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600))
	recordWith(t, r.ad, "Repetitie", mp3('r', 9000), true)
	check(os.MkdirAll(mediaDir, 0o700))
	check(os.WriteFile(filepath.Join(mediaDir, "7.o.jpg"), []byte("fixture-photo-original"), 0o600))

	state := func() backupStatus {
		var st backupStatus
		want(t, r.ad.do("GET", "/api/admin/backups", nil, &st), 200)
		return st
	}
	targets := func(st backupStatus) []targetStatus {
		var out []targetStatus
		if st.Folder != nil {
			out = append(out, *st.Folder)
		}
		if st.S3 != nil {
			out = append(out, *st.S3)
		}
		return append(out, st.Machines...)
	}
	idleAll := func(what string) backupStatus {
		t.Helper()
		var st backupStatus
		r.until(what, func() bool {
			st = s.backupState(ctx)
			for _, x := range targets(st) {
				if x.Running || x.Checking {
					return false
				}
			}
			return true
		})
		return st
	}
	health := func() map[string]any {
		var h struct{ Backup map[string]any }
		want(t, r.ad.do("GET", "/api/admin/health", nil, &h), 200)
		return h.Backup
	}

	// No S3 target before the admin picks it, though the server has S3.
	st := state()
	if !st.S3Can || st.S3 != nil || st.Copies != 0 || !strings.HasSuffix(st.S3Where, "akkoord/backups/") {
		t.Fatalf("before: %+v", st)
	}

	// The folder, then the bucket.
	want(t, r.ad.do("PUT", "/api/admin/backups/folder", map[string]any{"path": usb}, nil), 200)
	want(t, r.ad.do("PUT", "/api/admin/backups/s3", map[string]any{}, nil), 200)

	// Two machines, each with the duty Backups: no longer one per class.
	var mids []string
	var stops []func()
	for _, name := range []string{"kelder", "zolder"} {
		dir := t.TempDir()
		root := filepath.Join(dir, "pool")
		lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 64}}
		stop, enrolled := r.startWith(r.code(name), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
		mid := <-enrolled
		r.until(name+" offers backups", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"backups"`) })
		r.duty(mid, "class:backups", true, 200)
		mids, stops = append(mids, mid), append(stops, stop)
	}
	r.until("both pools connected", func() bool {
		st := s.backupState(ctx)
		return len(st.Machines) == 2 && st.Machines[0].Connected && st.Machines[1].Connected
	})

	// Nu back-up maken without a target: every chosen one.
	idleAll("first runs")
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{}, nil), 202)
	st = idleAll("a run on every target")
	if st.Copies != 4 || st.Fresh != 4 {
		t.Fatalf("copies %d, fresh %d: %+v\n%s", st.Copies, st.Fresh, targets(st), r.logs.String())
	}
	if st.Machines[0].Dest != mids[0] || st.Machines[1].Name != "zolder" || st.Folder.Path == "" || st.S3.Where == "" {
		t.Fatalf("targets: %+v", targets(st))
	}
	for _, x := range targets(st) {
		if x.Error != "" || x.Count < 1 || x.Files < 2 || x.Stale || !x.Ready {
			t.Fatalf("%s %s: %+v", x.Kind, x.Dest, x)
		}
	}
	h := health()
	if h["stale"] != false || h["copies"] != float64(4) || h["s3"] == nil || h["folder"] == nil || h["machine"] != "kelder, zolder" {
		t.Fatalf("health with four copies: %+v", h)
	}

	// The bucket: only sealed objects under the backups prefix, the
	// marker naming the key, nothing among the originals.
	k, err := s.backupKey(false)
	check(err)
	prefix := filepath.Join(bucketDir, "akkoord", "backups")
	ents, err := os.ReadDir(prefix)
	check(err)
	var snaps, objs int
	for _, e := range ents {
		raw, err := os.ReadFile(filepath.Join(prefix, e.Name()))
		check(err)
		switch {
		case e.Name() == backupMarkerKey:
			if strings.TrimSpace(string(raw)) != k.ID() {
				t.Fatalf("marker %q", raw)
			}
			continue
		case strings.HasPrefix(e.Name(), "akb-"):
			snaps++
		case strings.HasPrefix(e.Name(), "ako-"):
			objs++
		}
		for _, secret := range []string{"provider-secret-fixture", "SQLite format 3", "Wolven", "fixture-photo"} {
			if bytes.Contains(raw, []byte(secret)) {
				t.Fatalf("%q readable in the bucket in %s", secret, e.Name())
			}
		}
	}
	if snaps < 1 || objs < 2 {
		t.Fatalf("bucket: %d snapshots, %d files", snaps, objs)
	}
	if _, err := os.Stat(filepath.Join(bucketDir, "akkoord", "originals")); err == nil {
		t.Fatal("backups went among the originals")
	}

	// Hersteltest per target, each on its own copy.
	for _, x := range targets(st) {
		want(t, r.ad.do("POST", "/api/admin/backups/drill", map[string]any{"target": x.Dest}, nil), 202)
		after := idleAll("Hersteltest " + x.Dest)
		for _, y := range targets(after) {
			if y.Dest == x.Dest && (y.Check == nil || !y.Check.OK || y.Check.Dest != x.Dest || y.Check.Recordings == nil || y.Check.Recordings.Originals != 1) {
				t.Fatalf("Hersteltest on %s: %+v", x.Dest, y.Check)
			}
		}
	}
	want(t, r.ad.do("POST", "/api/admin/backups/drill", map[string]any{"target": "elsewhere"}, nil), 409)

	// Without a running server: a downloaded copy of the bucket's prefix and
	// backup.key bring everything back.
	back := filepath.Join(t.TempDir(), "back")
	got, err := backupdir.Restore(ctx, prefix, k, "", back, db.Latest())
	check(err)
	if got.Files < 2 {
		t.Fatalf("restore from the bucket copy: %+v", got)
	}
	for name, sum := range sums(t, mediaDir) {
		if b, err := os.ReadFile(filepath.Join(back, "media", name)); err != nil || hex.EncodeToString(sha256Of(b)) != sum {
			t.Fatalf("lost media/%s: %v", name, err)
		}
	}

	// The CLI's fetch reaches a snapshot on any target, here the bucket's.
	id, err := s.st.QueueBackupRequest(ctx, "fetch", st.S3.Last.Key)
	check(err)
	s.backupPass(ctx)
	req, err := s.st.GetBackupRequest(ctx, id)
	check(err)
	if req.State != "done" || !strings.HasSuffix(req.Detail, st.S3.Last.Key+".akbak") {
		t.Fatalf("fetch from S3: %+v", req)
	}
	os.Remove(req.Detail)
	idleAll("the pass's runs")

	// The bucket stops answering: S3 turns stale at once with its reason,
	// stays chosen, and Basis names it; the other copies stay in order.
	check(fake.Down(true))
	s.backups.mu.Lock()
	s.backups.run(st.S3.Dest).lastProbe = 0
	s.backups.mu.Unlock()
	s.backupPass(ctx)
	st = state()
	if st.S3 == nil || st.S3.Error != "s3_down" || !st.S3.Stale || st.S3.Ready || st.Copies != 4 || st.Fresh != 3 {
		t.Fatalf("S3 down: %+v (copies %d, fresh %d)", st.S3, st.Copies, st.Fresh)
	}
	// The loop ticks between two probes: the bucket's last answer stands.
	s.backupPass(ctx)
	s.backupPass(ctx)
	if st = state(); st.S3.Error != "s3_down" || !st.S3.Stale || st.Fresh != 3 {
		t.Fatalf("S3 down, between two probes: %+v (fresh %d)", st.S3, st.Fresh)
	}
	if h := health(); h["stale"] != true || h["away"] != "S3" || h["error"] != "s3_down" {
		t.Fatalf("health with S3 down: %+v", h)
	}
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{"target": st.S3.Dest}, nil), 202)
	st = idleAll("a run while S3 is down")
	if st.S3.Error != "s3_down" || !st.S3.Stale {
		t.Fatalf("run while down: %+v", st.S3)
	}
	// Back: the next probe of the loop clears it by itself; the copy catches up.
	check(fake.Down(false))
	s.backups.mu.Lock()
	s.backups.run(st.S3.Dest).lastProbe = 0
	s.backups.mu.Unlock()
	s.backupPass(ctx)
	if st = state(); st.S3.Error != "" || !st.S3.Ready {
		t.Fatalf("S3 answers again, after one probe: %+v", st.S3)
	}
	want(t, r.ad.do("POST", "/api/admin/backups/run", map[string]any{"target": "s3"}, nil), 202)
	st = idleAll("S3 back")
	s.backupPass(ctx)
	if st = state(); st.S3.Error != "" || st.S3.Stale || st.Fresh != 4 {
		t.Fatalf("S3 back: %+v (fresh %d)", st.S3, st.Fresh)
	}

	// A machine stops answering: the same.
	stops[1]()
	r.until("zolder offline", func() bool {
		s.backupPass(ctx)
		st = state()
		return len(st.Machines) == 2 && st.Machines[1].Error == "offline"
	})
	if !st.Machines[1].Stale || st.Copies != 4 || st.Fresh != 3 {
		t.Fatalf("zolder offline: %+v", st.Machines[1])
	}
	if h := health(); h["stale"] != true || h["away"] != "zolder" {
		t.Fatalf("health with zolder offline: %+v", h)
	}

	// Stopping S3 is the admin's choice: the copy leaves the list, the
	// objects stay in the bucket.
	want(t, r.ad.do("DELETE", "/api/admin/backups/s3", nil, nil), 200)
	if st = state(); st.S3 != nil || st.Copies != 3 || !st.S3Can {
		t.Fatalf("S3 off: %+v", st)
	}
	if ents2, _ := os.ReadDir(prefix); len(ents2) < len(ents) {
		t.Fatal("stopping S3 deleted objects")
	}
	// And a machine's duty taken away: two copies left.
	r.duty(mids[1], "class:backups", false, 200)
	if st = state(); len(st.Machines) != 1 || st.Copies != 2 {
		t.Fatalf("zolder's duty off: %+v", st.Machines)
	}
}
