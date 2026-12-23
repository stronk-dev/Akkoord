package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) adminUpdate(w http.ResponseWriter, r *http.Request) {
	var request store.UpdateRequest
	if r.Method == http.MethodPost {
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		d.DisallowUnknownFields()
		if d.Decode(&request) != nil || d.Decode(new(any)) != io.EOF || request.Action == "" || request.Action == "status" {
			writeErr(w, 400, "invalid update request")
			return
		}
		// Taking the decision (claim) needs a fresh sign-in: adminOnly
		// asks for one on every admin route (FreshStrict).
	} else {
		request.Action = "status"
	}
	s.updateSignal(r.Context())
	v, err := s.st.Update(r.Context(), s.actor(r), store.UpdateCommand{UpdateRequest: request})
	switch {
	case errors.Is(err, store.ErrNotFound):
		http.NotFound(w, r)
	case errors.Is(err, store.ErrUpdateRequest):
		writeErr(w, 400, "invalid update request")
	case errors.Is(err, store.ErrStale), errors.Is(err, store.ErrUpdateBusy):
		writeErr(w, 409, "stale revision")
	case err != nil:
		serverErr(w, err)
	default:
		if r.Method == http.MethodPost {
			s.adminViewChanged()
		}
		if st, ok := v.(store.UpdateStatus); ok {
			st.Backup = s.updateBackup(r.Context())
			st.Found = s.newVersion(r.Context())
			v = st
		}
		writeJSON(w, 200, v)
	}
}

func (s *server) admitActivity(w http.ResponseWriter, r *http.Request, why string) bool {
	s.admissions.Add(1)
	if err := s.st.AdmitActivity(r.Context(), why); err != nil {
		s.admissions.Add(-1)
		if errors.Is(err, store.ErrUpdateBusy) {
			w.Header().Set("Retry-After", "20")
			writeErr(w, 503, "temporarily unavailable")
		} else {
			serverErr(w, err)
		}
		return false
	}
	return true
}

func (s *server) beginBackup(ctx context.Context, b *backupService) bool {
	if !b.begin() {
		return false
	}
	if err := s.st.AdmitActivity(ctx, "work"); err != nil {
		b.end()
		return false
	}
	return true
}

func (s *server) updateSignal(ctx context.Context) {
	// An expired app signal prevents authorization.
	_ = s.st.UpdatePulse(ctx, s.updateActivity)
}

func (s *server) updateActivity() string {
	if s.admissions.Load() > 0 || s.auditRunning.Load() {
		return "work"
	}
	if b := s.backups; b != nil {
		b.mu.Lock()
		running := b.running || b.anyBusy()
		b.mu.Unlock()
		if running {
			return "work"
		}
	}
	now := time.Now()
	state := ""
	s.presenting.Lock()
	for _, p := range s.presenting.active {
		if p.until.After(now) {
			state = "session"
			break
		}
	}
	s.presenting.Unlock()
	s.leads.Lock()
	for _, p := range s.leads.leases {
		if p.until.After(now) {
			state = "session"
			break
		}
	}
	s.leads.Unlock()
	s.streams.mu.RLock()
	for c := range s.streams.conns {
		if c.pres.Doing == "record" {
			state = "recording"
			break
		}
	}
	s.streams.mu.RUnlock()
	return state
}

// updateBackup is the backup state the update card's hint follows, read with
// every status so it changes once a backup is made: ok, stale or none.
func (s *server) updateBackup(ctx context.Context) string {
	b := s.backupTruth(ctx)
	switch {
	case !b.Configured:
		return "none"
	case b.Stale:
		return "stale"
	}
	return "ok"
}
