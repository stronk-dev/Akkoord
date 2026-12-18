package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/store"
)

func WithCatalogue(dataPath string) Option {
	return func(s *server) { s.catalogueDir = catalogueDir(dataPath) }
}
func catalogueDir(dataPath string) string {
	p, err := filepath.Abs(dataPath)
	if err != nil || dataPath == "" {
		return ""
	}
	return p + ".catalogue"
}

// RefreshCatalogue is the CLI's foreground build. It builds nothing while
// the index lives on the storage worker.
func RefreshCatalogue(ctx context.Context, st *store.Store, dataPath string) error {
	s := &server{st: st}
	m := catalogue.Manager{Dir: catalogueDir(dataPath), Config: s.localCatalogueConfig, Free: diskFree}
	return m.Refresh(ctx, true)
}
func (s *server) catalogueManager() catalogue.Manager {
	free := s.catalogueFree
	if free == nil {
		free = diskFree
	}
	return catalogue.Manager{Dir: s.catalogueDir, Config: s.localCatalogueConfig, Free: free, HTTP: s.catalogueHTTP}
}
func (s *server) catalogueRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/catalogue/search", s.auth(s.searchCatalogue))
	mux.Handle("GET /api/songs/{id}/chart-rejections", s.auth(s.chartRejections))
	mux.Handle("POST /api/songs/{id}/chart-rejections", s.auth(s.chartRejections))
	mux.Handle("DELETE /api/songs/{id}/chart-rejections", s.auth(s.chartRejections))
	if s.catalogueTick == 0 {
		s.catalogueTick = 5 * time.Second
	}
	if f, ok := s.catRemote.(*fakeCatalogueWorker); ok {
		mux.Handle("POST /api/admin/catalogue/fake-revoke", s.adminOnly(f.revoke(s)))
		s.jobs.wg.Add(1)
		go func() { defer s.jobs.wg.Done(); f.svc.Run(s.jobs.ctx) }()
	}
	if s.vault != nil || s.catRemote != nil || len(s.machineAddrs) > 0 {
		s.startCatalogueSync()
	}
	if s.catalogueDir == "" {
		return
	}
	s.catalogueWake = make(chan catalogue.Request, 8)
	// Each pass starts the datasets that are due and not already building;
	// each dataset is its own job. Refresh logs failures.
	m := s.catalogueManager()
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		catalogue.Loop(s.jobs.ctx, s.catalogueWake, func() (catalogue.Manager, bool) { return m, true }, &s.jobs.wg)
	}()
}

// wakeCatalogue asks the local builder for a pass; false when the queue
// is full.
func (s *server) wakeCatalogue(r catalogue.Request) bool {
	if s.catalogueWake == nil {
		return false
	}
	select {
	case s.catalogueWake <- r:
		return true
	default:
		return false
	}
}

