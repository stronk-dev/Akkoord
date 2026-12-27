package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalog"
	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
	"github.com/stronk-dev/akkoord/web"
)

// Over Akkoord, Onze afspraken, Wat is nieuw and the bars (docs/UX.md §4k).
// Public, no session, nothing fetched from elsewhere:
//
//	GET /api/status      {version, build, news, notice?, shutdown?}  the bars poll it
//	GET /api/about       version, source, operator, Steun links, shutdown terms, credits
//	GET /api/changelog   web/changelog.json (Wat is nieuw)
//	GET /licenties       web/notices.txt (+ the chord catalogue's licence when built in)
//
// Admins (/beheer, admin.go's rules):
//
//	GET /api/admin/about                the settings plus the defaults, and the place's name and intro (house)
//	PUT /api/admin/about  {operator_name, operator_contact, support_mode, support_links, shutdown_terms}
//	PUT /api/admin/notice {message, until}   until: unix seconds, 0 = until taken away

// buildID names the bundle this binary serves: the app page and the hashed
// asset names. A page whose build differs from /api/status's shows
// "Nieuwe versie beschikbaar". The version is left out on purpose: a deploy
// that changes only Go code needs no reload.
func buildID(page []byte, a *assets) string {
	h := sha256.New()
	h.Write(page)
	names := make([]string, 0, len(a.hashed))
	for _, n := range a.hashed {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		h.Write([]byte("\x00" + n))
	}
	return hex.EncodeToString(h.Sum(nil)[:6])
}

// news is the newest Wat is nieuw entry's id ("" without a changelog).
func news() string {
	b, err := fs.ReadFile(web.Files, "changelog.json")
	if err != nil {
		return ""
	}
	var v []struct {
		ID string `json:"id"`
	}
	if json.Unmarshal(b, &v) != nil || len(v) == 0 {
		return ""
	}
	return v[0].ID
}

func (s *server) aboutRoutes(mux *http.ServeMux) {
	latest := news()
	mux.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"version": version.Version, "build": s.build, "news": latest, "notice": s.st.Broadcast(r.Context()),
			"shutdown": s.st.ShutdownPlan(r.Context())}) // the server stops (shutdown.go): the bar on every page
	})
	mux.HandleFunc("GET /api/about", s.getAbout)
	mux.HandleFunc("GET /api/changelog", func(w http.ResponseWriter, r *http.Request) {
		b, err := fs.ReadFile(web.Files, "changelog.json")
		if err != nil {
			b = []byte("[]")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(b)
	})
	mux.HandleFunc("GET /licenties", serveNotices)
	mux.Handle("GET /b/{slug}/licenties", http.RedirectHandler("/licenties", http.StatusMovedPermanently))
	for _, p := range []string{"/over", "/afspraken", "/nieuw"} {
		mux.HandleFunc("GET "+p, s.page(s.app))
	}
	mux.Handle("GET /api/admin/about", s.adminOnly(s.adminAbout))
	mux.Handle("PUT /api/admin/about", s.adminOnly(s.adminPutAbout))
	mux.Handle("PUT /api/admin/notice", s.adminOnly(s.adminNotice))
	s.loop(s.watchNotice)
}

func contributors() []string {
	b, _ := fs.ReadFile(web.Files, "contributors.txt")
	out := []string{}
	for _, l := range strings.Split(string(b), "\n") {
		if l = strings.TrimSpace(l); l != "" {
			out = append(out, l)
		}
	}
	return out
}

// The landing example starts with an invented rhythm, independent of any
// workspace. Only its rendered syllables go to the visitor.
var landingScat = strings.Split(strings.TrimSpace(scat.Sheet("na na na na na na\nna na na na", 23)), "\n")

func (s *server) getAbout(w http.ResponseWriter, r *http.Request) {
	a := s.st.About(r.Context())
	var op any
	if a.OperatorName != "" || a.OperatorContact != "" {
		op = map[string]string{"name": a.OperatorName, "contact": a.OperatorContact}
	}
	idx, _ := catalog.Load()
	writeJSON(w, http.StatusOK, map[string]any{
		"version": version.Version, "source": version.Source, "operator": op, "landing_scat": landingScat,
		"support": a.Support(), "support_custom": a.SupportMode == store.SupportCustom, "shutdown": a.Shutdown(), "catalog": idx != nil, "contributors": contributors(),
		"mediator": s.st.HasMediator(r.Context()), // /avond takes requests; otherwise it leads to the bands (E59)
		"public":   s.publicAbout(r),              // the place's name and which public pages are on (publichouse.go)
	})
}

