package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Getting the account back (DESIGN §6.3, store/recover.go).
//
//	POST /api/admin/accounts/{id}/recover {note}   admin: a single-use return code (24 h), shown once
//	GET  /api/admin/recoveries                     admin: open return codes, then the last that ended
//	POST /api/admin/recoveries/{id}/stop           admin: stop one
//	POST /api/account/recoveries/{id}/stop         the old account, with a credential proved after the code was made
//	POST /api/reclaim/redeem {code}                (reclaim.go) also takes a return code: answers {ticket, recovery}
//	POST /api/recover/status {ticket}              public: the waiting device
//	POST /api/recover/claim  {ticket}              public: after the fold, the session (once)
//	POST /api/account/return {phrase | username, password}   "Ik had al een account": fold this account into that one
//	POST /api/account/return/options               a passkey challenge for the same
//	POST /api/account/return/passkey {assertion}
//	GET  /api/reclaim/others                       after a band moved your seat: your earlier account's other bands
//	POST /api/reclaim/others/{band}/ask            "Vraag je plek terug": that band's lids decide

func (s *server) recoverRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("POST /api/admin/accounts/{id}/recover", s.adminOnly(s.adminMakeRecovery))
	mux.Handle("GET /api/admin/recoveries", s.adminOnly(s.adminRecoveries))
	mux.Handle("POST /api/admin/recoveries/{id}/stop", s.adminOnly(s.adminStopRecovery))
	mux.Handle("POST /api/account/recoveries/{id}/stop", s.auth(s.stopRecovery))
	mux.HandleFunc("POST /api/recover/status", limits.limit(s.recoverStatus))
	mux.HandleFunc("POST /api/recover/claim", limits.limit(s.claimRecovery))
	mux.Handle("POST /api/account/return", s.auth(limits.limit(s.returnAccount)))
	mux.Handle("POST /api/account/return/options", s.auth(s.returnOptions))
	mux.Handle("POST /api/account/return/passkey", s.auth(limits.limit(s.returnPasskey)))
	mux.Handle("GET /api/reclaim/others", s.auth(s.otherSeats))
	mux.Handle("POST /api/reclaim/others/{band}/ask", s.auth(s.askReclaim))
}

// ---------- the admin's return code ----------

func (s *server) adminMakeRecovery(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	info, err := s.st.MakeRecovery(r.Context(), s.actor(r), id, req.Note)
	switch {
	case errors.Is(err, store.ErrRecoverNote):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "note": true})
		return
	case errors.Is(err, store.ErrSelf):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your own account", "self": true})
		return
	case errors.Is(err, store.ErrPending):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a return code is already open", "pending": true})
		return
	case err != nil:
		linkError(w, err)
		return
	}
	for _, a := range s.st.Admins(r.Context()) {
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "security"})
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, info)
}

func (s *server) adminRecoveries(w http.ResponseWriter, r *http.Request) {
	s.settleRecoveries(r.Context())
	v, err := s.st.Recoveries(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) adminStopRecovery(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	n, err := s.st.AdminStopRecovery(r.Context(), s.actor(r), id)
	if errors.Is(err, store.ErrPending) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already ended", "pending": true})
		return
	}
	if err != nil {
		linkError(w, err)
		return
	}
	s.recoverPings(r.Context(), []store.RecoverNotice{n}, "")
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

// stopRecovery: "Dit ben ik niet, stoppen" on the old account. 403
// {reauth: true} until the session proved a passkey, password or phrase
// after the code was made (the client asks, then retries).
func (s *server) stopRecovery(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	n, err := s.st.StopRecovery(r.Context(), member(r).Account, sessionToken(r), id)
	switch {
	case errors.Is(err, store.ErrNotFresh):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "confirm it is you first", "reauth": true})
		return
	case errors.Is(err, store.ErrPending):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already ended", "pending": true})
		return
	case err != nil:
		linkError(w, err)
		return
	}
	s.recoverPings(r.Context(), []store.RecoverNotice{n}, "")
	s.adminChanged()
	w.WriteHeader(http.StatusNoContent)
}

// redeemRecovery: the sign-in field had a return code (redeemReclaim asks).
func (s *server) redeemRecovery(w http.ResponseWriter, r *http.Request, code string) {
	ticket, info, n, err := s.st.RedeemRecovery(r.Context(), code, s.signedInAccount(r))
	if err != nil {
		reclaimErr(w, err)
		return
	}
	s.recoverPings(r.Context(), []store.RecoverNotice{n}, "redeemed")
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"ticket": ticket, "recovery": info})
}

