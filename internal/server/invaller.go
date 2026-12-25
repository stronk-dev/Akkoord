package server

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Invaller zoeken, the invallerlijst and the jam-oproep (DESIGN §10.11, UX
// §4x, docs/SOCIAL.md §8.3 and §8.7). The data rules (who is asked,
// the limits, what is kept) are store/invaller.go; this file holds the
// trust levels (docs/SOCIAL.md §8) and the routes. Asking: lid and invaller.
// The list and its questions: also anyone with a home as the person
// (store.TierHome, tiers.go homeRoutes).
//
//	GET  /api/me/invaller                         my opt-in {optin, instruments, regions, hats, can}
//	PUT  /api/me/invaller   {instruments, last_minute, member, region}
//	GET  /api/invaller/vragen                     the questions I was asked (open, or picked)
//	POST /api/invaller/vragen/{id} {answer}       kan | niet (a jam-oproep's kan signs me up)
//	GET  /api/planner/events/{id}/invaller        the band's requests on an event, the limits, may I
//	POST /api/planner/events/{id}/invaller {instruments, region, note, card}   ask (one request per instrument; card: from a Muzikantkaart, that person first)
//	POST /api/invaller/verzoeken/{id}/pick  {ask, text, mode}  pick someone who can: openPair (1-on-1 by default)
//	POST /api/invaller/verzoeken/{id}/close                 no longer needed
//	POST /api/scene/events/{id}/oproep {instrument}  the host of an open jam calls for an instrument
//
// Who may (06 §3): the list: musicians, including during probation.
// Asking: T2, a lid or invaller off probation, not frozen, of a band at
// least 14 days old. The jam-oproep:
// the same, acting for the host band of a hub-visible open jam.

func (s *server) invallerRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/me/invaller", s.auth(s.getInvalOptIn))
	mux.Handle("PUT /api/me/invaller", s.auth(s.putInvalOptIn))
	mux.Handle("GET /api/invaller/vragen", s.auth(s.invalQuestions))
	mux.Handle("POST /api/invaller/vragen/{id}", s.auth(s.invalAnswer))
	mux.Handle("GET /api/planner/events/{id}/invaller", s.auth(s.invalRequests))
	mux.Handle("POST /api/planner/events/{id}/invaller", s.auth(s.invalAsk))
	mux.Handle("POST /api/invaller/verzoeken/{id}/pick", s.auth(s.invalPick))
	mux.Handle("POST /api/invaller/verzoeken/{id}/prikbord", s.auth(s.invalPost))
	mux.Handle("POST /api/invaller/verzoeken/{id}/close", s.auth(s.invalClose))
	mux.Handle("POST /api/scene/events/{id}/oproep", s.auth(s.jamCall))
	s.invalFreeRoutes(mux) // Vrij voor invalwerk (invallerfree.go)
	s.awayRoutes(mux)      // Afwezig (away.go, M27)
}

// invalMay: may m ask (what "ask"), pick who said Kan (what "pick", both
// a lid's) or switch on the list (what "list")?
func (s *server) invalMay(ctx context.Context, m store.Member, what string) prikCan {
	if !store.Full(m.Tier) && !(m.Tier == store.TierHome && what == "list") { // the list is the person's (store/home.go)
		return refuse("tier", "Invallers zoeken en de invallerlijst zijn er voor leden en invallers.")
	}
	if (what == "ask" || what == "pick") && !tierMay(m.Tier, ruleBeheer) { // asking or picking for the band is band management (tierrules.go)
		return refuse("tier", "Een invaller zoeken doet een lid van de band.")
	}
	if c := s.dayOneMay(ctx, m, what); !c.OK {
		return c
	}
	if what == "ask" {
		if ok, until := s.st.BandAgeOK(ctx, m.Workspace.ID); !ok {
			return refuse("young", "Jullie band is nog nieuw op deze server. Invallers vragen kan vanaf "+prikDate(until)+".")
		}
	}
	return prikCan{OK: true}
}

