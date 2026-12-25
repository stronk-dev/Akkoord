package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
)

// replaceRig: an app whose recordings live on kelder (Kopie hier, or
// Alleen hier with remote-only on), and nas, a second machine with a store.
type replaceRig struct {
	*machineRig
	s          *server
	a          *client
	kelder     string
	nas        string
	keldPool   string
	nasDir     string
	nasPool    string
	stopNas    func()
	t          *testing.T
	recordings string
}

func replaceSetup(t *testing.T, only bool) *replaceRig {
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	local, mdir := t.TempDir(), filepath.Join(t.TempDir(), "media")
	r := machineSetup(t, WithRecordings(local, 32<<20), WithMedia(mdir, 0, 0, ""), WithStorageWorker(t.TempDir()))
	s := r.link.s
	start := func(name string) (string, string, string, func()) {
		dir := t.TempDir()
		root := filepath.Join(dir, "pool")
		lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 64}}
		stop, enrolled := r.startWith(r.code(name), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
		id := <-enrolled
		r.until(name+" offers its pool", func() bool { return strings.Contains(string(r.machine(id).Offers), `"recordings"`) })
		return id, dir, root, stop
	}
	kid, _, kroot, _ := start("kelder")
	ws, _ := s.st.CreateWorkspace(t.Context(), "Band")
	a := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	_, req := recordingPlan(t, a, kid, "copy", r.machine(kid).Rev, 0, s.vault.session)
	want(t, a.do("PUT", "/api/admin/machines/"+kid+"/recordings", req, nil), 200)
	// Generous: the inventory check competes with other test packages.
	for end := time.Now().Add(40 * time.Second); !s.vaultReport().Ready; time.Sleep(25 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("kelder not ready\n%s", r.logs.String())
		}
	}
	if only {
		want(t, a.do("PUT", "/api/admin/storage/remote-only", map[string]any{"on": true, "session": s.vault.session}, nil), 204)
		_, req := recordingPlan(t, a, kid, "only", r.machine(kid).Rev, 0, s.vault.session)
		req["backup"] = true
		want(t, a.do("PUT", "/api/admin/machines/"+kid+"/recordings", req, nil), 200)
	}
	nid, ndir, nroot, stopNas := start("nas")
	return &replaceRig{machineRig: r, s: s, a: a, kelder: kid, nas: nid, keldPool: kroot, nasDir: ndir, nasPool: nroot, stopNas: stopNas, t: t, recordings: local}
}

// wav is a valid PCM file of about n bytes.
func wav(n int) []byte {
	b := partFixture()
	out := make([]byte, 44+n)
	copy(out, b[:44])
	le := binary.LittleEndian
	le.PutUint32(out[4:], uint32(len(out)-8))
	le.PutUint32(out[40:], uint32(n))
	for k := 44; k+1 < len(out); k += 2 {
		le.PutUint16(out[k:], uint16(k*7))
	}
	return out
}

func (x *replaceRig) recording(data []byte) int64 {
	x.t.Helper()
	var rec recDoc
	want(x.t, x.a.do("POST", "/api/recordings", map[string]any{"name": "Repetitie", "day": "2026-12-11", "size": len(data)}, &rec), 201)
	for off := 0; off < len(data); off += 1 << 20 {
		chunk(x.a, rec.ID, off, data[off:min(off+1<<20, len(data))])
	}
	want(x.t, x.a.do("POST", "/api/recordings/"+itoa(rec.ID)+"/complete", nil, &rec), 200)
	x.until("recording copied to kelder", func() bool {
		p, err := x.s.st.Placement(x.t.Context(), rec.ID)
		return err == nil && p.Remote
	})
	return rec.ID
}

func (x *replaceRig) audio(id int64) []byte {
	x.t.Helper()
	code, body, _ := x.a.raw("GET", "/api/recordings/"+itoa(id)+"/audio?v=o", nil, nil)
	if code != 200 {
		x.t.Fatalf("audio %d: %d", id, code)
	}
	return body
}

// object finds a committed object of this app in a machine's store.
func object(t *testing.T, pool, key string) string {
	t.Helper()
	var found string
	filepath.WalkDir(pool, func(p string, d fs.DirEntry, err error) error {
		if err == nil && d.Name() == key+".object" {
			found = p
		}
		return nil
	})
	return found
}

