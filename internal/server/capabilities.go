package server

import (
	"context"
	"log/slog"
	"net/http"
)

func (s *server) refreshFeatures(ctx context.Context) {
	var gen int64
	if s.recDir != "" {
		gen = s.partGeneration()
	}
	changed, err := s.st.RefreshFeatures(ctx, gen, s.mediaFF())
	if err != nil && ctx.Err() == nil {
		slog.Error("refresh plan permissions", "err", err)
	}
	if changed && s.parts != nil {
		s.parts.signal()
	}
}
func (s *server) featuresChanged() {
	if s.jobs != nil {
		s.jobs.signal()
		if !s.ffEnabled() && !s.mediaFF() {
			s.refreshFeatures(s.jobs.ctx)
		}
	}
}
func planDenied(w http.ResponseWriter, cap string) {
	writeJSON(w, http.StatusForbidden, map[string]any{"error": "plan", "capability": cap})
}

func (s *server) fileAllowed(w http.ResponseWriter, r *http.Request, size, limit int64) bool {
	n, err := s.st.MaxFile(r.Context(), member(r).Workspace.ID, limit)
	if err != nil {
		serverErr(w, err)
		return false
	}
	if size <= 0 || n > 0 && size > n {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]any{"error": "file too large", "max": n})
		return false
	}
	return true
}
func (s *server) videoAllowed(w http.ResponseWriter, r *http.Request) bool {
	f, err := s.st.Features(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return false
	}
	if !f.Video {
		planDenied(w, "video")
		return false
	}
	return true
}