// invalErr answers the store's refusals with a Dutch message.
func invalErr(w http.ResponseWriter, err error) {
	msg := map[error][2]string{
		store.ErrInvalDates:      {"dates", "Jullie vroegen deze week al voor " + strconv.Itoa(store.InvalDatesPerWeek) + " verschillende dagen. Over een paar dagen kan het weer."},
		store.ErrInvalLastMinute: {"last_minute", "De invallerlijn (binnen 48 uur) gebruikten jullie deze week al. Dat kan één keer per week."},
		store.ErrInvalOpen:       {"open", "Voor dit instrument loopt al een vraag."},
		store.ErrInvalEvent:      {"event", "Vragen kan alleen voor een bevestigd optreden of repetitie, vandaag of later."},
	}
	for e, m := range msg {
		if errors.Is(err, e) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": e.Error(), "code": m[0], "message": m[1]})
			return
		}
	}
	switch {
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "not possible here")
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your bands blocked each other", "band_blocked": true, "message": "Dat lukt niet tussen jullie bands."})
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "closed": true, "message": "Deze vraag is al gesloten."})
	case errors.Is(err, store.ErrForbidden):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "not allowed", "code": "forbidden", "message": "Dat kan niet vanuit dit account."})
	default:
		sceneErr(w, err)
	}
}

// ---------- the list (Ik → Muzikantkaart) ----------

func (s *server) getInvalOptIn(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	o := s.st.InvalOptInOf(ctx, m.Account)
	ms, _ := s.st.AccountMembers(ctx, m.Account)
	hats := []map[string]any{}
	for _, x := range ms {
		if store.Full(x.Tier) {
			hats = append(hats, map[string]any{"id": x.ID, "label": x.DisplayName + " · " + x.Workspace.Name})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"optin": o, "instruments": store.PrikInstruments, "regions": regionList(), "hats": hats,
		"can": s.invalMay(ctx, m, "list"), "ask_max": store.InvalAskMax,
		"free": s.st.FreeRanges(ctx, m.Account), "free_max": store.FreeRowsMax, "free_days": store.FreeRangeMaxDays})
}

func (s *server) putInvalOptIn(w http.ResponseWriter, r *http.Request) {
	var req store.InvalOptIn
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	if req.Region != "" && regionName(req.Region) == "" {
		writeErr(w, http.StatusBadRequest, "unknown region")
		return
	}
	insts := []string{}
	for _, x := range req.Instruments {
		if !store.KnownPrik(&x) {
			writeErr(w, http.StatusBadRequest, "unknown instrument")
			return
		}
		if !slices.Contains(insts, x) {
			insts = append(insts, x)
		}
	}
	req.Instruments = insts
	if len(insts) > 0 {
		if c := s.invalMay(ctx, m, "list"); !c.OK {
			prikRefused(w, c)
			return
		}
		if req.Region == "" {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "region required", "code": "region", "message": "Kies eerst je regio."})
			return
		}
	}
	o, err := s.st.SaveInvalOptIn(ctx, m.Account, req)
	if err != nil {
		invalErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, o)
}

// ---------- the person's questions ----------