func (s *server) recoverStatus(w http.ResponseWriter, r *http.Request) {
	var req struct{ Ticket string }
	if !readJSON(w, r, &req) {
		return
	}
	info, n, err := s.st.RecoveryStatus(r.Context(), req.Ticket)
	if err != nil {
		linkError(w, err)
		return
	}
	if n.ID != 0 {
		s.recoverPings(r.Context(), []store.RecoverNotice{n}, "ended")
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *server) claimRecovery(w http.ResponseWriter, r *http.Request) {
	var req struct{ Ticket string }
	if !readJSON(w, r, &req) {
		return
	}
	old := ""
	if c, err := r.Cookie(sessionCookie); err == nil {
		old = c.Value
	}
	tok, err := s.st.ClaimRecovery(r.Context(), req.Ticket, old)
	if err != nil {
		linkError(w, err)
		return
	}
	s.signedIn(w, r, tok)
}

func (s *server) settleRecoveries(ctx context.Context) {
	ns, _ := s.st.SettleRecoveries(ctx)
	s.recoverPings(ctx, ns, "ended")
}

// recoverPings tells both accounts a return code changed. redeemed: the wait
// started, so the old account hears it on every device (push too) and by
// mail. ended: a fold also closes the folded account's pages.
func (s *server) recoverPings(ctx context.Context, ns []store.RecoverNotice, what string) {
	for _, n := range ns {
		for _, a := range []int64{n.Old, n.New} {
			if a != 0 {
				s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "security"})
			}
		}
		switch what {
		case "redeemed":
			s.mail.security(n.Old, "recover_target", "")
			s.push.broadcast(ctx, []int64{n.Old}, &Alert{Kind: "security", Title: "Akkoord",
				Body: "Iemand vraagt je account terug via de beheerder. Was jij dit niet? Stop het in Akkoord.", Path: "/ik/account", Tag: "recover-" + strconv.FormatInt(n.ID, 10)})
		case "ended":
			for _, m := range n.Members {
				s.hub.disconnect(m)
			}
			if n.Old != 0 {
				s.hub.disconnectAccount(n.Old) // the wiped devices; the folded-in ones sign in again
				s.mail.security(n.Old, "recover_done", "")
			}
		}
		s.adminChanged()
	}
}

// ---------- "Ik had al een account" ----------

// returned: this session's account was folded into into; tell everyone and answer as the account.
func (s *server) returned(w http.ResponseWriter, r *http.Request, into int64, merged []int64, via string) {
	for _, id := range merged {
		s.hub.disconnect(id)
	}
	// The device proved the earlier account just now.
	s.st.MarkFresh(r.Context(), into, sessionToken(r))
	s.hub.publishAccount(into, liveEvent{Type: "changed", Topic: "security"})
	s.hub.publishAccount(into, liveEvent{Type: "changed", Topic: "bands"})
	s.mail.security(into, "accounts_linked", "")
	s.signedIn(w, r, sessionToken(r))
}

func returnErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrSelf):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "this is that account", "self": true})
	case errors.Is(err, store.ErrFoldIncomplete):
		serverErr(w, err)
	default:
		linkError(w, err)
	}
}

func (s *server) returnAccount(w http.ResponseWriter, r *http.Request) {
	var req struct{ Phrase, Username, Password string }
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	if !readJSON(w, r, &req) {
		return
	}
	acct, ref := member(r).Account, s.st.SessionRef(r.Context(), sessionToken(r))
	switch {
	case req.Phrase != "":
		into, merged, err := s.st.ReturnWithPhrase(r.Context(), acct, req.Phrase, ref)
		if err != nil {
			returnErr(w, err)
			return
		}
		s.hub.disconnectAccount(into) // the earlier account's devices were signed out
		s.returned(w, r, into, merged, store.ViaPhrase)
	case req.Username != "" && req.Password != "":
		ipKey, userKey := "ip:"+s.limits.client(r).String(), "user:"+store.UsernameKey(req.Username)
		if d := max(s.pwFails.wait(ipKey), s.pwFails.wait(userKey)); d > 0 {
			tooMany(w, d)
			return
		}
		into, err := s.st.PasswordAccount(r.Context(), req.Username, req.Password)
		if err != nil {
			s.pwFails.fail(ipKey, freePerIP)
			s.pwFails.fail(userKey, freePerUser)
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "wrong username or password", "wrong": true})
			return
		}
		s.pwFails.ok(userKey)
		merged, err := s.st.ReturnTo(r.Context(), acct, into, store.ViaPassword, ref)
		if err != nil {
			returnErr(w, err)
			return
		}
		s.returned(w, r, into, merged, store.ViaPassword)
	default:
		writeErr(w, http.StatusBadRequest, "phrase or username and password required")
	}
}

