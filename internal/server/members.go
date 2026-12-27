package server

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/store"
)

const inviteTTL = 14 * 24 * time.Hour

// personalInviteTTL: a personal invite (DESIGN §6.1) works once, for 7 days
// (band leader's decision, 22 Dec 2026).
const personalInviteTTL = 7 * 24 * time.Hour

func cleanName(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	for utf8.RuneCountInString(s) > max {
		_, n := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-n]
	}
	return s
}

func (s *server) getInvite(w http.ResponseWriter, r *http.Request) {
	if tok := r.PathValue("token"); isMusicianCode(tok) { // a musician invite (accountinvites.go): no band
		in, err := s.st.MusicianInvite(r.Context(), tok)
		if errors.Is(err, store.ErrNotFound) {
			writeErr(w, http.StatusNotFound, "invite invalid or expired")
			return
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, in)
		return
	}
	in, err := s.st.Invite(r.Context(), r.PathValue("token"))
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "invite invalid or expired")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, in)
}

func (s *server) join(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ExpectedAccount *int64 `json:"expected_account"` // optional for clients predating the sign-in choice
		Token           string `json:"token"`
		Name            string `json:"name"`
		Force           bool   `json:"force"` // join as a new member even if the name exists
		Age16           bool   `json:"age16"` // "Ik ben 16 of ouder": needed for a new account (U12)
		// A musician invite (accountinvites.go): what goes on the card, which stays off.
		Instruments []string `json:"instruments"`
		Region      string   `json:"region"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	// Afweer (abuse.go): a banned address or a Tor exit starts no new account
	// through an invite; a device code for an existing account still works.
	if s.signedInAccount(r) == 0 && s.joinMakesAccount(r.Context(), req.Token) {
		if why := s.writeRefusal(r); why != "" {
			refuseJSON(w, why)
			return
		}
	}
	name := cleanName(req.Name, 40)
	if isMusicianCode(req.Token) {
		s.joinMusician(w, r, strings.TrimSpace(req.Token), name, req.Instruments, req.Region, req.Age16)
		return
	}
	// A seat claim (seatclaim.go) keeps the seat's own name: what was typed plays no part.
	if in, err := s.st.Invite(r.Context(), req.Token); err == nil && in.Seat != "" {
		name = ""
	}
	acct := s.signedInAccount(r)
	// The confirmation in an open tab may have become stale. Re-read the
	// invitation with the current session before using its token.
	if req.ExpectedAccount != nil && *req.ExpectedAccount != acct {
		writeJSON(w, http.StatusConflict, map[string]bool{"session_changed": true})
		return
	}
	// Same name as a member: probably them on a new device. Warn first.
	// (Signed in, the person is never a duplicate of themselves.)
	if name != "" && !req.Force && acct == 0 {
		taken, err := s.st.NameTaken(r.Context(), req.Token, name)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			serverErr(w, err)
			return
		}
		if taken {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "name taken", "name_taken": true})
			return
		}
	}
	if !s.joinOpen(w, r, req.Token) {
		return
	}
	tok, id, pending, err := s.st.Join(r.Context(), req.Token, name, acct, req.Age16)
	if errors.Is(err, store.ErrAge16) {
		age16Err(w)
		return
	}
	if errors.Is(err, store.ErrNameRequired) {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	if errors.Is(err, store.ErrAlreadyMember) {
		writeErr(w, http.StatusConflict, "already a member")
		return
	}
	if err != nil {
		linkError(w, err)
		return
	}
	if pending != nil {
		// A band request: the lids hear it now (bell, and push or mail where a lid
		// opted in), and their member lists show it, before the requester's answer.
		if told, err := s.st.TellJoinRequest(r.Context(), pending.Ticket); err != nil {
			slog.Error("join request notice", "err", err)
		} else if len(told) > 0 {
			s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
			if in, err := s.st.Invite(r.Context(), req.Token); err == nil {
				s.hub.publish(in.Workspace.ID, liveEvent{Type: "changed", Topic: "members"})
			}
		}
		writeJSON(w, http.StatusAccepted, pending)
		return
	}
	if tok == "" { // joined another band with the login this device has
		s.st.NoteSetupJoin(r.Context(), req.Token, acct)
		s.joinedBand(w, r, acct, id)
		return
	}
	if m, err := s.st.SessionMember(r.Context(), tok); err == nil {
		s.st.NoteSetupJoin(r.Context(), req.Token, m.Account) // the first lid of a fresh server may become admin
	}
	s.signedIn(w, r, tok)
}

// age16Err: a new account without the "Ik ben 16 of ouder" declaration
// (U12; Beloftes and the privacy text say why).
func age16Err(w http.ResponseWriter) {
	writeJSON(w, http.StatusBadRequest, map[string]any{"error": "16 or older required", "age16": true, "message": "Vink aan dat je 16 jaar of ouder bent (zie Beloftes)."})
}

// joinOpen: may someone come in with this band invite now? Device codes
// and the CLI's setup links are never held back; a band invite is, while
// the admin paused joining, or while the band may not grow (paused band,
// allowlist, plan, member limit).
// joinMakesAccount: whether redeeming token without a session makes a new
// account (a band, seat or musician invite), not signing a device into an
// existing one (a pairing code). Unknown codes fail later as before.
func (s *server) joinMakesAccount(ctx context.Context, token string) bool {
	if isMusicianCode(token) {
		return true
	}
	in, err := s.st.Invite(ctx, token)
	return err == nil && !in.Device
}

func (s *server) joinOpen(w http.ResponseWriter, r *http.Request, token string) bool {
	in, err := s.st.Invite(r.Context(), token)
	// A personal invite (DESIGN §6.1) admits at once, so it is held back
	// like an approval invite; only setup links skip this.
	// A seat claim (seatclaim.go) takes over a member the band has: no growth.
	// A founding group link (M20) admits at once too.
	if err != nil || in.Device || in.Seat != "" || (!in.Approval && in.For == "" && !in.Founding) {
		return true // unknown codes fail in Join as before
	}
	return s.growthOpen(w, r, in.Workspace.ID, true)
}

// growthOpen answers 423/403 when band ws may not take someone in now
// (join: also the "joining" pause; else the "invites" pause).
func (s *server) growthOpen(w http.ResponseWriter, r *http.Request, ws int64, join bool) bool {
	what := store.PauseInvites
	if join {
		what = store.PauseJoin
	}
	if on, msg := s.st.Paused(r.Context(), what); on {
		writeJSON(w, http.StatusLocked, map[string]any{"error": "paused by the server admin", "paused": what, "message": msg})
		return false
	}
	reason, err := s.st.GrowthRefused(r.Context(), ws)
	if err != nil {
		return true
	}
	if reason != "" {
		bs := s.st.BandStatusOf(r.Context(), ws)
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "this band cannot take in new people now", "refused": reason, "reason": bs.Reason, "message": bs.Note})
		return false
	}
	return true
}

// signedInAccount is the account of a valid session cookie on a public
// request (join, claim), 0 for none.
func (s *server) signedInAccount(r *http.Request) int64 {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return 0
	}
	m, err := s.st.SessionMember(r.Context(), c.Value)
	if err != nil && !errors.Is(err, store.ErrNoMembership) { // in no band: still this account
		return 0
	}
	return m.Account
}

// joinedBand answers a signed-in join: the new member (in the new band), and
// the device's session now uses that band by default.
func (s *server) joinedBand(w http.ResponseWriter, r *http.Request, acct, id int64) {
	ms, err := s.st.AccountMembers(r.Context(), acct)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, m := range ms {
		if m.ID == id {
			s.st.SessionMemberBand(r.Context(), sessionToken(r), "", m.Workspace.Slug) // remember it as this device's band
			s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "bands"})
			m, err = s.st.Profile(r.Context(), m)
			if err != nil {
				serverErr(w, err)
				return
			}
			s.joinPing(r, m)
			writeJSON(w, http.StatusOK, s.meOut(r, m))
			return
		}
	}
	writeErr(w, http.StatusNotFound, "not found")
}

func (s *server) signedIn(w http.ResponseWriter, r *http.Request, tok string) {
	setSession(w, r, tok)
	m, _, err := s.st.SessionMemberRefresh(r.Context(), tok, deviceLabel(r.UserAgent()))
	if errors.Is(err, store.ErrNoMembership) { // signed in to an account in no band
		writeJSON(w, http.StatusOK, s.bandlessMe(r, m))
		return
	}
	if err == nil {
		m, err = s.st.Profile(r.Context(), m)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.joinPing(r, m)
	writeJSON(w, http.StatusOK, s.meOut(r, m))
}

// joinPing: someone came in (or signed in on a device): the band's member
// lists refresh, and when they wait for a second lid, the lids' bells too.
func (s *server) joinPing(r *http.Request, m store.Member) {
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "members"})
	if m.Tier == store.TierWacht {
		s.pingBandLids(r, m.Workspace.ID)
	}
	s.runInvallerSweep(r.Context()) // an invite's end date within three days: the notices now
}

// meOut is /api/me: the member in this band plus what only the person sees:
// their account (to tell their own settings apart), their bands and this
// band's instrument.
func (s *server) meOut(r *http.Request, m store.Member) map[string]any {
	bands, _ := s.st.Bands(r.Context(), m.Account)
	tier, _ := s.st.MemberTier(r.Context(), m)
	tm := m
	tm.Tier = tier
	out := map[string]any{"id": m.ID, "name": m.DisplayName, "workspace": m.Workspace, "account": m.Account, "bands": bands, "band_start": bandStartRoute(bands),
		"instrument": s.st.Instrument(r.Context(), m.ID), "tier": tier,
		"may": memberMayList(tm)} // the rules of tierrules.go this member has: the client's may()
	s.addCardInstruments(r, m.Account, out)
	if rf := s.st.RecentRefusal(r.Context(), m.Account); rf != nil {
		out["refused"] = rf // M20: another band refused them after all; the app says so in one line
	}
	// live_off: no Frameworks tenant on this server, so the app asks no live
	// endpoint (they answer 404 then) and shows no live controls.
	if c, err := s.st.Frameworks(r.Context()); err != nil || !c.On || c.Disconnecting {
		out["live_off"] = true
	}
	// A band of one or a duo (E95): the words follow the lids now; the kind
	// (Solo of duo) presets the invite on Invaller.
	out["band_kind"], out["band_lids"] = s.st.BandShape(r.Context(), m.Workspace.ID)
	if isCoach(tm) {
		out["coach"] = true // the coach label (DESIGN §10.2 "Coach"): an invaller who reads and comments
	}
	// Admin status only ever reaches the admin themself (admin.go).
	if s.st.IsAdmin(r.Context(), m.Account) {
		out["admin"] = true
	} else if s.st.AdminOffer(r.Context(), m.Account) {
		out["admin_offer"] = true
	}
	if s.st.IsMediator(r.Context(), m.Account) {
		out["mediator"] = true // the Bemiddeling rail item (mediation.go)
	}
	if at := s.st.LiveAt(r.Context(), m.Workspace.ID); at > 0 && s.now().Unix()-at < 7*86400 {
		out["band_live"] = at // M36: approved after waiting as a draft; the app says so once
	}
	if bs := s.st.BandStatusOf(r.Context(), m.Workspace.ID); bs.State != store.BandActive {
		out["band_status"] = bs // grace or read-only: the app shows a bar
	} else if q, err := s.st.OpenMoveRequest(r.Context(), m.Workspace.ID); err == nil && (q.State == store.MoveAgreed || q.State == store.MoveApproved) {
		out["move_planned"] = map[string]any{"at": q.At, "host": hostOf(q.Target)} // the bar before the move (moveapp.go)
	} else if m.Tier == store.TierLid {
		// The band just moved here: a lid makes the old links again (moveapp.go).
		if mv, err := s.st.LatestBandMove(r.Context(), m.Workspace.ID); err == nil && mv.Role == "target" && mv.State == store.MoveHome {
			if n := s.st.ShareIntentCount(r.Context(), m.Workspace.ID); n > 0 {
				out["move_home"] = map[string]any{"host": hostOf(mv.PeerOrigin), "intents": n}
			}
		}
	}
	if m.Avatar != 0 {
		out["avatar"] = m.Avatar
	}
	out["roles"], out["usual"] = m.Roles, m.Usual
	if !s.st.ShowWhere(r.Context(), m.Account) {
		out["hide_where"] = true // Ik → Privacy: the page sends no where or doing on the live channel
	}
	// A member's own Spotify link (spotify.go): only while the admin offers it.
	if st := s.spotifyState(r.Context(), m.Account); st != "" {
		out["spotify"] = st
	}
	// A musician account-wide (lid or invaller in any band, or the card on)
	// gets the Scene's musician tabs and the pleinen from any band tab
	// (store.Musician, store.PleinReader).
	if store.Full(tier) || s.st.Musician(r.Context(), m.Account) {
		if !store.Full(tier) {
			out["musician"] = true
		}
		out["can_coffee"] = s.mayReach(r.Context(), m.Account, 0, "contact") == nil
	}
	return out
}

// addCardInstruments adds what the person plays according to their own
// Muzikantkaart, saved and shown or not, to their own /api/me: someone in no
// band answers "what do I play" there once, and the grips follow it (P0-30).
func (s *server) addCardInstruments(r *http.Request, acct int64, out map[string]any) {
	if c, err := s.st.Card(r.Context(), acct); err == nil && len(c.Instruments) > 0 {
		out["card_instruments"] = c.Instruments
	}
}

// bandlessMe is /api/me for an account in no band (store.TierNone): no
// member, no band, the account's own flags only. home: it was ever let in
// and keeps the whole home (tiers.go homeRoutes, ownership step 4).
func (s *server) bandlessMe(r *http.Request, m store.Member) map[string]any {
	out := map[string]any{"id": 0, "name": m.DisplayName, "workspace": store.Workspace{}, "account": m.Account, "bands": []store.Band{}, "tier": store.TierNone, "band_start": bandStartRoute(nil)}
	if rf := s.st.RecentRefusal(r.Context(), m.Account); rf != nil {
		out["refused"] = rf // M20: Toch weigeren after a personal or founding link; the app says so in one line
	}
	if s.st.HasHome(r.Context(), m.Account) {
		out["home"] = true
		s.addCardInstruments(r, m.Account, out)
		if s.st.Musician(r.Context(), m.Account) {
			out["can_coffee"] = s.mayReach(r.Context(), m.Account, 0, "contact") == nil
			out["musician"] = true // the pleinen as the person (store.PleinReader)
		}
	}
	if s.st.IsAdmin(r.Context(), m.Account) {
		out["admin"] = true
	}
	if s.st.IsMediator(r.Context(), m.Account) {
		out["mediator"] = true // Bemiddeling in the avatar menu, also in no band (W27)
	}
	if !s.st.ShowWhere(r.Context(), m.Account) {
		out["hide_where"] = true
	}
	return out
}

func (s *server) getMe(w http.ResponseWriter, r *http.Request) {
	if member(r).Tier == store.TierNone {
		writeJSON(w, http.StatusOK, s.bandlessMe(r, member(r)))
		return
	}
	m, err := s.st.Profile(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.meOut(r, m))
}

func (s *server) patchMe(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name       *string `json:"name"`
		Instrument *string `json:"instrument"` // this band's instrument ('' = the account's)
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.Instrument != nil {
		// An id of the one list (internal/instruments); a word or synonym becomes its id.
		inst := cleanName(*req.Instrument, 24)
		if inst != "" {
			in, ok := instruments.ByID(inst)
			if !ok {
				in, ok = instruments.Exact(inst)
			}
			if !ok {
				writeErr(w, http.StatusBadRequest, "unknown instrument")
				return
			}
			inst = in.ID
		}
		if err := s.st.SetInstrument(r.Context(), m.ID, inst); err != nil {
			serverErr(w, err)
			return
		}
	}
	if req.Name != nil {
		name := cleanName(*req.Name, 40)
		if name == "" {
			writeErr(w, http.StatusBadRequest, "name required")
			return
		}
		if err := s.st.RenameMember(r.Context(), m.ID, name); err != nil {
			serverErr(w, err)
			return
		}
		m.DisplayName = name
	}
	if p, err := s.st.Profile(r.Context(), m); err == nil {
		m = p
	}
	writeJSON(w, http.StatusOK, s.meOut(r, m))
}

func (s *server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		s.st.DeleteSession(r.Context(), c.Value)
		s.hub.disconnectAccount(member(r).Account)
	}
	clearSession(w, r)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) listMembers(w http.ResponseWriter, r *http.Request) {
	ms, err := s.st.Members(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	if member(r).Tier == store.TierAanhang {
		writeJSON(w, http.StatusOK, whoPlays(ms))
		return
	}
	// An invaller's end date is for the lids and the invaller (invallerend.go).
	if me := member(r); !tierMay(me.Tier, ruleBeheer) {
		for i := range ms {
			if ms[i].ID != me.ID {
				ms[i].InvallerUntil, ms[i].InvallerAfter = "", ""
			}
		}
	}
	writeJSON(w, http.StatusOK, ms)
}

// playerOut: one person who plays, as aanhang see them.
type playerOut struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Avatar int64  `json:"avatar,omitempty"`
	store.MemberRoles
}

// plays: the member plays in the band (a lid or an invaller, not a coach and
// not in memoriam).
func plays(m store.Member) bool {
	return (m.Tier == store.TierLid || m.Tier == store.TierInvaller) && !m.Coach && !m.Memoriam
}

// whoPlays: what aanhang see of the band (leader 23 Dec, G26 Q2): who plays,
// with name, picture and instruments. Never other aanhang, coaches, tiers,
// seats, end dates or join dates.
func whoPlays(ms []store.Member) []playerOut {
	out := []playerOut{}
	for _, m := range ms {
		if plays(m) {
			out = append(out, playerOut{ID: m.ID, Name: m.DisplayName, Avatar: m.Avatar, MemberRoles: m.MemberRoles})
		}
	}
	return out
}

// shownToAanhang: the members of the band an aanhang viewer may see (who
// plays, and themselves).
func (s *server) shownToAanhang(r *http.Request) map[int64]bool {
	me := member(r)
	ok := map[int64]bool{me.ID: true}
	ms, _ := s.st.Members(r.Context(), me.Workspace.ID)
	for _, m := range ms {
		if plays(m) {
			ok[m.ID] = true
		}
	}
	return ok
}

func (s *server) createInvite(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var req struct {
		Tier  string `json:"tier"`
		Until string `json:"until"` // an invaller invite: the last day (invallerend.go)
		After string `json:"after"` // and then: aanhang | oud-lid
		// An invaller for one date (K47 step 3): the rehearsal or gig and the
		// part. The end date becomes the day after that date.
		Event int64  `json:"event"`
		Role  string `json:"role"`
		// A personal invite (DESIGN §6.1): the name of the one person it is
		// for. Single use, admits on use; the lids may refuse for 24 hours.
		For string `json:"for"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &req) {
		return
	}
	req.For = strings.TrimSpace(req.For)
	if utf8.RuneCountInString(req.For) > store.PersonalNameMax {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "name too long", "for": true})
		return
	}
	req.For = cleanName(req.For, store.PersonalNameMax)
	if req.Tier == "" {
		req.Tier = store.TierLid
	}
	req.Role = strings.TrimSpace(req.Role)
	if req.Event != 0 {
		e, err := s.st.Event(r.Context(), m.Workspace.ID, req.Event)
		if req.Tier != store.TierInvaller || err != nil || e.State == "geschrapt" || utf8.RuneCountInString(req.Role) > 40 {
			writeErr(w, http.StatusBadRequest, "an invite for one date is an invaller invite for a coming date of this band")
			return
		}
		d, err := time.ParseInLocation(time.DateOnly, e.Day, time.Local)
		if err != nil {
			serverErr(w, err)
			return
		}
		req.Until = d.AddDate(0, 0, 1).Format(time.DateOnly)
	}
	end, err := s.st.CheckInvallerEnd(store.InvallerEnd{Until: req.Until, After: req.After})
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "date": true})
		return
	}
	if t, _ := store.SplitTier(req.Tier); t != store.TierInvaller { // a coach is an invaller too: the end of a term
		end = store.InvallerEnd{}
	}
	if !s.growthOpen(w, r, m.Workspace.ID, false) {
		return
	}
	var link store.Issued
	ttl := inviteTTL
	if req.For != "" {
		ttl = personalInviteTTL
	}
	if req.For != "" {
		link, err = s.st.CreatePersonalInvite(r.Context(), m.Workspace.ID, m.ID, personalInviteTTL, req.Tier, req.For)
	} else {
		link, err = s.st.CreateInvite(r.Context(), m.Workspace.ID, m.ID, inviteTTL, req.Tier)
	}
	if errors.Is(err, store.ErrTier) {
		writeErr(w, http.StatusBadRequest, "tier must be lid, invaller or aanhang")
		return
	}
	if err == nil && end.Until != "" {
		err = s.st.SetInviteEnd(r.Context(), m.Workspace.ID, link.Ref, end)
	}
	if err == nil && req.Event != 0 {
		err = s.st.SetInviteDate(r.Context(), m.Workspace.ID, link.Ref, req.Event, req.Role)
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	// A band on invite review (trust.go): the link waits for an admin.
	held := s.st.InviteReview(r.Context(), m.Workspace.ID)
	if held {
		if err := s.st.HoldInvite(r.Context(), m.Workspace.ID, link.Ref); err != nil {
			serverErr(w, err)
			return
		}
		s.adminChanged()
	}
	out := map[string]any{"token": link.Token, "ref": link.Ref, "path": "/i/" + link.Token, "expires_in_days": int(ttl.Hours() / 24), "expires": time.Now().Add(ttl).Unix(), "tier": req.Tier, "held": held,
		"until": end.Until, "after": map[bool]string{true: end.After}[end.Until != ""], "for": req.For}
	// M20: a group link in the founding week admits at once until then.
	if in, err := s.st.Invite(r.Context(), link.Token); err == nil && in.Founding {
		out["founding_until"] = s.st.FoundingUntil(r.Context(), m.Workspace.ID)
	}
	writeJSON(w, http.StatusOK, out)
}

