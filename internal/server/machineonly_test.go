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
	want(t, a.do("PUT", "/api/admin/storage", map[string]any{"band": 0, "policy": "s3", "session": s.vault.session}, nil), 200)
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
