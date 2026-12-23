package server

import (
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Claiming a seat (V12, store/seatclaim.go, DESIGN §9f).
//
//	POST /api/members/{id}/seat-claim   lid, fresh session: the one open code for that
//	                                    unclaimed seat → {token, path, expires}; a new one
//	                                    stops the old. The code is in this answer only.
//
// The person opens /i/{token}: GET /api/invites/{token} names the seat
// ({seat, tier}), POST /api/join binds the signed-in account or a new one
// (age16). The operator makes the first code with `akkoord claim-seat`.
func (s *server) createSeatClaim(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "only a lid hands out a seat")
		return
	}
	// It hands someone a seat with its history (and maybe a lid's say): as
	// a credential change, only from a session that proved itself lately.
	if !s.fresh(w, r) {
		return
	}
	tok, err := s.st.CreateSeatClaim(r.Context(), m.Workspace.ID, m.ID, id, store.SeatClaimTTL)
	switch {
	case errors.Is(err, store.ErrSeat):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "not_seat": true})
		return
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "only a lid hands out a seat")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "members"}) // the open links list
	writeJSON(w, http.StatusOK, map[string]any{"token": tok, "path": "/i/" + tok, "expires": time.Now().Add(store.SeatClaimTTL).Unix(),
		"expires_in_days": int(store.SeatClaimTTL.Hours() / 24), "waits": s.st.SeatClaimWaits(r.Context(), m.Workspace.ID, m.ID, id)})
}
