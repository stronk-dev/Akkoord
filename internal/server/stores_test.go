package server

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// Where a new copy goes and which copies may stay, for every choice, with
// one store and with both (M65).
func TestStoreChoiceRules(t *testing.T) {
	full := func() (int64, bool) { return 10 << 20, true }
	roomy := func() (int64, bool) { return 100 << 30, true }
	unknown := func() (int64, bool) { return 0, false }
	const m, s3 = "worker-ab", "s3-cd"
	for _, c := range []struct {
		choice, machine, s3 string
		free                func() (int64, bool)
		want                string
	}{
		{"", m, s3, roomy, m},
		{store.StoreMachine, m, s3, full, m},
		{store.StoreS3, m, s3, roomy, s3},
		{store.StoreOverflow, m, s3, roomy, m},
		{store.StoreOverflow, m, s3, full, s3},
		// An unreachable machine is no reason to spill: the copy waits.
		{store.StoreOverflow, m, s3, unknown, m},
		// One store: the choice does not apply.
		{store.StoreS3, m, "", roomy, m},
		{store.StoreMachine, "", s3, roomy, s3},
	} {
		if got := pickTarget(c.choice, c.machine, c.s3, 5<<20, c.free); got != c.want {
			t.Errorf("pickTarget(%q, %q, %q) = %q, want %q", c.choice, c.machine, c.s3, got, c.want)
		}
	}
	for _, c := range []struct {
		choice, machine, s3, target string
		want                        bool
	}{
		{"", m, s3, m, true},
		{"", m, s3, s3, true},
		{store.StoreMachine, m, s3, s3, false},
		{store.StoreS3, m, s3, m, false},
		{store.StoreS3, m, s3, s3, true},
		{store.StoreOverflow, m, s3, s3, true},
		{store.StoreOverflow, m, s3, m, true},
		{store.StoreS3, m, s3, "worker-old", false},
		{store.StoreS3, m, "", m, true},
		{store.StoreMachine, "", s3, s3, true},
		{store.StoreMachine, m, s3, "", false},
	} {
		if got := acceptsTarget(c.choice, c.machine, c.s3, c.target); got != c.want {
			t.Errorf("acceptsTarget(%q, %q) = %v, want %v", c.choice, c.target, got, c.want)
		}
	}
}

type bothRig struct {
	*machineRig
	s      *server
	bucket *fakeBucket
	disk   *vaultdisk.Disk
	data   string
}

