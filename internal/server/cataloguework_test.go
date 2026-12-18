package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
	"github.com/stronk-dev/akkoord/internal/vaulttest"
)

func catalogueServer(t *testing.T, opts ...func(string) Option) (*server, *httptest.Server, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "app.db")
	conn, err := db.Open(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	all := []Option{WithCatalogue(path)}
	for _, o := range opts {
		all = append(all, o(path))
	}
	h := New(conn, all...).(Handler)
	ts := httptest.NewServer(h)
	t.Cleanup(func() { ts.Close(); h.Close() })
	return h.jobs.s, ts, path
}

// scripted stands in for the worker link with one failure mode at a time.
type scripted struct {
	mode  atomic.Value // "", "timeout", "unavailable", "stale", "revoked"
	calls atomic.Int64
	reply []byte
}

func (f *scripted) HasCatalogue() bool { return f.mode.Load() != "revoked" }
func (f *scripted) Catalogue(ctx context.Context, op string, body []byte) ([]byte, error) {
	f.calls.Add(1)
	switch f.mode.Load() {
	case "timeout":
		<-ctx.Done()
		return nil, ctx.Err()
	case "unavailable", "revoked":
		return nil, recstore.ErrUnavailable
	case "stale":
		return nil, vaultlink.ErrStale
	}
	if op == "charts" {
		return []byte(`[{"source":"Chordonomicon","id":"c1","spotify":"https://open.spotify.com/track/0AkkoordProefband00001","chords":["Am"],"license":"x"},{"source":"ChoCo","id":"x/1","chords":["C"]}]`), nil
	}
	return f.reply, nil
}

func TestCatalogueRemoteRouting(t *testing.T) {
	fake := &scripted{reply: []byte(`[{"artist":"De Proefband","title":"Maan in mei","mbid":"0d3c5f2a-6b1e-4c2d-9a7f-1e2d3c4b5a60",
		"spotify":"https://evil.example/0AkkoordProefband00001","youtube":"https://www.youtube.com/watch?v=abcdefghijk","source":"Elders"}]`)}
	fake.mode.Store("")
	s, ts, _ := catalogueServer(t, func(string) Option { return func(s *server) { s.catRemote = fake } })
	ctx := t.Context()
	ws, _ := s.st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, s.st, ws, "Anna")
	c, _ := s.st.Catalogue(ctx)
	c.MusicBrainz = true
	if err := s.st.SetCatalogue(ctx, store.CLI, c); err != nil {
		t.Fatal(err)
	}
	if err := s.st.MoveCatalogue(ctx, store.CLI, store.CatalogueLocation{Where: "local"}, store.CatalogueLocation{Where: "worker"}, "test"); err != nil {
		t.Fatal(err)
	}
	type answer struct {
		Results   []catalogue.Recording
		Charts    []catalogue.Chart
		Catalogue string
		Warnings  []string
	}
	search := func() answer {
		t.Helper()
		var out answer
		want(t, a.do("POST", "/api/catalogue/search", map[string]string{"artist": "De Proefband", "title": "Maan in mei"}, &out), 200)
		return out
	}
	got := search()
	// Rows are rebuilt by the app: a foreign link is dropped, the source is
	// the app's, and a chord set the configuration does not enable is gone.
	if got.Catalogue != "" || len(got.Results) != 1 || got.Results[0].Spotify != "" || got.Results[0].Source != "MusicBrainz" ||
		got.Results[0].YouTube != "https://www.youtube.com/watch?v=abcdefghijk" || len(got.Charts) != 0 {
		t.Fatalf("%+v", got)
	}
	for _, mode := range []string{"timeout", "unavailable", "stale", "revoked"} {
		s.catRoute.reset()
		fake.mode.Store(mode)
		start := time.Now()
		got = search()
		if got.Catalogue != "unreachable" || len(got.Results) != 0 || len(got.Warnings) != 1 || got.Warnings[0] != "Catalogus is nu niet bereikbaar." {
			t.Fatalf("%s: %+v", mode, got)
		}
		if d := time.Since(start); d > 1500*time.Millisecond {
			t.Fatalf("%s took %v", mode, d)
		}
	}
	// Three failures in a row skip the worker for a minute.
	s.catRoute.reset()
	fake.mode.Store("unavailable")
	for range 3 {
		search()
	}
	before := fake.calls.Load()
	if search().Catalogue != "unreachable" || fake.calls.Load() != before {
		t.Fatal("worker asked during the pause")
	}
	fake.mode.Store("")
	if search().Catalogue != "unreachable" {
		t.Fatal("pause lifted early")
	}
	s.catRoute.reset()
	if search().Catalogue != "" {
		t.Fatal("worker not asked again after the pause")
	}

	// Song lookup with the worker down still reaches the online providers.
	fake.mode.Store("timeout")
	s.catRoute.reset()
	online := &lookupClient{transport: lookupFixture(func(req *http.Request) (int, string, http.Header) {
		switch req.URL.Host {
		case "itunes.apple.com":
			return 200, `{"results":[{"trackName":"Maan in mei","artistName":"De Proefband","trackTimeMillis":95000}]}`, nil
		case "musicbrainz.org":
			return 200, `{"recordings":[]}`, nil
		}
		return 404, "", nil
	})}
	lookup := s.findSong(ctx, online, lookupQuery{Artist: "De Proefband", Title: "Maan in mei"})
	if len(lookup.Results) == 0 || lookup.Results[0].Source == "MusicBrainz" && lookup.Results[0].ISRC != "" {
		t.Fatalf("no online fallback: %+v", lookup)
	}
}

