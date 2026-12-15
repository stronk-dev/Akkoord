package server

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The Opnames library (docs/UX.md §4d, DESIGN §9): one paged list of what
// the member sees, filtered, sorted and grouped on the server.
//
//	GET /api/recordings/library?kind=band|takes|bronnen|alles&group=sessie|song|flat&sort=day|name|length|who&dir=asc|desc
//	    &song=&from=&to=&event=&eventkind=&setlist=&flag=kept|ref|fav|mine&uploader=&archived=only|all&batch=&q=&offset=&limit=
//	  -> {rows, total, next, groups}
//
// q runs the global search's recording matcher (search.go: name, chapter,
// marker, readable comment; never a private round) and, for the viewer's
// own sources, their name. A private source is never in the band's kinds.

func (s *server) libraryRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/recordings/library", s.auth(s.recEnabled(s.library)))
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
		Uploader: num("uploader"), Archived: v.Get("archived"), Batch: num("batch"), Offset: int(num("offset")), Limit: int(num("limit"))}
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
			if h.Hit != "" {
				found[h.ID] = libHit{h.Hit, h.T}
			}
		}
	}
	page, err := s.st.Library(r.Context(), m.Workspace.ID, m.ID, q)
	if err != nil {
		serverErr(w, err)
		return
	}
	// Where a search matched ("markering solo op 1:32"), for the rows on this page.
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

type libHit struct {
	Hit string   `json:"hit"`
	T   *float64 `json:"t,omitempty"`
}
