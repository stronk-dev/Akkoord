package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// getPrintFor: what a bandmate needs to print for member {id} (Voor wie,
// docs/UX.md §4b4 (d)): their name, part, key and capo per song, their
// paper, and their interface language for the cover and labels. A lid or an invaller asks, for another lid or invaller of the same
// band; only print settings leave the account's document.
func (s *server) getPrintFor(w http.ResponseWriter, r *http.Request) {
	me := member(r)
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if !tierMay(me.Tier, ruleMuziek) {
		writeErr(w, http.StatusForbidden, "printing for a bandmate is for lids and invallers")
		return
	}
	p, err := s.st.PrintProfile(r.Context(), me.Workspace.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}
