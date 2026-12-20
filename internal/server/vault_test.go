package server

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// A machine that holds recordings, over the real machine link: nothing is
// stored there before the duty, copies and Partijen go there after it,
// fallback reads work, and revocation leaves the local originals playable.
func TestPrivateStorageWorker(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	local, app := t.TempDir(), t.TempDir()
	r := machineSetup(t, WithRecordings(local, 8<<20), WithFakeParts(true), func(s *server) { s.fakeDelay = time.Millisecond }, WithStorageWorker(app))
	ts := r.ts
	s := r.link.s
	if s.vault.storage == nil || s.vault.cfg.ID == "" || !s.vault.cfg.Enabled || s.vault.cfg.ActiveKey == "" {
		t.Fatalf("storage settings not made: %+v", s.vault.cfg)
	}
	for _, name := range []string{"integrity", s.vault.cfg.ActiveKey} {
		if fi, err := os.Stat(filepath.Join(app, "keys", name+".key")); err != nil || fi.Mode().Perm() != 0o600 || fi.Size() != 32 {
			t.Fatalf("key %s: %v", name, err)
		}
	}
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 32}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"recordings"`) })
	// No duty yet: no store, and the objects lane refuses the machine.
	time.Sleep(200 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(root, ".akkoord-vault")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("store made without the duty", err)
	}
	if s.vaultReport().Connected || r.link.hub(mid) != nil {
		t.Fatal("objects lane open without the duty")
	}
	m := r.machine(mid)
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:catalogue", "on": true, "rev": m.Rev}, nil), 409)
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": true, "rev": m.Rev + 9}, nil), 409)
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": true, "rev": m.Rev}, nil), 200)
	diskCfg := vaultdisk.Config{Root: root, ID: s.vault.cfg.ID, Budget: 32 << 20}
	disk, err := vaultdisk.Open(diskCfg)
	check(err)
	until := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(8 * time.Second); time.Now().Before(end); {
			if ok() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("%s: %+v\n%s", label, s.vaultReport(), r.logs.String())
	}
	until("initial inventory", func() bool { return s.vaultReport().Ready })
	if fi, err := os.Stat(filepath.Join(root, ".akkoord-vault")); err != nil || !fi.Mode().IsRegular() {
		t.Fatal("store not marked for this app", err)
	}
	ws, err := s.st.CreateWorkspace(ctx, "First")
	check(err)
	other, err := s.st.CreateWorkspace(ctx, "Other")
	check(err)
	owner := joined(t, ts, s.st, ws, "Anna")
	peer := joined(t, ts, s.st, ws, "Bert")
	outsider := joined(t, ts, s.st, other, "Carla")
	makeAdmin(t, s.st, owner)
	const admin = "/api/admin/storage"
	want(t, peer.do("GET", admin, nil, nil), 404)
	want(t, owner.do("POST", "/storage/v1/poll", nil, nil), 404)
	code, report, _ := owner.raw("GET", admin, nil, nil)
	if code != 200 || !bytes.Contains(report, []byte(`"ready":true`)) || !bytes.Contains(report, []byte(`"name":"kelder"`)) || bytes.Contains(report, []byte(s.vault.cfg.ID)) || bytes.Contains(report, []byte(dir)) {
		t.Fatalf("admin status %d %s", code, report)
	}
	set := func(policy string, status int) {
		t.Helper()
		want(t, owner.do("PUT", admin, map[string]any{"band": ws, "policy": policy, "session": s.vault.session}, nil), status)
	}
	want(t, owner.do("PUT", admin, map[string]any{"band": ws, "policy": "local+s3"}, nil), 409)
	want(t, owner.do("PUT", admin, map[string]any{"band": ws, "policy": "", "session": "old"}, nil), 409)
	set("s3", 400)
	set("local+s3", 200)
	data := partFixture()
	path, id := partUpload(t, owner, data)
	// The initial upload is private. Both files already follow band policy.
	awaitPart(t, s, ws, id, "local+s3")
	until("private original and bundle", func() bool {
		cp, err := s.st.Placement(ctx, id)
		keys, listErr := disk.List(ctx)
		return err == nil && cp.Remote && listErr == nil && len(keys) == 2
	})
	if err = s.st.CheckTarget(ctx, "worker-other"); !errors.Is(err, store.ErrConflict) {
		t.Fatal("target switch bypassed restore")
	}
	want(t, peer.do("GET", admin+"?audit=local", nil, nil), 404)
	unknown := filepath.Join(local, "unknown-private-file")
	check(os.WriteFile(unknown, []byte("test"), 0600))
	var audit storageAudit
	want(t, owner.do("GET", admin+"?audit=local", nil, &audit), 200)
	if audit.Parts.Files != 1 || audit.Originals.Files != 1 || audit.Unknown.Bytes != 4 || audit.Missing != 0 || audit.SizeMismatch != 0 {
		t.Fatalf("bad local inventory %+v", audit)
	}
	check(os.Remove(unknown))
	beforeAlias := awaitPart(t, s, ws, id, "local+s3")
	set("s3+local", 200)
	p := awaitPart(t, s, ws, id, "local+s3")
	read := func(c *client, tail string, status int) {
		t.Helper()
		code, b, _ := c.raw("GET", path+tail, nil, map[string]string{"Range": "bytes=8-11"})
		if code != status || code == 206 && string(b) != "WAVE" {
			t.Fatalf("range %s %d", tail, code)
		}
	}
	for _, tail := range []string{"/audio", "/audio?v=part:bass"} {
		read(owner, tail, 206)
		read(peer, tail, 404)
		read(outsider, tail, 404)
	}
	share(t, owner, id)
	for _, tail := range []string{"/audio", "/audio?v=part:bass"} {
		read(peer, tail, 206)
		read(outsider, tail, 404)
	}
	if p.Key != beforeAlias.Key || s.vault.storage.CacheUsed() != 0 {
		t.Fatal("worker mirror should reuse local bytes")
	}
	reportNow, err := s.st.PlacementReport(ctx, s.target)
	check(err)
	for _, band := range reportNow.Bands {
		if band.ID == ws && (band.RemoteBytes != int64(len(data)) || band.RemoteSets != 1 || band.RemotePartBytes != p.Bytes || band.LocalPartBytes != p.Bytes) {
			t.Fatalf("bad copy report: %+v", band)
		}
	}
	// Exercise the actual encrypted fallback by temporarily moving a local bundle.
	localBundle := filepath.Join(local, p.Key)
	check(os.Rename(localBundle, localBundle+".offline"))
	want(t, owner.do("GET", admin+"?audit=local", nil, &audit), 200)
	if audit.Missing != 1 || audit.Unknown.Files != 1 {
		t.Fatalf("missing file went undetected %+v", audit)
	}
	read(owner, "/audio?v=part:bass", 206)
	check(os.Rename(localBundle+".offline", localBundle))
	if s.vault.storage.CacheUsed() == 0 {
		t.Fatal("no remote reads cached")
	}
	// Simulate a missing mirror on a healthy mount. Inventory must schedule
	// repair from a verified local copy and never reuse a stale receipt.
	cp, err := s.st.Placement(ctx, id)
	check(err)
	check(disk.Delete(cp.Key))
	check(disk.Delete(p.Key))
	keys, err := disk.List(ctx)
	check(err)
	n, _, err := s.st.ReconcileInventory(ctx, s.target, keys, s.remote.Stat)
	check(err)
	if n != 2 {
		t.Fatalf("expected 2 missing, got %d", n)
	}
	s.transfers.signal()
	until("repair", func() bool {
		fresh, e := s.st.Placement(ctx, id)
		parts, pe := s.st.Parts(ctx, ws, id, 0)
		return e == nil && pe == nil && fresh.Remote && parts.Policy == "local+s3"
	})
	before, err := s.st.Placement(ctx, id)
	check(err)
	bundle := awaitPart(t, s, ws, id, "local+s3")
	want(t, owner.do("POST", path+"/share", map[string]any{"band": false}, nil), 200)
	for _, tail := range []string{"/audio", "/audio?v=part:bass"} {
		read(peer, tail, 404)
		read(owner, tail, 206)
	}
	after, err := s.st.Placement(ctx, id)
	check(err)
	parts := awaitPart(t, s, ws, id, "local+s3")
	if !after.Remote || after.Key != before.Key || parts.Key != bundle.Key || parts.WantedPolicy != "local+s3" {
		t.Fatal("changing the audience moved a stored object")
	}
	// A band override moves the private original and its current bundle.
	// The global preview excludes this band even if the choices coincide.
	global, _ := recordingPlan(t, owner, mid, "copy", r.machine(mid).Rev, 0, s.vault.session)
	if global.Parts.Bytes != 0 || global.Originals.Bytes != 0 || len(global.Exceptions) != 1 {
		t.Fatalf("global plan %+v", global)
	}
	url := "/api/admin/machines/" + mid + "/recordings"
	only, req := recordingPlan(t, owner, mid, "only", r.machine(mid).Rev, ws, s.vault.session)
	if only.Parts.Remote != parts.Bytes || only.Parts.Local != parts.Bytes || only.Originals.Remote != int64(len(data)) || only.RemotePeak < parts.Bytes || only.RetireLocal != int64(len(data))+parts.Bytes {
		t.Fatalf("band plan %+v", only)
	}
	req["backup"] = true
	want(t, owner.do("PUT", url, req, nil), 200)
	awaitPart(t, s, ws, id, "s3")
	for _, tail := range []string{"/audio?v=o", "/audio?v=part:bass"} {
		read(owner, tail, 206)
		read(peer, tail, 404)
	}
	restore, back := recordingPlan(t, owner, mid, "none", r.machine(mid).Rev, ws, s.vault.session)
	if restore.LocalPeak != int64(len(data))+parts.Bytes || restore.RetireRemote != restore.LocalPeak {
		t.Fatalf("restore plan %+v", restore)
	}
	want(t, owner.do("PUT", url, back, nil), 200)
	until("original restored locally", func() bool {
		cp, err := s.st.Placement(ctx, id)
		return err == nil && !cp.Remote && cp.Local
	})
	awaitPart(t, s, ws, id, "local")
	read(owner, "/audio", 206)
	// The next deletion sweep only handles explicitly retired keys.
	s.cleanRetired(ctx)
	s.cleanRetiredParts(ctx, true)
	keys, err = disk.List(ctx)
	check(err)
	if len(keys) != 0 {
		t.Fatalf("worker retained copies after return to local: %d", len(keys))
	}

	// Copies kept on the machine pin the duty; local only frees it.
	want(t, owner.do("PUT", admin, map[string]any{"band": 0, "policy": "local+s3", "session": s.vault.session}, nil), 200)
	m = r.machine(mid)
	var refused map[string]any
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": false, "rev": m.Rev}, &refused), 409)
	if refused["reason"] != "in_use" {
		t.Fatalf("removal while in use: %v", refused)
	}
	var retire struct{ Blockers []string }
	want(t, r.ad.do("GET", "/api/admin/machines/"+mid+"/retire", nil, &retire), 200)
	if len(retire.Blockers) != 1 || retire.Blockers[0] != "recordings" {
		t.Fatalf("retire blockers: %+v", retire)
	}
	want(t, r.ad.do("POST", "/api/admin/machines/"+mid+"/retire", map[string]any{"rev": m.Rev}, nil), 409)
	want(t, owner.do("PUT", admin, map[string]any{"band": 0, "policy": "local", "session": s.vault.session}, nil), 200)

	// Emergency revocation: the lane closes, the duty goes back to this
	// server, and local originals still play.
	want(t, peer.do("POST", "/api/admin/machines/"+mid+"/revoke", map[string]any{}, nil), 404)
	want(t, r.ad.do("POST", "/api/admin/machines/"+mid+"/revoke", map[string]any{}, nil), 204)
	until("lane closed", func() bool { v := s.vaultReport(); return v.Machine == "" && !v.Connected })
	if _, err = s.remote.List(ctx); !errors.Is(err, recstore.ErrUnavailable) {
		t.Fatal("storage still connected", err)
	}
	if r.link.hub(mid) != nil || s.classHolder("recordings") != "" {
		t.Fatal("revoked machine still holds recordings")
	}
	read(owner, "/audio", 206)
}
