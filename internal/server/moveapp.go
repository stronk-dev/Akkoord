package server

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/fed"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Verhuizen in the app (V15, product/V09/design.md §10, DESIGN §9f "Moving
// a band"). The CLI `akkoord move-band` (V10) does every step; these routes
// run the same steps (MoveRunner, implemented by the transfer package) from
// the band's settings and from Beheer. Files still travel by hand: Beheer
// offers them for download and takes them as uploads. The one request to
// the other server is the admin's key check (fed.FetchDocument, rule 5).
//
// Band (lids; the old server):
//
//	GET    /api/band/verhuizen           the request, the move, what travels and stays, the code for a lid
//	POST   /api/band/verhuizen           ask {target, at, public_redirect, wipe_now} (fresh)
//	POST   /api/band/verhuizen/akkoord   the second lid confirms (fresh)
//	DELETE /api/band/verhuizen           Niet nu (before the fence), or ask the admin to stop (fresh)
//
// Band (lids; the new server, the band received):
//
//	POST   /api/band/verhuizen/klopt       Klopt, hier verder: the ontvangstbewijs (fresh)
//	POST   /api/band/verhuizen/klopt-niet  {reason, line}: the weigering; the copy goes (fresh)
//	GET    /api/band/opnieuw-delen         what the old server shared (V13 intents, never a token)
//	POST   /api/band/opnieuw-delen/{id}    Opnieuw delen: a new link of the same kind
//	DELETE /api/band/opnieuw-delen/{id}    Niet meer nodig
//
// Admin (Beheer → Bands → Verhuizen and Ontvangen): see moveAdminRoutes.

// MoveRunner runs the steps of a band move with the code of `akkoord
// move-band` (transfer.AppMoves).
type MoveRunner interface {
	Preview(ctx context.Context, ws int64) (MovePreview, error)
	Offer(ctx context.Context, ws int64, target, targetKey string, publicRedirect bool, lids int, dir string) (MoveStep, error)
	Receive(ctx context.Context, offer []byte, code, bundle string) (MoveStep, error)
	Accept(ctx context.Context, move string) (MoveStep, error)
	Decline(ctx context.Context, move, reason string) (MoveStep, error)
	Release(ctx context.Context, receipt []byte, code string) (MoveStep, error)
	Settle(ctx context.Context, release, abort []byte) (MoveStep, error)
	Abort(ctx context.Context, move string, decline []byte, code string) (MoveStep, error)
	Code(file []byte, kind string) string
	OfferInfo(file []byte) (OfferInfo, error)
}

// MoveStep is what one step did.
type MoveStep struct {
	Move, Role, State string
	Workspace         int64
	Code, CodeKind    string
	Seats             int
	Files             map[string][]byte
}

// MovePreview: counts of what travels, what stays behind and what blocks.
type MovePreview struct {
	Go      map[string]int64 `json:"go"`
	Stay    map[string]int64 `json:"stay"`
	Blocked map[string]int64 `json:"blocked"`
}

// OfferInfo is what an offer says (before it is checked).
type OfferInfo struct {
	Move        string `json:"move"`
	Band        string `json:"band"`
	Source      string `json:"source"`
	SourceKey   string `json:"source_key"`
	Target      string `json:"target"`
	AcceptUntil int64  `json:"accept_until"`
	LidsAgreed  int    `json:"lids_agreed"`
}

// WithMoves gives the server the move steps (cmd/akkoord: transfer.NewAppMoves)
// and the folder next to the database that holds bundles and uploads (mode 0700).
func WithMoves(mk func(*sql.DB, string) MoveRunner, dir string) Option {
	return func(s *server) { s.moveMk, s.moveDir = mk, dir }
}

// moveFetch: the key check's HTTP client (tests swap it).
var moveFetch = func(ctx context.Context, origin string) (fed.Document, error) {
	return fed.FetchDocument(ctx, origin, nil)
}

func (s *server) initMoves() {
	if s.moveMk == nil {
		return
	}
	origin := ""
	if s.rp != nil {
		origin = s.rp.Origin
	}
	s.moveRun = s.moveMk(s.st.DB, origin)
	// Originals kept elsewhere travel too, read the way the backup reads them.
	if o, ok := s.moveRun.(interface{ UseOriginals(OriginalSource) }); ok {
		o.UseOriginals(s)
	}
}

func (s *server) origin() string {
	if s.rp != nil {
		return s.rp.Origin
	}
	return ""
}

// moveGate: what a band in a move still takes (server.go): re-confirming
// who you are, the admin's routes (they act on the server, and the fence in
// the database guards the band's rows), and the steps of the move itself.
var moveGate = gateMux(adminRoutes, []string{
	"POST /api/account/reauth", "POST /api/account/reauth/options", "POST /api/account/reauth/passkey",
	"DELETE /api/band/verhuizen", "POST /api/band/verhuizen/klopt", "POST /api/band/verhuizen/klopt-niet",
	"POST /api/members/{id}/seat-claim", // the new server: lids hand out the other seats while the band is checked
})

func (s *server) moveAppRoutes(mux *http.ServeMux) {
	s.moveDirectRoutes(mux) // the direct hand-off (movedirect.go)
	mux.Handle("GET /api/band/verhuizen", s.auth(s.getBandMove))
	mux.Handle("POST /api/band/verhuizen", s.auth(s.askBandMove))
	mux.Handle("POST /api/band/verhuizen/akkoord", s.auth(s.agreeBandMove))
	mux.Handle("DELETE /api/band/verhuizen", s.auth(s.cancelBandMove))
	mux.Handle("POST /api/band/verhuizen/klopt", s.auth(s.acceptBandMove))
	mux.Handle("POST /api/band/verhuizen/klopt-niet", s.auth(s.declineBandMove))
	mux.Handle("GET /api/band/opnieuw-delen", s.auth(s.shareIntents))
	mux.Handle("POST /api/band/opnieuw-delen/{id}", s.auth(s.reshare))
	mux.Handle("DELETE /api/band/opnieuw-delen/{id}", s.auth(s.dropIntent))
	go s.sweepMoveRequests()
}

