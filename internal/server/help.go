package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Hoe werkt dit? per place (F17, I20 design §7; store/help.go). The words
// live in the app (nl.json help.{place}.*); the server only remembers the
// setting and which places opened their explanation by itself, so it opens
// once per person per place on every device. Every tier and an account in
// no band (tiers.go personalRoutes and bandlessRoutes).
//
//	GET  /api/me/help              {auto, seen: [place…]}
//	PUT  /api/me/help {auto}       the setting "Uitleg bij het eerste bezoek"
//	POST /api/me/help/seen {place} the explanation of place opened by itself

func (s *server) helpRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/help", s.auth(s.getHelp))
	mux.Handle("PUT /api/me/help", s.auth(s.putHelp))
	mux.Handle("POST /api/me/help/seen", s.auth(s.helpSeen))
}

func (s *server) getHelp(w http.ResponseWriter, r *http.Request) {
	auto, seen, err := s.st.HelpState(r.Context(), member(r).Account)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "help")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"auto": auto, "seen": seen})
}

func (s *server) putHelp(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Auto *bool `json:"auto"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Auto == nil {
		writeErr(w, http.StatusBadRequest, "auto is required")
		return
	}
	if err := s.st.SetHelpAuto(r.Context(), member(r).Account, *req.Auto); err != nil {
		writeErr(w, http.StatusInternalServerError, "help")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"auto": *req.Auto})
}

func (s *server) helpSeen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Place string `json:"place"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	switch err := s.st.MarkHelpSeen(r.Context(), member(r).Account, req.Place); {
	case errors.Is(err, store.ErrHelpPlace):
		writeErr(w, http.StatusBadRequest, "place")
	case err != nil:
		writeErr(w, http.StatusInternalServerError, "help")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}
