package server

import (
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// One person, several bands (docs/BANDS.md): the person's bands, starting a
// band, old URLs, the combined agenda, linking accounts, and songs that move
// between bands. None of these answer anything about other people's accounts.

func (s *server) bandRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/bands", s.auth(s.listBands))
	mux.Handle("POST /api/bands", s.auth(s.createBand))
	mux.Handle("GET /api/bands/resolve", s.auth(s.resolveBand))
	mux.Handle("GET /api/me/agenda", s.auth(s.myAgenda))
	mux.Handle("GET /api/me/agenda/feed", s.auth(s.agendaFeedState)) // agendafeed.go
	mux.Handle("POST /api/me/agenda/feed", s.auth(s.createAgendaFeed))
	mux.Handle("DELETE /api/me/agenda/feed", s.auth(s.deleteAgendaFeed))
	mux.Handle("POST /api/account/link-code", s.auth(s.linkCode))
	mux.Handle("POST /api/account/link", s.auth(limits.limit(s.linkAccount))) // a phrase can be guessed: public limits
	mux.Handle("POST /api/sheets/{id}/band", s.auth(s.sheetToBand))
	mux.Handle("POST /api/songs/{id}/copy", s.auth(s.copySong))
	mux.Handle("PUT /api/spaces/{id}/items/{item}/copyable", s.auth(s.setCopyable))
	mux.Handle("POST /api/spaces/{id}/items/{item}/copy", s.auth(s.copySpaceSong))
	// Pairing a device by code, the other way round (docs/BANDS.md §15).
	starts := &attempts{proxy: limits.proxy}
	mux.HandleFunc("POST /api/pair", starts.every(s.startPairing))
	mux.HandleFunc("POST /api/pair/claim", limits.limit(s.claimPairing))
	mux.Handle("POST /api/pair/approve", s.auth(limits.limit(s.approvePairing)))
}

func (s *server) startPairing(w http.ResponseWriter, r *http.Request) {
	p, err := s.st.StartPairing(r.Context(), deviceLabel(r.UserAgent()))
	if errors.Is(err, store.ErrPairBusy) {
		w.Header().Set("Retry-After", "60")
		writeErr(w, http.StatusTooManyRequests, "try again later")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"code": p.Code, "ticket": p.Ticket, "expires": p.Expires,
		"path": "/koppel/" + strings.ReplaceAll(p.Code, "-", "")})
}

// claimPairing {ticket[, cancel]}: 202 while waiting, then the session (once).
func (s *server) claimPairing(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Ticket string `json:"ticket"`
		Cancel bool   `json:"cancel"`
	}
	if !readJSON(w, r, &req) || req.Ticket == "" {
		if req.Ticket == "" {
			writeErr(w, http.StatusBadRequest, "missing ticket")
		}
		return
	}
	if req.Cancel {
		s.st.CancelPairing(r.Context(), req.Ticket)
		w.WriteHeader(http.StatusNoContent)
		return
	}
	tok, err := s.st.ClaimPairing(r.Context(), req.Ticket)
	switch {
	case errors.Is(err, store.ErrWaiting):
		w.WriteHeader(http.StatusAccepted)
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "expired or unknown")
	case err != nil:
		serverErr(w, err)
	default:
		s.signedIn(w, r, tok)
	}
}

// approvePairing {code}: on a signed-in device, "Apparaat koppelen".
func (s *server) approvePairing(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	label, err := s.st.ApprovePairing(r.Context(), member(r).Account, req.Code)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "code unknown or expired")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"device": label})
}

