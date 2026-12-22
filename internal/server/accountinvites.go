package server

import (
	"errors"
	"net/http"
	"regexp"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Musicians invite musicians (DESIGN §6.4, store/accountinvites.go).
//
//	GET    /api/me/uitnodigingen         Ik → Uitnodigen: slots, open links, invitees, inviter
//	POST   /api/me/uitnodigingen {note}  a new single-use link (the code once)
//	DELETE /api/me/uitnodigingen/{ref}   revoke an unused link
//
// The link is /i/{code}; GET /api/invites/{code} and POST /api/join (public,
// under the lookup limits) take it like a band invite, but the account they
// make is in no band.
func (s *server) accountInviteRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/uitnodigingen", s.auth(s.myAccountInvites))
	mux.Handle("POST /api/me/uitnodigingen", s.auth(s.createAccountInvite))
	mux.Handle("DELETE /api/me/uitnodigingen/{ref}", s.auth(s.revokeAccountInvite))
}

// musicianCode: the shape of a musician invite (invite.Musician), as stored.
var musicianCode = regexp.MustCompile(`^[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+-\d\d$`)

func isMusicianCode(tok string) bool { return musicianCode.MatchString(strings.TrimSpace(tok)) }

func (s *server) myAccountInvites(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.MyAccountInvites(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	if on, msg := s.st.Paused(r.Context(), store.PauseInvites); on {
		writeJSON(w, http.StatusOK, map[string]any{"invites": v, "server_paused": true, "message": msg})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": v})
}

// inviteRefused answers why acct may not make a musician invite now (true:
// it wrote the answer). The order is the one a person can act on last.
func (s *server) inviteRefused(w http.ResponseWriter, r *http.Request, acct int64) bool {
	status, body := s.inviteRefusal(r, acct)
	if status == 0 {
		return false
	}
	writeJSON(w, status, body)
	return true
}

// inviteRefusal: the status and answer of inviteRefused without writing it
// (0: acct may invite).
func (s *server) inviteRefusal(r *http.Request, acct int64) (int, map[string]any) {
	ctx := r.Context()
	if on, msg := s.st.Paused(ctx, store.PauseInvites); on {
		return http.StatusLocked, map[string]any{"error": "paused by the server admin", "paused": store.PauseInvites, "message": msg}
	}
	if !s.st.HasHome(ctx, acct) {
		return http.StatusForbidden, map[string]any{"error": "not let in", "no_home": true}
	}
	if until := s.st.ProbationUntil(ctx, acct); until != 0 {
		return http.StatusForbidden, map[string]any{"error": "on probation", "reach": "probation", "until": until,
			"message": "Uitnodigen kan vanaf " + prikDate(until) + ". Je proeftijd duurt 14 dagen."}
	}
	if s.st.FrozenUntil(ctx, acct) != 0 {
		return http.StatusForbidden, map[string]any{"error": "not allowed", "reach": errFrozen.Error(), "message": reachMessage(errFrozen)}
	}
	if s.st.InvitesPaused(ctx, acct) {
		return http.StatusForbidden, map[string]any{"error": "invites paused", "invites_paused": true,
			"message": "Je uitnodigingen staan stil tot de beheerder ze hervat."}
	}
	if s.st.Access(ctx) == store.AccessAllowlist && !s.st.InAllowedBand(ctx, acct) {
		return http.StatusForbidden, map[string]any{"error": "allowlist", "refused": "allowlist",
			"message": "Op deze server kunnen alleen leden van toegelaten bands mensen uitnodigen."}
	}
	return 0, nil
}

func (s *server) createAccountInvite(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	acct := member(r).Account
	if s.inviteRefused(w, r, acct) {
		return
	}
	tok, in, err := s.st.CreateAccountInvite(r.Context(), acct, cleanName(req.Note, 60))
	switch {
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
	writeJSON(w, http.StatusOK, map[string]any{"token": tok, "path": "/i/" + tok, "invite": in, "expires_in_days": int(store.AccountInviteTTL.Hours() / 24)})
}

func (s *server) revokeAccountInvite(w http.ResponseWriter, r *http.Request) {
	acct := member(r).Account
	if err := s.st.RevokeAccountInvite(r.Context(), acct, r.PathValue("ref")); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "no such open invite")
			return
		}
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "invites"})
	w.WriteHeader(http.StatusNoContent)
}

// joinMusician: POST /api/join with a musician invite. Signed in, nothing
// changes (409 has_account: a musician invite never merges accounts or moves
// a member). The admin's join pause holds it like a band invite.
func (s *server) joinMusician(w http.ResponseWriter, r *http.Request, token, name string, instruments []string, region string, age16 bool) {
	if s.signedInAccount(r) != 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already signed in", "has_account": true})
		return
	}
	if on, msg := s.st.Paused(r.Context(), store.PauseJoin); on {
		writeJSON(w, http.StatusLocked, map[string]any{"error": "paused by the server admin", "paused": store.PauseJoin, "message": msg})
		return
	}
	if region != "" && regionName(region) == "" {
		region = ""
	}
	tok, acct, err := s.st.JoinMusician(r.Context(), token, store.MusicianSignup{Name: name, Instruments: cleanList(instruments, 8, 30), Region: region, Age16: age16})
	switch {
	case errors.Is(err, store.ErrAge16):
		age16Err(w)
		return
	case errors.Is(err, store.ErrNameRequired):
		writeErr(w, http.StatusBadRequest, "name required")
		return
	case err != nil:
		linkError(w, err)
		return
	}
	if by := s.inviterOf(r, acct); by != 0 {
		s.hub.publishAccount(by, liveEvent{Type: "changed", Topic: "invites"})
	}
	// An invite from a night's list (walkins.go): the account opens on the
	// night's series, where it signs up for the next date.
	if land := s.st.InviteLanding(r.Context(), acct); land != "" {
		setSession(w, r, tok)
		m, _, err := s.st.SessionMemberRefresh(r.Context(), tok, deviceLabel(r.UserAgent()))
		if err != nil && !errors.Is(err, store.ErrNoMembership) {
			serverErr(w, err)
			return
		}
		out := s.bandlessMe(r, m)
		out["land"] = land
		writeJSON(w, http.StatusOK, out)
		return
	}
	s.signedIn(w, r, tok)
}

func (s *server) inviterOf(r *http.Request, acct int64) int64 {
	var by int64
	s.st.DB.QueryRowContext(r.Context(), `SELECT coalesce(invited_by, 0) FROM accounts WHERE id = ?`, acct).Scan(&by)
	return by
}
