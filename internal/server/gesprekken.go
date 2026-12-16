package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Gesprekken (DESIGN §10.10): 1-on-1 conversations across bands. The
// conversation endpoints of talk.go serve them; this file adds the list,
// "Met onze bands verder", and asHat, which makes every conversation and
// message endpoint act as the person's hat in a 1-on-1 (the member they
// speak as there), so authorship, reads and notices are the same in every
// band the person is in.
//
//	GET  /api/gesprekken               my 1-on-1s, newest first (each as a conversation: other, unread, last)
//	POST /api/gesprekken/{id}/bands    "Met onze bands verder": open (or use) a space between our bands → {space, conv}

func (s *server) gesprekRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/gesprekken", s.auth(s.listGesprekken))
	mux.Handle("POST /api/gesprekken/{id}/bands", s.auth(s.asHat(s.gesprekBands, false)))
}

// asHat: on a 1-on-1 (by conversation id, or by message id with byMessage),
// the request's member becomes the person's hat there. Anything else passes
// as it is; the store's audience rule still decides.
func (s *server) asHat(h http.HandlerFunc, byMessage bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if id, err := strconv.ParseInt(r.PathValue("id"), 10, 64); err == nil && id > 0 {
			conv := id
			if byMessage {
				conv = s.st.MessageConv(r.Context(), id)
			}
			if hat, ok := s.st.DirectHat(r.Context(), conv, member(r).Account); ok {
				r = r.WithContext(context.WithValue(r.Context(), ctxKey{}, hat))
			}
		}
		h(w, r)
	}
}

func (s *server) listGesprekken(w http.ResponseWriter, r *http.Request) {
	cs, err := s.st.Directs(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

// gesprekBands: either person takes the 1-on-1 to their bands. Spaces are
// lid and invaller business (403 otherwise); the trust layer applies as for
// any first contact.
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
	writeJSON(w, http.StatusOK, map[string]any{"space": p.Space, "conv": p.Conv, "mode": p.Mode, "band": m.Workspace.Slug})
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