// The whole move with the stand-in worker: local → worker → canary → switch,
// separate removal of the local index, outage, and back to local. Search
// answers at every step.
func TestCatalogueMove(t *testing.T) {
	s, ts, path := catalogueServer(t, WithFakeCatalogueWorker)
	ctx := t.Context()
	ws, _ := s.st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, s.st, ws, "Anna")
	b := joined(t, ts, s.st, ws, "Ben")
	makeAdmin(t, s.st, a)
	const route = "/api/admin/catalogue"
	type report struct {
		Config   catalogue.Config
		Datasets []catalogue.Dataset
		Location struct {
			Where, Pending string
			Offered        bool
			LocalBytes     int64 `json:"local_bytes"`
			Probes         int
			Worker         *catalogue.Status
		}
	}
	status := func() report {
		t.Helper()
		var r report
		want(t, a.do("GET", route, nil, &r), 200)
		return r
	}
	until := func(label string, ok func(report) bool) report {
		t.Helper()
		for end := time.Now().Add(20 * time.Second); time.Now().Before(end); time.Sleep(25 * time.Millisecond) {
			if r := status(); ok(r) {
				return r
			}
		}
		t.Fatalf("%s: %+v", label, status())
		return report{}
	}
	answers := func(label string) {
		t.Helper()
		var out struct {
			Results   []catalogue.Recording
			Catalogue string
		}
		want(t, b.do("POST", "/api/catalogue/search", map[string]string{"artist": "De Proefband", "title": "Maan in mei"}, &out), 200)
		if len(out.Results) != 1 || out.Results[0].ISRC != "NLAKK2600001" || out.Catalogue != "" {
			t.Fatalf("%s: search %+v", label, out)
		}
	}
	for _, p := range []string{"/location", "/check", "/remove-local"} {
		want(t, b.do("POST", route+p, map[string]any{}, nil), 404)
	}
	r := status()
	if r.Location.Where != "local" || !r.Location.Offered {
		t.Fatalf("%+v", r.Location)
	}
	want(t, a.do("POST", route+"/location", map[string]string{"where": "worker"}, nil), 400) // nothing selected
	c := r.Config
	c.MusicBrainz = true
	want(t, a.do("PUT", route, c, nil), 200)
	until("local build", func(r report) bool { return r.Datasets[0].Rows == 2 })
	answers("local")
	want(t, a.do("POST", route+"/remove-local", map[string]bool{"confirm": true}, nil), 409)

	want(t, a.do("POST", route+"/location", map[string]string{"where": "worker"}, nil), 200)
	want(t, a.do("POST", route+"/location", map[string]string{"where": "worker"}, nil), 409)
	answers("while the worker builds")
	r = until("switch after the canary", func(r report) bool { return r.Location.Where == "worker" && r.Location.Pending == "" })
	if r.Location.Probes != 2 || r.Location.Worker == nil || r.Location.Worker.Datasets[0].Rows != 2 || r.Location.LocalBytes == 0 {
		t.Fatalf("%+v", r.Location)
	}
	answers("on the worker")
	var check struct{ Hits, Total int }
	want(t, a.do("POST", route+"/check", map[string]any{}, &check), 200)
	if check.Hits != 2 || check.Total != 2 {
		t.Fatal("canary", check)
	}
	// The local index stays until the second confirmation.
	local := filepath.Join(catalogueDir(path), "musicbrainz.db")
	if _, err := os.Stat(local); err != nil {
		t.Fatal("local index removed without confirmation")
	}
	want(t, a.do("POST", route+"/remove-local", map[string]bool{"confirm": false}, nil), 409)
	var freed struct{ Freed int64 }
	want(t, a.do("POST", route+"/remove-local", map[string]bool{"confirm": true}, &freed), 200)
	if _, err := os.Stat(local); !os.IsNotExist(err) || freed.Freed == 0 {
		t.Fatal("local index kept", err, freed)
	}
	answers("after removing the local index")

	// The worker goes away: search says so, nothing else changes.
	pause := catalogueDir(path) + "-worker.paused"
	if err := os.WriteFile(pause, nil, 0600); err != nil {
		t.Fatal(err)
	}
	var out struct{ Catalogue string }
	want(t, b.do("POST", "/api/catalogue/search", map[string]string{"title": "Maan in mei"}, &out), 200)
	if out.Catalogue != "unreachable" {
		t.Fatal("outage looked like no results", out)
	}
	os.Remove(pause)
	s.catRoute.reset()

	// Back to local: a local rebuild, then the switch, then the worker drops.
	want(t, a.do("POST", route+"/location", map[string]string{"where": "local"}, nil), 200)
	answers("worker keeps serving during the rebuild")
	until("back to local", func(r report) bool { return r.Location.Where == "local" && r.Location.Pending == "" })
	answers("local again")
	worker := filepath.Join(catalogueDir(path)+"-worker", "musicbrainz.db")
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(25 * time.Millisecond) {
		if _, err := os.Stat(worker); os.IsNotExist(err) {
			break
		}
		if time.Now().After(end) {
			t.Fatal("worker index not dropped")
		}
	}
	log, err := s.st.AdminLog(ctx, 50)
	if err != nil {
		t.Fatal(err)
	}
	var steps []string
	for _, e := range log {
		if e.Action == "catalogue" {
			steps = append(steps, e.Target)
		}
	}
	all := strings.Join(steps, ",")
	for _, step := range []string{"move worker", "location worker", "check", "remove local", "move local", "location local"} {
		if !strings.Contains(all, step) {
			t.Fatal("audit misses", step, all)
		}
	}
}

