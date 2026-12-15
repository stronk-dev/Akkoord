package server

import (
	"net/http"
	"slices"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Global search (docs/UX.md §4g, DESIGN §10.1): GET /api/search?q=…[&kind=…]
// → {groups: [{kind, hits: [...]}]} in display order. Members only; every
// group applies the item's own visibility rule (store.Search). The band is
// the member's; when /b/{slug} lands the caller passes that band instead.
func (s *server) searchRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/search", s.auth(s.search))
}

type searchGroup struct {
	Kind string            `json:"kind"`
	Hits []store.SearchHit `json:"hits"`
}

func (s *server) search(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	q, kind := r.URL.Query().Get("q"), r.URL.Query().Get("kind")
	if rq := []rune(q); len(rq) > 100 {
		q = string(rq[:100])
	}
	if kind != "" && !slices.Contains(store.SearchKinds, kind) {
		writeErr(w, http.StatusBadRequest, "unknown kind")
		return
	}
	res, err := s.st.Search(r.Context(), m.Workspace.ID, m, q, kind)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := struct {
		Q      string        `json:"q"`
		Groups []searchGroup `json:"groups"`
	}{Q: q, Groups: []searchGroup{}}
	for _, k := range store.SearchKinds {
		if hs := res[k]; len(hs) > 0 {
			out.Groups = append(out.Groups, searchGroup{k, hs})
		}
	}
	writeJSON(w, http.StatusOK, out)
}