func (x *replaceRig) preview(status int) replaceEstimate {
	x.t.Helper()
	var p replaceEstimate
	want(x.t, x.ad.do("PUT", "/api/admin/machines/"+x.kelder+"/replace", map[string]any{"to": x.nas, "rev": x.machine(x.kelder).Rev, "preview": true}, &p), status)
	return p
}

func (x *replaceRig) replace() {
	x.t.Helper()
	p := x.preview(200)
	if p.Blocked != "" || p.Plan == "" {
		x.t.Fatalf("blocked: %+v", p)
	}
	want(x.t, x.ad.do("PUT", "/api/admin/machines/"+x.kelder+"/replace", map[string]any{"to": x.nas, "rev": x.machine(x.kelder).Rev, "plan": p.Plan}, nil), 200)
}

func (x *replaceRig) move() store.Move {
	m, _ := x.s.st.LatestMove(x.t.Context())
	return m
}

func (x *replaceRig) wait(what string, ok func() bool, d time.Duration) {
	x.t.Helper()
	for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(25 * time.Millisecond) {
		if ok() {
			return
		}
	}
	m := x.move()
	p, _ := x.s.st.MoveCounts(x.t.Context(), m.ID)
	x.t.Fatalf("timed out: %s (move %+v %+v)\n%s", what, m, p, x.logs.String())
}

