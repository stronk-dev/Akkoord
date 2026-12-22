package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The trust layer (DESIGN §10.5): every social write asks
// mayReach first. Person blocks hit the blocked person's whole account and
// stay invisible to them; contact requests are the only way to reach a
// stranger; reports (Melden) carry a snapshot the reporter chose and go to
// the moderation queue in /beheer; new accounts are on probation for 14
// days.
//
//	GET    /api/me/privacy                       {privacy, blocks, incoming, outgoing, busy_names}
//	PUT    /api/me/privacy      {contact_open, findable, show_where, busy_name: {member, on}}
//	GET    /api/person-blocks
//	POST   /api/person-blocks   {member}          block a person (account level, invisibly)
//	DELETE /api/person-blocks/{member}       (0?blok={id}: a block whose membership is gone)
//	GET    /api/directory/{id}/people             findable musicians of a listed band
//	GET    /api/contact                           {incoming, outgoing}
//	POST   /api/contact         {to, text}        to: a member id; text ≤ 500
//	POST   /api/contact/{id}    {action}          accept | ignore | block (the recipient)
//	DELETE /api/contact/{id}                      the sender withdraws
//	POST   /api/reports         {kind, id, category, note, context}
//
// Admin (admin.go's gate: 404 for anyone else):
//
//	GET    /api/admin/reports
//	POST   /api/admin/reports/{id} {action, days, reason}   hide | freeze | readonly | dismiss | remove (jonger16)
//	GET    /api/admin/modlog
//	GET    /api/admin/invites                     invite links held for review
//	POST   /api/admin/invites/{ref} {approve}
//	PUT    /api/admin/accounts/{id}/trust {lift_probation, unfreeze, resume_invites}

// The answers of mayReach. Each maps to a Dutch message (reachMessage).
// errBlocked never tells a stranger that they were blocked.
var (
	errBlocked   = errors.New("blocked")
	errProbation = errors.New("probation")
	errFrozen    = errors.New("frozen")
)

var reachActions = map[string]bool{"contact": true, "post": true, "reply": true, "jam-signup": true, "rsvp": true, "channel-create": true, "link": true}

// mayReach: may account `from` do `action` toward account `to` (0 = no specific target)?
// Actions: "contact", "post", "reply", "jam-signup", "rsvp", "channel-create", "link".
// A reply (a band's channel) passes probation; its links do not.
// nil = allowed; errBlocked / errProbation otherwise (each maps to a Dutch message).
// errFrozen: a moderator froze from's social posting (statement of reasons sent).
//
//   - frozen: nothing social.
//   - probation (the first 14 days; admins and lifted accounts are exempt):
//     no link, contact, channel-create or jam-signup (a jam host may still
//     approve a signup by hand: callers treat errProbation as "needs the
//     host" for jam-signup).
//   - to blocked any member of from (account level): errBlocked. A block the
//     other way (from blocked a member of to) is not checked here: from
//     blocked one hat, and refusing the others would tell from that they are
//     the same person. Callers that know the member check BlockedMembers.
//   - contact: to closed for requests → errBlocked.
//
// Everyone is 16 or older (U12, Onze afspraken), so nothing here depends on
// age.
func (s *server) mayReach(ctx context.Context, from, to int64, action string) error {
	if !reachActions[action] {
		return fmt.Errorf("mayReach: unknown action %q", action)
	}
	if s.st.FrozenUntil(ctx, from) != 0 {
		return errFrozen
	}
	switch action {
	case "link", "contact", "channel-create", "jam-signup":
		if s.st.ProbationUntil(ctx, from) != 0 {
			return errProbation
		}
	}
	if to == 0 || to == from {
		return nil
	}
	if s.st.BlockedBy(ctx, to, from) {
		return errBlocked
	}
	if action == "contact" && !s.st.ContactOpen(ctx, to) {
		return errBlocked
	}
	return nil
}