// ---------- the band's own page ----------

// bandMoveView is a move as the lids see it.
type bandMoveView struct {
	Move        string `json:"move"`
	Role        string `json:"role"`
	State       string `json:"state"`
	Peer        string `json:"peer"`        // the other server's host
	PeerOrigin  string `json:"peer_origin"` // its origin (the new server takes a carried draft from it)
	Code        string `json:"code,omitempty"`
	CodeKind    string `json:"code_kind,omitempty"`
	FencedAt    int64  `json:"fenced_at,omitempty"`
	AcceptUntil int64  `json:"accept_until,omitempty"`
	SettleUntil int64  `json:"settle_until,omitempty"`
	ReleasedAt  int64  `json:"released_at,omitempty"`
	DoneAt      int64  `json:"done_at,omitempty"`
}

func hostOf(origin string) string {
	if u, err := url.Parse(origin); err == nil && u.Host != "" {
		return u.Host
	}
	return origin
}

func (s *server) moveView(mv store.BandMoveRec, lid bool) *bandMoveView {
	v := &bandMoveView{Move: mv.Move, Role: mv.Role, State: mv.State, Peer: hostOf(mv.PeerOrigin), PeerOrigin: mv.PeerOrigin,
		FencedAt: mv.FencedAt, AcceptUntil: mv.AcceptUntil, SettleUntil: mv.SettleUntil, ReleasedAt: mv.ReleasedAt, DoneAt: mv.DoneAt}
	if lid && s.moveRun != nil {
		// The code a lid reads to the other admin (design M4, M7).
		switch {
		case mv.Role == "source" && mv.State == store.MoveFenced && mv.Offer != "":
			v.Code, v.CodeKind = s.moveRun.Code([]byte(mv.Offer), "verhuisbrief"), "verhuiscode"
		case mv.Role == "target" && mv.State == store.MoveAccepted && mv.Receipt != "":
			v.Code, v.CodeKind = s.moveRun.Code([]byte(mv.Receipt), "ontvangstbewijs"), "ontvangstcode"
		}
	}
	return v
}

func (s *server) getBandMove(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	ctx := r.Context()
	lid := m.Tier == store.TierLid
	out := map[string]any{"available": s.moveRun != nil && s.origin() != "", "origin": s.origin(), "lids": s.st.ClaimedLids(ctx, m.Workspace.ID), "me": m.ID}
	var req *store.MoveRequest
	if q, err := s.st.OpenMoveRequest(ctx, m.Workspace.ID); err == nil {
		req = &q
	}
	out["request"] = req
	if mv, err := s.st.LatestBandMove(ctx, m.Workspace.ID); err == nil {
		out["move"] = s.moveView(mv, lid)
		if mv.Role == "target" && mv.State == store.MoveHome {
			out["intents"] = s.st.ShareIntentCount(ctx, m.Workspace.ID)
			// The old server's followers get their last mail once the band
			// page is public here (at most 30 days): the lids are told,
			// until the page is on.
			if slices.Contains(s.st.MovesToTell(ctx, m.Workspace.ID), mv.Move) && !s.pageToTell(ctx, mv) {
				out["page_wait"] = true
			}
		}
	}
	// What travels and what stays: only while the lids decide (a read snapshot).
	if lid && s.moveRun != nil && (req == nil || req.State == store.MoveAsked || req.State == store.MoveAgreed) && out["move"] == nil {
		if p, err := s.moveRun.Preview(ctx, m.Workspace.ID); err == nil {
			out["preview"] = p
		}
	}
	if lid {
		out["own"] = s.st.CarryOn(ctx, m.Workspace.ID) // members who take their own things along (V14)
	}
	writeJSON(w, http.StatusOK, out)
}

