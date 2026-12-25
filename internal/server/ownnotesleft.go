package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Ik → Eigen aantekeningen (E93, leader 22 Dec, C21): the own notes a
// former membership handed to the person (store/ownnotesleft.go). The
// account's own, in any tier and in no band at all; nothing here reaches a
// band or is announced to one.
//
//	GET    /api/me/aantekeningen                      [{id, band, left_at, eigen_inkt: [{song, title, strokes (count), updated_at}], kanttekeningen: [{song, title, section, nth, text, …}], back}]
//	DELETE /api/me/aantekeningen/{id}                 everything of that entry
//	DELETE /api/me/aantekeningen/{id}?kind=note|ink&i=N&at=T   one item; 409 when it changed meanwhile
//	POST   /api/me/aantekeningen/{id}/terug           back on the charts as own private notes → {left}; 409 when not reading that band
//	GET    /api/me/notities                           this band's own words (M54): {songs: [{id, song, title, text, at}], pad: [{id, night, day, part, kind, body, at}]}

func (s *server) ownNotesLeftRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/aantekeningen", s.auth(s.listKeptNotes))
	mux.Handle("DELETE /api/me/aantekeningen/{id}", s.auth(s.dropKeptNotes))
	mux.Handle("POST /api/me/aantekeningen/{id}/terug", s.auth(s.restoreKeptNotes))
	mux.Handle("GET /api/me/notities", s.auth(s.listOwnWords))
}

// listOwnWords: Ik → Mijn notities, the member's own sheet notes and own
// kladblok lines in this band (M54). Only the member's own; nobody else's.
func (s *server) listOwnWords(w http.ResponseWriter, r *http.Request) {
	o, err := s.st.OwnWordsOf(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, o)
}

// ownNotesLeftRoutesList: the routes above, for the gates (tiers.go).
var ownNotesLeftRoutesList = []string{
	"GET /api/me/aantekeningen", "DELETE /api/me/aantekeningen/{id}", "POST /api/me/aantekeningen/{id}/terug",
}

func (s *server) listKeptNotes(w http.ResponseWriter, r *http.Request) {
	ks, err := s.st.OwnNotesKept(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := make([]store.KeptView, 0, len(ks))
	for _, k := range ks {
		out = append(out, k.View())
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) keptErr(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrGone):
		writeErr(w, http.StatusConflict, "changed")
	case errors.Is(err, store.ErrNotBack):
		writeErr(w, http.StatusConflict, "not reading that band")
	default:
		serverErr(w, err)
	}
	return false
}

func (s *server) dropKeptNotes(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	i, _ := strconv.Atoi(q.Get("i"))
	at, _ := strconv.ParseInt(q.Get("at"), 10, 64)
	if s.keptErr(w, s.st.DropKept(r.Context(), member(r).Account, id, q.Get("kind"), i, at)) {
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *server) restoreKeptNotes(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	_, left, err := s.st.RestoreKept(r.Context(), member(r).Account, id)
	if s.keptErr(w, err) {
		writeJSON(w, http.StatusOK, map[string]int{"left": left})
	}
}
