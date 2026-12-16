package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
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

// listSongs: the band's repertoire; archived=1: the songs taken out of it.
func (s *server) listSongs(w http.ResponseWriter, r *http.Request) {
	out, err := s.st.Songs(r.Context(), member(r).Workspace.ID, r.URL.Query().Get("archived") == "1")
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
	writeJSON(w, http.StatusCreated, songOut(d))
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
	writeJSON(w, http.StatusOK, songOut(d))
}

// putSong saves a new revision on top of base (the head revision the client
// edited). A stale base answers 409 with the current document.
func (s *server) putSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Body       string `json:"body"`
		Base       int64  `json:"base"`
		Checkpoint bool   `json:"checkpoint"`
		Label      string `json:"label"`
		Sheet      *struct {
			ID     int64  `json:"id"`
			Rev    int64  `json:"rev"`
			Chords []Grip `json:"chords"`
		} `json:"sheet"`
	}
	if !readJSON(w, r, &req) || !validSongBody(w, req.Body) {
		return
	}
	if len(req.Label) > 80 || !utf8.ValidString(req.Label) {
		writeErr(w, http.StatusBadRequest, "label too long")
		return
	}
	m := member(r)
	var sheet *store.Sheet
	if sh := req.Sheet; sh != nil {
		_, body, msg := (&sheetReq{Chords: sh.Chords}).validate()
		if msg != "" {
			writeErr(w, http.StatusBadRequest, msg)
			return
		}
		sheet = &store.Sheet{ID: sh.ID, Rev: sh.Rev, Body: body}
	}
	d, err := s.st.SaveSongWithSheet(r.Context(), m.Workspace.ID, id, req.Base, m.ID, req.Body, req.Checkpoint, sheet, req.Label)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": songOut(d)})
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, songOut(d))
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
	if _, err := s.st.Song(r.Context(), member(r).Workspace.ID, id); errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found") // another band's song: no empty history either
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

// songOut flattens the embedded sheet like the sheets API does.
func songOut(d store.SongDoc) map[string]any {
	b, _ := json.Marshal(d)
	var m map[string]any
	json.Unmarshal(b, &m)
	if d.Sheet != nil {
		m["sheet"] = sheetOut(*d.Sheet)
	}
	return m
}

func (s *server) patchSong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !slices.Contains(store.Statuses, req.Status) {
		writeErr(w, http.StatusBadRequest, "unknown status")
		return
	}
	ws := member(r).Workspace.ID
	if err := s.st.SetSongStatus(r.Context(), ws, id, req.Status); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		serverErr(w, err)
		return
	}
	d, err := s.st.Song(r.Context(), ws, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, songOut(d))
}

// getMyView: the member's own view of a song (Bekijken): {semis, capo}.
func (s *server) getMyView(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	v, err := s.st.MySongView(r.Context(), m.Workspace.ID, m.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// putMyView stores the member's own view of a song; {semis: 0} clears it.
// Nobody else sees it and the song itself never changes.
func (s *server) putMyView(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req store.SongView
	if !readJSON(w, r, &req) {
		return
	}
	if req.Semis < -11 || req.Semis > 11 || (req.Capo != nil && (*req.Capo < 0 || *req.Capo > 12)) {
		writeErr(w, http.StatusBadRequest, "semis -11..11, capo 0..12")
		return
	}
	req.Song = 0
	m := member(r)
	err := s.st.SetMySongView(r.Context(), m.Workspace.ID, m.ID, id, req)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, req)
}

// listMyViews: all of the member's song views in this band (setlists add them on stage).
func (s *server) listMyViews(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out, err := s.st.MySongViews(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}
