package server

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

func recordingPlan(t *testing.T, c *client, id, mode string, rev, band int64, session string) (recordingEstimate, map[string]any) {
	t.Helper()
	req := map[string]any{"mode": mode, "rev": rev, "session": session, "band": band, "preview": true}
	var p recordingEstimate
	want(t, c.do("PUT", "/api/admin/machines/"+id+"/recordings", req, &p), 200)
	if p.Blocked != "" || p.Plan == "" {
		t.Fatalf("blocked %s: %+v", mode, p)
	}
	delete(req, "preview")
	req["plan"] = p.Plan
	return p, req
}

func TestMachineStorageProtection(t *testing.T) {
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	for _, encrypted := range []bool{false, true} {
		app := t.TempDir()
		cfg, err := vaultlink.InitConfig(app)
		if err != nil {
			t.Fatal(err)
		}
		if !encrypted {
			cfg.ActiveKey = ""
			if err := vaultlink.WriteConfig(app, cfg); err != nil {
				t.Fatal(err)
			}
		}
		r := machineSetup(t, WithRecordings(t.TempDir(), 8<<20), WithStorageWorker(app))
		var v struct {
			Storage   bool
			Encrypted *bool `json:"storage_encrypted"`
		}
		want(t, r.ad.do("GET", "/api/admin/machines/overview", nil, &v), 200)
		if !v.Storage || v.Encrypted == nil || *v.Encrypted != encrypted {
			t.Fatalf("before assignment, expected encryption %t: %+v", encrypted, v)
		}
	}
}

