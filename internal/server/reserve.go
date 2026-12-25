package server

import (
	"net/http"
)

// Achter de hand (W74, I15; DESIGN §4 "Achter de hand"): the band's one
// reserve list, shown under every set. Lid and invaller (rule muziek);
// aanhang reaches no setlist route. No revision: the mark is not song text,
// and a set's own adds and leave-outs for its evening are saved with the set
// (setBody.Reserve). The live "setlists" topic tells open set pages.
//
//	GET    /api/setlists/reserve        -> {songs: [{song, by, at}]}
//	PUT    /api/setlists/reserve/{id}   -> 204 (the song is on the list)
//	DELETE /api/setlists/reserve/{id}   -> 204 (the song is off it)
//	GET    /api/setlists/{id}/reserve-subs -> {subs: [{name, songs}]} a lid: the
//	       invallers of the set's gig with their werklijst (M44), so Podium marks
//	       the reserve songs they did not prepare
func (s *server) reserveRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/setlists/{id}/reserve-subs", s.auth(s.reserveSubs))
	mux.Handle("GET /api/setlists/reserve", s.auth(s.getReserve))
	mux.Handle("PUT /api/setlists/reserve/{id}", s.auth(s.putReserve))
	mux.Handle("DELETE /api/setlists/reserve/{id}", s.auth(s.putReserve))
}

func (s *server) getReserve(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.Reserve(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": list})
}

func (s *server) putReserve(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.SetReserve(r.Context(), member(r), id, r.Method == http.MethodPut); err != nil {
		storeErr(w, err) // not a live song of this band: 404
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) reserveSubs(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	if _, err := s.st.Setlist(r.Context(), ws, id); err != nil {
		storeErr(w, err)
		return
	}
	subs, err := s.st.SubWorklists(r.Context(), ws, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"subs": subs})
}