// catalogNotice: the optional chord catalogue's terms (internal/catalog/data/README.md).
const catalogNotice = `==============================================================================
Chord catalogue (internal/catalog/data, built in separately)
==============================================================================

The timed chord catalogue is distributed under CC BY-SA 4.0
(https://creativecommons.org/licenses/by-sa/4.0/), separately from Akkoord's
Unlicense. It adapts Oliver Holloway, lmd_chords (2025),
https://huggingface.co/datasets/ohollo/lmd_chords, DOI 10.57967/hf/4219.
Akkoord removes unused fields and no-chord markers, rounds to centiseconds and
indexes it locally. These are MIDI-derived estimates, not verified
transcriptions. Sources credited by the data publisher: Oliver Holloway's
chord-extractor; Colin Raffel, Lakh MIDI Dataset (2016); Bertin-Mahieux, Ellis,
Whitman and Lamere, The Million Song Dataset (ISMIR 2011); Mauch and Dixon,
Chordino (ISMIR 2010).
`

// mapNotice credits the region map data (web/src/app/netherlands.ts).
const mapNotice = `
==============================================================================
Region map (web/src/app/netherlands.ts)
==============================================================================

The map outline of the European Netherlands comes from Natural Earth
(1:10m, https://www.naturalearthdata.com), which is in the public domain.
`

// abuseNotice credits the built-in list of disposable mail domains
// (internal/abuse/disposable/SOURCE).
const abuseNotice = `
==============================================================================
Disposable mail domains (internal/abuse/disposable)
==============================================================================

The list of disposable mail domains that public forms refuse comes from
https://github.com/disposable-email-domains/disposable-email-domains
(disposable_email_blocklist.conf, commit c08bf2d, 2026-12-15), dedicated to
the public domain under CC0 1.0 Universal
(https://creativecommons.org/publicdomain/zero/1.0/). When the admin switches
the daily download on, that list and https://github.com/7c/fakefilter are
fetched again; they only add domains.
`

func serveNotices(w http.ResponseWriter, r *http.Request) {
	b, err := fs.ReadFile(web.Files, "notices.txt")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Write(b)
	if idx, _ := catalog.Load(); idx != nil {
		w.Write([]byte(catalogNotice))
	}
	w.Write([]byte(indexLicences))
	w.Write([]byte(mapNotice))
	w.Write([]byte(abuseNotice))
}

func (s *server) adminAbout(w http.ResponseWriter, r *http.Request) {
	a := s.st.About(r.Context())
	if a.ShutdownTerms == "" {
		a.ShutdownTerms = store.DefaultShutdown
	}
	writeJSON(w, http.StatusOK, map[string]any{"about": a, "default_support": store.DefaultSupport,
		"default_shutdown": store.DefaultShutdown, "notice": s.st.Broadcast(r.Context()), "house": s.st.PublicHouse(r.Context())})
}

func (s *server) adminPutAbout(w http.ResponseWriter, r *http.Request) {
	var a store.About
	if !readJSON(w, r, &a) {
		return
	}
	a.OperatorName = cleanName(a.OperatorName, 80)
	a.OperatorContact = cleanName(a.OperatorContact, 200)
	terms, ok := cleanText(a.ShutdownTerms, 3000)
	if !ok && strings.TrimSpace(a.ShutdownTerms) != "" {
		writeErr(w, http.StatusBadRequest, "shutdown terms must be at most 3000 characters")
		return
	}
	a.ShutdownTerms = terms
	for i := range a.SupportLinks {
		a.SupportLinks[i].Label = cleanName(a.SupportLinks[i].Label, 40)
		a.SupportLinks[i].URL = strings.TrimSpace(a.SupportLinks[i].URL)
		if len(a.SupportLinks[i].URL) > 300 {
			writeErr(w, http.StatusBadRequest, "a link must be at most 300 characters")
			return
		}
	}
	s.done(w, s.st.SetAbout(r.Context(), s.actor(r), a))
}

func (s *server) adminNotice(w http.ResponseWriter, r *http.Request) {
	var req store.Broadcast
	if !readJSON(w, r, &req) {
		return
	}
	msg := cleanName(req.Message, 200)
	err := s.st.SetNotice(r.Context(), s.actor(r), msg, req.Until)
	if err == nil {
		s.noticeChanged()
	}
	s.done(w, err)
}

// noticeChanged tells every open page to fetch /api/status again.
func (s *server) noticeChanged() {
	s.hub.publishAll(liveEvent{Type: "changed", Topic: "status"})
}

// watchNotice notices a message set from the CLI (deploy.sh sets "Akkoord
// wordt bijgewerkt" before a restart) and passes it on to open pages. It
// also moves a shutdown along (shutdown.go): its reminders, and open pages
// when it is planned from the CLI or reaches its read-only or closed phase.
func (s *server) watchNotice() {
	stamp := func() string {
		v := s.st.NoticeStamp(contextBG())
		if sd := s.st.ShutdownPlan(contextBG()); sd != nil {
			v += "\x00" + sd.Phase + sd.Readonly + sd.Final + sd.Notice
		}
		return v
	}
	last := stamp()
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-s.life.Done():
			return
		case <-t.C:
			s.updateSignal(contextBG())
			s.shutdownSweep(contextBG())
			if now := stamp(); now != last {
				last = now
				s.noticeChanged()
			}
		}
	}
}
