package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) adminInviteChain(w http.ResponseWriter, r *http.Request) {
	rows, err := s.st.InviteChain(r.Context())
	if err != nil {
		adminErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rows)
}

func (s *server) adminChangeInviteChain(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var change store.InviteChange
	if !readJSON(w, r, &change) {
		return
	}
	ids, err := s.st.ChangeInviteChain(r.Context(), s.actor(r), id, change)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, 400, "Kies een geldige actie en een geheel aantal van nul of meer.")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	for _, acct := range ids {
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"})
	}
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}