// bandMoveOrigin: an origin for a band move, never this server.
func (s *server) bandMoveOrigin(raw string) (string, bool) {
	raw = strings.TrimSpace(raw)
	if raw != "" && !strings.Contains(raw, "://") {
		// A bare host is https, except a loopback rehearsal on one machine.
		if h := strings.Split(strings.Trim(strings.Split(raw, "/")[0], "[]"), ":")[0]; h == "127.0.0.1" || h == "localhost" {
			raw = "http://" + raw
		} else {
			raw = "https://" + raw
		}
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	switch u.Scheme {
	case "https":
	case "http":
		if h := u.Hostname(); h != "localhost" && h != "127.0.0.1" && h != "::1" {
			return "", false
		}
	default:
		return "", false
	}
	o := u.Scheme + "://" + strings.ToLower(u.Host)
	return o, o != s.origin()
}

func (s *server) askBandMove(w http.ResponseWriter, r *http.Request) {
	if s.moveRun == nil || s.origin() == "" {
		writeErr(w, http.StatusServiceUnavailable, "moving a band needs this server's public address")
		return
	}
	var in struct {
		Target         string `json:"target"`
		At             int64  `json:"at"`
		PublicRedirect bool   `json:"public_redirect"`
		WipeNow        bool   `json:"wipe_now"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	target, ok := s.bandMoveOrigin(in.Target)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "give the other server's address, like nieuw.example", "target": false})
		return
	}
	now := time.Now().Unix()
	if in.At < now-600 || in.At > now+60*86400 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "pick a moment from now to 60 days ahead", "at": false})
		return
	}
	if !s.fresh(w, r) {
		return
	}
	m := s.speaker(r)
	q, err := s.st.AskMove(r.Context(), m, store.MoveAsk{Target: target, At: max(in.At, now), PublicRedirect: in.PublicRedirect, WipeNow: in.WipeNow})
	switch {
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case errors.Is(err, store.ErrMoveAsked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "asked": true})
		return
	case errors.Is(err, store.ErrResting):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the band is read-only", "readonly": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	t := textFor(requestLang(r))
	when := t.when(q.At)
	if q.State == store.MoveAgreed {
		s.tellBand(r, t.T("pub.mv.line.planned", "band", m.Workspace.Name, "host", hostOf(target), "when", when), "", "")
	} else {
		s.tellLids(r, t.T("pub.mv.line.asked", "name", m.DisplayName, "band", m.Workspace.Name, "host", hostOf(target), "when", when))
	}
	s.lineupChanged(r)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"request": q})
}

func (s *server) agreeBandMove(w http.ResponseWriter, r *http.Request) {
	if !s.fresh(w, r) {
		return
	}
	m := s.speaker(r)
	q, err := s.st.AgreeMove(r.Context(), m)
	switch {
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "another lid confirms")
		return
	case errors.Is(err, store.ErrNoMoveRequest):
		writeErr(w, http.StatusNotFound, "nothing to confirm")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	t := textFor(requestLang(r))
	s.tellBand(r, t.T("pub.mv.line.planned", "band", m.Workspace.Name, "host", hostOf(q.Target), "when", t.when(q.At)), "", "")
	s.lineupChanged(r)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"request": q})
}

func (s *server) cancelBandMove(w http.ResponseWriter, r *http.Request) {
	if !s.fresh(w, r) {
		return
	}
	m := s.speaker(r)
	before, _ := s.st.OpenMoveRequest(r.Context(), m.Workspace.ID)
	q, stop, err := s.st.CancelMove(r.Context(), m)
	switch {
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "the lids decide")
		return
	case errors.Is(err, store.ErrNoMoveRequest):
		writeErr(w, http.StatusNotFound, "no move to stop")
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	t := textFor(requestLang(r))
	switch {
	case stop:
		// The band is fenced (no line can be written): the admin sees it in Beheer.
		s.st.LogMove(r.Context(), store.Actor{Account: m.Account, Name: m.DisplayName}, "band_move_stop_asked", fmt.Sprintf("band %d", m.Workspace.ID), q.Move)
	case before.State == store.MoveAgreed || before.State == store.MoveApproved:
		s.tellBand(r, t.T("pub.mv.line.off", "name", m.DisplayName, "band", m.Workspace.Name), "", "")
	default:
		s.tellLids(r, t.T("pub.mv.line.notNow", "name", m.DisplayName))
	}
	s.lineupChanged(r)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"request": q, "stop_asked": stop})
}

// targetMove: the band's move on this (new) server, for its lids.
func (s *server) targetMove(w http.ResponseWriter, r *http.Request) (store.BandMoveRec, bool) {
	m := member(r)
	mv, err := s.st.LatestBandMove(r.Context(), m.Workspace.ID)
	if err != nil || mv.Role != "target" || s.moveRun == nil {
		writeErr(w, http.StatusNotFound, "this band did not move here")
		return mv, false
	}
	if m.Tier != store.TierLid {
		writeErr(w, http.StatusForbidden, "a lid checks the band")
		return mv, false
	}
	return mv, true
}

// acceptBandMove: Klopt, hier verder (design M6): a lid who claimed their
// seat signs off the band; the receipt waits in Beheer and the lid reads its
// code to the old server's admin.
func (s *server) acceptBandMove(w http.ResponseWriter, r *http.Request) {
	mv, ok := s.targetMove(w, r)
	if !ok || !s.fresh(w, r) {
		return
	}
	if mv.State != store.MoveReceived && mv.State != store.MoveAccepted {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the move is " + mv.State, "state": mv.State})
		return
	}
	step, err := s.moveRun.Accept(r.Context(), mv.Move)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}
	m := member(r)
	s.st.LogMove(r.Context(), store.Actor{Account: m.Account, Name: m.DisplayName}, "band_move_accepted", fmt.Sprintf("band %d", m.Workspace.ID), mv.Move)
	s.adminChanged()
	s.lineupChanged(r)
	writeJSON(w, http.StatusOK, map[string]any{"state": step.State, "code": step.Code, "code_kind": step.CodeKind})
}

// declineBandMove: Klopt niet, terug: the weigering; the copy here is
// deleted and the band stays on the old server. The reason and the line go
// to the admin (the audit log).
func (s *server) declineBandMove(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reason string `json:"reason"`
		Line   string `json:"line"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	switch in.Reason {
	case "wrong", "incomplete", "band_said_no":
	default:
		writeErr(w, http.StatusBadRequest, "reason: wrong, incomplete or band_said_no")
		return
	}
	line, _ := cleanText(in.Line, 300)
	mv, ok := s.targetMove(w, r)
	if !ok || !s.fresh(w, r) {
		return
	}
	if mv.State != store.MoveReceived {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "after Klopt only the old server stops the move", "state": mv.State})
		return
	}
	m := member(r)
	members, _ := s.st.Members(r.Context(), m.Workspace.ID)
	step, err := s.moveRun.Decline(r.Context(), mv.Move, in.Reason)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}
	detail := mv.Move + " · " + in.Reason
	if line != "" {
		detail += " · " + line
	}
	s.st.LogMove(r.Context(), store.Actor{Account: m.Account, Name: m.DisplayName}, "band_move_declined", fmt.Sprintf("band %d", m.Workspace.ID), detail)
	for _, x := range members {
		s.hub.disconnect(x.ID)
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"state": step.State})
}

// ---------- Opnieuw delen (the new server, after the move) ----------

func (s *server) shareIntents(w http.ResponseWriter, r *http.Request) {
	list, err := s.st.ShareIntents(r.Context(), member(r).Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"intents": list})
}

