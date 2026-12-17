package server

import (
	"context"
	"errors"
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

var errPlanLimit = errors.New("upload exceeds quota")

// Photo and recording POSTs can compete for the same last megabyte.
// Check the plan and insert the reservation under one server-wide lock.
// Never hold the lock while copying bytes or sending a response.
func (s *server) reserveUpload(w http.ResponseWriter, r *http.Request, size int64, media bool, reserve func() error) error {
	var mediaLimit int64
	if media {
		mediaLimit = s.mediaQuota
	}
	s.recAdmission.Lock()
	q, err := s.st.UploadQuota(r.Context(), member(r).Workspace.ID, mediaLimit)
	var denied map[string]any
	if err == nil {
		switch {
		case media && q.MediaLimit > 0 && size > q.MediaLimit-q.MediaUsed:
			denied = map[string]any{"error": "quota", "used": q.MediaUsed, "max": q.MediaLimit}
		case q.Limit > 0 && size > q.Limit-q.Used:
			if media {
				denied = map[string]any{"error": "quota", "used": q.Used, "max": q.Limit, "plan": true}
			} else {
				denied = map[string]any{"error": "band storage quota", "quota": q.Limit, "used": q.Used}
			}
		default:
			err = reserve()
		}
	}
	s.recAdmission.Unlock()
	if denied != nil {
		writeJSON(w, http.StatusInsufficientStorage, denied)
		return errPlanLimit
	}
	return err
}