// Recordings and photos only on the machine that holds class:recordings,
// switched on in Beheer (Opslag van opnames → Toestaan) instead of in the
// host's storage settings file: before the switch "Alleen op <machine>" is
// refused, after it the server policy "s3" is accepted, the switch is kept
// in config.json, Deze server's rows say the originals live on the machine,
// new uploads end with no local original, range reads come from the
// machine, and switching off waits until no policy keeps originals there.
func TestMachineOnlyStorage(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	app := t.TempDir()
	local, mdir := t.TempDir(), filepath.Join(t.TempDir(), "media")
	r := machineSetup(t, WithRecordings(local, 8<<20), WithMedia(mdir, 0, 0, ""), WithStorageWorker(app))
	s := r.link.s
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 32}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"recordings"`) })
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/duties", map[string]any{"subject": "class:recordings", "on": true, "rev": r.machine(mid).Rev}, nil), 200)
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
	until("ready", func() bool { return s.vaultReport().Ready })
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	report := func() *vaultReport {
		t.Helper()
		var rep struct {
			Worker *vaultReport `json:"worker"`
		}
		want(t, a.do("GET", "/api/admin/storage", nil, &rep), 200)
		if rep.Worker == nil {
			t.Fatal("no storage machine reported")
		}
		return rep.Worker
	}
	if report().RemoteOnly {
		t.Fatal("remote-only on by default")
	}
	const only = "/api/admin/storage/remote-only"
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "s3", "session": s.vault.session}, nil), 400)
	want(t, a.do("PUT", only, map[string]any{"on": true, "session": "old"}, nil), 409)
	peer := joined(t, r.ts, s.st, ws, "Bert")
	want(t, peer.do("PUT", only, map[string]any{"on": true, "session": s.vault.session}, nil), 404)
	want(t, a.do("PUT", only, map[string]any{"on": true, "session": s.vault.session}, nil), 204)
	if !report().RemoteOnly {
		t.Fatal("remote-only not reported after the switch")
	}
	if c, err := vaultlink.ReadConfig(app); err != nil || !c.AllowRemoteOnly || c.ID != s.vault.cfg.ID {
		t.Fatalf("switch not kept in the settings file: %+v %v", c, err)
	}
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "s3", "session": s.vault.session}, nil), 400)
	_, req := recordingPlan(t, a, mid, "only", r.machine(mid).Rev, 0, s.vault.session)
	req["backup"] = true
	want(t, a.do("PUT", "/api/admin/machines/"+mid+"/recordings", req, nil), 200)
	var o overviewReply
	want(t, r.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
	for _, sub := range []string{"class:recordings", "class:media"} {
		if row, _ := o.row(store.AppMachine, sub); row.Held || row.Why != "on_machine" {
			t.Fatalf("Deze server still claims %s: %+v", sub, row)
		}
	}
	if row, _ := o.row(mid, "class:recordings"); !row.Held || row.Status != "original" {
		t.Fatalf("machine row: %+v", row)
	}

	// A new recording: copied, then the local original goes; reads come
	// from the machine.
	data := partFixture()
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-11", "size": len(data)}, &rec), 201)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	until("recording only on the machine", func() bool {
		p, err := s.st.Placement(ctx, rec.ID)
		return err == nil && p.Remote && !p.Local
	})
	code, body, _ := a.raw("GET", "/api/recordings/"+itoa(rec.ID)+"/audio?v=o", nil, map[string]string{"Range": "bytes=8-11"})
	if code != 206 || string(body) != "WAVE" {
		t.Fatalf("recording range read %d %q", code, body)
	}

	// A new photo: the same.
	photo := upload(t, a, "n2026-12-12_avond_0", "solo", photoJPEG(t, 64, 48, 1), nil)
	until("photo only on the machine", func() bool {
		p, err := s.st.MediaPlacement(ctx, photo.ID)
		return err == nil && p.Remote && !p.Local
	})
	if _, err := os.Stat(filepath.Join(mdir, mOrig(photo.ID, "jpg"))); !os.IsNotExist(err) {
		t.Fatalf("local photo original kept: %v", err)
	}
	code, body, _ = a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, map[string]string{"Range": "bytes=0-1"})
	if code != 206 || !bytes.Equal(body, []byte{0xff, 0xd8}) {
		t.Fatalf("photo range read %d", code)
	}

	// Off waits until no policy keeps originals only on the machine.
	var refused map[string]any
	want(t, a.do("PUT", only, map[string]any{"on": false, "session": s.vault.session}, &refused), 409)
	if refused["error"] != "remote only in use" {
		t.Fatalf("off while in use: %v", refused)
	}
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "local+s3", "session": s.vault.session}, nil), 200)
	want(t, a.do("PUT", only, map[string]any{"on": false, "session": s.vault.session}, nil), 204)
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "s3", "session": s.vault.session}, nil), 400)
	until("recording back on this server", func() bool {
		p, err := s.st.Placement(ctx, rec.ID)
		return err == nil && p.Local && p.Remote
	})
}

// Opnames on the machine's card: one choice, Niet hier / Kopie hier /
// Alleen hier, for the whole server. Kopie gives the duty and copies; Alleen
// switches remote-only on by itself and leaves no local original; Niet hier
// brings everything back, turns remote-only off and drops the duty once
// nothing is left on the machine. Deze server's rows say where it lives.
func TestMachineRecordingsChoice(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	local, mdir := t.TempDir(), filepath.Join(t.TempDir(), "media")
	r := machineSetup(t, WithRecordings(local, 8<<20), WithMedia(mdir, 0, 0, ""), WithStorageWorker(t.TempDir()))
	s := r.link.s
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 32}}
	stop, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"recordings"`) })
	until := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(10 * time.Second); time.Now().Before(end); {
			if ok() {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatalf("%s: %+v\n%s", label, s.vaultReport(), r.logs.String())
	}
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	overview := func() overviewReply {
		t.Helper()
		var o overviewReply
		want(t, r.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
		return o
	}
	choose := func(mode string, status int) map[string]any {
		t.Helper()
		var out map[string]any
		p, req := recordingPlan(t, r.ad, mid, mode, r.machine(mid).Rev, 0, s.vault.session)
		if mode == "only" {
			if p.Originals.Remote == 0 || p.RetireLocal != p.Originals.Remote || p.Verify < p.Originals.Remote {
				t.Fatalf("only plan: %+v", p)
			}
			want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/recordings", req, nil), 409)
			if s.vaultReport().RemoteOnly {
				t.Fatal("unconfirmed preview enabled machine-only")
			}
			req["backup"] = true
		}
		want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/recordings", req, &out), status)
		want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/recordings", req, nil), 409)
		return out
	}
	want(t, r.ad.do("PUT", "/api/admin/machines/"+mid+"/recordings", map[string]any{"mode": "copy", "session": "old"}, nil), 409)
	url := "/api/admin/machines/" + mid + "/recordings"
	want(t, a.do("PUT", url, map[string]any{"mode": "copy", "session": s.vault.session}, nil), 409)
	_, copyReq := recordingPlan(t, a, mid, "copy", r.machine(mid).Rev, 0, s.vault.session)
	if s.classHolder("recordings") != "" || s.st.ServerPolicy(ctx) != "local" {
		t.Fatal("preview changed placement")
	}
	want(t, r.ad.do("PUT", url, copyReq, nil), 409)
	want(t, a.do("PUT", url, copyReq, nil), 200)
	if s.classHolder("recordings") != mid || s.st.ServerPolicy(ctx) != "local+s3" {
		t.Fatalf("Kopie hier: holder %q policy %q", s.classHolder("recordings"), s.st.ServerPolicy(ctx))
	}
	until("ready", func() bool { return s.vaultReport().Ready })
	if row, _ := overview().row(mid, "class:recordings"); row.Mode != "copy" || row.Status != "copy" {
		t.Fatalf("copy row: %+v", row)
	}
	data := partFixture()
	var rec recDoc
	want(t, a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-11", "size": len(data)}, &rec), 201)
	chunk(a, rec.ID, 0, data)
	want(t, a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	until("copy on kelder", func() bool { p, err := s.st.Placement(ctx, rec.ID); return err == nil && p.Remote && p.Local })

	// Alleen hier: remote-only follows by itself.
	if out := choose("only", 200); out["mode"] != "only" {
		t.Fatalf("only: %v", out)
	}
	if !s.vaultReport().RemoteOnly {
		t.Fatal("remote-only did not follow Alleen hier")
	}
	until("only on kelder", func() bool { p, err := s.st.Placement(ctx, rec.ID); return err == nil && p.Remote && !p.Local })
	o := overview()
	if row, _ := o.row(store.AppMachine, "class:recordings"); row.Held || row.Why != "on_machine" {
		t.Fatalf("Deze server row under Alleen hier: %+v", row)
	}
	if row, _ := o.row(mid, "class:recordings"); row.Mode != "only" || row.Status != "original" {
		t.Fatalf("only row: %+v", row)
	}
	code, body, _ := a.raw("GET", "/api/recordings/"+itoa(rec.ID)+"/audio?v=o", nil, map[string]string{"Range": "bytes=8-11"})
	if code != 206 || string(body) != "WAVE" {
		t.Fatalf("read from kelder %d", code)
	}

	// Even a warm cache must not mask a disconnected storage machine.
	_, back := recordingPlan(t, a, mid, "none", r.machine(mid).Rev, 0, s.vault.session)
	stop()
	r.link.dropHub(mid) // end the fixture lane without waiting for the heartbeat timeout
	until("offline", func() bool { return !s.vaultReport().Connected })
	code, _, hdr := a.raw("GET", "/api/recordings/"+itoa(rec.ID)+"/audio?v=o", nil, map[string]string{"Range": "bytes=8-11"})
	if code != 503 || hdr.Get("Retry-After") == "" {
		t.Fatalf("offline read %d %v", code, hdr)
	}
	want(t, a.do("PUT", url, back, nil), 409)
	var blocked recordingEstimate
	want(t, a.do("PUT", url, map[string]any{"mode": "none", "rev": r.machine(mid).Rev, "session": s.vault.session, "preview": true}, &blocked), 200)
	if blocked.Blocked != "offline" || blocked.Plan != "" {
		t.Fatalf("offline plan %+v", blocked)
	}
	r.startWith("", dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	until("reconnected", func() bool { return s.vaultReport().Ready })
	want(t, a.do("PUT", url, back, nil), 409)
	_, old := recordingPlan(t, a, mid, "none", r.machine(mid).Rev, 0, s.vault.session)
	// A band with its own choice is counted on the row.
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "local+s3", "session": s.vault.session}, nil), 200)
	want(t, a.do("PUT", url, old, nil), 409)
	if row, _ := overview().row(mid, "class:recordings"); row.Bands != 1 {
		t.Fatalf("bands: %+v", row)
	}
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "", "session": s.vault.session}, nil), 400)
	until("band mirror", func() bool { p, e := s.st.Placement(ctx, rec.ID); return e == nil && p.Local && p.Remote })
	bandPlan, inherit := recordingPlan(t, a, mid, "inherit", r.machine(mid).Rev, ws, s.vault.session)
	if bandPlan.To != "s3" || bandPlan.Band != "Band" {
		t.Fatalf("effective inheritance: %+v", bandPlan)
	}
	inherit["backup"] = true
	want(t, a.do("PUT", url, inherit, nil), 200)
	until("inherited", func() bool { p, e := s.st.Placement(ctx, rec.ID); return e == nil && !p.Local && p.Remote })

	// Niet hier: everything comes back, then the duty goes.
	out := choose("none", 200)
	if out["mode"] != "returning" && out["mode"] != "none" {
		t.Fatalf("none: %v", out)
	}
	if s.vaultReport().RemoteOnly {
		t.Fatal("remote-only stayed on after Niet hier")
	}
	until("back on this server", func() bool {
		p, err := s.st.Placement(ctx, rec.ID)
		return err == nil && p.Local && !p.Remote
	})
	until("duty dropped", func() bool {
		s.cleanRetired(ctx)
		s.cleanRetiredParts(ctx, true)
		s.cleanRetiredMedia(ctx)
		s.returnSweep(ctx)
		return s.classHolder("recordings") == ""
	})
	if s.st.Returning(ctx) != "" {
		t.Fatal("return still pending")
	}
	code, body, _ = a.raw("GET", "/api/recordings/"+itoa(rec.ID)+"/audio?v=o", nil, map[string]string{"Range": "bytes=8-11"})
	if code != 206 || string(body) != "WAVE" {
		t.Fatalf("local read after the return %d", code)
	}
}