// reachMessage is the Dutch text for a mayReach answer.
func reachMessage(err error) string {
	switch {
	case errors.Is(err, errProbation):
		return "Je account is nog nieuw (proeftijd van 14 dagen). Links, contactverzoeken, nieuwe kanalen en je zonder goedkeuring aanmelden voor een jam kunnen nog niet."
	case errors.Is(err, errFrozen):
		return "Beheer heeft je berichten in gedeelde plekken bevroren. Waarom staat bij je meldingen onder Ik → Instellingen → Account."
	case errors.Is(err, errBlocked):
		return "Dat lukt niet bij deze persoon."
	}
	return "Dat lukt nu niet."
}

// reachErr answers a refused mayReach: 403 {error, reach, message}.
func reachErr(w http.ResponseWriter, err error) {
	code := "other"
	for _, e := range []error{errBlocked, errProbation, errFrozen} {
		if errors.Is(err, e) {
			code = e.Error()
		}
	}
	if code == "other" {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusForbidden, map[string]any{"error": "not allowed", "reach": code, "message": reachMessage(err)})
}

// allowReach: mayReach, answering the refusal itself; true = go on.
func (s *server) allowReach(w http.ResponseWriter, r *http.Request, to int64, action string) bool {
	if err := s.mayReach(r.Context(), member(r).Account, to, action); err != nil {
		reachErr(w, err)
		return false
	}
	return true
}

// linkRe: something a reader could open: a URL, www.…, or a bare domain.
var linkRe = regexp.MustCompile(`(?i)(\b[a-z][a-z0-9+.-]*://|\bwww\.|\b[a-z0-9-]+\.(nl|be|com|net|org|eu|de|io|me|ly|app|link|shop|info|biz|co|tv|fm|xyz)\b)`)

// hasLink: does text carry a link (refused during probation in social places)?
func hasLink(text string) bool { return linkRe.MatchString(text) }

// allowSocialText: a post into a place other bands read (a space, a
// connection note): frozen accounts post nothing, new accounts no links.
func (s *server) allowSocialText(w http.ResponseWriter, r *http.Request, text string) bool {
	if !s.allowReach(w, r, 0, "post") {
		return false
	}
	return !hasLink(text) || s.allowReach(w, r, 0, "link")
}

func (s *server) trustRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/privacy", s.auth(s.getPrivacy))
	mux.Handle("PUT /api/me/privacy", s.auth(s.putPrivacy))
	mux.Handle("GET /api/person-blocks", s.auth(s.listPersonBlocks))
	mux.Handle("POST /api/person-blocks", s.auth(s.blockPerson))
	mux.Handle("DELETE /api/person-blocks/{member}", s.auth(s.unblockPerson))
	mux.Handle("GET /api/directory/{id}/people", s.auth(s.contactPeople))
	mux.Handle("GET /api/contact", s.auth(s.listContacts))
	mux.Handle("POST /api/contact", s.auth(s.sendContact))
	mux.Handle("POST /api/contact/koffie", s.auth(s.coffee))
	mux.Handle("POST /api/contact/{id}", s.auth(s.decideContact))
	mux.Handle("DELETE /api/contact/{id}", s.auth(s.withdrawContact))
	mux.Handle("POST /api/reports", s.auth(s.report))
}

// ---------- Ik → Privacy ----------

