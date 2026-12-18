package server

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// By default all installations queue eligible recordings. The regular encoder cannot
// claim this kind, including when a separate worker is absent.
func (s *server) startParts() {
	if s.fakeParts || s.stems != nil {
		j := newJobRunner(s)
		j.kinds = []string{"parts"}
		j.runner = store.LocalRunner{Store: s.st, ID: "fake-parts", Kinds: j.kinds, Limit: 1, Worker: true}
		s.parts = j
	}
	if s.remote == nil {
		// Without a storage worker we still need to sweep retired local
		// sets after bulk deletion and an interrupted installation.
		s.jobs.wg.Add(1)
		go func() {
			defer s.jobs.wg.Done()
			ticker := time.NewTicker(time.Minute)
			defer ticker.Stop()
			for {
				s.cleanRetiredParts(s.jobs.ctx, false)
				if !s.ffEnabled() && !s.mediaFF() {
					s.refreshFeatures(s.jobs.ctx)
				}
				select {
				case <-s.jobs.ctx.Done():
					return
				case <-ticker.C:
				}
			}
		}()
	}
	s.scheduleParts(0)
	if s.stems != nil {
		s.stems.start(s)
	}
	if s.fakeParts && s.parts != nil {
		// The test stand-in splits on this server; machines may join in.
		s.parts.wg.Add(1)
		go s.parts.work()
	}
}

func (s *server) partGeneration() int64 {
	if s.stems != nil && !s.fakeParts {
		return stemsGeneration
	}
	return 1
}

func (s *server) scheduleParts(id int64) {
	gen := s.partGeneration()
	if err := s.st.ScheduleParts(s.jobs.ctx, id, gen); err != nil {
		if s.jobs.ctx.Err() == nil {
			slog.Error("scheduling parts", "err", err)
		}
		return
	}
	if s.parts != nil {
		s.parts.signal()
	}
}
func (s *server) jobLane(q *job) *jobRunner {
	if q.Kind == "parts" {
		return s.parts
	}
	return s.jobs
}

type partStatus struct {
	Reason    string  `json:"reason,omitempty"`
	State     string  `json:"state"`
	Available bool    `json:"available"`
	Progress  float64 `json:"progress"`
	Retry     bool    `json:"retry"`
	Request   bool    `json:"request"`
	Model     string  `json:"model,omitempty"`
	Gen       int64   `json:"gen,omitempty"`
	Bytes     int64   `json:"bytes,omitempty"`
	MadeAt    int64   `json:"made_at,omitempty"`
}

func (s *server) hasParts(rec store.Recording) bool {
	return rec.PartsModel != "" && (rec.PartsModel != fakeModel || s.fakeParts)
}

func partsEditor(rec store.Recording, id int64) bool {
	return rec.Uploader == id || slices.Contains(rec.Helpers, id)
}

func (s *server) visibleParts(w http.ResponseWriter, r *http.Request, rec store.Recording) (store.PartSet, bool) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, 403, "members only")
		return store.PartSet{}, false
	}
	p, err := s.st.Parts(r.Context(), m.Workspace.ID, rec.ID, m.ID)
	if errors.Is(err, sql.ErrNoRows) {
		writeErr(w, 404, "not found")
		return p, false
	}
	if err != nil {
		serverErr(w, err)
		return p, false
	}
	// A test instance restarted normally must not offer mock outputs.
	if p.Model == fakeModel && !s.fakeParts {
		p = store.PartSet{State: p.State, AudioRev: p.AudioRev}
	}
	return p, true
}