// catalogueResults feeds song lookup. An unreachable worker yields nothing
// here, and lookup continues with the online providers.
func (s *server) catalogueResults(ctx context.Context, artist, title, spotify string) []catalogue.Recording {
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		return nil
	}
	q := catalogue.Query{Artist: strings.TrimSpace(artist), Title: strings.TrimSpace(title), Spotify: spotify}
	if !q.Valid() {
		return nil
	}
	recs, _, _ := s.catalogueSearch(ctx, c, q, false)
	return recs
}
func (s *server) searchCatalogue(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Artist, Title, Spotify string
		// Wide also asks Spotify (with the operator's key) which tracks
		// carry this title and artist, as chord candidates. Only on a
		// member's explicit chord search.
		Wide bool
	}
	if !readJSON(w, r, &q) {
		return
	}
	q.Artist = strings.TrimSpace(q.Artist)
	q.Title = strings.TrimSpace(q.Title)
	if len(q.Artist) > 640 || len(q.Title) > 640 || len(q.Spotify) > 1024 || (q.Title == "" && q.Spotify == "") || (q.Spotify != "" && catalogue.SpotifyID(q.Spotify) == "") {
		writeErr(w, 400, "invalid catalogue query")
		return
	}
	var candidates []string
	search := "off"
	if q.Wide && q.Title != "" && q.Artist != "" {
		if keys, _, err := s.lookupKeys(r.Context()); err == nil && keys.SpotifyID != "" && s.lookupHTTP != nil {
			search = "on"
			ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
			candidates = s.spotifyCandidates(ctx, keys, q.Artist, q.Title)
			cancel()
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	query := catalogue.Query{Artist: q.Artist, Title: q.Title, Spotify: q.Spotify}
	results, _, err := s.catalogueSearch(ctx, c, query, false)
	query.Candidates = candidates
	charts, tried, cerr := s.chartSearch(ctx, c, query)
	if err == nil {
		err = cerr
	}
	if results == nil {
		results = []catalogue.Recording{}
	}
	if charts == nil {
		charts = []catalogue.Chart{}
	}
	out := map[string]any{"results": results, "charts": charts}
	switch {
	case errors.Is(err, errOff):
		out["catalogue"] = "off"
		out["warnings"] = []string{"De catalogus staat uit tot een beheerder kiest waar hij staat."}
	case err != nil:
		out["catalogue"] = "unreachable"
		out["warnings"] = []string{"Catalogus is nu niet bereikbaar."}
	}
	if len(charts) == 0 {
		out["chart_note"] = s.chartNote(ctx, c, err, tried, search, q.Spotify != "")
	}
	writeJSON(w, 200, out)
}

// spotifyCandidates asks Spotify, with the operator's key, which tracks
// carry this title and artist. Only artist and title are sent; only tracks
// whose title and first artist fold to the same text count.
func (s *server) spotifyCandidates(ctx context.Context, keys songLookupKeys, artist, title string) []string {
	rows, err := s.lookupHTTP.spotify(ctx, keys, lookupQuery{Artist: artist, Title: title, chartSearch: true}, "")
	if err != nil {
		return nil
	}
	var out []string
	for _, r := range rows {
		if id := catalogue.SpotifyID(r.Spotify); id != "" && catalogue.Norm(r.Title, true) == catalogue.Norm(title, true) &&
			catalogue.Norm(r.Artist, false) == catalogue.Norm(artist, false) && !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	return out
}

// chartNote says plainly why no chart was found.
func (s *server) chartNote(ctx context.Context, c catalogue.Config, err error, tried catalogue.Tried, search string, own bool) string {
	switch {
	case !c.Enabled("chordonomicon") && !c.ChoCo:
		return "Deze server heeft geen akkoordencatalogus aanstaan. Een beheerder zet Chordonomicon of ChoCo aan in Beheer."
	case errors.Is(err, errOff):
		return "De catalogus staat uit tot een beheerder kiest waar hij staat."
	case err != nil:
		return "De catalogus is nu niet bereikbaar: hij verhuist, of de machine waar hij staat is offline. Probeer het later opnieuw."
	}
	if s.catalogueWhere(ctx).Where == "local" {
		for _, d := range s.localStatus(ctx) {
			if (d.ID == "chordonomicon" || d.ID == "choco") && c.Enabled(d.ID) && d.Rows < 1 {
				return "De akkoordencatalogus wordt nog gebouwd. Probeer het later opnieuw."
			}
		}
	}
	var why []string
	if c.Enabled("chordonomicon") {
		if !own {
			why = append(why, "dit liedje heeft geen Spotify-link")
		}
		if !c.MusicBrainz {
			why = append(why, "de MusicBrainz-index staat uit")
		} else if tried.MusicBrainz == 0 {
			why = append(why, "MusicBrainz kent geen Spotify-opname met deze titel en artiest")
		} else {
			why = append(why, fmt.Sprintf("%d Spotify-opnames uit MusicBrainz geprobeerd", tried.MusicBrainz))
		}
		if search == "off" {
			why = append(why, "zoeken via Spotify staat niet aan")
		} else {
			why = append(why, fmt.Sprintf("%d opnames uit Spotify geprobeerd", tried.Search))
		}
	}
	note := ""
	if len(why) > 0 {
		note = "Waarom niet: " + strings.Join(why, ", ") + "."
	}
	if c.Enabled("chordonomicon") {
		note += " Chordonomicon heeft lang niet voor elk nummer een Spotify-code, en zonder die code gebruikt Akkoord een schema niet."
	}
	return strings.TrimSpace(note)
}

func (s *server) adminCatalogue(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if r.Method == http.MethodPut {
		var q catalogue.Config
		if !readJSON(w, r, &q) {
			return
		}
		if err := s.st.SetCatalogue(ctx, s.actor(r), q); err != nil {
			if errors.Is(err, store.ErrConflict) {
				writeErr(w, 400, "invalid catalogue settings")
				return
			}
			adminErr(w, err)
			return
		}
		s.adminChanged()
		s.wakeCatalogue(catalogue.Request{})
		s.wakeCatalogueSync()
	}
	c, err := s.st.Catalogue(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	if r.Method == http.MethodPost {
		if !c.MusicBrainz && !c.Enabled("chordonomicon") && !c.ChoCo {
			writeErr(w, 400, "select at least one source")
			return
		}
		if s.catalogueOnWorker(ctx) {
			// Alles nu bijwerken reaches the machine that builds the index.
			if err := s.workerRefresh(ctx, catalogue.Request{Force: true}); err != nil {
				writeErr(w, 503, "catalogue machine unreachable")
				return
			}
			if err := s.st.LogCatalogueRefresh(ctx, s.actor(r)); err != nil {
				serverErr(w, err)
				return
			}
			writeJSON(w, 202, map[string]bool{"queued": true})
			return
		}
		if s.catalogueWake == nil {
			writeErr(w, 503, "catalogue scheduler unavailable")
			return
		}
		if err := s.st.LogCatalogueRefresh(ctx, s.actor(r)); err != nil {
			serverErr(w, err)
			return
		}
		if !s.wakeCatalogue(catalogue.Request{Force: true}) {
			writeErr(w, 409, "refresh pending")
			return
		}
		writeJSON(w, 202, map[string]bool{"queued": true})
		return
	}
	// The same disk check a refresh applies, so Beheer can propose a
	// download without starting one.
	datasets := s.catalogueManager().Status(ctx)
	for i := range datasets {
		datasets[i].Need = int64(catalogue.Required(datasets[i].ID, c.Scope, datasets[i].Disk))
	}
	out := map[string]any{"config": c, "datasets": datasets, "available": s.catalogueDir != "", "location": s.catalogueLocationReport(ctx)}
	if free, ok := s.catalogueSpace(); ok {
		out["free"] = free
	}
	writeJSON(w, 200, out)
}

// catalogueSpace measures the catalogue folder, or the data folder before the
// first download created it.
func (s *server) catalogueSpace() (uint64, bool) {
	if s.catalogueDir == "" {
		return 0, false
	}
	free := s.catalogueFree
	if free == nil {
		free = diskFree
	}
	if n, ok := free(s.catalogueDir); ok {
		return n, true
	}
	return free(filepath.Dir(s.catalogueDir))
}

const indexLicences = `
Optionele lokale muziekindices

MusicBrainz core data, MetaBrainz Foundation and contributors. CC0 1.0.
https://musicbrainz.org/doc/About/Data_License
https://creativecommons.org/publicdomain/zero/1.0/

Chordonomicon, Kantarelis et al. CC BY-NC 4.0.
https://huggingface.co/datasets/ailsntua/Chordonomicon
https://creativecommons.org/licenses/by-nc/4.0/
Spotify track ID matching. Chord notation converted, section tags and
unsupported symbols omitted. No timing data. Used only for chord search,
which is free in every plan and never part of a paid feature.

ChoCo v1.0.0, de Berardinis et al. CC BY 4.0 collections only.
https://doi.org/10.5281/zenodo.7706751
https://creativecommons.org/licenses/by/4.0/
A selection of chord annotations converted to chord sequences, without
timings. Excludes Chordify, Mozart Piano Sonatas and Jazz Audio-Aligned
Harmony (CC BY-NC-SA).
`