func (s *server) dropIntent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DropShareIntent(r.Context(), member(r).Workspace.ID, id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// reshare makes a new link from one intent the old server's band shared:
// the same kind, object and settings, a new token; the intent is used up.
// The member needs the rights the ordinary route of that kind asks for.
func (s *server) reshare(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	m := member(r)
	in, err := s.st.ShareIntent(ctx, m.Workspace.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	route := map[string]string{"song": "POST /api/songs/1/share", "grips": "POST /api/sheets/1/share", "setlist": "POST /api/songs/1/share",
		"lesbrief": "POST /api/setlists/1/lesbrief", "gigbrief": "POST /api/planner/events/1/briefs", "podiumplan": "POST /api/stageplot/links",
		"kijklink": "POST /api/live/events/1/kijklinks"}[in.Kind]
	method, path, _ := strings.Cut(route, " ")
	if rq, err := http.NewRequest(method, path, nil); route == "" || err != nil || !memberAllows(m, rq) {
		writeErr(w, http.StatusForbidden, "not for your tier")
		return
	}
	now := time.Now()
	days := func(def int) int {
		if in.Until <= now.Unix() {
			return def
		}
		return int((in.Until - now.Unix() + 86399) / 86400)
	}
	var p string
	switch in.Kind {
	case "song", "setlist", "grips":
		l := store.ShareLink{WorkspaceID: m.Workspace.ID}
		switch in.Kind {
		case "song":
			l.Kind, l.TargetID, l.Version, l.Rights = "song", in.Song, in.Version, "public-scat"
		case "setlist":
			l.Kind, l.TargetID, l.Rights = "setlist", in.Setlist, in.Audience
		default:
			l.Kind, l.TargetID, l.Rights = "voicing_sheet", in.Sheet, "view"
		}
		if in.Until > 0 {
			l.Expires = in.Until
		}
		link, e := s.st.CreateShareLink(ctx, l, m.ID)
		if err = e; err == nil {
			p = "/s/" + link.Token
		}
	case "lesbrief":
		d := min(max(days(lessonDaysDefault), 1), lessonDaysMax)
		b := store.LessonBrief{Setlist: in.Setlist, Times: in.Detail.Times, Place: in.Detail.Place, Scat: in.Detail.Scat, Expires: lessonExpiry(now, d).Unix()}
		var tok string
		if tok, _, err = s.st.NewLessonBrief(ctx, m, b, false); err == nil {
			p = "/lesbrief/" + tok
		}
	case "gigbrief":
		var show store.BriefShow
		for _, x := range in.Detail.Show {
			switch x {
			case "contact":
				show.Contact = true
			case "plot":
				show.Plot = true
			case "setlist":
				show.Setlist = true
			case "catering":
				show.Catering = true
			}
		}
		var who store.BriefPerson
		if in.Detail.Person != 0 {
			who = store.BriefPerson{Member: in.Detail.Person, Role: in.Detail.Role}
		}
		var tok string
		if tok, _, err = s.st.NewBriefLink(ctx, m, in.Event, show, who); err == nil {
			p = "/optreden/" + tok
		}
	case "podiumplan":
		var tok string
		if tok, _, err = s.st.NewPlotLink(ctx, m); err == nil {
			p = "/optreden/" + tok
		}
	case "kijklink":
		term := in.Detail.Term
		if !store.KijkTerms[term] {
			term = "7d"
		}
		label, _ := cleanText(in.Detail.Label, 60)
		if label == "" {
			label = m.Workspace.Name
		}
		var tok string
		if _, tok, err = s.st.MakeKijklink(ctx, store.Kijklink{Event: in.Event, MadeBy: m.Account, Label: label, Term: term}); err == nil {
			p = "/kijken/" + tok
		}
	}
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "this link cannot be made again here: " + err.Error()})
		return
	}
	s.st.DropShareIntent(ctx, m.Workspace.ID, id)
	scheme := "http"
	if secure(r) {
		scheme = "https"
	}
	writeJSON(w, http.StatusCreated, map[string]any{"kind": in.Kind, "path": p, "url": scheme + "://" + r.Host + p})
}

// ---------- the admin's steps ----------

func (s *server) moveAdminRoutes(h map[string]http.HandlerFunc) {
	h["GET /api/admin/moves"] = s.adminMoves
	h["POST /api/admin/move-requests/{id}/approve"] = s.adminApproveMove
	h["POST /api/admin/move-requests/{id}/key"] = s.adminMoveKey
	h["POST /api/admin/moves/key"] = s.adminOfferKey
	h["GET /api/admin/moves/{move}/files/{name}"] = s.adminMoveFile
	h["POST /api/admin/moves/{move}/abort"] = s.adminAbortMove
	h["POST /api/admin/moves/{move}/decline"] = s.adminDeclineMove
	h["GET /api/admin/moves/{move}/seats"] = s.adminMoveSeats
	h["POST /api/admin/moves/{move}/seats/{member}"] = s.adminMoveSeat
	h["POST /api/admin/moves/statement"] = s.adminMoveStatement
	h["PUT /api/admin/moves/upload"] = s.adminMoveUpload
	h["POST /api/admin/moves/receive"] = s.adminMoveReceive
	s.moveDirectAdminRoutes(h)
}

// adminMove is a move as the admin sees it.
type adminMove struct {
	bandMoveView
	Band      string             `json:"band"`
	Workspace int64              `json:"workspace"`
	Files     []string           `json:"files"`
	Request   *store.MoveRequest `json:"request,omitempty"`
	Waiting   string             `json:"waiting"`
	Direct    *directView        `json:"direct"`
	DirectCan bool               `json:"direct_can"` // something to send directly in this state
	Inbox     []inboxView        `json:"inbox"`
}

