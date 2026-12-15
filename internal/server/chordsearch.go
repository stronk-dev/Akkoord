package server

import (
	"net/http"

	"github.com/stronk-dev/akkoord/internal/catalog"
)

// Use POST to keep the musician's query out of URLs and the offline cache.
func searchChords(w http.ResponseWriter, r *http.Request) {
	var q struct{ Artist, Title string }
	if !readJSON(w, r, &q) {
		return
	}
	if len(q.Title) == 0 || len(q.Artist) > 640 || len(q.Title) > 640 {
		writeErr(w, 400, "invalid title or artist")
		return
	}
	idx, err := catalog.Load()
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"available": idx != nil, "charts": idx.Find(q.Artist, q.Title)})
}