// Revocation switches a worker-served catalogue off: nothing rebuilds by
// itself, search says so, lookup goes online, and only an admin's choice
// brings it back. A local index that still serves keeps serving.
func TestCatalogueRevokedTurnsOff(t *testing.T) {
	s, ts, _ := catalogueServer(t, WithFakeCatalogueWorker)
	ctx := t.Context()
	ws, _ := s.st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	c, _ := s.st.Catalogue(ctx)
	c.MusicBrainz = true
	if err := s.st.SetCatalogue(ctx, store.CLI, c); err != nil {
		t.Fatal(err)
	}
	move := func(from, to store.CatalogueLocation) {
		t.Helper()
		if err := s.st.MoveCatalogue(ctx, store.CLI, from, to, "test"); err != nil {
			t.Fatal(err)
		}
	}
	// A move to the worker that had not switched yet: local keeps serving.
	move(store.CatalogueLocation{Where: "local"}, store.CatalogueLocation{Where: "local", Pending: "worker"})
	s.catalogueRevoked(ctx)
	if l := s.catalogueWhere(ctx); l.Where != "local" || l.Pending != "" {
		t.Fatal("revocation during a move", l)
	}
	for _, from := range []store.CatalogueLocation{{Where: "worker"}, {Where: "worker", Pending: "local"}} {
		move(s.catalogueWhere(ctx), from)
		s.catalogueRevoked(ctx)
		if l := s.catalogueWhere(ctx); l.Where != "off" || l.Pending != "" {
			t.Fatal("revocation kept or rebuilt the catalogue", from, l)
		}
		if cfg, _ := s.localCatalogueConfig(ctx); cfg.MusicBrainz {
			t.Fatal("local build started without a choice")
		}
	}
	var out struct {
		Results   []catalogue.Recording
		Catalogue string
		Warnings  []string
	}
	want(t, a.do("POST", "/api/catalogue/search", map[string]string{"title": "Maan in mei"}, &out), 200)
	if out.Catalogue != "off" || len(out.Results) != 0 || len(out.Warnings) != 1 {
		t.Fatalf("search while off: %+v", out)
	}
	var rep struct {
		Location struct{ Where, Pending string }
	}
	want(t, a.do("GET", "/api/admin/catalogue", nil, &rep), 200)
	if rep.Location.Where != "off" {
		t.Fatal("Beheer does not show the missing location", rep)
	}
	want(t, a.do("POST", "/api/admin/catalogue/location", map[string]string{"where": "local"}, nil), 200)
	if l := s.catalogueWhere(ctx); l.Where != "local" || l.Pending != "" {
		t.Fatal("admin choice", l)
	}
	if cfg, _ := s.localCatalogueConfig(ctx); !cfg.MusicBrainz {
		t.Fatal("local build not allowed after the choice")
	}
	if !errors.Is(s.st.MoveCatalogue(ctx, store.CLI, store.CatalogueLocation{Where: "worker"}, store.CatalogueLocation{Where: "local"}, "x"), store.ErrStale) {
		t.Fatal("stale move accepted")
	}
}