func (s *server) listBands(w http.ResponseWriter, r *http.Request) {
	bs, err := s.st.Bands(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

// This is a choice of form, never an authorisation. An existing approved
// membership in any band enables the direct route. CanStartBand rechecks
// the account and all operator restrictions on submit.
func bandStartRoute(bands []store.MyBand) string {
	if len(bands) == 0 {
		return "request"
	}
	for _, b := range bands {
		if b.Tier != store.TierWacht {
			return "direct"
		}
	}
	return "waiting"
}

// createBand: anyone approved in some band (any tier, not while waiting for
// approval) can start a band from the band menu; they are its first member,
// under the name they use in this band. The server admin's pause, the
// allowlist and the per-week limit apply (admin.go, store.CanStartBand).
func (s *server) createBand(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
		Kind string `json:"kind"` // "band" (or empty) or "solo": Solo of duo (E95)
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !store.ValidBandKind(req.Kind) {
		writeErr(w, http.StatusBadRequest, "unknown kind")
		return
	}
	name := cleanName(req.Name, 60)
	if name == "" {
		writeErr(w, http.StatusBadRequest, "name required")
		return
	}
	m := member(r)
	allowed, err := s.st.CanStartBand(r.Context(), m.Account)
	var paused store.ErrPaused
	switch {
	case errors.Is(err, store.ErrWaitTier):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "wait for approval first", "waiting": true})
		return
	case errors.As(err, &paused):
		_, msg := s.st.Paused(r.Context(), paused.What)
		writeJSON(w, http.StatusLocked, map[string]any{"error": "starting bands is paused", "paused": paused.What, "message": msg})
		return
	case errors.Is(err, store.ErrAllowlist):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "only members of allowed bands", "refused": "allowlist"})
		return
	case errors.Is(err, store.ErrLimit):
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many new bands this week", "limit": true, "per_week": s.st.BandsPerWeek(r.Context())})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	nm, err := s.st.CreateBand(r.Context(), m.Account, name, m.DisplayName, allowed)
	if err != nil {
		serverErr(w, err)
		return
	}
	if err := s.st.SetBandKind(r.Context(), nm.Workspace.ID, req.Kind); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "bands"})
	writeJSON(w, http.StatusCreated, map[string]any{"id": nm.Workspace.ID, "name": nm.Workspace.Name, "slug": nm.Workspace.Slug, "member": nm.ID})
}

// resolveBand: which of my bands holds this object, for old URLs without
// /b/{slug} and for the gone page's "Openen in …" (UX §4an). Songs, setlists
// and events belong to a band; a recording, a publish batch, a conversation
// or a space answers only for a band whose member may see it (the same
// checks as opening it). Another band's, a hidden one and a missing one are
// the same 404.
func (s *server) resolveBand(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	for _, kind := range []string{"song", "setlist", "event", "recording", "batch", "conv", "space"} {
		v := q.Get(kind)
		if v == "" {
			continue
		}
		if id, err := strconv.ParseInt(v, 10, 64); err == nil && id > 0 {
			if slug, ok := s.bandWith(r, kind, id); ok {
				writeJSON(w, http.StatusOK, map[string]string{"slug": slug})
				return
			}
		}
		break
	}
	writeErr(w, http.StatusNotFound, "not found")
}

func (s *server) bandWith(r *http.Request, kind string, id int64) (string, bool) {
	ctx, acct := r.Context(), member(r).Account
	switch kind {
	case "song", "setlist", "event":
		slug, err := s.st.ResolveBand(ctx, acct, kind, id)
		return slug, err == nil
	}
	ms, err := s.st.AccountMembers(ctx, acct)
	if err != nil {
		return "", false
	}
	for _, m := range ms {
		var err error
		switch kind {
		case "recording":
			var rec store.Recording
			if rec, err = s.st.Recording(ctx, m.Workspace.ID, id); err == nil {
				var see bool
				if see, err = s.st.CanSee(ctx, m.Workspace.ID, rec, m.ID); err == nil && !see {
					err = store.ErrNotFound
				}
			}
		case "batch":
			_, err = s.st.BatchOf(ctx, m.Workspace.ID, m.ID, id)
		case "conv":
			_, err = s.st.Conv(ctx, m, id)
		case "space":
			_, err = s.st.Space(ctx, m, id)
		default:
			return "", false
		}
		if err == nil && m.Workspace.Slug != "" {
			return m.Workspace.Slug, true
		}
	}
	return "", false
}

var isoDay = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// myAgenda: the events of all my bands (read only, only for me).
func (s *server) myAgenda(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Has("open") {
		s.myAgendaOpen(w, r)
		return
	}
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if !isoDay.MatchString(from) || !isoDay.MatchString(to) || to < from {
		writeErr(w, http.StatusBadRequest, "from and to: YYYY-MM-DD")
		return
	}
	ev, err := s.st.MyAgenda(r.Context(), member(r).Account, from, to)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ev)
}