// bothSetup: a server with the S3 backend and a recordings machine at
// once, the machine holding class:recordings and ready.
func bothSetup(t *testing.T) *bothRig {
	t.Helper()
	bucket := &fakeBucket{}
	remote, stop := bucket.serve(t)
	t.Cleanup(stop)
	app := t.TempDir()
	r := machineSetup(t, WithRecordings(t.TempDir(), 8<<20), WithMedia(filepath.Join(t.TempDir(), "media"), 0, 0, ""), WithS3(remote), WithStorageWorker(app))
	s := r.link.s
	// Until a machine holds recordings, S3 alone takes new originals.
	if s.bothStores() || s.machineTarget() != "" || s.s3Target() != remote.ID || s.st.MirrorOnly() {
		t.Fatalf("before the duty: machine %q s3 %q", s.machineTarget(), s.s3Target())
	}
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 64}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"media"`) })
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": true, "rev": r.machine(mid).Rev}, nil), 200)
	r.until("ready", func() bool { return s.vaultReport().Ready })
	if !s.bothStores() || !isVaultTarget(s.machineTarget()) || s.s3Target() != remote.ID || !s.st.MirrorOnly() {
		t.Fatalf("both stores not open: machine %q s3 %q", s.machineTarget(), s.s3Target())
	}
	disk, err := vaultdisk.Open(vaultdisk.Config{Root: root, ID: s.vault.cfg.ID, Budget: 64 << 20})
	if err != nil {
		t.Fatal(err)
	}
	f := s.st.DBFile(t.Context())
	return &bothRig{machineRig: r, s: s, bucket: bucket, disk: disk, data: filepath.Dir(f)}
}

func (b *bothRig) choose(band int64, choice string) {
	b.t.Helper()
	want(b.t, b.ad.do("PUT", "/api/admin/storage/store", map[string]any{"band": band, "store": choice, "session": b.s.vault.session}, nil), 204)
}

func (b *bothRig) band(name string) int64 {
	b.t.Helper()
	var id int64
	if err := b.s.st.DB.QueryRow(`SELECT id FROM workspaces WHERE name=?`, name).Scan(&id); err != nil {
		b.t.Fatal(err)
	}
	return id
}

func (b *bothRig) machineKeys() []string {
	keys, _ := b.disk.List(b.t.Context())
	return keys
}

// upload adds a recording to band ws and waits for its verified copy away
// from this server.
func (b *bothRig) upload(c *client, name string, data []byte) (recDoc, store.Placement) {
	b.t.Helper()
	var rec recDoc
	want(b.t, c.do("POST", "/api/recordings", map[string]any{"name": name, "day": "2026-12-12", "size": len(data)}, &rec), 201)
	chunk(c, rec.ID, 0, data)
	want(b.t, c.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	var p store.Placement
	b.until("copy of "+name, func() bool {
		var err error
		p, err = b.s.st.Placement(b.t.Context(), rec.ID)
		return err == nil && p.Remote
	})
	return rec, p
}

// Originals per band with both stores: the server's choice keeps a band
// on the machine, another band's own choice puts its originals in S3
// under the bucket's own keys, a changed choice moves a band's copies
// through this server's original, backups read originals from either
// store, and reads fall back to this server when a store is down.
func TestBothStoresPerBand(t *testing.T) {
	ctx := t.Context()
	b := bothSetup(t)
	s := b.s
	wolven := b.ad
	ws := b.band("Wolven")
	rood, _ := s.st.CreateWorkspace(ctx, "Rood")
	ruud := joined(t, b.ts, s.st, rood, "Ruud")
	want(t, b.ad.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "local+s3", "session": s.vault.session}, nil), 200)
	b.choose(rood, store.StoreS3)
	// A choice that is not one is refused; a band may follow the server.
	want(t, b.ad.do("PUT", "/api/admin/storage/store", map[string]any{"band": rood, "store": "nas", "session": s.vault.session}, nil), 400)
	want(t, b.ad.do("PUT", "/api/admin/storage/store", map[string]any{"band": 0, "store": "", "session": s.vault.session}, nil), 400)
	want(t, b.ad.do("PUT", "/api/admin/storage/store", map[string]any{"band": rood, "store": "s3", "session": "stale"}, nil), 409)

	wData, rData := fakeMP3(20000), fakeMP3(24000)
	wRec, wp := b.upload(wolven, "Wolven repetitie", wData)
	rRec, rp := b.upload(ruud, "Rood repetitie", rData)
	if wp.Target != s.machineTarget() || len(b.machineKeys()) != 1 {
		t.Fatalf("Wolven follows the server onto the machine: %+v, %d on the machine", wp, len(b.machineKeys()))
	}
	if rp.Target != s.s3Target() {
		t.Fatalf("Rood's own choice is S3: %+v", rp)
	}
	obj := b.bucket.all()[rp.Key]
	if len(b.bucket.all()) != 1 || bytes.Contains(obj, rData[200:400]) {
		t.Fatal("Rood's original is not sealed in the bucket alone")
	}
	// The bucket's own key set, apart from the machine's.
	s3cfg, err := vaultlink.ReadConfig(filepath.Join(b.data, "storage", "s3"))
	if err != nil || keyID(t, obj) != s3cfg.ActiveKey || s3cfg.ActiveKey == s.vault.cfg.ActiveKey {
		t.Fatalf("S3 keys: %+v %v (machine %s)", s3cfg, err, s.vault.cfg.ActiveKey)
	}
	rangeRead(t, wolven, wRec.ID, wData)
	rangeRead(t, ruud, rRec.ID, rData)

	// Beheer shows both stores, the choices and each store's copies.
	var rep struct {
		Both         bool              `json:"both"`
		StoreDefault string            `json:"store_default"`
		StoreBands   map[string]string `json:"store_bands"`
		Foreign      int64             `json:"foreign"`
		S3Copies     []s3Band          `json:"s3_copies"`
		Seal         *sealReport       `json:"encryption"`
		SealS3       *sealReport       `json:"encryption_s3"`
		Bands        []store.PlacementBand
	}
	want(t, b.ad.do("GET", "/api/admin/storage", nil, &rep), 200)
	if !rep.Both || rep.StoreDefault != "" || rep.StoreBands[itoa(rood)] != "s3" || rep.Foreign != 0 {
		t.Fatalf("report: %+v", rep)
	}
	if rep.Seal == nil || rep.Seal.Store != "machine" || rep.SealS3 == nil || rep.SealS3.Store != "s3" || !rep.SealS3.On {
		t.Fatalf("encryption per store: %+v %+v", rep.Seal, rep.SealS3)
	}
	onS3 := map[int64]int64{}
	for _, c := range rep.S3Copies {
		onS3[c.ID] = c.Remote
	}
	onMachine := map[int64]int64{}
	for _, c := range rep.Bands {
		onMachine[c.ID] = c.Remote
	}
	if onS3[rood] != 1 || onS3[ws] != 0 || onMachine[ws] != 1 || onMachine[rood] != 0 {
		t.Fatalf("copies per store: machine %v s3 %v", onMachine, onS3)
	}
	// Switching the S3 seal needs no machine session; each store its own.
	want(t, b.ad.do("PUT", "/api/admin/storage/encryption", map[string]any{"on": false, "store": "s3"}, nil), 200)
	if cfg, _ := vaultlink.ReadConfig(filepath.Join(b.data, "storage", "s3")); cfg.ActiveKey != "" || !s.vault.encrypted() {
		t.Fatal("the S3 switch touched the wrong store")
	}
	want(t, b.ad.do("PUT", "/api/admin/storage/encryption", map[string]any{"on": true, "store": "s3"}, nil), 200)

	// Backups read every original from the store that holds it.
	for _, c := range []struct {
		id   int64
		p    store.Placement
		data []byte
	}{{wRec.ID, wp, wData}, {rRec.ID, rp, rData}} {
		f, err := s.remoteReader("rec", c.id, c.p.Key, c.p.Target)(ctx)
		if err != nil {
			t.Fatalf("backup read from %s: %v", s.storeKind(c.p.Target), err)
		}
		got, _ := io.ReadAll(f)
		f.Close()
		if !bytes.Equal(got, c.data) {
			t.Fatalf("backup read from %s differs", s.storeKind(c.p.Target))
		}
	}

	// Fallback: with the bucket down, Rood plays from this server.
	b.bucket.down.Store(true)
	rangeRead(t, ruud, rRec.ID, rData)
	b.bucket.down.Store(false)

	// Wolven's own choice S3: its copy moves off the machine.
	b.choose(ws, store.StoreS3)
	b.until("Wolven in S3", func() bool {
		p, err := s.st.Placement(ctx, wRec.ID)
		return err == nil && p.Remote && p.Target == s.s3Target()
	})
	s.cleanRetired(ctx)
	if n := len(b.machineKeys()); n != 0 {
		t.Fatalf("%d objects left on the machine after the move", n)
	}
	if len(b.bucket.all()) != 2 {
		t.Fatalf("bucket holds %d objects", len(b.bucket.all()))
	}
	rangeRead(t, wolven, wRec.ID, wData)
	// And back to the server's choice ("" = machine for new, either kept):
	// following the server leaves the copy where it is.
	b.choose(ws, "")
	time.Sleep(200 * time.Millisecond)
	if p, _ := s.st.Placement(ctx, wRec.ID); p.Target != s.s3Target() {
		t.Fatal("a copy moved without a choice that names another store")
	}
	// The server's choice machine: both bands without an own choice move.
	b.choose(0, store.StoreMachine)
	b.until("Wolven on the machine", func() bool {
		p, err := s.st.Placement(ctx, wRec.ID)
		return err == nil && p.Remote && p.Target == s.machineTarget()
	})
	if p, _ := s.st.Placement(ctx, rRec.ID); p.Target != s.s3Target() {
		t.Fatal("Rood's own choice was overridden by the server's")
	}
	// Remote only (the machine's Alleen op switch is off): copies stay
	// dual, and the logs and responses carry no key of either store.
	_, body, _ := b.ad.raw("GET", "/api/admin/storage", nil, nil)
	keyLeaks(t, filepath.Join(b.data, "storage", "s3"), body, []byte(b.logs.String()))
}

// Per data class: photos follow their band's choice (the machine), a
// video with its own policy goes to S3, and "machine>s3" sends a new
// original to S3 once the machine is full while earlier ones stay.
func TestBothStoresPerClass(t *testing.T) {
	ctx := t.Context()
	b := bothSetup(t)
	s := b.s
	ws := b.band("Wolven")
	want(t, b.ad.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "local+s3", "session": s.vault.session}, nil), 200)

	if err := os.MkdirAll(filepath.Dir(s.media.Path(mOrig(1, "jpg"))), 0o700); err != nil {
		t.Fatal(err)
	}
	photo := nightExec(t, s.st, `INSERT INTO media(workspace_id,day,part,kind,name,size,state,ext,created_at,updated_at)
 VALUES(?,'2026-12-01','avond','photo','Foto',?,'ready','jpg',1,1)`, ws, 4096)
	if err := os.WriteFile(s.media.Path(mOrig(photo, "jpg")), bytes.Repeat([]byte("p"), 4096), 0o600); err != nil {
		t.Fatal(err)
	}
	video := addTestVideo(t, s, ws, bytes.Repeat([]byte("v"), 50000))
	r, err := s.st.VideoReport(ctx, s.target, s.s3target)
	if err != nil {
		t.Fatal(err)
	}
	v := store.VideoPolicy{Policy: "s3+local"}
	plan, err := s.st.PreviewVideo(ctx, s.target, ws, r.Rev, v, s.s3target)
	if err != nil || plan.Unsafe {
		t.Fatalf("video plan: %+v %v", plan, err)
	}
	if err := s.st.SetVideoPolicy(ctx, store.CLI, ws, r.Rev, v, plan); err != nil {
		t.Fatal(err)
	}
	s.jobs.placeMedia(0)
	place := func(id int64) store.MediaPlacement {
		var p store.MediaPlacement
		b.until("media copy", func() bool {
			p, _ = s.st.MediaPlacement(ctx, id)
			return p.Remote
		})
		return p
	}
	if p := place(photo); p.Target != s.machineTarget() || p.Store != "" {
		t.Fatalf("the photo follows its band onto the machine: %+v", p)
	}
	if p := place(video); p.Target != s.s3Target() || p.Store != store.StoreS3 {
		t.Fatalf("the video's own policy names S3: %+v", p)
	}

	// Overflow: room on the machine first, S3 once it is full.
	var free atomic.Int64
	free.Store(100 << 30)
	s.freeStub = func() (int64, bool) { return free.Load(), true }
	b.choose(ws, store.StoreOverflow)
	firstRec, first := b.upload(b.ad, "Eerste", fakeMP3(20000))
	if first.Target != s.machineTarget() {
		t.Fatalf("with room, the machine: %+v", first)
	}
	free.Store(1 << 20)
	_, second := b.upload(b.ad, "Tweede", fakeMP3(20000))
	if second.Target != s.s3Target() {
		t.Fatalf("a full machine overflows to S3: %+v", second)
	}
	if p, _ := s.st.Placement(ctx, firstRec.ID); p.Target != s.machineTarget() {
		t.Fatal("an original already on the machine moved on overflow")
	}
}

// A server that sealed S3 originals before M65 kept their keys in
// storage/ itself: they move into storage/s3 once, unless a recordings
// machine is bound to that folder, so the machine and the bucket each keep
// their own key set.
func TestS3SettingsMoveIntoTheirOwnFolder(t *testing.T) {
	ctx := t.Context()
	data := t.TempDir()
	old := filepath.Join(data, "storage")
	if err := os.MkdirAll(old, 0o700); err != nil {
		t.Fatal(err)
	}
	before, err := vaultlink.InitConfig(old)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := dbtest.Open(ctx, filepath.Join(data, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	st := &store.Store{DB: conn}
	dir := s3SealDir(ctx, st, data)
	after, err := vaultlink.ReadConfig(dir)
	if err != nil || after.ActiveKey != before.ActiveKey || dir != filepath.Join(old, "s3") {
		t.Fatalf("moved settings: %+v %v", after, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keys", before.ActiveKey+".key")); err != nil {
		t.Fatal("the key did not move with its settings")
	}
	if _, err := os.Stat(filepath.Join(old, "config.json")); !os.IsNotExist(err) {
		t.Fatal("the old settings stayed behind")
	}
	if names, _ := filepath.Glob(filepath.Join(old, "keys", "*.key")); len(names) != 0 {
		t.Fatalf("old keys stayed: %v", names)
	}
	// A folder bound to a machine stays the machine's.
	data2 := t.TempDir()
	old2 := filepath.Join(data2, "storage")
	os.MkdirAll(old2, 0o700)
	mcfg, err := vaultlink.InitConfig(old2)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(`INSERT INTO server_settings(key,value) VALUES('recording_worker_target',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, "worker-"+mcfg.ID); err != nil {
		t.Fatal(err)
	}
	if s3SealDir(ctx, st, data2); true {
		if c, err := vaultlink.ReadConfig(old2); err != nil || c.ID != mcfg.ID {
			t.Fatal("the machine's settings were moved")
		}
		if _, err := os.Stat(filepath.Join(old2, "s3", "config.json")); !os.IsNotExist(err) {
			t.Fatal("a bound folder was copied for S3")
		}
	}
}

