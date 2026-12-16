package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) recordingChanges(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	if rec.Parent != 0 || !store.Full(member(r).Tier) {
		writeErr(w, 404, "not found")
		return
	}
	changes, err := s.st.RecordingChanges(r.Context(), member(r), rec)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"rev": rec.Rev, "history": changes})
}

func (s *server) reviewRecording(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	if rec.Parent != 0 || !store.Full(member(r).Tier) {
		writeErr(w, 404, "not found")
		return
	}
	var q struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	err := s.st.ReviewRecording(r.Context(), member(r), rec.ID, q.Rev)
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "stale")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