// linkCode: on a device signed in as the account that should be folded in.
func (s *server) linkCode(w http.ResponseWriter, r *http.Request) {
	code, err := s.st.LinkCode(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"code": code, "expires_in_minutes": 5})
}

// linkAccount {code} or {phrase}: fold the other account (proven by its code
// or its recovery phrase) into this one. Bands both are in merge the two
// members. Rate limited like recovery (guessing a phrase).
func (s *server) linkAccount(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code   string `json:"code"`
		Phrase string `json:"phrase"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	var merged []int64
	var err error
	switch {
	case req.Code != "":
		merged, err = s.st.LinkWithCode(r.Context(), m.Account, req.Code, s.st.SessionRef(r.Context(), sessionToken(r)))
	case req.Phrase != "":
		merged, err = s.st.LinkWithPhrase(r.Context(), m.Account, req.Phrase, s.st.SessionRef(r.Context(), sessionToken(r)))
	default:
		writeErr(w, http.StatusBadRequest, "code or phrase required")
		return
	}
	switch {
	case errors.Is(err, store.ErrSelf):
		writeErr(w, http.StatusBadRequest, "that is this account")
		return
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "code or phrase unknown or expired")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	for _, id := range merged {
		s.hub.disconnect(id)
	}
	// The security notice (store: accounts_linked) on every device, and by mail.
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "security"})
	s.mail.security(m.Account, "accounts_linked", "")
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "bands"})
	bs, _ := s.st.Bands(r.Context(), m.Account)
	writeJSON(w, http.StatusOK, map[string]any{"bands": bs, "merged": len(merged)})
}

// copySong {to: slug}: "Kopie naar <band>" for a band of the same person.
// The copy is the song's text only: its tracks (Sporen) and recordings stay in
// this band. Should a copy ever take recordings along, each must pass
// mayShareTrack(rec, shareBandCopy) (tracks.go).
func (s *server) copySong(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		To string `json:"to"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	var to int64
	for _, b := range mustBands(s, r, m.Account) {
		if b.Slug == req.To && b.ID != m.Workspace.ID && store.Full(b.Tier) { // never into a band where I am aanhang
			to = b.ID
		}
	}
	if to == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	d, err := s.st.CopySong(r.Context(), m, id, to)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publish(to, liveEvent{Type: "changed", Topic: "songs", Path: "/api/songs", By: m.DisplayName})
	writeJSON(w, http.StatusCreated, map[string]any{"song": songOut(d), "slug": req.To})
}

func mustBands(s *server, r *http.Request, acct int64) []store.MyBand {
	bs, _ := s.st.Bands(r.Context(), acct)
	return bs
}

// setCopyable {copyable}: the band that shared a song into a space lets the
// other bands take a copy into their own band: with its text only when the
// song is marked eigen werk, else chords and scat (CopySpaceSong).
func (s *server) setCopyable(w http.ResponseWriter, r *http.Request) {
	it, ok := s.spaceItem(w, r)
	if !ok {
		return
	}
	var req struct {
		Copyable bool `json:"copyable"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	it, err := s.st.SetItemCopyable(r.Context(), member(r), it.Space, it.ID, req.Copyable)
	if errors.Is(err, store.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "only the band that shared a song")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, it)
}

// copySpaceSong: take a copy of a song shared into a space into my band.
func (s *server) copySpaceSong(w http.ResponseWriter, r *http.Request) {
	it, ok := s.spaceItem(w, r)
	if !ok {
		return
	}
	m := member(r)
	d, err := s.st.CopySpaceSong(r.Context(), m, it.Space, it.ID, func(body, seed string) string {
		return scat.Render(body, scatSeed("space\x00"+seed)) // the same scat the space view shows
	})
	if errors.Is(err, store.ErrForbidden) {
		writeErr(w, http.StatusForbidden, "this song may not be copied")
		return
	}
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "songs", Path: "/api/songs", By: m.DisplayName})
	writeJSON(w, http.StatusCreated, map[string]any{"song": songOut(d), "slug": m.Workspace.Slug})
}
