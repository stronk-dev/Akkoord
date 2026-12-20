package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) recordingTuning(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !store.Full(m.Tier) || rec.Parent != 0 || rec.State == "uploading" {
		writeErr(w, 404, "not found")
		return
	}
	status := http.StatusOK
	if r.Method == http.MethodPut {
		if !partsEditor(rec, m.ID) {
			writeErr(w, 403, "uploader or helpers only")
			return
		}
		var q struct {
			AudioRev *int64 `json:"audio_rev"`
			Rev      *int64 `json:"rev"`
			Cents    *int   `json:"cents"`
		}
		if !readJSON(w, r, &q) {
			return
		}
		if q.AudioRev == nil || q.Rev == nil || *q.Rev < 0 || q.Cents == nil || *q.Cents < -100 || *q.Cents > 100 {
			writeErr(w, 400, "audio_rev, rev and cents (-100..100) required")
			return
		}
		s.recAudience(w, r, rec)
		t := store.Tuning{AudioRev: *q.AudioRev, Rev: *q.Rev, Cents: *q.Cents}
		if err := s.st.SetRecordingTuning(r.Context(), m, rec.ID, t); errors.Is(err, store.ErrConflict) {
			status = http.StatusConflict
		} else if err != nil {
			serverErr(w, err)
			return
		}
	}
	t, err := s.st.RecordingTuning(r.Context(), m, rec.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, 404, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, status, t)
}
