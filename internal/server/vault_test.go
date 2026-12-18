package server

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
	"github.com/stronk-dev/akkoord/internal/vaulttest"
)

func TestPrivateStorageWorker(t *testing.T) {
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	root, local := t.TempDir(), t.TempDir()
	check(os.Chmod(root, 0700))
	app, worker, _ := vaulttest.Certificates(t)
	addr, err := net.Listen("tcp", "127.0.0.1:0")
	check(err)
	cfg := vaultlink.Config{ID: "c87c205d0cd752c105b58b7e85330a6c", Listen: addr.Addr().String(), PeerIP: "127.0.0.1", CacheMiB: 4, ActiveKey: "one", Enabled: true}
	check(addr.Close())
	config, err := json.Marshal(cfg)
	check(err)
	check(os.WriteFile(filepath.Join(app, "config.json"), config, 0600))
	check(os.Mkdir(filepath.Join(app, "runtime"), 0700))
	check(os.Mkdir(filepath.Join(app, "keys"), 0700))
	for _, name := range []string{"integrity", "one"} {
		key := make([]byte, 32)
		rand.Read(key)
		check(os.WriteFile(filepath.Join(app, "keys", name+".key"), key, 0600))
	}
	diskCfg := vaultdisk.Config{Root: root, ID: cfg.ID, Budget: 32 << 20}
	check(vaultdisk.Init(diskCfg))
	disk, err := vaultdisk.Open(diskCfg)
	check(err)
	conn, err := db.Open(ctx, filepath.Join(t.TempDir(), "app.db"))
	check(err)
	defer conn.Close()
	h := New(conn, WithRecordings(local, 8<<20), WithFakeParts(true), func(s *server) { s.fakeDelay = time.Millisecond }, WithStorageWorker(app)).(Handler)
	defer h.Close()
	s := h.jobs.s
	if s.vault.link == nil {
		t.Fatal("not configured")
	}
	ts := httptest.NewServer(h)
	defer ts.Close()
	workerCtx, cancel := context.WithCancel(ctx)
	stopped := make(chan error, 1)
	go func() {
		stopped <- vaultlink.Run(workerCtx, worker, vaultlink.WorkerConfig{Server: cfg.Listen, ID: cfg.ID}, disk, nil)
	}()
	defer func() { cancel(); check(<-stopped) }()
	until := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(8 * time.Second); time.Now().Before(end); {
			if ok() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("%s: %+v", label, s.vault.link.Status())
	}
	until("initial inventory", func() bool { return s.vault.link.Status().Ready })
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
	if !bytes.Contains(report, []byte(`"fingerprint":"`)) || !bytes.Contains(report, []byte(`"worker_expires":`)) {
		t.Fatal("missing TLS trust report")
	}
	if code != 200 || !bytes.Contains(report, []byte(`"ready":true`)) || bytes.Contains(report, []byte(cfg.ID)) || bytes.Contains(report, []byte(cfg.Listen)) {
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
	set("local", 200)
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

	const revoke = "/api/admin/storage/revoke"
	session := map[string]any{"session": s.vault.session}
	want(t, peer.do("POST", revoke, session, nil), 404)
	want(t, owner.do("POST", revoke, map[string]any{"session": "stale"}, nil), 409)
	want(t, owner.do("POST", revoke, session, nil), 204)
	if !s.vaultReport().Revoked || s.vaultReport().Connected {
		t.Fatal("revocation not active")
	}
	if _, err = s.remote.List(ctx); err == nil {
		t.Fatal("storage still connected")
	}
	read(owner, "/audio", 206)
	stoppedService := &vaultService{dir: app}
	if err = s.configureVault(stoppedService); err != nil || !stoppedService.revoked.Load() || stoppedService.link != nil {
		t.Fatal("revocation lost on restart")
	}
}
