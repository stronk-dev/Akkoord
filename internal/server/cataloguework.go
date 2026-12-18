package server

// The catalogue on the storage worker (DESIGN §9, "Catalogue on the
// worker"). The app sends a search with the typed artist, title or Spotify
// id and gets at most a few typed rows back. The index never comes back.
// Unreachable is never "no results": search says so and lookup goes online.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// remoteCatalogue is the worker's catalogue as the app sees it: the private
// storage link, or the in-process stand-in of a test instance.
type remoteCatalogue interface {
	HasCatalogue() bool
	Catalogue(ctx context.Context, op string, body []byte) ([]byte, error)
}

const (
	remoteTimeout = 800 * time.Millisecond
	remoteFails   = 3
	remotePause   = time.Minute
)

// catalogueRoute keeps the failure window and recent latencies. After three
// failures in a row the worker is skipped for a minute: no queue, no storm.
type catalogueRoute struct {
	mu    sync.Mutex
	fails int
	skip  time.Time
	lat   []time.Duration
}

func (r *catalogueRoute) reset() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.fails, r.skip, r.lat = 0, time.Time{}, nil
}
func (r *catalogueRoute) open() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return time.Now().After(r.skip)
}
func (r *catalogueRoute) done(d time.Duration, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err != nil {
		r.fails++
		if r.fails >= remoteFails {
			r.skip, r.fails = time.Now().Add(remotePause), 0
		}
		return
	}
	r.fails = 0
	r.lat = append(r.lat, d)
	if len(r.lat) > 100 {
		r.lat = r.lat[len(r.lat)-100:]
	}
}
func (r *catalogueRoute) percentiles() (p50, p95 int64) {
	r.mu.Lock()
	l := slices.Clone(r.lat)
	r.mu.Unlock()
	if len(l) == 0 {
		return 0, 0
	}
	sort.Slice(l, func(i, j int) bool { return l[i] < l[j] })
	return l[(len(l)-1)/2].Milliseconds(), l[(len(l)*95+99)/100-1].Milliseconds()
}

// The worker's catalogue, if any: a revoked or absent link offers none.
func (s *server) catalogueRemote() remoteCatalogue {
	if s.catRemote != nil {
		return s.catRemote
	}
	if h := s.catalogueHub(); h != nil {
		return h
	}
	return nil
}
// cataloguePaused: the machine holding the catalogue is paused. Searches
// use the online lookup and it gets no configuration or builds meanwhile.
func (s *server) cataloguePaused() bool {
	return s.catRemote == nil && s.paused(s.classHolder("catalogue"))
}

func (s *server) catalogueOffered() bool {
	r := s.catalogueRemote()
	return r != nil && r.HasCatalogue()
}

// The serving side, falling back to local when the setting is unreadable.
func (s *server) catalogueWhere(ctx context.Context) store.CatalogueLocation {
	l, err := s.st.CatalogueLocation(ctx)
	if err != nil {
		return store.CatalogueLocation{Where: "local"}
	}
	return l
}

// localCatalogueConfig is the configuration the local builder follows. With
// the index on the worker, nothing is built here unless a move back runs.
func (s *server) localCatalogueConfig(ctx context.Context) (catalogue.Config, error) {
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		return c, err
	}
	if l := s.catalogueWhere(ctx); l.Where != "local" && l.Pending != "local" {
		c.MusicBrainz, c.Chordonomicon, c.ChoCo = false, false, false
	}
	return c, nil
}

func remoteCall[T any](ctx context.Context, r remoteCatalogue, op string, in any) (T, error) {
	var out T
	body, err := json.Marshal(in)
	if err != nil {
		return out, err
	}
	b, err := r.Catalogue(ctx, op, body)
	if err != nil {
		return out, err
	}
	if json.Unmarshal(b, &out) != nil {
		return out, vaultlink.ErrIntegrity
	}
	return out, nil
}

