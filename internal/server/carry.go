package server

import (
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Personal material by the owner's consent (V14, DESIGN §9f). Ik →
// Instellingen → Jij in {band} → *Als de band verhuist*: the member's own
// private recordings, personal grip collecties and private pen in this band
// travel with a move only when the member switched it on here themselves.
// The routes act on the session's own member and take no member id, so no
// lid, operator or admin can tick for anyone. On a server that received a
// band, the same row tells a claimed seat what the bundle holds for it and
// when it arrives; the sweep below hands it over once the claim is settled.

func (s *server) carryRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/carry", s.auth(s.getCarry))
	mux.Handle("PUT /api/me/carry", s.auth(s.putCarry))
	go s.sweepCarry()
	go s.sweepRules()
}

// sweepRules keeps every standing weekly rehearsal's dates twelve weeks
// ahead (M25), also for bands nobody opened the planner of lately.
func (s *server) sweepRules() {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			if err := s.st.ExtendRules(contextBG(), 0, ""); err != nil {
				slog.Error("weekly rules", "err", err)
			}
		}
	}
}

func (s *server) getCarry(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	c, err := s.st.Carry(r.Context(), m.Workspace.ID, m.ID)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err == nil && c.Held != nil && c.Held.From == 0 {
		// Nobody can refuse the claim any more: hand it over now rather
		// than at the next sweep, so the row shows the member's own items.
		if _, err = s.st.SettleCarry(r.Context()); err == nil {
			c, err = s.st.Carry(r.Context(), m.Workspace.ID, m.ID)
		}
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *server) putCarry(w http.ResponseWriter, r *http.Request) {
	var q struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.On == nil {
		writeErr(w, http.StatusBadRequest, "on")
		return
	}
	m := member(r)
	if err := s.st.SetCarry(r.Context(), m.Workspace.ID, m.ID, *q.On); errors.Is(err, store.ErrCarry) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	} else if err != nil {
		serverErr(w, err)
		return
	}
	s.getCarry(w, r)
}

// sweepCarry hands held material to seats whose claim settled (the refusal
// day ended); a claim with nobody to refuse it settles at once (store.Join).
func (s *server) sweepCarry() {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			if _, err := s.st.SettleCarry(contextBG()); err != nil {
				slog.Error("seat carry", "err", err)
			}
		}
	}
}
