package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// The person's own account number (E53, DESIGN §10.6): optional, typed
// under Ik → Instellingen → Jij, shown only to whoever owes them (the Pot
// and Wie betaalde wat read handlers, store.PotPayTo and WbwPayTo).
//
//	GET /api/me/rekening   the account's own {iban, name, at}
//	PUT /api/me/rekening   {iban, name}; an empty iban removes it; 400 when the check fails;
//	                       an open Pot that shows or asks for it refreshes live (ibanChanged)
func (s *server) getMyIBAN(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.MyIBAN(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) putMyIBAN(w http.ResponseWriter, r *http.Request) {
	var q struct {
		IBAN string `json:"iban"`
		Name string `json:"name"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if len(q.IBAN) > 64 || len(q.Name) > 400 {
		writeErr(w, http.StatusBadRequest, "too long")
		return
	}
	v, err := s.st.SetMyIBAN(r.Context(), member(r).Account, q.IBAN, q.Name)
	if errors.Is(err, pot.ErrIBAN) {
		writeErr(w, http.StatusBadRequest, "iban")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.ibanChanged(r, member(r).Account)
	writeJSON(w, http.StatusOK, v)
}

// ibanChanged tells the open Pots that show (or ask for) this number to read
// it again: only the receiver's own pages and whoever pays them an open
// transfer (store.IBANAudience). The event carries no number; each page
// reads its Pot, and PotPayTo decides what it shows.
func (s *server) ibanChanged(r *http.Request, acct int64) {
	who, err := s.st.IBANAudience(r.Context(), acct)
	if err != nil {
		return
	}
	for _, ids := range who {
		s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "pot", Client: clientID(r)})
	}
}
