package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Band labels on songs (E87; DESIGN §4 "Labels and filters"). Lid and
// invaller (rule muziek); aanhang reaches no song route. No revision: the
// labels are not song text. The live "songs" topic tells open lists.
//
//	PUT  /api/songs/{id}/tags     {tags: [..]}            -> {tags}
//	POST /api/songs/tags          {tag, add: [ids], remove: [ids]} -> 204
//	POST /api/songs/tags/rename   {from, to}  (to "": off every song) -> {songs}
func (s *server) songTagRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/songs/{id}/tags", s.auth(s.putSongTags))
	mux.Handle("POST /api/songs/tags", s.auth(s.applySongTag))
	mux.Handle("POST /api/songs/tags/rename", s.auth(s.renameSongTag))
}

func tagErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrTag):
		writeErr(w, http.StatusBadRequest, "label: 1 to 30 characters, at most 12 per song")
	default:
		serverErr(w, err)
	}
}

func (s *server) putSongTags(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Tags []string `json:"tags"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	tags, err := s.st.SetSongTags(r.Context(), member(r).Workspace.ID, id, req.Tags)
	if err != nil {
		tagErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string][]string{"tags": tags})
}

func (s *server) applySongTag(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tag    string  `json:"tag"`
		Add    []int64 `json:"add"`
		Remove []int64 `json:"remove"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Add)+len(req.Remove) > 2000 {
		writeErr(w, http.StatusBadRequest, "too many songs")
		return
	}
	if err := s.st.ApplySongTag(r.Context(), member(r).Workspace.ID, req.Tag, req.Add, req.Remove); err != nil {
		tagErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) renameSongTag(w http.ResponseWriter, r *http.Request) {
	var req struct {
		From string `json:"from"`
		To   string `json:"to"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	n, err := s.st.RenameSongTag(r.Context(), member(r).Workspace.ID, req.From, req.To)
	if err != nil {
		tagErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"songs": n})
}