// askWorker runs one search on the worker within the 800 ms budget.
func (s *server) askWorker(ctx context.Context, c catalogue.Config, q catalogue.Query, charts bool) ([]catalogue.Recording, []catalogue.Chart, error) {
	r := s.catalogueRemote()
	if r == nil || s.cataloguePaused() || !s.catRoute.open() {
		return nil, nil, errUnreachable
	}
	if !r.HasCatalogue() {
		s.catRoute.done(0, errUnreachable)
		return nil, nil, errUnreachable
	}
	ctx, cancel := context.WithTimeout(ctx, remoteTimeout)
	defer cancel()
	start := time.Now()
	q.Rev = c.Rev
	var recs []catalogue.Recording
	var chs []catalogue.Chart
	var e1, e2 error
	var wg sync.WaitGroup
	wg.Add(1)
	go func() { defer wg.Done(); recs, e1 = remoteCall[[]catalogue.Recording](ctx, r, "records", q) }()
	if charts {
		chs, e2 = remoteCall[[]catalogue.Chart](ctx, r, "charts", q)
	}
	wg.Wait()
	err := errors.Join(e1, e2)
	s.catRoute.done(time.Since(start), err)
	if err != nil {
		if errors.Is(err, vaultlink.ErrStale) {
			s.wakeCatalogueSync()
		}
		return nil, nil, errUnreachable
	}
	return catalogue.CleanRecords(c, recs), catalogue.CleanCharts(c, chs), nil
}

// chartSearch finds charts for one song on whichever side serves.
func (s *server) chartSearch(ctx context.Context, c catalogue.Config, q catalogue.Query) ([]catalogue.Chart, catalogue.Tried, error) {
	if !c.Enabled("chordonomicon") && !c.ChoCo {
		return nil, catalogue.Tried{}, nil
	}
	switch s.catalogueWhere(ctx).Where {
	case "worker":
		r := s.catalogueRemote()
		if r == nil || !s.catRoute.open() || !r.HasCatalogue() {
			return nil, catalogue.Tried{}, errUnreachable
		}
		ctx, cancel := context.WithTimeout(ctx, remoteTimeout)
		defer cancel()
		start := time.Now()
		q.Rev = c.Rev
		out, err := remoteCall[catalogue.ChartReply](ctx, r, "chart-search", q)
		s.catRoute.done(time.Since(start), err)
		if err != nil {
			if errors.Is(err, vaultlink.ErrStale) {
				s.wakeCatalogueSync()
			}
			return nil, catalogue.Tried{}, errUnreachable
		}
		return catalogue.CleanCharts(c, out.Charts), out.Tried, nil
	case "off":
		return nil, catalogue.Tried{}, errOff
	}
	out, tried := catalogue.SearchCharts(ctx, s.catalogueDir, c, catalogue.ChartQuery{Artist: q.Artist, Title: q.Title, Spotify: q.Spotify, Candidates: q.Candidates})
	return out, tried, nil
}

var errUnreachable = errors.New("catalogue unreachable")

// errOff: the worker was revoked and no admin has chosen a location yet.
var errOff = errors.New("catalogue has no location")

// catalogueSearch answers from whichever side serves. charts=false asks
// only for recordings (song lookup).
func (s *server) catalogueSearch(ctx context.Context, c catalogue.Config, q catalogue.Query, charts bool) ([]catalogue.Recording, []catalogue.Chart, error) {
	switch s.catalogueWhere(ctx).Where {
	case "worker":
		return s.askWorker(ctx, c, q, charts)
	case "off":
		return nil, nil, errOff
	}
	recs := catalogue.Records(ctx, s.catalogueDir, c, q.Artist, q.Title, q.Spotify)
	var chs []catalogue.Chart
	if charts {
		chs = catalogue.Charts(ctx, s.catalogueDir, c, q.Artist, q.Title, q.Spotify)
	}
	return recs, chs, nil
}

func (s *server) wakeCatalogueSync() {
	if s.catalogueSync == nil {
		return
	}
	select {
	case s.catalogueSync <- struct{}{}:
	default:
	}
}