func (s *server) getPrivacy(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	blocks, err := s.st.PersonBlocks(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	chatBlocks, err := s.st.LiveChatBlocks(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	if m.Tier == store.TierHome {
		// The inbox reads messages through /api/contact. No band preferences here.
		writeJSON(w, http.StatusOK, map[string]any{"privacy": s.st.PrivacyOf(r.Context(), m.Account), "blocks": blocks, "live_blocks": chatBlocks})
		return
	}
	in, out, err := s.st.Contacts(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	busy, err := s.st.BusyNames(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"privacy": s.st.PrivacyOf(r.Context(), m.Account), "live_blocks": chatBlocks, "blocks": blocks, "incoming": in, "outgoing": out, "busy_names": busy})
}

func (s *server) putPrivacy(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ContactOpen *bool `json:"contact_open"`
		Findable    *bool `json:"findable"`
		ShowWhere   *bool `json:"show_where"`
		// One band: may the person's other bands see its name when a date
		// is taken there (else only "bezet")?
		BusyName *struct {
			Member int64 `json:"member"`
			On     bool  `json:"on"`
		} `json:"busy_name"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if m.Tier == store.TierHome && (req.Findable != nil || req.ShowWhere != nil || req.BusyName != nil) {
		writeErr(w, http.StatusForbidden, "band required")
		return
	}
	if req.BusyName != nil {
		if err := s.st.SetBusyNamed(r.Context(), m.Account, req.BusyName.Member, req.BusyName.On); err != nil {
			storeErr(w, err)
			return
		}
		// The other bands' planners redraw with or without the name.
		var ws int64
		s.st.DB.QueryRowContext(r.Context(), `SELECT workspace_id FROM members WHERE id = ?`, req.BusyName.Member).Scan(&ws)
		if linked, err := s.st.LinkedBands(r.Context(), ws); err == nil {
			for _, b := range linked {
				s.hub.publish(b, liveEvent{Type: "changed", Topic: "planner"})
			}
		}
	}
	p := s.st.PrivacyOf(r.Context(), m.Account)
	if req.ContactOpen != nil {
		p.ContactOpen = *req.ContactOpen
	}
	if req.Findable != nil {
		p.Findable = *req.Findable
	}
	if req.ShowWhere != nil {
		p.ShowWhere = *req.ShowWhere
	}
	if err := s.st.SetPrivacy(r.Context(), m.Account, p); err != nil {
		serverErr(w, err)
		return
	}
	if req.ShowWhere != nil {
		s.hub.setShowWhere(m.Account, p.ShowWhere)
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "privacy", Client: clientID(r)})
	writeJSON(w, http.StatusOK, s.st.PrivacyOf(r.Context(), m.Account))
}

// ---------- person blocks ----------

func (s *server) listPersonBlocks(w http.ResponseWriter, r *http.Request) {
	bs, err := s.st.PersonBlocks(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

// blockPerson {member}: from then on that person (every hat) cannot send
// you requests, reach you or reply to you; you no longer see what that
// member writes. They are not told.
func (s *server) blockPerson(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Member int64 `json:"member"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	b, err := s.st.BlockPerson(r.Context(), m.Account, req.Member)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "that is you")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "privacy", Client: clientID(r)})
	writeJSON(w, http.StatusCreated, b)
}

func (s *server) unblockPerson(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("member"), 10, 64)
	blok, _ := strconv.ParseInt(r.URL.Query().Get("blok"), 10, 64)
	if err != nil || id < 0 || id == 0 && blok <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	m := member(r)
	if err := s.st.UnblockPerson(r.Context(), m.Account, id, blok); err != nil {
		serverErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "privacy", Client: clientID(r)})
	w.WriteHeader(http.StatusNoContent)
}

// ---------- contact requests ----------

func (s *server) contactPeople(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ps, err := s.st.ContactPeople(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ps)
}

func (s *server) listContacts(w http.ResponseWriter, r *http.Request) {
	in, out, err := s.st.Contacts(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"incoming": in, "outgoing": out})
}

