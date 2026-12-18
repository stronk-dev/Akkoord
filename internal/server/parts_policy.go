package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func partsPolicyError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrConflict):
		writeErr(w, 400, "invalid Partijen policy or workspace")
	case errors.Is(err, store.ErrStale):
		writeErr(w, 409, "Partijen policy changed")
	default:
		adminErr(w, err)
	}
}

// POST previews the impact of a proposed server default or band override.
// A PUT is conditional on the revision used to compute that preview.
func (s *server) adminPartsPolicy(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Band   *int64  `json:"band"`
		Policy *string `json:"policy"`
		Rev    int64   `json:"rev"`
	}
	ctx := r.Context()
	gen := s.partGeneration()
	if r.Method != http.MethodGet {
		if !readJSON(w, r, &q) {
			return
		}
		if q.Band == nil || q.Policy == nil {
			writeErr(w, 400, "band and policy required")
			return
		}
		if r.Method == http.MethodPost {
			preview, err := s.st.PreviewPartsPolicy(ctx, *q.Band, *q.Policy, gen)
			if err != nil {
				partsPolicyError(w, err)
				return
			}
			writeJSON(w, 200, preview)
			return
		}
		if err := s.st.SetPartsPolicy(ctx, s.actor(r), *q.Band, *q.Policy, q.Rev, gen); err != nil {
			partsPolicyError(w, err)
			return
		}
		if s.parts != nil {
			s.parts.signal()
		}
		s.adminChanged()
	}
	report, err := s.st.PartsPolicy(ctx, gen)
	if err != nil {
		serverErr(w, err)
		return
	}
	if r.Method == http.MethodPut {
		for _, b := range report.Bands {
			if s.st.PartsAllowed(b.ID) && (*q.Band == b.ID || (*q.Band == 0 && b.Override == "")) {
				s.hub.publish(b.ID, liveEvent{Type: "changed", Topic: "recordings", Path: "/api/recordings/parts-policy"})
			}
		}
	}
	writeJSON(w, 200, report)
}
