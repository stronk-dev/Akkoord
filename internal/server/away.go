package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Afwezig (M27, band leader 25 Dec 2026; the rules are store/away.go): one
// personal period away, entered in Ik → Mijn agenda, counts as kan niet in
// every band (each sees only "afwezig") and for invalwerk; per band it can
// be switched off (Telt hier niet). The person's own, in every tier.
//
//	GET    /api/me/afwezig            {away: [{id, from, to}], bands: [{member, band, slug, counts}], max_days}
//	POST   /api/me/afwezig            {from, to?}  a day or a period (merged)
//	DELETE /api/me/afwezig/{id}       remove one period
//	PUT    /api/me/afwezig/band       {member, counts}  one of the person's own memberships
//	(each answers like GET)

func (s *server) awayRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/afwezig", s.auth(s.getAway))
	mux.Handle("POST /api/me/afwezig", s.auth(s.addAway))
	mux.Handle("DELETE /api/me/afwezig/{id}", s.auth(s.deleteAway))
	mux.Handle("PUT /api/me/afwezig/band", s.auth(s.putAwayBand))
}

func (s *server) awayState(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	writeJSON(w, http.StatusOK, map[string]any{"away": s.st.AwayRanges(ctx, m.Account), "bands": s.st.AwayBands(ctx, m.Account),
		"max_days": store.AwayRangeMaxDays})
}

func (s *server) getAway(w http.ResponseWriter, r *http.Request) { s.awayState(w, r) }

func (s *server) addAway(w http.ResponseWriter, r *http.Request) {
	var req struct{ From, To string }
	if !readJSON(w, r, &req) {
		return
	}
	switch err := s.st.AddAwayRange(r.Context(), member(r).Account, req.From, req.To); {
	case errors.Is(err, store.ErrAwayRange):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "code": "range"})
	case errors.Is(err, store.ErrAwayMax):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "max"})
	case err != nil:
		serverErr(w, err)
	default:
		s.awayChanged(r)
		s.awayState(w, r)
	}
}

func (s *server) deleteAway(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteAwayRange(r.Context(), member(r).Account, id); err != nil {
		storeErr(w, err)
		return
	}
	s.awayChanged(r)
	s.awayState(w, r)
}

func (s *server) putAwayBand(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Member int64 `json:"member"`
		Counts bool  `json:"counts"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.SetAwayCounts(r.Context(), member(r).Account, req.Member, req.Counts); err != nil {
		storeErr(w, err)
		return
	}
	s.awayChanged(r)
	s.awayState(w, r)
}

// awayChanged pings every band of the person: their planners reread (no path, no person).
func (s *server) awayChanged(r *http.Request) {
	for _, b := range s.st.AwayBands(r.Context(), member(r).Account) {
		s.hub.publish(b.WS, liveEvent{Type: "changed", Topic: "planner"})
	}
}