// sendContact {to, text}: one message to a member of another band. A block
// on the other side drops it silently: the sender sees "sent"
// either way. People who already share a band or a space answer 409.
func (s *server) sendContact(w http.ResponseWriter, r *http.Request) {
	var req struct {
		To   int64  `json:"to"`
		Card int64  `json:"card"` // from a musician's page (U65): the card's holder, named as on the card
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if utf8.RuneCountInString(req.Text) > store.ContactMax {
		writeErr(w, http.StatusBadRequest, "at most 500 characters")
		return
	}
	text, ok := cleanText(req.Text, store.ContactMax)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	m := member(r)
	ctx := r.Context()
	cardName := ""
	if req.Card > 0 { // a card that is on is seen by everyone signed in: knowing it is enough
		c, err := s.st.CardOf(ctx, m.Account, req.Card)
		if err != nil {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		hat, ok := s.st.CardHat(ctx, c.Acct)
		if !ok {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		req.To, cardName = hat.ID, c.Name // hat.ID 0: the holder is in no band (the person: c.Acct)
	} else if !s.st.KnowsMember(ctx, m.Account, req.To) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var to int64
	var err error
	if req.To == 0 && cardName != "" {
		to, _ = s.st.CardAccount(ctx, req.Card)
	} else {
		_, to, _, err = s.st.MemberLabel(ctx, req.To)
	}
	if err != nil || to == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if to == m.Account {
		writeErr(w, http.StatusBadRequest, "that is you")
		return
	}
	if s.st.BlockedMembers(ctx, m.Account)[req.To] {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "you blocked this person", "blocked": true})
		return
	}
	if s.st.SharesSpace(ctx, m.Account, to) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already in touch", "already": true})
		return
	}
	if !s.st.ContactOpen(ctx, to) { // said whether or not they blocked the sender: no difference to see
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "not open to contact requests", "closed": true})
		return
	}
	deliver := true
	switch err := s.mayReach(ctx, m.Account, to, "contact"); {
	case err == nil:
	case errors.Is(err, errBlocked):
		deliver = false // invisible: stored as dropped, answered as sent
	default:
		reachErr(w, err)
		return
	}
	if deliver && hasLink(text) && !s.allowReach(w, r, to, "link") {
		return
	}
	var c store.Contact
	if cardName != "" {
		c, err = s.st.CreateCardContact(ctx, m, req.To, to, cardName, text, deliver)
	} else {
		c, err = s.st.CreateContact(ctx, m, req.To, text, deliver)
	}
	switch {
	case errors.Is(err, store.ErrRate):
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many requests today", "per_day": store.ContactsPerDay})
		return
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already asked", "sent": true})
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	if deliver {
		s.hub.publishAccount(to, liveEvent{Type: "changed", Topic: "security"}) // the notice banner
		s.hub.publishAccount(to, liveEvent{Type: "changed", Topic: "privacy"})
	}
	writeJSON(w, http.StatusCreated, c)
}

// decideContact {action, mode}: the recipient accepts (mode pair, the
// default: a 1-on-1 between the two of them; bands: a space between the two
// bands; either way with the request as its first message), ignores
// (silent) or blocks the sender.
func (s *server) decideContact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Action string `json:"action"`
		Mode   string `json:"mode"`
	}
	if !readJSON(w, r, &req) || !pairMode(w, req.Mode) {
		return
	}
	m := member(r)
	p, err := s.st.DecideContact(r.Context(), m.Account, id, req.Action, req.Mode)
	switch {
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your bands blocked each other", "band_blocked": true})
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	s.hub.publishAccount(m.Account, liveEvent{Type: "changed", Topic: "privacy", Client: clientID(r)})
	s.pingPair(r.Context(), p)
	writeJSON(w, http.StatusOK, pairAnswer(p))
}