// A server with S3 and the machine listener but no machine holding
// recordings (machines for backups or processing) works as with S3 alone:
// no machine in the storage report, S3's encryption block, an S3-only
// policy without a machine session, and originals in the bucket.
func TestS3BesideMachinesWithoutRecordings(t *testing.T) {
	ctx := t.Context()
	bucket := &fakeBucket{}
	remote, stop := bucket.serve(t)
	t.Cleanup(stop)
	r := machineSetup(t, WithRecordings(t.TempDir(), 8<<20), WithS3(remote), WithStorageWorker(t.TempDir()))
	s := r.link.s
	if s.vault == nil || s.vault.storage == nil || s.bothStores() || s.vaultInUse() || s.st.MirrorOnly() {
		t.Fatal("the machine's store should be configured but not in use")
	}
	var rep struct {
		Both   bool         `json:"both"`
		Worker *vaultReport `json:"worker"`
		Seal   *sealReport  `json:"encryption"`
	}
	want(t, r.ad.do("GET", "/api/admin/storage", nil, &rep), 200)
	if rep.Both || rep.Worker != nil || rep.Seal == nil || rep.Seal.Store != "s3" {
		t.Fatalf("report: %+v", rep)
	}
	want(t, r.ad.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "s3"}, nil), 200)
	want(t, r.ad.do("PUT", "/api/admin/storage/store", map[string]any{"band": 0, "store": "s3", "session": s.vault.session}, nil), 400)
	data := fakeMP3(20000)
	var rec recDoc
	want(t, r.ad.do("POST", "/api/recordings", map[string]any{"name": "Alleen S3", "day": "2026-12-12", "size": len(data)}, &rec), 201)
	chunk(r.ad, rec.ID, 0, data)
	want(t, r.ad.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	r.until("only in S3", func() bool {
		p, err := s.st.Placement(ctx, rec.ID)
		return err == nil && p.Remote && !p.Local && p.Target == remote.ID
	})
	rangeRead(t, r.ad, rec.ID, data)
}
