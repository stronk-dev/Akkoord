package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The jam board (DESIGN §7.0.3, store/nightplaces.go): the host moves a
// player into a round by tap.
//
//	PUT    /api/scene/events/{id}/places {step, instrument, player}  set a place: player = an RSVP id,
//	                                                                  minus a walk-in id, or 0 ("Open laten")
//	DELETE /api/scene/events/{id}/places?step=&instrument=           back to the rotation ("Automatisch")
//
// The event page (GET /api/scene/events/{id}) carries "places" for the
// night's hosts only, beside "walkins". Only the hosts hear about a change.
func (s *server) nightPlaceRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/scene/events/{id}/places", s.auth(s.putNightPlace))
	mux.Handle("DELETE /api/scene/events/{id}/places", s.auth(s.clearNightPlace))
}

// pingHosts: the night's hosts reload their board (players never see it).
func (s *server) pingHosts(r *http.Request, e store.SceneEvent) {
	ev := liveEvent{Type: "changed", Topic: "scene", Path: "/api/scene/events/" + strconv.FormatInt(e.ID, 10), Client: clientID(r)}
	if e.Band == 0 {
		s.hub.publishAccount(e.HostAccount, ev)
	} else {
		s.hub.publish(e.Band, ev)
	}
}

func (s *server) putNightPlace(w http.ResponseWriter, r *http.Request) {
	v, ok := s.walkInHost(w, r)
	if !ok {
		return
	}
	var req struct {
		Step       string `json:"step"`
		Instrument string `json:"instrument"`
		Player     int64  `json:"player"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.SetNightPlace(r.Context(), v.e.ID, member(r).Account, req.Step, req.Instrument, req.Player)
	switch {
	case errors.Is(err, store.ErrNightPlace):
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, store.ErrLimit):
		writeErr(w, http.StatusConflict, "too many places")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.pingHosts(r, v.e)
	places, err := s.st.NightPlaces(r.Context(), v.e.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"places": places})
}

func (s *server) clearNightPlace(w http.ResponseWriter, r *http.Request) {
	v, ok := s.walkInHost(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	if err := s.st.ClearNightPlace(r.Context(), v.e.ID, q.Get("step"), q.Get("instrument")); err != nil {
		serverErr(w, err)
		return
	}
	s.pingHosts(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}