const deviceLinkTTL = 5 * time.Minute

// createDeviceLink lets a member log in on another device as themselves.
func (s *server) createDeviceLink(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	link, err := s.st.CreateDeviceLink(r.Context(), m.Workspace.ID, m.ID, deviceLinkTTL)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": link.Token, "ref": link.Ref, "path": "/d/" + link.Token, "expires_in_minutes": int(deviceLinkTTL.Minutes())})
}

func (s *server) removeMember(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if t, _ := s.st.TierOf(r.Context(), id); t == store.TierLid {
		if n, err := s.st.LidCount(r.Context(), member(r).Workspace.ID); err == nil && n <= 1 {
			writeJSON(w, http.StatusConflict, map[string]any{"error": store.ErrLastLid.Error(), "last_lid": true})
			return
		}
	}
	err := s.st.RemoveMember(r.Context(), member(r).Workspace.ID, id)
	if err == nil {
		s.hub.disconnect(id)
		s.sweepPleinen(clientID(r)) // a plein's last moderator may have gone
	}
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- avatars ----------
//
// The client downscales a picture to a small square before uploading; the
// server only checks size and type (sniffed, not trusted from the header).
// GET is for band members only. Caching: /api is no-store, except an avatar
// asked for by version (?v=<version>, as listed by /api/members), which never
// changes and is cached privately (never by Cloudflare: it needs the session).
// Without ?v it is revalidated by ETag.

const maxAvatar = 2 << 20

var avatarTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/webp": true}

// ownMember: the {id} in the path, which must be the caller (own profile only).
func ownMember(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return 0, false
	}
	if id != member(r).ID {
		writeErr(w, http.StatusForbidden, "only your own profile")
		return 0, false
	}
	return id, true
}

