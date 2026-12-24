package server

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The Opnames library (docs/UX.md §4d, DESIGN §9): one paged list of what
// the member sees, filtered, sorted and grouped on the server.
//
//	GET /api/recordings/library?kind=band|takes|bronnen|alles&group=sessie|song|flat&sort=day|name|length|who&dir=asc|desc
//	    &song=&from=&to=&event=&eventkind=&setlist=&flag=kept|ref|fav|mine|edit&uploader=&archived=only|all&batch=&night=&q=&offset=&limit=
//	    &rkind=session|home|original|backing|karaoke|stem|loose|track (what it is, migration 0040)
//	  -> {rows, total, count, next, archived, groups, hits}
//
// group=sessie (default) groups by night (store.NightKey) and pages by night;
// loose recordings (home takes, song tracks: no night) are one group, "l"
// (Losse opnames), after the nights;
// a night's sources carry, for their uploader and helpers, how many songs are
// published, not published or changed since (publication).
//
// q runs the global search's recording matcher (search.go: name, chapter,
// marker, readable comment; never a private round) and, for the viewer's
// own sources, their name. A private source is never in the band's kinds.

func (s *server) libraryRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/recordings/library", s.auth(s.recEnabled(s.library)))
	mux.Handle("PUT /api/recordings/archive", s.auth(s.recEnabled(s.archiveNight)))
}

// archiveNight archives a session (a night) by hand, or brings it back:
//
//	PUT /api/recordings/archive {night, archived: bool} -> {night, archived}
//
// Any lid who sees a recording of that night (404 otherwise, so a night that
// holds only someone's private round does not leak). The live event reaches
// the band when the band sees something of the night, else only the actor.
func (s *server) archiveNight(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Night    string `json:"night"`
		Archived *bool  `json:"archived"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Archived == nil {
		writeErr(w, http.StatusBadRequest, "archived required")
		return
	}
	m := member(r)
	night := q.Night
	if !store.NightPattern.MatchString(night) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	sees, band, err := s.st.NightVisible(r.Context(), m.Workspace.ID, m.ID, night)
	if err != nil {
		serverErr(w, err)
		return
	}
	if !sees {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err := s.st.ArchiveNight(r.Context(), m.Workspace.ID, night, m.ID, *q.Archived); err != nil {
		serverErr(w, err)
		return
	}
	me := m.ID
	liveAudience(w, func(id int64) bool { return band || id == me })
	writeJSON(w, http.StatusOK, map[string]any{"night": night, "archived": *q.Archived})
}

func (s *server) library(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	v := r.URL.Query()
	num := func(k string) int64 { n, _ := strconv.ParseInt(v.Get(k), 10, 64); return max(0, n) }
	day := func(k string) string {
		d := v.Get(k)
		if !validDay(d) {
			return ""
		}
		return d
	}
	found := map[int64]libHit{}
	q := store.LibQuery{Kind: v.Get("kind"), Group: v.Get("group"), Sort: v.Get("sort"), Asc: v.Get("dir") == "asc",
		Song: num("song"), From: day("from"), To: day("to"), Event: num("event"), EvKind: v.Get("eventkind"), Setlist: num("setlist"), Flag: v.Get("flag"),
		Uploader: num("uploader"), Archived: v.Get("archived"), Batch: num("batch"), Night: v.Get("night"), Offset: int(num("offset")), Limit: int(num("limit"))}
	if k := v.Get("rkind"); k == "loose" || k == "track" || store.ValidKind(k) {
		q.RKind = k
	}
	if v.Get("dir") == "" && (q.Sort == "name" || q.Sort == "who") {
		q.Asc = true
	}
	if t := strings.TrimSpace(v.Get("q")); len([]rune(t)) >= 2 {
		hits, err := s.st.RecordingMatches(r.Context(), m.Workspace.ID, m, t)
		if err != nil {
			serverErr(w, err)
			return
		}
		q.IDs, q.Text = []int64{}, t
		for _, h := range hits {
			q.IDs = append(q.IDs, h.ID)
			if h.HitL != nil {
				found[h.ID] = libHit{h.HitL, h.T}
			}
		}
	}
	page, err := s.st.Library(r.Context(), m.Workspace.ID, m.ID, q)
	if err != nil {
		serverErr(w, err)
		return
	}
	// What the band has of each source its uploader or helper sees in a night.
	for k, g := range page.Groups {
		for i, src := range g.Sources {
			if !src.Edit {
				continue
			}
			rec, err := s.st.Recording(r.Context(), m.Workspace.ID, src.ID)
			if err != nil {
				continue
			}
			var chs []recChapter
			json.Unmarshal(rec.Chapters, &chs)
			pubs := map[string]string{}
			for _, p := range s.publication(r.Context(), m.Workspace.ID, rec, m.ID) {
				pubs[p.Chapter] = p.State
			}
			for _, c := range chs {
				switch st, ok := pubs[c.ID]; {
				case c.Omit:
				case !ok:
					src.Unpub++
				case st == "changed":
					src.Changed++
					src.Published++
				case st == "published":
					src.Published++
				}
			}
			g.Sources[i] = src
		}
		page.Groups[k] = g
	}
	// A small waveform per row on this page (the take strips); only rows
	// the library already lists for this member.
	ids := make([]int64, 0, len(page.Rows))
	for _, row := range page.Rows {
		ids = append(ids, row.ID)
	}
	thumbs := s.thumbs(r.Context(), m.Workspace.ID, ids)
	for i := range page.Rows {
		page.Rows[i].Thumb = thumbs[page.Rows[i].ID]
	}
	// Where a search matched (search.marker: "markering solo op 1:32"), for the rows on this page.
	out := struct {
		store.LibPage
		Hits map[int64]libHit `json:"hits,omitempty"`
	}{LibPage: page}
	for _, row := range page.Rows {
		if h, ok := found[row.ID]; ok {
			if out.Hits == nil {
				out.Hits = map[int64]libHit{}
			}
			out.Hits[row.ID] = h
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// libHit: where a search matched, as an i18n label (store.Label, the same
// as global search's hitl).
type libHit struct {
	Hit *store.Label `json:"hit"`
	T   *float64     `json:"t,omitempty"`
}
