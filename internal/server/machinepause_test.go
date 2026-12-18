package server

import (
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// pause pauses or resumes a machine through Beheer.
func (r *machineRig) pause(id string, on bool, code int) {
	r.t.Helper()
	want(r.t, r.ad.do("POST", "/api/admin/machines/"+id+"/pause", map[string]any{"paused": on, "rev": r.machine(id).Rev}, nil), code)
}

// Pauzeren: the machine keeps its duties but claims nothing; this server
// takes its kinds over after the fallback delay; Hervatten gives it work
// again without re-ticking; the pause survives a restart.
func TestMachinePauseJobs(t *testing.T) {
	ctx := t.Context()
	s, ts, w, _ := workerApp(t)
	r := w.r
	ws, _ := s.st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, s.st, ws, "Anna")
	w.status(`,"caps":{"jobs":"` + version.JobsProtocol + `","kinds":["peaks","proxy"],"slots":{"audio":2}}`)
	_, id := partUpload(t, a, partFixture())
	queued := func(kind string) int {
		var n int
		s.st.DB.QueryRow(`SELECT count(*) FROM jobs WHERE recording_id=? AND kind=? AND state='queued'`, id, kind).Scan(&n)
		return n
	}
	waitFor(t, "derivations queued", func() bool { return queued("peaks") == 1 && queued("proxy") == 1 })
	before := r.machine(w.id)

	// A running job keeps going through the pause.
	running, code := w.claim("proxy")
	if code != 200 || running.Kind != "proxy" {
		t.Fatalf("claim before the pause %d %+v", code, running)
	}

	// Stale revision, wrong audience, then the pause itself.
	want(t, r.ad.do("POST", "/api/admin/machines/"+w.id+"/pause", map[string]any{"paused": true, "rev": before.Rev + 5}, nil), 409)
	peer := joined(t, ts, s.st, ws, "Bert")
	want(t, peer.do("POST", "/api/admin/machines/"+w.id+"/pause", map[string]any{"paused": true}, nil), 404)
	r.pause(w.id, true, 200)
	m := r.machine(w.id)
	if m.Paused == 0 || !slices.Equal(m.Duties, before.Duties) || m.Status != "connected" {
		t.Fatalf("paused machine: %+v (before %v)", m, before.Duties)
	}
	var pl struct{ Paused []string }
	want(t, r.ad.do("GET", "/api/admin/job-placement", nil, &pl), 200)
	if !slices.Equal(pl.Paused, []string{w.id}) {
		t.Fatalf("Wat draait waar: paused %v", pl.Paused)
	}

	// No new leases: derivations and Partijen.
	if c, code := w.claim("peaks", "proxy"); code != 204 {
		t.Fatalf("paused machine claimed %d %+v", code, c)
	}
	if code, _ := w.do("POST", "/claim", "", []byte(`{"short":false}`), map[string]string{"X-Model": stemsModel}); code != 204 {
		t.Fatalf("paused machine claimed Partijen: %d", code)
	}
	if queued("peaks") != 1 {
		t.Fatal("the waveform left the queue while paused")
	}
	// The running lease still finishes.
	if code, _ := w.do("POST", "/heartbeat", running.Lease, []byte(`{"progress":0.5}`), nil); code != 204 {
		t.Fatalf("heartbeat of a running job while paused: %d", code)
	}
	webm := append([]byte{0x1a, 0x45, 0xdf, 0xa3}, make([]byte, 64)...)
	if code := w.complete(running.Lease, []output{{"proxy.webm", webm}}, map[string]any{"duration": 2.05}, false); code != 204 {
		t.Fatalf("running job could not finish while paused: %d", code)
	}

	// This server takes over after the usual fallback delay, not before.
	local := store.LocalRunner{Store: s.st, ID: "local", Limit: 1, Kinds: []string{"peaks"}, Remote: s.remoteKinds}
	if j, err := local.Claim(ctx); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("this server took over before the delay: %+v %v", j, err)
	}
	s.st.DB.Exec(`UPDATE jobs SET created_at=created_at-61000 WHERE recording_id=? AND kind='peaks'`, id)
	j, err := local.Claim(ctx)
	if err != nil || j.Kind != "peaks" {
		t.Fatalf("this server after the delay: %+v %v", j, err)
	}
	if err := local.Yield(ctx, j, 0); err != nil {
		t.Fatal(err)
	}

	// The pause is stored: a restarted server on the same database reads it.
	h2 := New(s.st.DB).(Handler)
	if !h2.jobs.s.paused(w.id) {
		t.Fatal("pause lost after a restart")
	}
	h2.Close()

	// Hervatten: one call, duties unchanged, the queue is offered again.
	r.pause(w.id, false, 200)
	if m := r.machine(w.id); m.Paused != 0 || !slices.Equal(m.Duties, before.Duties) {
		t.Fatalf("resumed machine: %+v", m)
	}
	if c, code := w.claim("peaks"); code != 200 || c.Kind != "peaks" {
		t.Fatalf("resumed machine got no work: %d %+v", code, c)
	}
	var logged int
	s.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action IN ('machine paused','machine resumed')`).Scan(&logged)
	if logged != 2 {
		t.Fatalf("audit entries %d", logged)
	}
}

// A paused machine that holds recordings keeps the placement: new copies
// wait on this server and go on after Hervatten; what it holds stays
// readable. Catalogue search on a paused holder uses the online lookup.
func TestMachinePauseRecordings(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	local, app := t.TempDir(), t.TempDir()
	r := machineSetup(t, WithRecordings(local, 8<<20), WithStorageWorker(app))
	s := r.link.s
	dir := t.TempDir()
	root := filepath.Join(dir, "pool")
	lanes := &machine.Lanes{Store: machine.StoreConfig{Root: root, BudgetMiB: 32}}
	_, enrolled := r.startWith(r.code("kelder"), dir, func(c *machine.Config) { c.Store = root; c.Lanes = lanes.Run })
	mid := <-enrolled
	r.until("pool offered", func() bool { return strings.Contains(string(r.machine(mid).Offers), `"recordings"`) })
	r.duty(mid, "class:recordings", true, 200)
	until := func(label string, d time.Duration, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
			if ok() {
				return
			}
		}
		t.Fatalf("%s: %+v\n%s", label, s.vaultReport(), r.logs.String())
	}
	until("inventory", 8*time.Second, func() bool { return s.vaultReport().Ready })
	ws, _ := s.st.CreateWorkspace(ctx, "First")
	owner := joined(t, r.ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, owner)
	want(t, owner.do("PUT", "/api/admin/storage", map[string]any{"band": ws, "policy": "local+s3", "session": s.vault.session}, nil), 200)
	remote := func(id int64) bool { p, err := s.st.Placement(ctx, id); return err == nil && p.Remote }
	_, first := partUpload(t, owner, partFixture())
	until("first copy on the machine", 8*time.Second, func() bool { return remote(first) })
	key := func(id int64) string { p, _ := s.st.Placement(ctx, id); return p.Key }

	r.pause(mid, true, 200)
	if s.classHolder("recordings") != mid {
		t.Fatal("pausing moved the recordings placement")
	}
	path2, second := partUpload(t, owner, partFixture())
	time.Sleep(1500 * time.Millisecond)
	if remote(second) {
		t.Fatal("a new copy went to a paused machine")
	}
	if p, _ := s.st.Placement(ctx, second); !p.Local {
		t.Fatal("the new upload is not kept here")
	}
	if code, _, _ := owner.raw("GET", path2+"/audio", nil, map[string]string{"Range": "bytes=8-11"}); code != 206 {
		t.Fatalf("new upload not playable while paused: %d", code)
	}
	if n, err := s.remote.Stat(ctx, key(first)); err != nil || n == 0 {
		t.Fatalf("existing copy unreadable while paused: %d %v", n, err)
	}

	r.pause(mid, false, 200)
	until("the waiting copy after Hervatten", 20*time.Second, func() bool { return remote(second) })
}

// The job list's Plaats filter: this server's lanes, or one linked
// machine's derivation and Partijen lanes.
func TestAdminJobsPlace(t *testing.T) {
	r := machineSetup(t, WithRecordings(t.TempDir(), 1<<20))
	s := r.link.s
	_, rec := partUpload(t, r.ad, partFixture())
	id, _ := r.fakeMachine("kelder", "peaks")
	other, _ := r.fakeMachine("zolder", "peaks")
	for i, runner := range []string{"local", "storage", id, id + ":parts", other, "worker"} {
		if _, err := s.st.DB.Exec(`INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,state,runner_id,created_at,updated_at)
 SELECT workspace_id,id,'chapter',?,'{}','done',?,?,? FROM recordings WHERE id=?`, itoa(int64(i)), runner, i, i, rec); err != nil {
			t.Fatal(err)
		}
	}
	list := func(q string) []string {
		t.Helper()
		var rows []struct{ Runner string }
		want(t, r.ad.do("GET", "/api/admin/jobs?kind=chapter"+q, nil, &rows), 200)
		out := []string{}
		for _, j := range rows {
			out = append(out, j.Runner)
		}
		slices.Sort(out)
		return out
	}
	if got := list("&place=" + id); !slices.Equal(got, []string{"machine:kelder", "machine:kelder"}) {
		t.Fatalf("kelder: %v", got)
	}
	if got := list("&place=" + other); !slices.Equal(got, []string{"machine:zolder"}) {
		t.Fatalf("zolder: %v", got)
	}
	if got := list("&place=app"); !slices.Equal(got, []string{"local", "storage"}) {
		t.Fatalf("this server: %v", got)
	}
	if got := list(""); len(got) != 6 {
		t.Fatalf("all: %v", got)
	}
}