// The same move over the real private link: mutual TLS, the worker's own
// catalogue service and its v2 lanes. Revocation turns it off at once.
func TestCatalogueOverStorageLink(t *testing.T) {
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
	app, workerDir, _ := vaulttest.Certificates(t)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	check(err)
	cfg := vaultlink.Config{ID: "c87c205d0cd752c105b58b7e85330a6c", Listen: l.Addr().String(), PeerIP: "127.0.0.1", CacheMiB: 4, ActiveKey: "one", Enabled: true}
	check(l.Close())
	b, err := json.Marshal(cfg)
	check(err)
	check(os.WriteFile(filepath.Join(app, "config.json"), b, 0600))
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
	releases := fakeReleases()
	s, ts, _ := catalogueServer(t,
		func(string) Option { return WithRecordings(local, 8<<20) },
		func(string) Option { return WithStorageWorker(app) },
		func(string) Option {
			return func(s *server) { s.catalogueHTTP, s.catalogueFree = releases, fakeFree }
		})
	if s.vault.link == nil {
		t.Fatal("link not configured")
	}
	svc, err := catalogue.OpenService(filepath.Join(t.TempDir(), "catalogue"), 50<<30, fakeFree)
	check(err)
	svc.HTTP = releases
	wctx, cancel := context.WithCancel(ctx)
	stopped := make(chan error, 1)
	go svc.Run(wctx)
	go func() {
		stopped <- vaultlink.Run(wctx, workerDir, vaultlink.WorkerConfig{Server: cfg.Listen, ID: cfg.ID}, disk, svc)
	}()
	defer func() { cancel(); check(<-stopped) }()
	ws, _ := s.st.CreateWorkspace(ctx, "Test")
	a := joined(t, ts, s.st, ws, "Anna")
	makeAdmin(t, s.st, a)
	wait := func(label string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(20 * time.Second); !ok(); time.Sleep(25 * time.Millisecond) {
			if time.Now().After(end) {
				t.Fatal(label)
			}
		}
	}
	wait("catalogue offered", s.catalogueOffered)
	c, _ := s.st.Catalogue(ctx)
	c.MusicBrainz = true
	want(t, a.do("PUT", "/api/admin/catalogue", c, nil), 200)
	wait("local build", func() bool { return ready(catalogue.Config{MusicBrainz: true}, s.localStatus(ctx)) })
	want(t, a.do("POST", "/api/admin/catalogue/location", map[string]string{"where": "worker"}, nil), 200)
	wait("switch", func() bool { return s.catalogueWhere(ctx).Where == "worker" })
	search := func() (out struct {
		Results   []catalogue.Recording
		Catalogue string
	}) {
		want(t, a.do("POST", "/api/catalogue/search", map[string]string{"spotify": "0AkkoordProefband00001"}, &out), 200)
		return
	}
	if r := search(); len(r.Results) != 1 || r.Results[0].Title != "Zomeravondlied" || r.Catalogue != "" {
		t.Fatalf("over the link: %+v", r)
	}
	if p50, _ := s.catRoute.percentiles(); p50 > 800 {
		t.Fatal("latency", p50)
	}
	want(t, a.do("POST", "/api/admin/storage/revoke", map[string]string{"session": s.vault.session}, nil), 204)
	if s.catalogueWhere(ctx).Where != "off" || s.catalogueOffered() {
		t.Fatal("revocation kept the remote catalogue")
	}
	if r := search(); len(r.Results) != 0 || r.Catalogue != "off" {
		t.Fatalf("off after revocation: %+v", r)
	}
	// The admin chooses local again; the local index never left.
	want(t, a.do("POST", "/api/admin/catalogue/location", map[string]string{"where": "local"}, nil), 200)
	if r := search(); len(r.Results) != 1 || r.Catalogue != "" {
		t.Fatalf("local after the choice: %+v", r)
	}
}