// Vervangen door: everything kelder holds (originals only there, so this
// server has no copy) goes to nas, copied and checked. A file that does not
// match on kelder stops the switch and changes nothing for the band;
// Stoppen keeps kelder as it was. Started again with the file whole, what
// nas already has is checked and not sent again; then nas holds recordings,
// every original reads the same, the overview says so, and kelder can be
// retired without bringing anything back.
func TestMachineReplace(t *testing.T) {
	x := replaceSetup(t, true)
	ctx := t.Context()
	rec := x.recording(wav(64 << 10))
	gone := x.recording(wav(16 << 10))
	photo := upload(t, x.a, "n2026-12-12_avond_0", "zaal", photoJPEG(t, 64, 48, 1), nil)
	x.until("only on kelder", func() bool {
		p, _ := x.s.st.Placement(ctx, rec)
		m, _ := x.s.st.MediaPlacement(ctx, photo.ID)
		return p.Remote && !p.Local && m.Remote && !m.Local
	})
	audio := x.audio(rec)
	code, photoBytes, _ := x.a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil)
	if code != 200 {
		t.Fatal("photo read", code)
	}

	// The preview: what goes, nas's room, and nothing held here.
	p := x.preview(200)
	if p.Objects != 3 || p.Audio != 2 || p.Media != 1 || p.Stored < p.Bytes || p.Free < p.Stored || p.ToName != "nas" || p.FromName != "kelder" {
		t.Fatalf("preview: %+v", p)
	}
	if x.s.moveTarget() != "" || len(x.s.duties()[x.nas]) != 0 {
		t.Fatal("a preview changed something")
	}
	// A member cannot, and a stale plan is refused.
	ws, _ := x.s.st.CreateWorkspace(ctx, "Buren")
	peer := joined(t, x.ts, x.s.st, ws, "Bert")
	want(t, peer.do("PUT", "/api/admin/machines/"+x.kelder+"/replace", map[string]any{"to": x.nas, "preview": true}, nil), 404)
	want(t, x.ad.do("PUT", "/api/admin/machines/"+x.kelder+"/replace", map[string]any{"to": x.nas, "plan": "nope"}, nil), 409)
	var same replaceEstimate
	want(t, x.ad.do("PUT", "/api/admin/machines/"+x.kelder+"/replace", map[string]any{"to": x.kelder, "preview": true}, &same), 200)
	if same.Blocked != "same" {
		t.Fatalf("to itself: %+v", same)
	}

	// The photo's object no longer matches on kelder.
	mp, _ := x.s.st.MediaPlacement(ctx, photo.ID)
	rp, _ := x.s.st.Placement(ctx, rec)
	bad := object(t, x.keldPool, mp.Key)
	whole, err := os.ReadFile(bad)
	if err != nil {
		t.Fatal(err)
	}
	flipped := bytes.Clone(whole)
	flipped[len(flipped)-1] ^= 0xff
	os.WriteFile(bad, flipped, 0o600)

	x.replace()
	if x.s.moveTarget() != x.nas {
		t.Fatal("no open move")
	}
	// Choices wait while a move is open.
	var refused map[string]any
	want(t, x.ad.do("PUT", "/api/admin/machines/"+x.kelder+"/recordings", map[string]any{"mode": "none", "session": x.s.vault.session, "rev": x.machine(x.kelder).Rev}, &refused), 409)
	if refused["reason"] != "replacing" {
		t.Fatalf("Niet hier during a move: %v", refused)
	}
	x.wait("the mismatch stops the switch", func() bool { return x.move().State == "failed" }, 20*time.Second)
	counts, _ := x.s.st.MoveCounts(ctx, x.move().ID)
	if counts.Failed != 1 || counts.Done != 2 || x.s.classHolder("recordings") != x.kelder {
		t.Fatalf("after the mismatch: %+v holder %s", counts, x.s.classHolder("recordings"))
	}
	if !bytes.Equal(x.audio(rec), audio) {
		t.Fatal("the recording no longer reads from kelder")
	}
	if object(t, x.nasPool, mp.Key) != "" {
		t.Fatal("nas published the bad photo object")
	}
	copied := object(t, x.nasPool, rp.Key)
	first, err := os.Stat(copied)
	if err != nil {
		t.Fatal("the recording is not on nas", err)
	}
	var o struct {
		Replace *replaceView `json:"replace"`
	}
	want(t, x.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
	if o.Replace == nil || o.Replace.State != "failed" || o.Replace.Failed != 1 || o.Replace.ToName != "nas" {
		t.Fatalf("overview: %+v", o.Replace)
	}
	// A recording deleted meanwhile goes from kelder now, while its copy
	// already sits on nas.
	gp, _ := x.s.st.Placement(ctx, gone)
	if object(t, x.nasPool, gp.Key) == "" {
		t.Fatal("the second recording is not on nas yet")
	}
	want(t, x.a.do("DELETE", "/api/recordings/"+itoa(gone), nil, nil), 204)
	x.s.cleanRetired(ctx)
	if object(t, x.keldPool, gp.Key) != "" {
		t.Fatal("the deletion waited on kelder")
	}
	// Stoppen: kelder keeps everything; deletions and choices go on.
	want(t, x.ad.do("DELETE", "/api/admin/machines/"+x.kelder+"/replace", nil, nil), 204)
	if x.s.moveTarget() != "" || x.move().State != "stopped" || x.s.classHolder("recordings") != x.kelder {
		t.Fatalf("after Stoppen: %+v", x.move())
	}
	// What nas already has stays there for a later move; Beheer says so
	// with Kopieën opruimen.
	o.Replace = nil
	want(t, x.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
	if o.Replace == nil || o.Replace.State != "stopped" || o.Replace.Left == nil || o.Replace.Left.Objects != 2 {
		t.Fatalf("a stopped move with copies left: %+v", o.Replace)
	}

	// Whole again: the recording is checked on nas, not sent again.
	os.WriteFile(bad, whole, 0o600)
	x.replace()
	// The holder switches before the move row is closed: wait for both.
	x.wait("nas holds recordings", func() bool {
		return x.s.classHolder("recordings") == x.nas && x.move().State == "done" && x.s.moveTarget() == ""
	}, 30*time.Second)
	if m := x.move(); m.State != "done" || x.s.moveTarget() != "" {
		t.Fatalf("move: %+v", m)
	}
	again, _ := os.Stat(copied)
	if !os.SameFile(first, again) || !again.ModTime().Equal(first.ModTime()) {
		t.Fatal("the recording was sent again")
	}
	if !bytes.Equal(x.audio(rec), audio) {
		t.Fatal("the recording reads differently from nas")
	}
	code, body, _ := x.a.raw("GET", "/api/media/"+itoa(photo.ID)+"/file?v=o", nil, nil)
	if code != 200 || !bytes.Equal(body, photoBytes) {
		t.Fatalf("photo from nas: %d", code)
	}
	x.wait("nas ready", func() bool { return x.s.vaultReport().Ready && x.s.vaultReport().Machine == x.nas }, 40*time.Second)
	if ds := x.s.duties()[x.kelder]; len(ds) != 0 {
		t.Fatalf("kelder kept %v", ds)
	}
	// What was deleted meanwhile goes from nas too, once nas is ready.
	x.s.replaceSweep(ctx)
	if object(t, x.nasPool, gp.Key) != "" {
		t.Fatal("the deleted recording stayed on nas")
	}
	if object(t, x.nasPool, rp.Key) == "" {
		t.Fatal("the sweep removed a live object")
	}
	want(t, x.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
	if o.Replace == nil || o.Replace.State != "done" || o.Replace.Done != 2 {
		t.Fatalf("overview after: %+v", o.Replace)
	}
	var plan struct{ Blockers []string }
	want(t, x.ad.do("GET", "/api/admin/machines/"+x.kelder+"/retire", nil, &plan), 200)
	if len(plan.Blockers) != 0 {
		t.Fatalf("kelder still blocks: %v", plan.Blockers)
	}
	want(t, x.ad.do("POST", "/api/admin/machines/"+x.kelder+"/retire", map[string]any{"rev": x.machine(x.kelder).Rev}, nil), 204)
	if !bytes.Equal(x.audio(rec), audio) {
		t.Fatal("the recording does not read after kelder retired")
	}
	var n int
	x.s.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action IN ('machine replace','machine replace done','machine replace stopped')`).Scan(&n)
	if n != 4 {
		t.Fatalf("audit lines: %d", n)
	}
}

// An interrupted copy resumes: nas goes away halfway through a large
// object, the move waits (the band keeps playing from kelder), and when
// nas is back the copy goes on and ends checked.
func TestMachineReplaceResume(t *testing.T) {
	x := replaceSetup(t, true)
	ctx := t.Context()
	data := wav(12 << 20)
	rec := x.recording(data)
	x.until("only on kelder", func() bool { p, _ := x.s.st.Placement(ctx, rec); return p.Remote && !p.Local })
	want := sha256.Sum256(data)
	x.replace()
	// Wait until nas has part of the object, then take nas away.
	x.wait("a partial object on nas", func() bool {
		var part bool
		filepath.WalkDir(x.nasPool, func(p string, d fs.DirEntry, err error) error {
			if err == nil && strings.HasSuffix(d.Name(), ".part") {
				if fi, e := d.Info(); e == nil && fi.Size() > 4<<20 {
					part = true
				}
			}
			return nil
		})
		return part
	}, 30*time.Second)
	x.stopNas()
	time.Sleep(300 * time.Millisecond)
	if m := x.move(); m.State != "copying" || x.s.classHolder("recordings") != x.kelder {
		t.Fatalf("after the interruption: %+v", m)
	}
	if got := sha256.Sum256(x.audio(rec)); got != want {
		t.Fatal("the band cannot play while nas is away")
	}
	// nas comes back with its state and store.
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: x.nasPool, BudgetMiB: 64}}
	x.startWith("", x.nasDir, func(c *machine.Config) { c.Store = x.nasPool; c.Lanes = lanes.Run })
	x.wait("nas holds recordings", func() bool { return x.s.classHolder("recordings") == x.nas }, 60*time.Second)
	if got := sha256.Sum256(x.audio(rec)); got != want {
		t.Fatal("the recording reads differently after the resumed copy")
	}
	// The holder switches before the move closes; the log line comes with the close.
	x.wait("the switch is logged", func() bool { return strings.Contains(x.logs.String(), "machine replace done") }, 30*time.Second)
}

// When kelder's copy does not match but this server still has the
// original (Kopie hier), the original is written to nas under the same key
// and checked there; the switch goes on.
func TestMachineReplaceFromHere(t *testing.T) {
	x := replaceSetup(t, false)
	ctx := t.Context()
	data := wav(32 << 10)
	rec := x.recording(data)
	p, _ := x.s.st.Placement(ctx, rec)
	if !p.Local || !p.Remote {
		t.Fatalf("Kopie hier: %+v", p)
	}
	bad := object(t, x.keldPool, p.Key)
	b, _ := os.ReadFile(bad)
	b[len(b)-1] ^= 0xff
	os.WriteFile(bad, b, 0o600)
	x.replace()
	x.wait("nas holds recordings", func() bool { return x.s.classHolder("recordings") == x.nas }, 30*time.Second)
	if object(t, x.nasPool, p.Key) == "" {
		t.Fatal("the original is not on nas")
	}
	// The copy on nas is checked against the original's checksum.
	sum, err := checksum(ctx, x.s.remote, p.Key, int64(len(data)))
	if err != nil || sum != p.Digest {
		t.Fatalf("nas copy: %v", err)
	}
	// New copies go to nas now.
	rec2 := x.recording(wav(8 << 10))
	p2, _ := x.s.st.Placement(ctx, rec2)
	if object(t, x.nasPool, p2.Key) == "" {
		t.Fatal("a new copy did not go to nas")
	}
}