func (s *server) withdrawContact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.WithdrawContact(r.Context(), member(r).Account, id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- Melden ----------

// reportTarget is what a report is about, resolved for the reporter.
type reportTarget struct {
	Account, Member, Band int64
	Label                 string
	Snapshot              []store.SnapItem
}

// reportKinds: other social features (events, jams, pleinen, band pages)
// add a resolver for their own kind here; it must check that the reporter
// may see the item and build the snapshot from what the reporter sees.
var reportKinds = map[string]func(s *server, r *http.Request, id int64, earlier []int64) (reportTarget, error){}

func (s *server) resolveReport(r *http.Request, kind string, id int64, earlier []int64) (reportTarget, error) {
	m := member(r)
	ctx := r.Context()
	switch kind {
	case "coffee":
		acct, label, body, err := s.st.CoffeeReport(ctx, m.Account, id)
		if err != nil {
			return reportTarget{}, err
		}
		return reportTarget{Account: acct, Label: label, Snapshot: []store.SnapItem{{ID: id, Who: label, Text: body, Reported: true}}}, nil
	case "message":
		snap, msg, err := s.st.Snapshot(ctx, m, id, earlier)
		if err != nil {
			return reportTarget{}, err
		}
		t := reportTarget{Snapshot: snap}
		if msg.Author != 0 {
			t.Label, t.Account, t.Band, _ = s.st.MemberLabel(ctx, msg.Author)
			t.Member = msg.Author
		}
		return t, nil
	case "member":
		if !s.st.KnowsMember(ctx, m.Account, id) {
			return reportTarget{}, store.ErrNotFound
		}
		label, acct, ws, err := s.st.MemberLabel(ctx, id)
		if err != nil {
			return reportTarget{}, err
		}
		inst := s.st.Instrument(ctx, id)
		text := "Profiel: " + label
		if inst != "" {
			text += " (" + inst + ")"
		}
		return reportTarget{Account: acct, Member: id, Band: ws, Label: label, Snapshot: []store.SnapItem{{ID: id, Who: label, Text: text, Reported: true}}}, nil
	case "band":
		if id == m.Workspace.ID {
			return reportTarget{}, store.ErrNotFound // not your own band
		}
		p, err := s.st.BandCard(ctx, m, id)
		if err != nil {
			return reportTarget{}, err
		}
		text := "Bandkaart: " + p.Name
		for _, x := range []string{p.City, p.Style, p.About} {
			if x != "" {
				text += " · " + x
			}
		}
		return reportTarget{Band: id, Label: p.Name, Snapshot: []store.SnapItem{{ID: id, Who: p.Name, Text: text, Reported: true}}}, nil
	}
	if f, ok := reportKinds[kind]; ok {
		return f(s, r, id, earlier)
	}
	return reportTarget{}, store.ErrBadChoice
}

// report {kind, id, category, note, context}: Melden. The snapshot is built
// here from what the reporter can see (for a message: it and the earlier
// messages of the same conversation the reporter picked, at most 10). The
// admins get it in /beheer, and about a message in a plein its moderators
// too (pleinreports.go); the reported person never learns who reported.
func (s *server) report(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind     string  `json:"kind"`
		ID       int64   `json:"id"`
		Category string  `json:"category"`
		Note     string  `json:"note"`
		Context  []int64 `json:"context"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if _, ok := store.ReportCategories[req.Category]; !ok || req.ID <= 0 || len(req.Context) > 50 {
		writeErr(w, http.StatusBadRequest, "category must be spam, oplichting, intimidatie, onwettig, jonger16, auteursrecht or anders")
		return
	}
	note, _ := cleanText(req.Note, 1000)
	t, err := s.resolveReport(r, req.Kind, req.ID, req.Context)
	if err != nil {
		storeErr(w, err)
		return
	}
	m := member(r)
	if t.Account == m.Account && t.Account != 0 {
		writeErr(w, http.StatusBadRequest, "that is you")
		return
	}
	if !s.allowPost(w, m) {
		return
	}
	// Something said in a plein goes to its moderators too (pleinreports.go).
	var plein int64
	if req.Kind == "message" {
		plein = s.st.PleinOfMessage(r.Context(), req.ID)
	}
	id, err := s.st.AddReport(r.Context(), store.Report{Kind: req.Kind, Target: req.ID, TargetLabel: t.Label, Reporter: m.DisplayName + " · " + m.Workspace.Name,
		Category: req.Category, Note: note, Snapshot: t.Snapshot, TargetAccount: t.Account, TargetMember: t.Member, TargetWS: t.Band, ReporterAcct: m.Account, Plein: plein})
	if err != nil {
		storeErr(w, err)
		return
	}
	out := map[string]any{"id": id}
	if plein != 0 {
		if told := s.st.NotifyPleinReport(r.Context(), plein, t.Account, req.Category); len(told) > 0 {
			out["moderators"] = true // the toast says who looks at it
			s.pingPleinReports(r, plein)
		}
	}
	s.adminChanged()
	writeJSON(w, http.StatusCreated, out)
}

// ---------- the moderation queue (/beheer → Meldingen) ----------

func (s *server) adminReports(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Reports(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) adminReport(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Action string `json:"action"`
		Days   int    `json:"days"`
		Reason string `json:"reason"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Days < 0 || req.Days > 3650 {
		writeErr(w, http.StatusBadRequest, "days must be 0–3650")
		return
	}
	reason, _ := cleanText(req.Reason, 500)
	rep, err := s.st.ReportByID(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	if req.Action == store.ModRemove { // reported as younger than 16 (U12)
		d, err := s.st.RemoveReportedAccount(r.Context(), s.actor(r), id, reason)
		if errors.Is(err, store.ErrBadChoice) {
			writeErr(w, http.StatusBadRequest, "remove is only for a report of someone younger than 16")
			return
		}
		if err != nil {
			adminErr(w, err)
			return
		}
		s.accountGone(rep.TargetAccount, d)
		s.noticeDecided(r.Context(), id, req.Action, reason)
		s.done(w, nil)
		return
	}
	acct, err := s.st.ModAction(r.Context(), s.actor(r), id, req.Action, req.Days, reason)
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "action must be hide, freeze, readonly, dismiss or remove")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	if acct != 0 {
		s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "security"}) // the statement of reasons
	}
	if rep.State == "open" {
		s.noticeDecided(r.Context(), id, req.Action, reason) // a notice from /melden: its page and mail show the decision
	}
	if req.Action == store.ModHide {
		switch rep.Kind {
		case "release":
			s.previewCards.drop(rep.Target)
		case "band", "card":
			s.previewCards.drop(0)
		}
	}
	if req.Action == store.ModHide && rep.Kind == "message" {
		s.pingMessage(r.Context(), rep.Target)
	}
	if req.Action == store.ModReadonly && rep.TargetWS != 0 {
		s.hub.publish(rep.TargetWS, liveEvent{Type: "changed", Topic: "band"})
	}
	s.done(w, nil)
}

