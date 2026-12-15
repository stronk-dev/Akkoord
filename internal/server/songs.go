package server

import (
	"errors"
	"net/http"
	"strconv"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

const maxSongBytes = 200 << 10

func validSongBody(w http.ResponseWriter, body string) bool {
	if len(body) > maxSongBytes || !utf8.ValidString(body) {
		writeErr(w, http.StatusBadRequest, "song text too large or not UTF-8")
		return false
	}
	return true
}

func (s *server) listSongs(w http.ResponseWriter, r *http.Request) {
	out, err := s.st.Songs(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) createSong(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Body string `json:"body"`
	}
	if !readJSON(w, r, &req) || !validSongBody(w, req.Body) {
		return
	}
	m := member(r)
	d, err := s.st.CreateSong(r.Context(), m.Workspace.ID, m.ID, req.Body)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, d)
}

func (s *server) getSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	d, err := s.st.Song(r.Context(), member(r).Workspace.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, d)
}

// putSong saves a new revision on top of base (the head revision the client
// edited). A stale base answers 409 with the current document.
func (s *server) putSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Body string `json:"body"`
		Base int64  `json:"base"`
	}
	if !readJSON(w, r, &req) || !validSongBody(w, req.Body) {
		return
	}
	m := member(r)
	d, err := s.st.SaveSong(r.Context(), m.Workspace.ID, id, req.Base, m.ID, req.Body)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": d})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, d)
	}
}

func (s *server) deleteSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	err := s.st.DeleteSong(r.Context(), member(r).Workspace.ID, id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listRevisions(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	out, err := s.st.Revisions(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) getRevision(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	body, err := s.st.RevisionBody(r.Context(), member(r).Workspace.ID, id, rid)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": rid, "body": body})
}
