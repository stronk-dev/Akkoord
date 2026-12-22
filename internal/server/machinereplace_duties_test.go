package server

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// Vervangen door moves every duty, also the database backups: kelder
// holds recordings and the sealed snapshots; after the move nas holds
// both, each snapshot sits on nas byte for byte as kelder had it (never
// unsealed), one that was damaged on kelder stays behind and is no longer
// listed, the next backup and a restore drill use nas, and kelder has no
// duty left.
func TestMachineReplaceBackups(t *testing.T) {
	x := replaceSetup(t, false)
	ctx := t.Context()
	s := x.s
	data, _ := s.backupPaths()
	if err := os.WriteFile(filepath.Join(data, "provider.key"), []byte("provider-secret-fixture\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	rec := x.recording(wav(32 << 10))
	x.until("kelder offers backups", func() bool { return strings.Contains(string(x.machine(x.kelder).Offers), `"backups"`) })
	x.duty(x.kelder, "class:backups", true, 200)
	x.until("backups pool connected", func() bool { return s.backupState(ctx).Connected })
	var keys []string
	for range 3 {
		var k string
		x.until("a backup", func() bool {
			var err error
			k, err = s.backupNow(ctx)
			return err == nil && !slices.Contains(keys, k)
		})
		keys = append(keys, k)
		time.Sleep(1100 * time.Millisecond) // a new key each second
	}
	kb := filepath.Join(x.keldPool, vaultdisk.BackupsDir)
	sealed := map[string][]byte{}
	for _, k := range keys {
		b, err := os.ReadFile(filepath.Join(kb, k+".object"))
		if err != nil {
			t.Fatal(err)
		}
		sealed[k] = b
	}
	// The oldest snapshot no longer matches on kelder.
	damaged := keys[0]
	bad := bytes.Clone(sealed[damaged])
	bad[len(bad)-50] ^= 0xff
	os.WriteFile(filepath.Join(kb, damaged+".object"), bad, 0o600)

	p := x.preview(200)
	if p.Backups != 3 || p.BackupBytes == 0 || !slices.Contains(p.Duties, "class:backups") || !slices.Contains(p.Duties, "class:recordings") || p.Objects != 1 {
		t.Fatalf("preview: %+v", p)
	}
	x.replace()
	x.wait("the move is done", func() bool { return x.move().State == "done" }, 60*time.Second)
	if s.classHolder("backups") != x.nas || s.classHolder("recordings") != x.nas || len(s.duties()[x.kelder]) != 0 {
		t.Fatalf("duties: %v", s.duties())
	}
	var n int
	s.st.DB.QueryRow(`SELECT count(*) FROM db_backups WHERE machine_id=?`, x.kelder).Scan(&n)
	if n != 0 {
		t.Fatal("snapshots still listed on kelder", n)
	}
	nb := filepath.Join(x.nasPool, vaultdisk.BackupsDir)
	for _, k := range keys[1:] {
		b, err := os.ReadFile(filepath.Join(nb, k+".object"))
		if err != nil || !bytes.Equal(b, sealed[k]) {
			t.Fatalf("snapshot %s on nas differs: %v", k, err)
		}
		for _, secret := range []string{"provider-secret-fixture", "SQLite format 3"} {
			if bytes.Contains(b, []byte(secret)) {
				t.Fatal("a snapshot was unsealed on the way")
			}
		}
	}
	if _, err := os.Stat(filepath.Join(nb, damaged+".object")); err == nil {
		t.Fatal("the damaged snapshot went to nas")
	}
	if _, err := s.st.DBBackup(ctx, damaged); err == nil {
		t.Fatal("the damaged snapshot is still listed")
	}
	pr, _ := s.st.MoveCounts(ctx, x.move().ID)
	if pr.BackupsDone != 2 || pr.Missing != 1 {
		t.Fatalf("progress: %+v", pr)
	}
	// The next backup and a restore drill use nas.
	x.until("nas backups pool", func() bool { return s.backupState(ctx).Connected })
	var next string
	x.until("a backup on nas", func() bool {
		var err error
		next, err = s.backupNow(ctx)
		return err == nil
	})
	if _, err := os.Stat(filepath.Join(nb, next+".object")); err != nil {
		t.Fatal("the next backup is not on nas", err)
	}
	var drill struct{ Drill backupDrill }
	x.until("a restore drill of a moved snapshot", func() bool {
		return x.ad.do("POST", "/api/admin/backups/drill", map[string]any{"key": keys[1]}, &drill) == 200 && drill.Drill.OK
	})
	if got := x.audio(rec); len(got) == 0 {
		t.Fatal("the recording does not read from nas")
	}
	var plan struct{ Blockers []string }
	want(t, x.ad.do("GET", "/api/admin/machines/"+x.kelder+"/retire", nil, &plan), 200)
	if len(plan.Blockers) != 0 {
		t.Fatalf("kelder still blocks: %v", plan.Blockers)
	}
}

// Kopieën opruimen: a stopped move leaves what nas already has there for
// a later move, Beheer shows it, and cleaning up deletes exactly that from
// nas while kelder keeps everything.
func TestMachineReplaceCleanup(t *testing.T) {
	x := replaceSetup(t, true)
	ctx := t.Context()
	keep := x.recording(wav(16 << 10))
	broken := x.recording(wav(8 << 10))
	kp, _ := x.s.st.Placement(ctx, keep)
	bp, _ := x.s.st.Placement(ctx, broken)
	bad := object(t, x.keldPool, bp.Key)
	b, _ := os.ReadFile(bad)
	b[len(b)-1] ^= 0xff
	os.WriteFile(bad, b, 0o600)
	x.replace()
	x.wait("the mismatch stops the switch", func() bool { return x.move().State == "failed" }, 30*time.Second)
	if object(t, x.nasPool, kp.Key) == "" {
		t.Fatal("the whole recording is not on nas")
	}
	want(t, x.ad.do("DELETE", "/api/admin/machines/"+x.kelder+"/replace", nil, nil), 204)
	var o struct {
		Replace *replaceView `json:"replace"`
	}
	want(t, x.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
	if o.Replace == nil || o.Replace.Left == nil || o.Replace.Left.Objects != 1 || o.Replace.Left.Bytes == 0 {
		t.Fatalf("left on nas: %+v", o.Replace)
	}
	// Only on the machine the copies are on, and only admins.
	want(t, x.ad.do("POST", "/api/admin/machines/"+x.kelder+"/replace/cleanup", nil, nil), 404)
	want(t, x.a.do("POST", "/api/admin/machines/"+x.nas+"/replace/cleanup", nil, nil), 204)
	x.wait("cleaned up", func() bool { m := x.move(); return m.State == "stopped" && m.Reason == "cleaned" }, 30*time.Second)
	if object(t, x.nasPool, kp.Key) != "" {
		t.Fatal("the copy stayed on nas")
	}
	if object(t, x.keldPool, kp.Key) == "" || x.s.classHolder("recordings") != x.kelder {
		t.Fatal("kelder lost something")
	}
	o.Replace = nil
	want(t, x.ad.do("GET", "/api/admin/machines/overview", nil, &o), 200)
	if o.Replace != nil {
		t.Fatalf("still shown after cleaning up: %+v", o.Replace)
	}
	if len(x.audio(keep)) == 0 {
		t.Fatal("the recording does not read from kelder")
	}
	var n int
	x.s.st.DB.QueryRow(`SELECT count(*) FROM admin_log WHERE action='machine replace cleanup'`).Scan(&n)
	if n != 1 {
		t.Fatal("no audit line for the cleanup", n)
	}
}

// Processing kinds follow the move: the ones the new machine offers go
// with it, the others go back to this server (Partijen wait), and a
// machine with only processing duties needs no copy at all.
func TestMachineReplaceKinds(t *testing.T) {
	r := machineSetup(t)
	s := r.link.s
	one, _ := r.fakeMachine("gpu1", "peaks", "parts")
	two, _ := r.fakeMachine("gpu2", "peaks")
	r.duty(one, "job:peaks", true, 200)
	r.duty(one, "job:parts", true, 200)
	var p replaceEstimate
	want(t, r.ad.do("PUT", "/api/admin/machines/"+one+"/replace", map[string]any{"to": two, "preview": true}, &p), 200)
	if p.Blocked != "" || !slices.Equal(p.Take, []string{"job:peaks"}) || !slices.Equal(p.Back, []string{"job:parts"}) || p.Objects != 0 {
		t.Fatalf("preview: %+v", p)
	}
	// While the move is open the duties of both wait.
	want(t, r.ad.do("PUT", "/api/admin/machines/"+one+"/replace", map[string]any{"to": two, "plan": p.Plan}, nil), 200)
	r.until("moved", func() bool { m, _ := s.st.LatestMove(t.Context()); return m.State == "done" })
	d := s.duties()
	if len(d[one]) != 0 || !slices.Equal(d[two], []string{"job:peaks"}) {
		t.Fatalf("duties: %v", d)
	}
	// Nothing left to move: the preview says so.
	want(t, r.ad.do("PUT", "/api/admin/machines/"+one+"/replace", map[string]any{"to": two, "preview": true}, &p), 200)
	if p.Blocked != "nothing" {
		t.Fatalf("second preview: %+v", p)
	}
}

// The catalogue moves by being built on the new machine from the fixed
// hosts while the old one keeps answering; once the canary queries hit on
// nas, nas serves the searches and kelder drops its datasets.
func TestMachineReplaceCatalogue(t *testing.T) {
	ctx := t.Context()
	t.Setenv("AKKOORD_S3_ENDPOINT", "")
	releases := fakeReleases()
	dbPath := filepath.Join(t.TempDir(), "app.db")
	r := machineSetup(t, WithCatalogue(dbPath), func(s *server) { s.catalogueHTTP, s.catalogueFree = releases, fakeFree })
	s, ts := r.link.s, r.ts
	start := func(name string) (string, string) {
		dir := t.TempDir()
		cat := filepath.Join(dir, "catalogue")
		lanes := &machine.Lanes{Catalogue: cat, CatalogueHTTP: releases, CatalogueFree: fakeFree}
		_, enrolled := r.startWith(r.code(name), dir, func(c *machine.Config) { c.Store, c.Catalogue, c.Lanes = "", cat, lanes.Run })
		id := <-enrolled
		r.until(name+" offers a catalogue folder", func() bool { return strings.Contains(string(r.machine(id).Offers), `"catalogue"`) })
		return id, cat
	}
	kelder, _ := start("kelder")
	ws, _ := s.st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	c, _ := s.st.Catalogue(ctx)
	c.MusicBrainz = true
	want(t, a.do("PUT", "/api/admin/catalogue", c, nil), 200)
	r.until("local build", func() bool { return ready(catalogue.Config{MusicBrainz: true}, s.localStatus(ctx)) })
	url := "/api/admin/machines/" + kelder + "/duties"
	in := map[string]any{"subject": "class:catalogue", "on": true, "rev": r.machine(kelder).Rev, "where": "worker", "preview": true}
	var review struct{ Plan string }
	want(t, r.ad.do("PUT", url, in, &review), 200)
	in["preview"], in["plan"] = false, review.Plan
	want(t, r.ad.do("PUT", url, in, nil), 200)
	r.until("served on kelder", func() bool { return s.catalogueWhere(ctx).Where == "worker" })

	nas, nasCat := start("nas")
	var p replaceEstimate
	want(t, r.ad.do("PUT", "/api/admin/machines/"+kelder+"/replace", map[string]any{"to": nas, "preview": true}, &p), 200)
	if p.Blocked != "" || p.Catalogue == nil || !p.Catalogue.Rebuild || !slices.Equal(p.Catalogue.Datasets, []string{"musicbrainz"}) {
		t.Fatalf("preview: %+v %+v", p, p.Catalogue)
	}
	want(t, r.ad.do("PUT", "/api/admin/machines/"+kelder+"/replace", map[string]any{"to": nas, "plan": p.Plan}, nil), 200)
	for end := time.Now().Add(60 * time.Second); s.classHolder("catalogue") != nas; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("the catalogue did not move\n%s", r.logs.String())
		}
	}
	if _, err := os.Stat(filepath.Join(nasCat, "remote.json")); err != nil {
		t.Fatal("not built on nas", err)
	}
	r.until("the move is done", func() bool { m, _ := s.st.LatestMove(ctx); return m.State == "done" })
	if l := s.catalogueWhere(ctx); l.Where != "worker" || l.Pending != "" {
		t.Fatalf("location: %+v", l)
	}
	var out struct {
		Results   []catalogue.Recording
		Catalogue string
	}
	r.until("searches answer from nas", func() bool {
		want(t, a.do("POST", "/api/catalogue/search", map[string]string{"spotify": "0AkkoordProefband00001"}, &out), 200)
		return len(out.Results) == 1 && out.Catalogue == ""
	})
	if len(s.duties()[kelder]) != 0 {
		t.Fatalf("kelder kept %v", s.duties()[kelder])
	}
}