// pingMessage: the readers of a message's conversation refetch it.
func (s *server) pingMessage(ctx context.Context, msg int64) {
	var conv, ws, space int64
	if err := s.st.DB.QueryRowContext(ctx, `SELECT c.id, coalesce(c.workspace_id, 0), coalesce(c.space_id, 0) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ?`, msg).Scan(&conv, &ws, &space); err != nil {
		return
	}
	bands := []int64{ws}
	if space != 0 {
		bands, _ = s.st.SpaceBands(ctx, space)
	}
	ev := liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(conv, 10)}
	for _, b := range bands {
		s.hub.publish(b, ev)
	}
}

func (s *server) adminModLog(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.ModLog(r.Context(), 200)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) adminHeldInvites(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.HeldInvites(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *server) adminDecideInvite(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Approve *bool `json:"approve"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Approve == nil {
		writeErr(w, http.StatusBadRequest, "missing decision")
		return
	}
	s.done(w, s.st.DecideHeldInvite(r.Context(), s.actor(r), r.PathValue("ref"), *req.Approve))
}

func (s *server) adminTrust(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		LiftProbation bool `json:"lift_probation"`
		Unfreeze      bool `json:"unfreeze"`
		ResumeInvites bool `json:"resume_invites"` // musician invites stood still after an invitee's moderation action
	}
	if !readJSON(w, r, &req) {
		return
	}
	var err error
	if req.LiftProbation {
		err = s.st.LiftProbation(r.Context(), s.actor(r), id)
	}
	if err == nil && req.Unfreeze {
		err = s.st.Unfreeze(r.Context(), s.actor(r), id)
		s.hub.publishAccount(id, liveEvent{Type: "changed", Topic: "security"})
	}
	if err == nil && req.ResumeInvites {
		err = s.st.ResumeInvites(r.Context(), s.actor(r), id)
		s.hub.publishAccount(id, liveEvent{Type: "changed", Topic: "invites"})
	}
	s.done(w, err)
}