func (s *server) invalQuestions(w http.ResponseWriter, r *http.Request) {
	qs, err := s.st.InvalQuestions(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range qs {
		qs[i].RegionName = regionName(qs[i].Region)
	}
	writeJSON(w, http.StatusOK, qs)
}

func (s *server) invalAnswer(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Answer string `json:"answer"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	status, moved, err := s.st.AnswerInval(ctx, m.Account, id, req.Answer)
	if err != nil {
		invalErr(w, err)
		return
	}
	// The asker's bell (a Kan), a jam's host and whoever moved up.
	if a := s.invalAsker(ctx, id); a != 0 {
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
		if ws := s.invalBand(ctx, id); ws != 0 {
			s.hub.publish(ws, liveEvent{Type: "changed", Topic: "invaller"})
		}
	}
	if status != "" || len(moved) > 0 {
		var ev int64
		s.st.DB.QueryRowContext(ctx, `SELECT coalesce(event_id, 0) FROM invaller_requests WHERE id = ?`, id).Scan(&ev)
		if e, err := s.st.SceneEvent(ctx, ev); err == nil {
			s.notifyMoved(r, e, moved)
			s.pingScene(r, e)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"answer": req.Answer, "status": status})
}

func (s *server) invalAsker(ctx context.Context, id int64) int64 {
	var m int64
	s.st.DB.QueryRowContext(ctx, `SELECT coalesce(asked_by, 0) FROM invaller_requests WHERE id = ?`, id).Scan(&m)
	return s.st.MemberAccount(ctx, m)
}

func (s *server) invalBand(ctx context.Context, id int64) int64 {
	var ws int64
	s.st.DB.QueryRowContext(ctx, `SELECT workspace_id FROM invaller_requests WHERE id = ?`, id).Scan(&ws)
	return ws
}

// ---------- the band's side (the planner event) ----------

func (s *server) invalRequests(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	ev, err := s.st.Event(ctx, m.Workspace.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	rs, err := s.st.InvalRequests(ctx, m, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	played := s.st.PlayedWith(ctx, m.Account)
	for i := range rs {
		rs[i].RegionName = regionName(rs[i].Region)
		for j := range rs[i].Answers {
			rs[i].Answers[j].PlayedWith = played[rs[i].Answers[j].Acct]
		}
	}
	// The region to ask in: the band page's, else my card's.
	region := ""
	if p, err := s.st.BandPageOf(ctx, m.Workspace.ID); err == nil {
		region = regionKey(p.Region)
	}
	if region == "" {
		region = s.st.InvalOptInOf(ctx, m.Account).Region
	}
	writeJSON(w, http.StatusOK, map[string]any{"event_kind": ev.Kind, "event_state": ev.State, "requests": rs, "limits": s.st.InvalLimitsOf(ctx, m.Workspace.ID), "can": s.invalMay(ctx, m, "ask"),
		"last_minute": store.LastMinute(ev.Day, ev.Part, ev.Start, s.now()), "instruments": store.PrikInstruments, "regions": regionList(), "region": region,
		"ask_max": store.InvalAskMax, "lid": tierMay(m.Tier, ruleBeheer)})
}

func (s *server) invalAsk(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Instruments []string `json:"instruments"`
		Region      string   `json:"region"`
		Note        string   `json:"note"`
		Fee         int64    `json:"fee"`
		Card        int64    `json:"card"` // Vragen om in te vallen from a Muzikantkaart: ask that person first
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.invalMay(ctx, m, "ask"); !c.OK {
		prikRefused(w, c)
		return
	}
	if regionName(req.Region) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "region required", "code": "region", "message": "Kies een regio."})
		return
	}
	if req.Fee < 0 || req.Fee > maxCents {
		writeErr(w, http.StatusBadRequest, "fee out of range")
		return
	}
	insts := []string{}
	for _, x := range req.Instruments {
		if !store.KnownPrik(&x) {
			writeErr(w, http.StatusBadRequest, "unknown instrument")
			return
		}
		if !slices.Contains(insts, x) {
			insts = append(insts, x)
		}
	}
	if len(insts) == 0 || len(insts) > 4 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "choose 1 to 4 instruments", "code": "instruments", "message": "Kies welk instrument jullie missen."})
		return
	}
	note := cleanBio(req.Note, store.InvalNoteMax)
	if hasLink(note) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "no links", "code": "link", "message": "Een link kan niet in de vraag. Stuur hem in het gesprek daarna."})
		return
	}
	var first int64
	if req.Card > 0 {
		first, _ = s.st.CardAccount(ctx, req.Card) // off or gone: asked like any request
	}
	rs, err := s.st.AskInvallers(ctx, m, id, store.InvalAsk{Fee: req.Fee, Instruments: insts, Region: req.Region, Note: note, First: first})
	if err != nil {
		invalErr(w, err)
		return
	}
	s.pingAsked(ctx, rs)
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "invaller", Client: clientID(r)})
	writeJSON(w, http.StatusCreated, map[string]any{"requests": rs})
}

// pingAsked: the bells of everyone asked on these requests.
func (s *server) pingAsked(ctx context.Context, rs []store.InvalRequest) {
	for _, q := range rs {
		accts, _ := s.st.DB.QueryContext(ctx, `SELECT account_id FROM invaller_asks WHERE request_id = ?`, q.ID)
		if accts == nil {
			continue
		}
		var ids []int64
		for accts.Next() {
			var a int64
			accts.Scan(&a)
			ids = append(ids, a)
		}
		accts.Close()
		s.pingAccounts(ids, 0)
	}
}

func (s *server) invalPick(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Ask  int64  `json:"ask"`
		Text string `json:"text"`
		Mode string `json:"mode"` // pair ("Alleen wij tweeën", default) or bands
	}
	if !readJSON(w, r, &req) || !pairMode(w, req.Mode) {
		return
	}
	text, ok := cleanText(req.Text, store.ContactMax)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.invalMay(ctx, m, "pick"); !c.OK {
		prikRefused(w, c)
		return
	}
	if hasLink(text) && !s.allowReach(w, r, 0, "link") {
		return
	}
	// Who was asked is gone once the request closes: ping them first.
	var asked []int64
	if rows, err := s.st.DB.QueryContext(ctx, `SELECT account_id FROM invaller_asks WHERE request_id = ?`, id); err == nil {
		for rows.Next() {
			var a int64
			rows.Scan(&a)
			asked = append(asked, a)
		}
		rows.Close()
	}
	p, err := s.st.PickInval(ctx, m, id, req.Ask, text, req.Mode)
	if err != nil {
		invalErr(w, err)
		return
	}
	s.pingAccounts(asked, 0)
	s.pingPair(ctx, p)
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "invaller", Client: clientID(r)})
	writeJSON(w, http.StatusOK, pairAnswer(p))
}

func (s *server) invalPost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.invalMay(ctx, m, "ask"); !c.OK {
		prikRefused(w, c)
		return
	}
	if c := s.prikMay(ctx, m, "gezocht"); !c.OK {
		prikRefused(w, c)
		return
	}
	post, err := s.st.PostInval(ctx, m, id)
	switch {
	case errors.Is(err, store.ErrPostLimit):
		writeJSON(w, http.StatusConflict, map[string]any{"limit": true})
	case errors.Is(err, store.ErrRate):
		w.Header().Set("Retry-After", "3600")
		writeErr(w, http.StatusTooManyRequests, "too many posts today")
	case err != nil:
		invalErr(w, err)
	default:
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "invaller", Client: clientID(r)})
		writeJSON(w, http.StatusCreated, map[string]any{"id": post})
	}
}

func (s *server) invalClose(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "lid or invaller")
		return
	}
	var asked []int64
	if rows, err := s.st.DB.QueryContext(ctx, `SELECT account_id FROM invaller_asks WHERE request_id = ?`, id); err == nil {
		for rows.Next() {
			var a int64
			rows.Scan(&a)
			asked = append(asked, a)
		}
		rows.Close()
	}
	if err := s.st.CloseInval(ctx, m, id); err != nil {
		invalErr(w, err)
		return
	}
	s.pingAccounts(asked, 0)
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "invaller", Client: clientID(r)})
	w.WriteHeader(http.StatusNoContent)
}

// ---------- the jam-oproep ----------

func (s *server) jamCall(w http.ResponseWriter, r *http.Request) {
	var v sceneView
	var ok bool
	personal := r.Pattern == "POST /api/scene/avonden/{id}/oproep"
	if personal {
		v, ok = s.personalHost(w, r)
	} else {
		v, ok = s.hostScene(w, r)
	}
	if !ok {
		return
	}
	var req struct {
		Instrument string `json:"instrument"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	var can prikCan
	if personal {
		can = s.canOrganize(r)
	} else {
		can = s.invalMay(ctx, m, "ask")
	}
	if !can.OK {
		prikRefused(w, can)
		return
	}
	inst := ""
	js, _ := s.st.JamInstruments(ctx, v.e.ID)
	for _, j := range js {
		if j.Instrument == req.Instrument {
			inst = j.Instrument
		}
	}
	if inst == "" || len(store.InvalMatch(inst)) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "not an instrument of this jam", "code": "instrument", "message": "Kies een instrument van deze jam."})
		return
	}
	if err := s.st.CallJam(ctx, m, v.e, inst, regionKey(v.e.Region)); err != nil {
		if personal && errors.Is(err, store.ErrInvalDates) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "weekly limit", "message": "Je kunt maximaal drie oproepen per zeven dagen doen."})
			return
		}
		if errors.Is(err, store.ErrInvalOpen) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "already called", "code": "open", "message": "Voor dit instrument deden jullie al een oproep."})
			return
		}
		invalErr(w, err)
		return
	}
	var asked []int64
	if rows, err := s.st.DB.QueryContext(ctx, `SELECT k.account_id FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id
		WHERE q.event_id = ? AND q.kind = 'jam' AND q.instrument = ?`, v.e.ID, inst); err == nil {
		for rows.Next() {
			var a int64
			rows.Scan(&a)
			asked = append(asked, a)
		}
		rows.Close()
	}
	s.pingAccounts(asked, 0)
	writeJSON(w, http.StatusCreated, map[string]any{"calls": s.st.JamCalls(ctx, v.e.ID)})
}
