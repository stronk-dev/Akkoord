package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Gesprekken (DESIGN §10.10): 1-on-1 conversations across bands. The
// conversation endpoints of talk.go serve them; this file adds the list and
// "Met onze bands verder". A Gesprek is the person's (store/gesprekken.go):
// authorship, reads and notices are the account's, so they are the same in
// every band the person is in, and someone in no band keeps it
// (tiers.go bandlessGesprek).
//
//	GET  /api/gesprekken               my 1-on-1s, newest first (each as a conversation: other, unread, last)
//	POST /api/gesprekken/{id}/bands    "Met onze bands verder": open (or use) a space between our bands → {space, conv}
//	POST /api/members/{id}/gesprek    Bericht: open (or find) the 1-on-1 with a bandmate → {conv}

func (s *server) gesprekRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/gesprekken", s.auth(s.listGesprekken))
	mux.Handle("POST /api/gesprekken/{id}/bands", s.auth(s.gesprekBands))
	mux.Handle("POST /api/members/{id}/gesprek", s.auth(s.gesprekBandmate))
}

// gesprekBandmate: Bericht on a bandmate's card or face. The Gesprek opens
// without a message and without a channel; it reaches the other once
// something is written (store.DirectWithBandmate).
func (s *server) gesprekBandmate(w http.ResponseWriter, r *http.Request) {
	to, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || to <= 0 {
		writeErr(w, http.StatusBadRequest, "bad member")
		return
	}
	conv, err := s.st.DirectWithBandmate(r.Context(), member(r), to)
	switch {
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "blocked", "message": "Je hebt deze persoon geblokkeerd. Deblokkeren kan onder Ik → Instellingen → Contact en blokkeren."})
		return
	case errors.Is(err, store.ErrForbidden):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "for band members", "message": "Een bericht met z'n tweeën kan tussen leden en invallers van de band."})
		return
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "that is you")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"conv": conv})
}

func (s *server) listGesprekken(w http.ResponseWriter, r *http.Request) {
	cs, err := s.st.Directs(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

// gesprekBands: either person takes the 1-on-1 to their bands: the band
// they have open and one the other plays in. Spaces are lid and invaller
// business (403 otherwise); the trust layer applies as for any first contact.
func (s *server) gesprekBands(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	c, err := s.st.Conv(ctx, m, id)
	if err != nil || c.Scope != store.ScopeDirect {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if !s.allowReach(w, r, c.DirectOther(m.Account), "post") {
		return
	}
	p, err := s.st.DirectToBands(ctx, m, id)
	switch {
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your bands blocked each other", "band_blocked": true})
		return
	case errors.Is(err, store.ErrForbidden):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "spaces are for lids and invallers", "message": "Een ruimte tussen bands kan alleen een lid of invaller openen."})
		return
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "closed")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	s.pingPair(ctx, p)
	s.pingConv(r, c)
	writeJSON(w, http.StatusOK, map[string]any{"space": p.Space, "conv": p.Conv, "mode": p.Mode})
}

// pingPair: an accepted first contact went somewhere. A space: its bands
// see it and their bells refetch. A 1-on-1: both people's tabs (in every
// band) refetch the conversation, the Gesprekken list and the bell.
func (s *server) pingPair(ctx context.Context, p store.Pair) {
	if p.Space != 0 {
		s.pingNewSpace(ctx, p.Space)
	}
	if p.Mode == store.PairOnly && p.Conv != 0 {
		for _, a := range s.st.DirectAccountsOf(ctx, p.Conv) {
			s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(p.Conv, 10)})
			s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
		}
	}
}

// pairMode reads the chooser's answer ("" = pair, the default); false
// answered 400.
func pairMode(w http.ResponseWriter, mode string) bool {
	if !store.ValidPairMode(mode) {
		writeErr(w, http.StatusBadRequest, "mode must be pair or bands")
		return false
	}
	return true
}

// pairAnswer is the JSON of an accepted first contact: where it went, and
// for a space also the old "space" field callers used.
func pairAnswer(p store.Pair) map[string]any {
	return map[string]any{"space": p.Space, "conv": p.Conv, "mode": p.Mode}
}