func (s *server) adminMoves(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	reqs, err := s.st.MoveRequests(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	all, err := s.st.BandMoves(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	moves := []adminMove{}
	for i, mv := range all {
		if i >= 30 {
			break
		}
		a := adminMove{bandMoveView: *s.moveView(mv, true), Workspace: mv.Workspace, Files: []string{}}
		if mv.Workspace != 0 {
			s.st.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, mv.Workspace).Scan(&a.Band)
		}
		if mv.Role == "target" && a.Band == "" && mv.Offer != "" && s.moveRun != nil {
			if o, err := s.moveRun.OfferInfo([]byte(mv.Offer)); err == nil {
				a.Band = o.Band
			}
		}
		if q, err := s.st.MoveRequestForMove(ctx, mv.Move); err == nil {
			a.Request = &q
		}
		if mv.Decline != "" && s.moveRun != nil && mv.Role == "target" {
			a.Code, a.CodeKind = s.moveRun.Code([]byte(mv.Decline), "weigering"), "weigeringscode"
		}
		for _, f := range moveFiles {
			if s.moveFileBytes(ctx, mv, f.name) {
				a.Files = append(a.Files, f.name)
			}
		}
		a.Waiting = moveWaiting(mv)
		a.Direct, a.Inbox = s.directFor(ctx, mv)
		a.DirectCan = len(s.toSend(mv)) > 0 || mv.Role == "target" && mv.State == store.MoveReceived
		moves = append(moves, a)
	}
	writeJSON(w, http.StatusOK, map[string]any{"origin": s.origin(), "available": s.moveRun != nil && s.origin() != "", "requests": reqs, "moves": moves, "expected": s.expectedViews(ctx)})
}

// moveWaiting: who acts next (builder rule 7: never pretend it is done).
func moveWaiting(mv store.BandMoveRec) string {
	switch {
	case mv.Role == "source" && mv.State == store.MoveFenced && mv.Offer == "":
		return "packing"
	case mv.Role == "source" && mv.State == store.MoveFenced:
		return "receipt"
	case mv.Role == "source" && mv.State == store.MoveReleased:
		return "wipe"
	case mv.Role == "target" && mv.State == store.MoveReceived:
		return "check"
	case mv.Role == "target" && mv.State == store.MoveAccepted:
		return "release"
	}
	return "done"
}

var moveFiles = []struct{ name, col, role string }{
	{"bundle.zip", "", "source"}, {"verhuisbrief.json", "offer", "source"}, {"afbreking.json", "abort", "source"},
	{"vrijgave.json", "release", "source"}, {"ontvangstbewijs.json", "receipt", "target"}, {"weigering.json", "decline", "target"},
}

// bundlePath: the bundle the app packed for a move (none for a move from the
// command line: that bundle is in the admin's own folder).
func (s *server) bundlePath(ctx context.Context, mv store.BandMoveRec) string {
	q, err := s.st.MoveRequestForMove(ctx, mv.Move)
	if err != nil || s.moveDir == "" {
		return ""
	}
	return filepath.Join(s.moveDir, "req-"+strconv.FormatInt(q.ID, 10), "bundle.zip")
}

// moveFileBytes reports whether a file of the move is there to download.
func (s *server) moveFileBytes(ctx context.Context, mv store.BandMoveRec, name string) bool {
	switch name {
	case "bundle.zip":
		if mv.Role != "source" || mv.State != store.MoveFenced || mv.Offer == "" {
			return false
		}
		p := s.bundlePath(ctx, mv)
		_, err := os.Stat(p)
		return p != "" && err == nil
	case "verhuisbrief.json":
		return mv.Role == "source" && mv.Offer != ""
	case "afbreking.json":
		return mv.Role == "source" && mv.Abort != ""
	case "vrijgave.json":
		return mv.Role == "source" && mv.Release != ""
	case "ontvangstbewijs.json":
		return mv.Role == "target" && mv.Receipt != ""
	case "weigering.json":
		return mv.Role == "target" && mv.Decline != ""
	}
	return false
}

func (s *server) adminMoveFile(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	mv, err := s.st.BandMoveByID(ctx, r.PathValue("move"))
	name := r.PathValue("name")
	if err != nil || !s.moveFileBytes(ctx, mv, name) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	if name == "bundle.zip" {
		f, err := os.Open(s.bundlePath(ctx, mv))
		if err != nil {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/zip")
		http.ServeContent(w, r, "", time.Time{}, f)
		return
	}
	body := map[string]string{"verhuisbrief.json": mv.Offer, "afbreking.json": mv.Abort, "vrijgave.json": mv.Release,
		"ontvangstbewijs.json": mv.Receipt, "weigering.json": mv.Decline}[name]
	w.Header().Set("Content-Type", "application/json")
	io.WriteString(w, body)
}

// adminApproveMove: Goedkeuren (for the band's moment) or Nu verhuizen.
func (s *server) adminApproveMove(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Now bool `json:"now"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &in) {
		return
	}
	if s.moveRun == nil || s.origin() == "" {
		writeErr(w, http.StatusServiceUnavailable, "moving a band needs this server's public address")
		return
	}
	q, err := s.st.ApproveMove(r.Context(), id, in.Now, "")
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the lids have not both agreed, or the request ended"})
		return
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_approved", fmt.Sprintf("band %d", q.Workspace), q.Target)
	if in.Now {
		s.packDue(r.Context())
		q, _ = s.st.MoveRequestByID(r.Context(), id)
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"request": q})
}

// adminMoveKey: Sleutel van {origin} controleren on the old server (§9.1):
// one GET of the target's /.well-known/akkoord; its key goes into the offer.
func (s *server) adminMoveKey(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	q, err := s.st.MoveRequestByID(r.Context(), id)
	if err != nil || (q.State != store.MoveAsked && q.State != store.MoveAgreed && q.State != store.MoveApproved) {
		writeErr(w, http.StatusNotFound, "no open request")
		return
	}
	d, err := moveFetch(r.Context(), q.Target)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "host": hostOf(q.Target)})
		return
	}
	k, ok := d.CurrentKey()
	if !ok {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": "the server lists no key", "host": hostOf(q.Target)})
		return
	}
	if err := s.st.SetMoveTargetKey(r.Context(), id, k.ID); err != nil {
		serverErr(w, err)
		return
	}
	update := moveSkew(d)
	if err := s.st.SetMoveSkew(r.Context(), id, update, clip(d.Version, 40)); err != nil {
		serverErr(w, err)
		return
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_key_checked", hostOf(q.Target), k.ID)
	writeJSON(w, http.StatusOK, map[string]any{"key": k.ID, "host": hostOf(q.Target), "update": update, "peer_version": d.Version, "version": version.Version})
}

// moveSkew compares the other server's schema with this one's at the key
// check (OPR-7): a band bundle is read only by a server on the same schema,
// so the older server must be updated first. "there": the other server,
// "here": this one, "": the same. A server from before the schema field is
// older.
func moveSkew(d fed.Document) string {
	switch {
	case d.Schema < db.Latest():
		return "there"
	case d.Schema > db.Latest():
		return "here"
	}
	return ""
}

// adminOfferKey: the same check on the new server, against the key the
// offer names (a second channel next to the verhuiscode, never instead).
func (s *server) adminOfferKey(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Offer string `json:"offer"`
	}
	if !readJSON(w, r, &in) || s.moveRun == nil {
		if s.moveRun == nil {
			writeErr(w, http.StatusServiceUnavailable, "moves are not available")
		}
		return
	}
	o, err := s.moveRun.OfferInfo([]byte(in.Offer))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "this is not a verhuisbrief", "file": false})
		return
	}
	src, ok := s.bandMoveOrigin(o.Source)
	if !ok || src != o.Source {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "the verhuisbrief names no valid old server"})
		return
	}
	d, err := moveFetch(r.Context(), src)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "host": hostOf(src)})
		return
	}
	_, kerr := d.Key(o.SourceKey, time.Now())
	s.st.LogMove(r.Context(), s.actor(r), "band_move_key_checked", hostOf(src), o.SourceKey)
	writeJSON(w, http.StatusOK, map[string]any{"key": o.SourceKey, "host": hostOf(src), "match": kerr == nil,
		"update": moveSkew(d), "peer_version": d.Version, "version": version.Version})
}

// adminMoveStatement takes a statement file an admin loads (the other
// server's): an ontvangstbewijs (+ code) or a weigering (+ code) on the old
// server, a vrijgave or an afbreking on the new one.
func (s *server) adminMoveStatement(w http.ResponseWriter, r *http.Request) {
	var in struct {
		File string `json:"file"`
		Code string `json:"code"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if s.moveRun == nil {
		writeErr(w, http.StatusServiceUnavailable, "moves are not available")
		return
	}
	code, out := s.applyStatement(r.Context(), s.actor(r), []byte(in.File), in.Code)
	writeJSON(w, code, out)
}

// applyStatement takes a statement of the other server: loaded as a file,
// or arrived directly (movedirect.go) and confirmed by the admin.
func (s *server) applyStatement(ctx context.Context, actor store.Actor, file []byte, code string) (int, map[string]any) {
	kind, move := statementHead(file)
	var step MoveStep
	var err error
	switch kind {
	case "ontvangstbewijs":
		step, err = s.moveRun.Release(ctx, file, code)
		if err == nil {
			s.afterRelease(ctx, step.Move)
		}
	case "weigering":
		step, err = s.moveRun.Abort(ctx, move, file, code)
		if err == nil {
			s.afterAbort(ctx, move, "pub.mv.line.declined")
		}
	case "vrijgave":
		step, err = s.moveRun.Settle(ctx, file, nil)
		if err == nil {
			s.afterSettle(ctx, step)
		}
	case "afbreking":
		step, err = s.moveRun.Settle(ctx, nil, file)
		if err == nil {
			s.adminChanged()
		}
	default:
		return http.StatusBadRequest, map[string]any{"error": "this is not a statement of a band move", "file": false}
	}
	if err != nil {
		return http.StatusConflict, map[string]any{"error": err.Error(), "kind": kind}
	}
	s.st.LogMove(ctx, actor, "band_move_"+kind, step.Move, step.State)
	return http.StatusOK, map[string]any{"kind": kind, "move": step.Move, "state": step.State, "files": fileNames(step.Files)}
}

// statementHead reads a statement file's kind and move without checking it.
func statementHead(file []byte) (kind, move string) {
	var f struct {
		Statement []byte `json:"statement"`
	}
	if json.Unmarshal(file, &f) != nil {
		return "", ""
	}
	var h struct {
		Format string `json:"format"`
		Kind   string `json:"kind"`
		Move   string `json:"move"`
	}
	if json.Unmarshal(f.Statement, &h) != nil || h.Format != "akkoord-move" {
		return "", ""
	}
	return h.Kind, h.Move
}

func fileNames(files map[string][]byte) []string {
	out := []string{}
	for n := range files {
		out = append(out, n)
	}
	return out
}

func (s *server) adminAbortMove(w http.ResponseWriter, r *http.Request) {
	if s.moveRun == nil {
		writeErr(w, http.StatusServiceUnavailable, "moves are not available")
		return
	}
	move := r.PathValue("move")
	step, err := s.moveRun.Abort(r.Context(), move, nil, "")
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}
	s.afterAbort(r.Context(), move, "pub.mv.line.stopped")
	s.st.LogMove(r.Context(), s.actor(r), "band_move_stopped", move, step.State)
	writeJSON(w, http.StatusOK, map[string]any{"state": step.State, "files": fileNames(step.Files)})
}

// adminDeclineMove: the new admin writes a weigering (an offer that
// expired, or the band said no by phone).
func (s *server) adminDeclineMove(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reason string `json:"reason"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &in) {
		return
	}
	if s.moveRun == nil {
		writeErr(w, http.StatusServiceUnavailable, "moves are not available")
		return
	}
	mv, err := s.st.BandMoveByID(r.Context(), r.PathValue("move"))
	if err != nil || mv.Role != "target" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	members, _ := s.st.Members(r.Context(), mv.Workspace)
	step, err := s.moveRun.Decline(r.Context(), mv.Move, in.Reason)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}
	for _, x := range members {
		s.hub.disconnect(x.ID)
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_declined", mv.Move, in.Reason)
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]any{"state": step.State, "code": step.Code})
}

func (s *server) adminMoveSeats(w http.ResponseWriter, r *http.Request) {
	mv, err := s.st.BandMoveByID(r.Context(), r.PathValue("move"))
	if err != nil || mv.Role != "target" || mv.Workspace == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	seats, err := s.st.Seats(r.Context(), mv.Workspace)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"seats": seats, "claimed_lid": s.st.HasClaimedLid(r.Context(), mv.Workspace)})
}

// adminMoveSeat: the first claim link, for the band lead (design M5; V12).
// Shown once, never stored in the clear.
func (s *server) adminMoveSeat(w http.ResponseWriter, r *http.Request) {
	mv, err := s.st.BandMoveByID(r.Context(), r.PathValue("move"))
	seat, _ := strconv.ParseInt(r.PathValue("member"), 10, 64)
	if err != nil || mv.Role != "target" || mv.Workspace == 0 || seat <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	tok, err := s.st.CreateSeatClaim(r.Context(), mv.Workspace, 0, seat, store.SeatClaimTTL)
	if errors.Is(err, store.ErrSeat) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "not_seat": true})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	s.st.LogMove(r.Context(), s.actor(r), "band_move_seat_link", mv.Move, strconv.FormatInt(seat, 10))
	writeJSON(w, http.StatusOK, map[string]any{"path": "/i/" + tok, "url": s.origin() + "/i/" + tok, "expires": time.Now().Add(store.SeatClaimTTL).Unix()})
}

// adminMoveUpload streams a bundle into the moves folder (no size cap
// beyond the disk: a band's recordings come along). The answer names the
// upload for receive.
func (s *server) adminMoveUpload(w http.ResponseWriter, r *http.Request) {
	if s.moveRun == nil || s.moveDir == "" {
		writeErr(w, http.StatusServiceUnavailable, "moves are not available")
		return
	}
	dir := filepath.Join(s.moveDir, "uploads")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		serverErr(w, err)
		return
	}
	b := make([]byte, 12)
	rand.Read(b)
	id := hex.EncodeToString(b)
	path := filepath.Join(dir, id+".zip")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		serverErr(w, err)
		return
	}
	n, err := io.Copy(f, r.Body)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil || n == 0 {
		os.Remove(path)
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "the upload did not arrive whole"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"upload": id, "size": n})
}

// adminMoveReceive: Ontvangen (design M5): the verhuisbrief, the uploaded
// bundle and the verhuiscode the band lead read out. A wrong code changes
// nothing. Then the admin hands the band lead the first seat link.
func (s *server) adminMoveReceive(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Upload string `json:"upload"`
		Offer  string `json:"offer"`
		Code   string `json:"code"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if s.moveRun == nil || s.moveDir == "" {
		writeErr(w, http.StatusServiceUnavailable, "moves are not available")
		return
	}
	if len(in.Upload) != 24 || strings.Trim(in.Upload, "0123456789abcdef") != "" {
		writeErr(w, http.StatusBadRequest, "upload the bundle first")
		return
	}
	path := filepath.Join(s.moveDir, "uploads", in.Upload+".zip")
	if _, err := os.Stat(path); err != nil {
		writeErr(w, http.StatusBadRequest, "upload the bundle first")
		return
	}
	step, err := s.moveRun.Receive(r.Context(), []byte(in.Offer), in.Code, path)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error()})
		return
	}
	os.Remove(path)
	s.st.LogMove(r.Context(), s.actor(r), "band_move_received", step.Move, fmt.Sprintf("band %d", step.Workspace))
	s.adminChanged()
	seats, _ := s.st.Seats(r.Context(), step.Workspace)
	writeJSON(w, http.StatusOK, map[string]any{"move": step.Move, "workspace": step.Workspace, "state": step.State, "seats": seats})
}