// startCatalogueSync keeps the worker configured at the app's revision and
// completes a pending move once the target answers the canary queries.
func (s *server) startCatalogueSync() {
	s.catalogueSync = make(chan struct{}, 1)
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		ctx := s.jobs.ctx
		t := time.NewTicker(s.catalogueTick)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-s.catalogueSync:
			case <-t.C:
			}
			if err := s.catalogueStep(ctx); err != nil && ctx.Err() == nil && !errors.Is(err, errUnreachable) {
				slog.Warn("catalogue move step failed", "err", err)
			}
		}
	}()
}

var system = store.Actor{Name: "Server"}

func (s *server) workerStatus(ctx context.Context) (catalogue.Status, error) {
	r := s.catalogueRemote()
	if r == nil || !r.HasCatalogue() {
		return catalogue.Status{}, errUnreachable
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	return remoteCall[catalogue.Status](ctx, r, "status", struct{}{})
}

// configureWorker sends the app's configuration and pinned releases when
// the worker reports another revision or selection.
func (s *server) configureWorker(ctx context.Context, c catalogue.Config, ws catalogue.Status) (catalogue.Status, error) {
	if ws.Configured && ws.Config == c {
		return ws, nil
	}
	r := s.catalogueRemote()
	if r == nil {
		return ws, errUnreachable
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if _, err := remoteCall[map[string]int64](cctx, r, "configure", catalogue.Configure{Config: c, Manifest: catalogue.Manifest()}); err != nil {
		return ws, err
	}
	if _, err := remoteCall[struct{}](cctx, r, "refresh", map[string]bool{"force": false}); err != nil {
		return ws, err
	}
	return s.workerStatus(ctx)
}

// ready: every enabled dataset is installed and no build runs.
func ready(c catalogue.Config, ds []catalogue.Dataset) bool {
	some := false
	for _, d := range ds {
		if !c.Enabled(d.ID) {
			continue
		}
		some = true
		if d.Rows < 1 || d.Running || d.Last == 0 {
			return false
		}
	}
	return some
}

// runProbes asks one side the canary queries. Hits and total count probes.
func (s *server) runProbes(ctx context.Context, where string, c catalogue.Config, probes []catalogue.Probe) (hits int, ms int64, err error) {
	start := time.Now()
	for _, p := range probes {
		q := catalogue.Query{Rev: c.Rev, Artist: p.Artist, Title: p.Title, Spotify: p.Spotify}
		var recs []catalogue.Recording
		var chs []catalogue.Chart
		if where == "worker" {
			r := s.catalogueRemote()
			if r == nil || !r.HasCatalogue() {
				return hits, 0, errUnreachable
			}
			pctx, cancel := context.WithTimeout(ctx, remoteTimeout)
			if p.Op == "records" {
				recs, err = remoteCall[[]catalogue.Recording](pctx, r, "records", q)
			} else {
				chs, err = remoteCall[[]catalogue.Chart](pctx, r, "charts", q)
			}
			cancel()
			if err != nil {
				return hits, 0, err
			}
			recs, chs = catalogue.CleanRecords(c, recs), catalogue.CleanCharts(c, chs)
		} else if p.Op == "records" {
			recs = catalogue.Records(ctx, s.catalogueDir, c, p.Artist, p.Title, p.Spotify)
		} else {
			chs = catalogue.Charts(ctx, s.catalogueDir, c, p.Artist, p.Title, p.Spotify)
		}
		if p.Hit(recs, chs) {
			hits++
		}
	}
	n := int64(max(len(probes), 1))
	return hits, time.Since(start).Milliseconds() / n, nil
}

func (s *server) localStatus(ctx context.Context) []catalogue.Dataset {
	if s.catalogueDir == "" {
		return nil
	}
	return s.catalogueManager().Status(ctx)
}

// catalogueStep is one pass of the sync loop.
func (s *server) catalogueStep(ctx context.Context) error {
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		return err
	}
	l, err := s.st.CatalogueLocation(ctx)
	if err != nil {
		return err
	}
	usesWorker := l.Where == "worker" || l.Pending == "worker"
	if !usesWorker || s.cataloguePaused() {
		return nil
	}
	ws, err := s.workerStatus(ctx)
	if err != nil {
		return err
	}
	if ws, err = s.configureWorker(ctx, c, ws); err != nil {
		return err
	}
	switch l.Pending {
	case "worker":
		if !ready(c, ws.Datasets) {
			return nil
		}
		hits, _, err := s.runProbes(ctx, "worker", c, l.Probes)
		if err != nil || hits < len(l.Probes) {
			return err
		}
		next := store.CatalogueLocation{Where: "worker", Probes: l.Probes, Since: time.Now().Unix()}
		return s.st.MoveCatalogue(ctx, system, l, next, "location worker")
	case "local":
		if !ready(c, s.localStatus(ctx)) {
			return nil
		}
		probes := l.Probes
		if len(probes) == 0 {
			probes = catalogue.Probes(ctx, s.catalogueDir, c)
		}
		hits, _, err := s.runProbes(ctx, "local", c, probes)
		if err != nil || hits < len(probes) {
			return err
		}
		next := store.CatalogueLocation{Where: "local", Since: time.Now().Unix()}
		if err = s.st.MoveCatalogue(ctx, system, l, next, "location local"); err != nil {
			return err
		}
		s.dropOnWorker(ctx)
	}
	return nil
}

// dropOnWorker asks the worker to stop serving and remove each dataset.
// An unreachable worker keeps open data only; nothing needs recalling.
func (s *server) dropOnWorker(ctx context.Context) {
	r := s.catalogueRemote()
	if r == nil || !r.HasCatalogue() {
		return
	}
	for _, id := range []string{"musicbrainz", "chordonomicon", "choco"} {
		dctx, cancel := context.WithTimeout(ctx, 25*time.Second)
		_, err := remoteCall[struct{}](dctx, r, "drop", map[string]string{"id": id})
		cancel()
		if err != nil {
			slog.Warn("catalogue drop on the storage worker failed", "dataset", id)
		}
	}
}

func (s *server) localCatalogueBytes() int64 {
	var n int64
	for _, d := range s.localStatus(context.Background()) {
		n += d.Disk
	}
	return n
}

// ---------- Beheer ----------

type catalogueLocationReport struct {
	Where   string            `json:"where"`
	Pending string            `json:"pending,omitempty"`
	Offered bool              `json:"offered"`
	Paired  bool              `json:"paired"`
	Local   int64             `json:"local_bytes"`
	Probes  int               `json:"probes"`
	Worker  *catalogue.Status `json:"worker,omitempty"`
	Fails   bool              `json:"unreachable,omitempty"`
	P50     int64             `json:"p50_ms,omitempty"`
	P95     int64             `json:"p95_ms,omitempty"`
}

func (s *server) catalogueLocationReport(ctx context.Context) catalogueLocationReport {
	l := s.catalogueWhere(ctx)
	rep := catalogueLocationReport{Where: l.Where, Pending: l.Pending, Offered: s.catalogueOffered(), Paired: s.catalogueRemote() != nil,
		Local: s.localCatalogueBytes(), Probes: len(l.Probes)}
	if rep.Offered {
		if ws, err := s.workerStatus(ctx); err == nil {
			rep.Worker = &ws
		} else {
			rep.Fails = true
		}
	}
	rep.P50, rep.P95 = s.catRoute.percentiles()
	return rep
}

// POST /api/admin/catalogue/location {where}: start a move, or cancel one.
func (s *server) adminCatalogueLocation(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Where string `json:"where"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx := r.Context()
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	l, err := s.st.CatalogueLocation(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	next := l
	event := "move " + q.Where
	switch {
	case q.Where == "local" && l.Where == "off":
		// After a revocation: build locally from scratch, no canary needed.
		next, event = store.CatalogueLocation{Where: "local", Since: time.Now().Unix()}, "choose local"
	case q.Where == "worker" && l.Where == "off" && l.Pending == "":
		if !s.catalogueOffered() {
			writeErr(w, 409, "storage worker offers no catalogue")
			return
		}
		if !c.MusicBrainz && !c.Enabled("chordonomicon") && !c.ChoCo {
			writeErr(w, 400, "select at least one source")
			return
		}
		next.Pending, next.Probes = "worker", nil
	case q.Where == "worker" && l.Where == "local" && l.Pending == "":
		if !s.catalogueOffered() {
			writeErr(w, 409, "storage worker offers no catalogue")
			return
		}
		if !c.MusicBrainz && !c.Enabled("chordonomicon") && !c.ChoCo {
			writeErr(w, 400, "select at least one source")
			return
		}
		// The canary set comes from the index that serves now.
		next.Pending, next.Probes = "worker", catalogue.Probes(ctx, s.catalogueDir, c)
	case q.Where == "local" && l.Where == "worker" && l.Pending == "":
		next.Pending = "local"
	case q.Where == "local" && l.Pending == "worker":
		next.Pending, next.Probes = "", nil // cancel: local never stopped serving
	case q.Where == "worker" && l.Pending == "local":
		next.Pending = "" // cancel a move back: the worker kept serving
	default:
		writeErr(w, 409, "catalogue location changed")
		return
	}
	if next.Pending == "" && event != "choose local" {
		event = "cancel move"
	}
	if err := s.st.MoveCatalogue(ctx, s.actor(r), l, next, event); err != nil {
		if errors.Is(err, store.ErrStale) || errors.Is(err, store.ErrConflict) {
			writeErr(w, 409, "catalogue location changed")
			return
		}
		serverErr(w, err)
		return
	}
	if l.Pending == "worker" && next.Pending == "" {
		go s.dropOnWorker(s.jobs.ctx)
	}
	if next.Pending == "local" || next.Where == "local" && l.Where == "off" {
		select {
		case s.catalogueWake <- false:
		default:
		}
	}
	s.wakeCatalogueSync()
	s.adminChanged()
	writeJSON(w, 200, s.catalogueLocationReport(ctx))
}

// POST /api/admin/catalogue/check: the canary set against the serving side.
func (s *server) adminCatalogueCheck(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	l := s.catalogueWhere(ctx)
	probes := l.Probes
	if len(probes) == 0 && l.Where == "local" {
		probes = catalogue.Probes(ctx, s.catalogueDir, c)
	}
	hits, ms, err := s.runProbes(ctx, l.Where, c, probes)
	reachable := err == nil
	if err := s.st.LogCatalogue(ctx, s.actor(r), "check", l.Where); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"where": l.Where, "hits": hits, "total": len(probes), "ms": ms, "reachable": reachable})
}

// POST /api/admin/catalogue/remove-local {confirm:true}: the separate second
// confirmation. Only once the worker serves; never automatic.
func (s *server) adminCatalogueRemoveLocal(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Confirm bool `json:"confirm"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	ctx := r.Context()
	l := s.catalogueWhere(ctx)
	if !q.Confirm || l.Where != "worker" || l.Pending != "" || s.catalogueDir == "" {
		writeErr(w, 409, "local index still in use")
		return
	}
	freed := s.localCatalogueBytes()
	var errs []error
	for _, id := range []string{"musicbrainz", "chordonomicon", "choco"} {
		errs = append(errs, catalogue.RemoveDataset(s.catalogueDir, id))
	}
	if err := errors.Join(errs...); err != nil {
		serverErr(w, err)
		return
	}
	if err := s.st.LogCatalogue(ctx, s.actor(r), "remove local", ""); err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, 200, map[string]int64{"freed": freed})
}

// Revoking the worker turns the remote catalogue off at once. A local index
// that still serves keeps serving. Otherwise nothing rebuilds by itself: the
// catalogue stays off, song lookup goes online, and Beheer asks an admin to
// choose a location again.
func (s *server) catalogueRevoked(ctx context.Context) {
	l := s.catalogueWhere(ctx)
	next := store.CatalogueLocation{Where: "off", Since: time.Now().Unix()}
	event := "location off (revoked)"
	switch {
	case l.Where == "local" && l.Pending == "":
		return
	case l.Where == "local":
		next, event = store.CatalogueLocation{Where: "local", Since: time.Now().Unix()}, "cancel move (revoked)"
	case l.Where == "off" && l.Pending == "":
		return
	}
	if err := s.st.MoveCatalogue(ctx, system, l, next, event); err != nil {
		slog.Warn("catalogue location not reset after revocation")
	}
}
