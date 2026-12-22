package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Walk-ins on a jam's night list (DESIGN §7.0.3, store/walkins.go).
//
//	POST   /api/scene/events/{id}/walkins {name, instrument}   the host puts someone who walked in on the list
//	DELETE /api/scene/events/{id}/walkins/{wid}                 takes them off
//	POST   /api/scene/events/{id}/walkins/{wid}/invite          "Nodig uit voor de volgende keer": a musician
//	                                                             invite on the tapping host's own quota (the code once)
//
// The event page (GET /api/scene/events/{id}) carries "walkins" and
// "walkin_invite" (may this host invite now, and why not) for the host only.
func (s *server) walkInRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/scene/events/{id}/walkins", s.auth(s.addWalkIn))
	mux.Handle("DELETE /api/scene/events/{id}/walkins/{wid}", s.auth(s.removeWalkIn))
	mux.Handle("POST /api/scene/events/{id}/walkins/{wid}/invite", s.auth(s.inviteWalkIn))
}

// walkInHost: the night is a jam and the caller hosts it (the band acting as
// itself, or the person whose night it is).
func (s *server) walkInHost(w http.ResponseWriter, r *http.Request) (sceneView, bool) {
	v, ok := s.scene(w, r)
	if !ok {
		return v, false
	}
	if !(v.acting || v.e.Band == 0 && v.host) {
		writeErr(w, http.StatusForbidden, "only the organizer")
		return v, false
	}
	if v.e.Kind != "jam" {
		writeErr(w, http.StatusNotFound, "not a jam")
		return v, false
	}
	return v, true
}

func walkInID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("wid"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, false
	}
	return id, true
}

func (s *server) addWalkIn(w http.ResponseWriter, r *http.Request) {
	v, ok := s.walkInHost(w, r)
	if !ok {
		return
	}
	if v.e.State == "geschrapt" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "cancelled", "hub_state": true})
		return
	}
	var req struct {
		Name       string `json:"name"`
		Instrument string `json:"instrument"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	name, inst := cleanName(req.Name, 40), cleanName(req.Instrument, 30)
	if name == "" || inst == "" {
		writeErr(w, http.StatusBadRequest, "name and instrument required")
		return
	}
	wi, err := s.st.AddWalkIn(r.Context(), v.e.ID, member(r).Account, name, inst)
	if err != nil {
		sceneErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	writeJSON(w, http.StatusOK, wi)
}

func (s *server) removeWalkIn(w http.ResponseWriter, r *http.Request) {
	v, ok := s.walkInHost(w, r)
	if !ok {
		return
	}
	id, ok := walkInID(w, r)
	if !ok {
		return
	}
	if err := s.st.RemoveWalkIn(r.Context(), v.e.ID, id); err != nil {
		sceneErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) inviteWalkIn(w http.ResponseWriter, r *http.Request) {
	v, ok := s.walkInHost(w, r)
	if !ok {
		return
	}
	id, ok := walkInID(w, r)
	if !ok {
		return
	}
	acct := member(r).Account
	if s.inviteRefused(w, r, acct) {
		return
	}
	tok, in, err := s.st.InviteWalkIn(r.Context(), v.e.ID, id, acct)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
		return
	case errors.Is(err, store.ErrWalkInInvited):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already invited", "invited": true})
		return
	case errors.Is(err, store.ErrInvitesFull):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no slot free", "full": true})
		return
	case errors.Is(err, store.ErrInvitesDaily):
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many today", "daily": true})
		return
	case errors.Is(err, store.ErrInvitesPaused), errors.Is(err, store.ErrNoHome):
		s.inviteRefused(w, r, acct)
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "invites"})
	s.pingScene(r, v.e)
	writeJSON(w, http.StatusOK, map[string]any{"token": tok, "path": "/i/" + tok, "invite": in, "expires_in_days": int(store.AccountInviteTTL.Hours() / 24)})
}

// walkInInvite: may this host invite a walk-in now. ok with the free slots,
// or the refusal inviteRefused would answer (the client words it).
func (s *server) walkInInvite(r *http.Request, acct int64) map[string]any {
	if status, body := s.inviteRefusal(r, acct); status != 0 {
		return map[string]any{"ok": false, "refusal": body}
	}
	v, err := s.st.MyAccountInvites(r.Context(), acct)
	if err != nil {
		return map[string]any{"ok": false}
	}
	return map[string]any{"ok": v.Free > 0, "free": v.Free, "quota": v.Quota}
}