// GET /api/recordings/{id}/parts. POST starts deferred work or retries a failed job.
// Never expose worker diagnostics, storage identifiers or private source IDs.
func (s *server) recordingParts(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	p, ok := s.visibleParts(w, r, rec)
	if !ok {
		return
	}
	m := member(r)
	editor := partsEditor(rec, m.ID)
	caps, err := s.st.Features(r.Context(), m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	allowed := s.st.PartsAllowed(m.Workspace.ID) && caps.Parts != "off"
	if r.Method == http.MethodPost {
		if !editor {
			writeErr(w, 403, "not allowed")
			return
		}
		if caps.Parts == "off" {
			planDenied(w, "parts")
			return
		}
		if !allowed || !s.partsAvailable() {
			writeErr(w, 409, "no worker")
			return
		}
		// Partijen count against the band's storage: no new work while full.
		if full, err := s.st.StorageFull(r.Context(), m.Workspace.ID); err != nil || full {
			if err != nil {
				serverErr(w, err)
				return
			}
			writeJSON(w, http.StatusInsufficientStorage, map[string]any{"error": "quota", "capability": "parts", "quota": true})
			return
		}
		err := s.st.RequestParts(r.Context(), m.Workspace.ID, rec.ID, m.ID, p.AudioRev, s.partGeneration())
		if errors.Is(err, store.ErrStale) {
			writeErr(w, 409, "cannot retry")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		s.recAudience(w, r, rec)
		s.parts.signal()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	v := partStatus{State: "queued", Available: allowed && s.partsAvailable()}
	switch {
	case p.Key != "":
		v.State, v.Progress, v.Gen, v.Model, v.Bytes, v.MadeAt = "ready", 1, p.Gen, p.Model, p.Bytes, p.MadeAt
	case caps.Parts == "off":
		v.Reason = "plan"
	case !allowed:
		// Inactive bands may still have queued work from an earlier scope.
	case (p.State == "deferred" || p.State == "queued") && s.storageFull(r.Context(), m.Workspace.ID):
		v.State, v.Reason = "deferred", "quota" // waits until the band has room again
	case p.State == "deferred":
		v.State, v.Request = "deferred", editor && v.Available
	case p.State == "failed":
		if editor {
			v.State, v.Retry = "failed", v.Available
		} else {
			v.Available = false
		}
	case p.State == "leased" && s.parts != nil:
		v.State = "running"
		s.parts.mu.Lock()
		if cur := s.parts.cur; cur != nil && cur.ID == p.JobID && cur.attempt == p.Attempt {
			v.Progress = cur.Progress
		}
		s.parts.mu.Unlock()
	}
	writeJSON(w, 200, v)
}

// A request owns its reader. Seek at the current position preserves S3's
// streaming response. SectionReader fences every range to this file.
type partReader struct{ io.ReadSeeker }

func (f partReader) ReadAt(buf []byte, off int64) (int, error) {
	if _, err := f.Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	return io.ReadFull(f, buf)
}

func (s *server) servePart(w http.ResponseWriter, r *http.Request, rec store.Recording, name string) {
	p, ok := s.visibleParts(w, r, rec)
	if !ok {
		return
	}
	file, ok := p.Files[name]
	if !ok || file.Size <= 0 || file.Offset < 0 || file.Offset > p.Bytes-file.Size || !slices.Contains(partNames, name) {
		writeErr(w, 404, "part not found")
		return
	}
	f, err := s.openParts(r.Context(), p)
	if err != nil {
		audioReadError(w, err)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", file.MIME)
	w.Header().Set("Cache-Control", "private, no-store")
	disposition := "inline"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	w.Header().Set("Content-Disposition", fmt.Sprintf(`%s; filename="akkoord-%d-%s.%s"`, disposition, rec.ID, name, file.Ext))
	http.ServeContent(w, r, "", time.Time{}, io.NewSectionReader(partReader{f}, file.Offset, file.Size))
}

var partNames = []string{"vocals", "drums", "bass", "rest", "no-vocals", "no-drums", "no-bass", "no-rest"}

// For jobs that run without a browser session, visibility is enforced on
// every listener's status request, audio request and live event instead.
func (s *server) runParts(ctx context.Context, c store.Job, q *job) error {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Hour)
	defer cancel()
	p, err := s.st.Parts(ctx, c.Workspace, c.Recording, 0)
	if err != nil {
		return err
	}
	if p.Gen >= c.Input.Gen {
		return nil
	} // committed before a restart
	if !s.fakeParts {
		return errGone
	}
	return s.fakeSplit(ctx, c, q, p)
}