func TestStoragePreviewBeforeFirstUpload(t *testing.T) {
	parent := t.TempDir()
	s := &server{recDir: filepath.Join(parent, "recordings"), recFree: func(path string) (uint64, bool) {
		return maxChunk + 1024, path == parent
	}}
	p := recordingEstimate{Space: recordingSpace{Reserve: 128, Pending: 256}, MediaFree: diskReserve + 256}
	p.MediaPeak = 256
	s.previewRecordingSpace(&p.Space)
	if !p.Space.Known || p.Space.Paused || p.capacityBlock(true) != "" {
		t.Fatalf("available volume blocked the first photo return: %+v", p.Space)
	}
	if _, err := os.Lstat(s.recDir); !os.IsNotExist(err) {
		t.Fatal("preview created the directory")
	}
	p.Space.Pending += 512
	if p.capacityBlock(true) != "local_space" {
		t.Fatal("pending uploads not reserved")
	}
	if err := os.Mkdir(s.recDir, 0700); err != nil {
		t.Fatal(err)
	}
	p.Space = recordingSpace{}
	s.previewRecordingSpace(&p.Space)
	if p.Space.Known || p.capacityBlock(true) != "local_space" {
		t.Fatal("substituted the parent for a volume of unknown capacity")
	}
}

func TestStorageEstimateCapacity(t *testing.T) {
	p := recordingEstimate{Space: recordingSpace{Known: true, Reserve: 100, Pending: 10, Free: maxChunk + 150}, RemoteFree: 12, MediaFree: diskReserve + 10}
	p.LocalPeak, p.MediaPeak, p.RemotePeak = 30, 10, 12
	if reason := p.capacityBlock(true); reason != "" {
		t.Fatalf("exact fit: %s", reason)
	}
	p.RetireLocal = 1000
	p.Space.Free--
	if p.capacityBlock(true) != "local_space" {
		t.Fatal("counted future retirement as available")
	}
	p.Space.Free++
	p.Space.Known = false
	if p.capacityBlock(true) != "local_space" {
		t.Fatal("unknown capacity")
	}
	p.Space.Known = true
	if p.capacityBlock(false) != "media_space" {
		t.Fatal("unknown media capacity")
	}
	p.RemoteFree--
	if p.capacityBlock(true) != "remote_space" {
		t.Fatal("machine budget exhausted")
	}
}