func (s *server) putAvatar(w http.ResponseWriter, r *http.Request) {
	id, ok := ownMember(w, r)
	if !ok {
		return
	}
	b, mime, ok := readImage(w, r)
	if !ok {
		return
	}
	v, err := s.st.SetAvatar(r.Context(), id, mime, b)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"avatar": v})
}

func (s *server) deleteAvatar(w http.ResponseWriter, r *http.Request) {
	id, ok := ownMember(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteAvatar(r.Context(), id); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) getAvatar(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if member(r).Tier == store.TierAanhang && !s.shownToAanhang(r)[id] {
		writeErr(w, http.StatusNotFound, "no avatar") // another aanhang's picture: G26 Q2
		return
	}
	mime, b, v, err := s.st.Avatar(r.Context(), member(r).Workspace.ID, id)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "no avatar")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	serveImage(w, r, mime, b, v)
}

// readImage reads an uploaded picture (avatar, band logo): at most 2 MB,
// PNG/JPEG/WebP by its bytes. On failure it has answered the request.
func readImage(w http.ResponseWriter, r *http.Request) ([]byte, string, bool) {
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxAvatar))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge, "image too large (max 2 MB)")
		return nil, "", false
	}
	mime := http.DetectContentType(b)
	if len(b) == 0 || !avatarTypes[mime] {
		writeErr(w, http.StatusUnsupportedMediaType, "PNG, JPEG or WebP only")
		return nil, "", false
	}
	return b, mime, true
}

// serveImage answers with a stored picture: immutable when asked for by its
// version (?v=), else revalidated by ETag. Private: it needs the session.
func serveImage(w http.ResponseWriter, r *http.Request, mime string, b []byte, v int64) {
	serveImageFor(w, r, mime, b, v, "private, max-age=31536000, immutable")
}

// serveSocialImage: a picture shown in a social place (a plein, a
// Muzikantkaart). Cached privately for a short while only, so that a block
// or switching the photo off takes effect soon.
func serveSocialImage(w http.ResponseWriter, r *http.Request, mime string, b []byte, v int64) {
	serveImageFor(w, r, mime, b, v, "private, max-age=300")
}

func serveImageFor(w http.ResponseWriter, r *http.Request, mime string, b []byte, v int64, versioned string) {
	ver := strconv.FormatInt(v, 10)
	h := w.Header()
	h.Set("ETag", `"`+ver+`"`)
	if r.URL.Query().Get("v") == ver {
		h.Set("Cache-Control", versioned)
	} else {
		h.Set("Cache-Control", "private, no-cache")
	}
	if r.Header.Get("If-None-Match") == `"`+ver+`"` {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", mime)
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Content-Length", strconv.Itoa(len(b)))
	w.Write(b)
}
