package server

import (
	"context"
	"errors"
	"io"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Only the uploader may preview or retire a source, even if it is shared.
// The session batch remains reachable through the same independent takes.
func (s *server) processSession(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if m.ID != rec.Uploader || !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "only the uploader processes a recording")
		return
	}
	ctx := r.Context()
	plan, err := s.st.PreviewSession(ctx, m, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if r.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, plan)
		return
	}
	var q struct {
		Confirm bool   `json:"confirm"`
		Token   string `json:"token"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if !q.Confirm || q.Token == "" {
		writeErr(w, http.StatusBadRequest, "confirm the session preview")
		return
	}
	if plan.Blocked != "" || plan.Token != q.Token {
		writeErr(w, http.StatusConflict, "stale")
		return
	}
	// Read through the normal local/remote playback path, outside the DB
	// transaction. The token fences any intervening re-render or withdrawal.
	for _, t := range plan.Takes {
		if !s.readableTake(ctx, t) {
			writeErr(w, http.StatusConflict, "take unavailable")
			return
		}
	}
	s.recAudience(w, r, rec)
	err = s.st.ProcessSession(ctx, m, id, q.Token)
	if errors.Is(err, store.ErrStale) || errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusConflict, "stale")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.cleanupRecordings(s.jobs.ctx, plan.Cleanup)
	s.cleanRetiredParts(s.jobs.ctx, false)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) readableTake(ctx context.Context, t store.RetainedTake) bool {
	f, err := s.original(ctx, t.ID, t.Ext)
	if err != nil {
		return false
	}
	defer f.Close()
	if n, err := f.Seek(0, io.SeekEnd); err != nil || n != t.Size {
		return false
	}
	if _, err := f.Seek(-1, io.SeekEnd); err != nil {
		return false
	}
	var last [1]byte
	_, err = io.ReadFull(f, last[:])
	return err == nil
}