// ---------- after a step ----------

// afterRelease (old server, M8): the request is done, the bundle goes, and
// a band whose lids ticked Meteen wissen is wiped now. Former members learn
// where the band went from the Verhuisd page (410) on their next visit.
func (s *server) afterRelease(ctx context.Context, move string) {
	if q, err := s.st.MoveRequestForMove(ctx, move); err == nil {
		s.st.EndMoveRequest(ctx, move, store.MoveReqDone)
		if s.moveDir != "" {
			os.RemoveAll(filepath.Join(s.moveDir, "req-"+strconv.FormatInt(q.ID, 10)))
		}
	}
	s.runMoveSweep(ctx)
	s.adminChanged()
}

// afterAbort (old server): the band is writable again; the lids hear it.
func (s *server) afterAbort(ctx context.Context, move, line string) {
	q, err := s.st.MoveRequestForMove(ctx, move)
	if err == nil {
		s.st.EndMoveRequest(ctx, move, store.MoveCanceled)
		if s.moveDir != "" {
			os.RemoveAll(filepath.Join(s.moveDir, "req-"+strconv.FormatInt(q.ID, 10)))
		}
		if m, err := s.st.MemberByID(ctx, q.Workspace, q.AskedBy); err == nil {
			s.bandLine(ctx, m, textFor("nl").T(line, "band", q.Band, "host", hostOf(q.Target)))
		}
	}
	s.adminChanged()
}

