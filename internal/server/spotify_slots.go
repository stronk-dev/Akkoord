package server

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
)

var spotifySlotLimit windowLimit

func slotAAD(account int64) string { return "spotify:slot:" + strconv.FormatInt(account, 10) }

func (s *server) requestSpotifySlot(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	m := member(r)
	c, config := s.spotifyConfig(ctx)
	if !c.On {
		http.NotFound(w, r)
		return
	}
	if c.business() {
		writeErr(w, 409, "no place needed") // Business: anyone may link
		return
	}
	if _, ready := s.spotifyApp(ctx); !ready {
		http.NotFound(w, r)
		return
	}
	var p struct {
		Email string `json:"email"`
	}
	if !decodeLookup(w, r, &p) {
		return
	}
	address, err := mail.Address(p.Email)
	if err != nil {
		writeErr(w, 400, "invalid address")
		return
	}
	if !spotifySlotLimit.allow(m.Account, 10, time.Hour) {
		writeErr(w, 429, "too many requests")
		return
	}
	ct, err := s.box.Seal([]byte(address), slotAAD(m.Account))
	if err != nil {
		writeErr(w, 503, "provider key unavailable")
		return
	}
	name := m.DisplayName
	if name == "" {
		name = s.st.AccountName(ctx, m.Account)
	}
	if strings.Contains(name, "@") {
		name = "Account " + strconv.FormatInt(m.Account, 10)
	}
	id, admins, err := s.st.RequestSpotifySlot(ctx, m.Account, name, ct, config)
	switch err {
	case store.ErrStale:
		writeErr(w, 409, "request changed")
	case store.ErrNotFound:
		writeErr(w, 503, "no administrator")
	case nil:
		for _, a := range admins {
			s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
		}
		s.adminViewChanged()
		writeJSON(w, 201, map[string]int64{"slot": id})
	default:
		serverErr(w, err)
	}
}

func (s *server) withdrawSpotifySlot(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.WithdrawSpotifySlot(r.Context(), member(r).Account, id); err != nil {
		if err == store.ErrNotFound {
			http.NotFound(w, r)
		} else {
			serverErr(w, err)
		}
		return
	}
	s.adminViewChanged()
	w.WriteHeader(http.StatusNoContent)
}

// This fresh-admin-only endpoint is the only one that returns an address.
// Keep it separate from the Spotify configuration and its setup checks.
func (s *server) adminSpotifySlots(w http.ResponseWriter, r *http.Request) {
	type request struct {
		ID    int64  `json:"id"`
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	out := []request{}
	slots, err := s.st.SpotifySlots(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, slot := range slots {
		address, err := s.box.Open(slot.Address, slotAAD(slot.Account))
		if err != nil {
			writeErr(w, 503, "provider key unavailable")
			return
		}
		out = append(out, request{slot.ID, slot.Name, string(address)})
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, out)
}

func (s *server) adminSpotifySlotReady(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, _ := s.spotifyConfig(r.Context())
	if !c.On || c.full(s.spotifySeatsUsed(r.Context())) {
		writeErr(w, 409, "no free seat")
		return
	}
	acct, err := s.st.FinishSpotifySlot(r.Context(), member(r).Account, id)
	if err != nil {
		if err == store.ErrNotFound {
			http.NotFound(w, r)
		} else {
			serverErr(w, err)
		}
		return
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "notices"})
	s.adminViewChanged()
	w.WriteHeader(http.StatusNoContent)
}