func (s *server) returnOptions(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) {
		return
	}
	ch, err := s.st.NewChallenge(r.Context(), "login", 0, "")
	if err != nil {
		challengeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"challenge": b64(ch), "rpId": s.rp.ID, "userVerification": "preferred", "timeout": store.ChallengeTTL * 1000})
}

func (s *server) returnPasskey(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn(w) {
		return
	}
	var req assertionReq
	if !readJSON(w, r, &req) {
		return
	}
	p, err := s.verifyAssertion(r, req, "login", 0, "")
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "passkey not accepted", "wrong": true})
		return
	}
	merged, err := s.st.ReturnTo(r.Context(), member(r).Account, p.Account, store.ViaPasskey, s.st.SessionRef(r.Context(), sessionToken(r)))
	if err != nil {
		returnErr(w, err)
		return
	}
	s.returned(w, r, p.Account, merged, store.ViaPasskey)
}

// recovering refuses a new credential on an account with an open return
// code (409 {recovering: true}): a thief must not add one to stop it.
func (s *server) recovering(w http.ResponseWriter, r *http.Request) bool {
	if !s.st.Recovering(r.Context(), member(r).Account) {
		return false
	}
	writeJSON(w, http.StatusConflict, map[string]any{"error": "a return code for this account is open", "recovering": true})
	return true
}

// ---------- "Vraag je plek terug" ----------

func (s *server) otherSeats(w http.ResponseWriter, r *http.Request) {
	s.settleReclaims(r)
	v, err := s.st.OtherSeats(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) askReclaim(w http.ResponseWriter, r *http.Request) {
	ws, err := strconv.ParseInt(r.PathValue("band"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	info, err := s.st.AskReclaim(r.Context(), member(r).Account, ws)
	if errors.Is(err, store.ErrForbidden) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "nobody in that band can approve", "no_lids": true})
		return
	}
	if err != nil {
		reclaimErr(w, err)
		return
	}
	s.pingBand(ws)
	writeJSON(w, http.StatusOK, info)
}

// pingBand: band ws's lids' notices and Leden changed.
func (s *server) pingBand(ws int64) {
	s.hub.publish(ws, liveEvent{Type: "changed", Topic: "members"})
	ms, err := s.st.Members(contextBG(), ws)
	if err != nil {
		return
	}
	var ids []int64
	for _, m := range ms {
		if m.Tier == store.TierLid {
			ids = append(ids, m.ID)
		}
	}
	s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "security"})
}

// ---------- the evening before the first gig ----------

// gigEve asks, once, the people whose first gig is tomorrow and who have no
// second way in (store.SecondWay): an account notice and a push on every
// device, between 18:00 and 23:00.
func (s *server) gigEve(ctx context.Context, now time.Time) {
	if now.Hour() < 18 || now.Hour() >= 23 {
		return
	}
	ids, err := s.st.GigEveCandidates(ctx, now)
	if err != nil {
		return
	}
	mailOn := s.mail.use(ctx, "recovery")
	tomorrow := now.AddDate(0, 0, 1).Format("2006-01-02")
	for _, a := range ids {
		if s.st.SecondWay(ctx, a, "", mailOn).OK {
			continue
		}
		band, _ := s.st.FirstGig(ctx, a, tomorrow)
		if err := s.st.AddAlert(ctx, nil, a, "second_way_gig", band, 0, ""); err != nil {
			continue
		}
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "security"})
		s.push.broadcast(ctx, []int64{a}, &Alert{Kind: "security", Title: "Akkoord",
			Body: fmt.Sprintf("Morgen speel je met %s. Raak je je telefoon kwijt, kom je er dan nog in?", band), Path: "/ik/account?tweede=1", Tag: "second-way"})
	}
}