// afterSettle (new server, M9): the band lives here; its claimed members
// read it in the band channel, and the lids find Links opnieuw maken.
func (s *server) afterSettle(ctx context.Context, step MoveStep) {
	if step.State == store.MoveHome && step.Workspace != 0 {
		var lid int64
		s.st.DB.QueryRowContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND tier = 'lid' AND account_id IS NOT NULL AND removed_at IS NULL ORDER BY id LIMIT 1`, step.Workspace).Scan(&lid)
		if m, err := s.st.MemberByID(ctx, step.Workspace, lid); err == nil {
			mv, _ := s.st.BandMoveByID(ctx, step.Move)
			s.bandLine(ctx, m, textFor("nl").T("pub.mv.line.home", "band", m.Workspace.Name, "host", hostOf(mv.PeerOrigin)))
		}
		s.hub.publish(step.Workspace, liveEvent{Type: "changed", Topic: "members"})
	}
	s.adminChanged()
}

// bandLine posts text in band m's channel as the band, outside a request
// (the admin's steps, the sweep).
func (s *server) bandLine(ctx context.Context, m store.Member, text string) {
	if t, err := s.st.TierOf(ctx, m.ID); err == nil {
		m.Tier = t
	}
	r := (&http.Request{Header: http.Header{}, URL: &url.URL{Path: "/"}}).WithContext(context.WithValue(ctx, ctxKey{}, m))
	s.sayAs(r, m, s.firstChannel(ctx, m.Workspace.ID, "band"), text, true)
}

// ---------- the moment: fence and pack ----------

func (s *server) sweepMoveRequests() {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-t.C:
			s.packDue(contextBG())
		}
	}
}

// packDue fences and packs every approved request whose moment came (M3),
// with the same code as `akkoord move-band offer`. What blocks is kept as
// the request's error for the admin and the lids; the next minute tries
// again.
func (s *server) packDue(ctx context.Context) {
	if s.moveRun == nil || s.moveDir == "" {
		return
	}
	s.packMu.Lock()
	defer s.packMu.Unlock()
	due, err := s.st.DueMoveRequests(ctx)
	if err != nil {
		return
	}
	for _, q := range due {
		mv, open := s.st.OpenBandMove(ctx, q.Workspace)
		if open != nil {
			// The key check found another schema: the bundle would be
			// refused after the fence. Update first, then check the key again.
			if q.Update != "" {
				s.moveBlocked(ctx, q, "update: "+q.Update)
				continue
			}
			p, err := s.moveRun.Preview(ctx, q.Workspace)
			if err != nil {
				s.moveBlocked(ctx, q, err.Error())
				continue
			}
			if blocked := blockedList(p.Blocked); blocked != "" {
				s.moveBlocked(ctx, q, "blocked: "+blocked)
				continue
			}
			// Before the fence: once fenced, the band takes no line.
			if m, err := s.st.MemberByID(ctx, q.Workspace, q.AskedBy); err == nil && q.Error == "" {
				s.bandLine(ctx, m, textFor("nl").T("pub.mv.line.fenced", "band", q.Band, "host", hostOf(q.Target)))
			}
		} else if mv.Role != "source" || mv.State != store.MoveFenced {
			s.moveBlocked(ctx, q, "the band is already in another move")
			continue
		}
		dir := filepath.Join(s.moveDir, "req-"+strconv.FormatInt(q.ID, 10))
		if err := os.MkdirAll(dir, 0o700); err != nil {
			s.st.MoveRequestFailed(ctx, q.ID, "cannot write the moves folder")
			continue
		}
		step, err := s.moveRun.Offer(ctx, q.Workspace, q.Target, q.TargetKey, q.PublicRedirect, q.LidsAgreed, dir)
		if err != nil {
			slog.Warn("band move: packing failed", "request", q.ID, "err", err)
			s.moveBlocked(ctx, q, err.Error())
			continue
		}
		if err := s.st.MoveRequestFenced(ctx, q.ID, step.Move); err != nil {
			slog.Error("band move: recording the fence failed", "err", err)
			continue
		}
		s.st.LogMove(ctx, store.Actor{Name: "Akkoord"}, "band_move_fenced", fmt.Sprintf("band %d", q.Workspace), hostOf(q.Target))
		s.hub.publish(q.Workspace, liveEvent{Type: "changed", Topic: "members"})
	}
	if len(due) > 0 {
		s.adminChanged()
	}
}

// moveBlocked keeps why the request could not start at its moment, and
// tells the lids who asked and agreed once per reason (a line in the lids'
// channel, where the request was announced); the admins get a notice in
// their bell while any request is blocked (opsnotices.go). The next minute
// tries again.
func (s *server) moveBlocked(ctx context.Context, q store.MoveRequest, why string) {
	s.st.MoveRequestFailed(ctx, q.ID, why)
	if why == q.ErrorTold {
		return
	}
	s.st.MoveErrorTold(ctx, q.ID, why)
	s.opsKick()
	m, err := s.st.MemberByID(ctx, q.Workspace, q.AskedBy)
	if err != nil {
		if m, err = s.st.MemberByID(ctx, q.Workspace, q.AgreedBy); err != nil {
			return
		}
	}
	t := textFor("nl")
	line := t.T("pub.mv.line.blocked", "band", q.Band, "host", hostOf(q.Target), "why", t.blockedWhy(why, hostOf(q.Target)))
	if q.AgreedBy != 0 && q.AgreedBy != m.ID {
		line += " " + t.T("pub.mv.line.blockedBoth", "a", q.AskedName, "b", q.AgreedName)
	}
	s.lidsLine(ctx, m, line)
}

// blockedWhy words a blocked request's reason for the lids.
func (t pubText) blockedWhy(why, host string) string {
	switch {
	case why == "update: there":
		return t.T("pub.mv.why.updateThere", "host", host)
	case why == "update: here":
		return t.T("pub.mv.why.updateHere")
	case strings.HasPrefix(why, "blocked: "):
		var parts []string
		for _, kv := range strings.Split(strings.TrimPrefix(why, "blocked: "), ", ") {
			k, n, _ := strings.Cut(kv, " ")
			if key := blockedWhyKeys[k]; key != "" {
				parts = append(parts, t.T(key, "n", n))
			}
		}
		return strings.Join(parts, "; ")
	}
	return t.T("pub.mv.why.other")
}

var blockedWhyKeys = map[string]string{"missing": "pub.mv.why.missing", "unsupported": "pub.mv.why.unsupported", "departures": "pub.mv.why.departures",
	"reclaims": "pub.mv.why.reclaims", "closures": "pub.mv.why.closures", "tier_changes": "pub.mv.why.tier_changes", "uploads": "pub.mv.why.uploads", "jobs": "pub.mv.why.jobs"}

// lidsLine posts text in band m's lids' channel (else the band channel) as
// m, outside a request.
func (s *server) lidsLine(ctx context.Context, m store.Member, text string) {
	if t, err := s.st.TierOf(ctx, m.ID); err == nil {
		m.Tier = t
	}
	r := (&http.Request{Header: http.Header{}, URL: &url.URL{Path: "/"}}).WithContext(context.WithValue(ctx, ctxKey{}, m))
	conv := s.firstChannel(ctx, m.Workspace.ID, "internal")
	if conv == 0 {
		conv = s.firstChannel(ctx, m.Workspace.ID, "band")
	}
	s.sayAs(r, m, conv, text, true)
}

func blockedList(b map[string]int64) string {
	var out []string
	for _, k := range []string{"uploads", "departures", "reclaims", "closures", "tier_changes", "jobs", "missing", "unsupported"} {
		if b[k] > 0 {
			out = append(out, fmt.Sprintf("%s %d", k, b[k]))
		}
	}
	return strings.Join(out, ", ")
}

// when: a moment as "zo 27 dec 20:00" in this server's time zone.
func (t pubText) when(unix int64) string {
	at := time.Unix(unix, 0)
	day := at.Format(time.DateOnly)
	return t.Weekday(day) + " " + t.Day(day) + " " + at.Format("15:04")
}
