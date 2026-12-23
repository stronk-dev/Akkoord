package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A committee's programme (J16, S39; store/programme.go has the model and
// who sees what). The committee works on its status page /avond (the code)
// or with a commissielink (/avond/commissie/{token}); bands, volunteers and
// the sound person get server pages (programmepages.go).
//
//	POST /api/avond/programma  {challenge, nonce, website, code?, …the form}  201 {code, request}
//	POST /api/avond/programma/view  {code, request | link}   the committee's view
//	POST /api/avond/programma/{action}  {code, request | link, rev, …}
//	     slot {slot}  slot-remove {slot, restore}  verdelen {changeover}  opschuiven {slot, delta}
//	     soundcheck {minutes}  band {slot, how, band}  seek {slot}  contact {title, address, share}
//	     task {task}  task-remove {task, restore}  name {task, name}  name-remove {name, restore}
//	     link {kind, renew}  link-revoke {kind}  uitloop {minutes}  confirm {line, rev}
//	     line {line, rev, fee, fee_note, included}  volgend-jaar {day}
//	GET  /avond/commissie/{token}   the app (the commissielink)
//	POST /api/band/bemiddeling/{id}/brings {brings, plot}   a band's own line
//
// The same proof of work, honeypot, per-client and server-wide limits as a
// mediated request; no mediator needed (band leader's decision, 23 Dec
// 2026). The code routes go through the public limiter. A commissielink
// may do everything in the three tabs and see the card's money, never the
// phone, the share tick, delete, handover or another commissielink.

func (s *server) programmeRoutes(mux *http.ServeMux, limits *attempts) {
	mux.HandleFunc("POST /api/avond/programma", s.postProgramme)
	mux.HandleFunc("POST /api/avond/programma/{action}", limits.limit(s.programmeAction))
	mux.HandleFunc("GET /avond/commissie/{token}", s.page(s.app))
	mux.Handle("POST /api/band/bemiddeling/{id}/brings", s.auth(s.bandBrings))
	s.programmePages(mux, limits)
}

func (s *server) postProgramme(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code         string   `json:"code"`
		Challenge    string   `json:"challenge"`
		Nonce        string   `json:"nonce"`
		Website      string   `json:"website"`
		Kind         string   `json:"kind"`
		Title        string   `json:"title"`
		Day          string   `json:"day"`
		Start        string   `json:"start"`
		End          string   `json:"end"`
		Place        string   `json:"place"`
		Town         string   `json:"town"`
		Region       string   `json:"region"`
		Indoor       bool     `json:"indoor"`
		Present      []string `json:"present"`
		Slots        int      `json:"slots"`
		Name         string   `json:"name"`
		Org          string   `json:"org"`
		Phone        string   `json:"phone"`
		Adult        bool     `json:"adult"`
		ShareContact bool     `json:"share_contact"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.checkWork(req.Challenge, req.Nonce); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "too_fast": errors.Is(err, errTooFast), "pow": true})
		return
	}
	ip, ok := s.admitRequest(w, r, &s.eveGuard, req.Challenge)
	if !ok {
		return
	}
	if req.Website != "" { // a bot filled the hidden field: looks fine, stores nothing
		writeJSON(w, http.StatusCreated, map[string]string{"code": store.GroupRequestCode(store.RequestCode())})
		return
	}
	bad := func(field string) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": field, "field": field})
	}
	in := store.ProgrammeIn{Kind: req.Kind, Title: cleanName(req.Title, 80), Day: req.Day, Start: req.Start, End: req.End, Place: cleanName(req.Place, 80),
		Town: cleanName(req.Town, 60), Region: regionKey(req.Region), Indoor: req.Indoor, Slots: req.Slots, Name: cleanName(req.Name, 60),
		Org: cleanName(req.Org, 80), Phone: cleanName(req.Phone, 30), Client: coarse(ip), ShareContact: req.ShareContact, Present: []string{}}
	switch {
	case !store.ValidEveningKind(in.Kind):
		bad("kind")
		return
	case !validDay(in.Day) || in.Day < s.now().Format("2006-01-02"):
		bad("day")
		return
	case !hhmm.MatchString(in.Start) || !hhmm.MatchString(in.End):
		bad("start")
		return
	case in.Town == "" || in.Region == "":
		bad("town")
		return
	case in.Name == "" || !phoneRE.MatchString(in.Phone):
		bad("phone")
		return
	case !req.Adult:
		bad("adult")
		return
	case in.Slots < 1 || in.Slots > store.ProgrammeSlotsMax:
		bad("slots")
		return
	}
	for _, p := range req.Present {
		if store.ValidPresent(p) && !strings.Contains(strings.Join(in.Present, ","), p) {
			in.Present = append(in.Present, p)
		}
	}
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	code, id, err := s.st.CreateProgramme(r.Context(), in, req.Code)
	if err != nil {
		mediationErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"code": store.GroupRequestCode(code), "request": id})
}

// programmeKey: the owner's code (with the request in its group) or a commissielink.
type programmeKey struct {
	organiserKey
	Link string `json:"link"`
}

// programmeFor resolves the key to a programme: (id, owner). 404 otherwise.
func (s *server) programmeFor(w http.ResponseWriter, r *http.Request, k programmeKey) (int64, bool) {
	if k.Link != "" {
		id, kind, _, err := s.st.ProgrammeByToken(r.Context(), k.Link)
		if err != nil || kind != "commissie" {
			writeErr(w, http.StatusNotFound, "unknown link")
			return 0, false
		}
		return id, false
	}
	id, _ := s.organiserRequest(w, r, k.organiserKey, k.Request == 0)
	if id == 0 {
		return 0, false
	}
	if !s.st.IsProgramme(r.Context(), id) {
		writeErr(w, http.StatusNotFound, "not a programme")
		return 0, false
	}
	return id, true
}

// programmeOut: the committee's view, with the links it may copy.
func (s *server) programmeOut(w http.ResponseWriter, r *http.Request, id int64, owner bool, notified int) {
	p, err := s.st.Programme(r.Context(), id)
	if err != nil {
		mediationErr(w, err)
		return
	}
	if p.Card != nil {
		lines := make([]store.CardLine, 0, len(p.Card.Lines))
		for _, l := range p.Card.Lines {
			l.ConfirmedBy = "" // member names stay in the band; the aanspreekpunt is on its own field
			lines = append(lines, l)
		}
		p.Card.Lines = lines
	}
	ctx := r.Context()
	tokens := map[string]string{}
	for _, k := range []string{"helpen", "draaiboek", "commissie"} {
		if k == "commissie" && !owner {
			continue
		}
		if tok, _ := s.st.ProgrammeLink(ctx, id, k, 0, false, false); tok != "" {
			tokens[k] = tok
		}
	}
	for i, x := range p.Slots {
		if x.State == "uitgenodigd" || x.State == "geenantwoord" {
			p.Slots[i].Link, _ = s.st.ProgrammeLink(ctx, id, "plek", x.ID, false, false)
		}
	}
	writeJSON(w, http.StatusOK, programmeView{Programme: p.ForCommittee(owner), Owner: owner, Mediator: s.st.HasMediator(ctx), Tokens: tokens, Notified: notified,
		Present: store.EveningPresent, BringsList: store.BillBrings, Kinds: store.EveningKinds, Today: s.now().Format("2006-01-02"), Now: s.now().Format("15:04"),
		Bands: s.askBands(ctx)})
}

// programmeView is what the committee's page reads.
type programmeView struct {
	store.Programme
	Owner      bool              `json:"owner"`
	Mediator   bool              `json:"mediator"` // Zoek een band voor ons is offered only then
	Tokens     map[string]string `json:"tokens"`   // the shared links that exist
	Notified   int               `json:"notified,omitempty"`
	Present    [][2]string       `json:"present_labels"`
	BringsList []string          `json:"brings_list"`
	Kinds      [][2]string       `json:"kinds"`
	Today      string            `json:"today"`
	Now        string            `json:"now"`
	Bands      []store.AskTarget `json:"bands"` // Een band op Akkoord: the bands that take questions on their page
}

func (s *server) programmeAction(w http.ResponseWriter, r *http.Request) {
	var req struct {
		programmeKey
		Rev        int64           `json:"rev"`
		Slot       store.SlotEdit  `json:"-"`
		SlotRaw    json.RawMessage `json:"slot"`
		Task       store.TaskEdit  `json:"-"`
		TaskRaw    json.RawMessage `json:"task"`
		Restore    bool            `json:"restore"`
		Changeover int             `json:"changeover"`
		Delta      int             `json:"delta"`
		Minutes    int             `json:"minutes"`
		How        string          `json:"how"`
		Band       string          `json:"band"`
		Name       string          `json:"name"`
		NameID     int64           `json:"name_id"`
		Kind       string          `json:"kind"`
		Renew      bool            `json:"renew"`
		Title      *string         `json:"title"`
		Address    *string         `json:"address"`
		Share      *bool           `json:"share"`
		Line       int64           `json:"line"`
		Fee        *int64          `json:"fee"`
		FeeNote    *string         `json:"fee_note"`
		Included   *string         `json:"included"`
		Day        string          `json:"day"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if !readJSON(w, r, &req) {
		return
	}
	action := r.PathValue("action")
	s.organiserMu.RLock()
	defer s.organiserMu.RUnlock()
	id, owner := s.programmeFor(w, r, req.programmeKey)
	if id == 0 {
		return
	}
	ctx := r.Context()
	var err error
	var notified []int64
	var slotID int64
	if len(req.SlotRaw) > 0 && req.SlotRaw[0] == '{' {
		if err := json.Unmarshal(req.SlotRaw, &req.Slot); err != nil {
			writeErr(w, http.StatusBadRequest, "bad slot")
			return
		}
		slotID = req.Slot.ID
	} else if len(req.SlotRaw) > 0 {
		json.Unmarshal(req.SlotRaw, &slotID)
	}
	if len(req.TaskRaw) > 0 && req.TaskRaw[0] == '{' {
		if err := json.Unmarshal(req.TaskRaw, &req.Task); err != nil {
			writeErr(w, http.StatusBadRequest, "bad task")
			return
		}
	} else if len(req.TaskRaw) > 0 {
		json.Unmarshal(req.TaskRaw, &req.Task.ID)
	}
	clean := func(p *string, n int) *string {
		if p == nil {
			return nil
		}
		v := cleanName(*p, n)
		return &v
	}
	switch action {
	case "view":
		s.programmeOut(w, r, id, owner, 0)
		return
	case "slot":
		e := req.Slot
		e.Label = clean(e.Label, 80)
		for _, t := range []*string{e.Start, e.End} {
			if t != nil && *t != "" && !hhmm.MatchString(*t) {
				writeErr(w, http.StatusBadRequest, "times are HH:MM")
				return
			}
		}
		_, notified, err = s.st.SaveSlot(ctx, id, req.Rev, e)
	case "slot-remove":
		_, err = s.st.RemoveSlot(ctx, id, req.Rev, slotID, req.Restore)
	case "verdelen":
		if req.Changeover != 10 && req.Changeover != 15 && req.Changeover != 20 && req.Changeover != 30 {
			writeErr(w, http.StatusBadRequest, "changeover 10, 15, 20 or 30")
			return
		}
		_, notified, err = s.st.DistributeSlots(ctx, id, req.Rev, req.Changeover)
	case "opschuiven":
		_, notified, err = s.st.ShiftAfter(ctx, id, req.Rev, slotID, req.Delta)
	case "soundcheck":
		if req.Minutes != 15 && req.Minutes != 20 && req.Minutes != 30 {
			writeErr(w, http.StatusBadRequest, "15, 20 or 30 minutes")
			return
		}
		_, err = s.st.AddSoundchecks(ctx, id, req.Rev, req.Minutes)
	case "band":
		_, err = s.st.SlotBand(ctx, id, req.Rev, slotID, req.How, cleanName(req.Band, 80))
	case "seek":
		_, err = s.st.SeekBand(ctx, id, req.Rev, slotID)
		if err == nil {
			s.mediatorsChanged()
		}
	case "contact":
		if req.Share != nil && !owner {
			writeErr(w, http.StatusForbidden, "only the code's owner shares the phone")
			return
		}
		if req.Address != nil {
			a, _ := cleanText(*req.Address, 200)
			req.Address = &a
		}
		_, err = s.st.ProgrammeContact(ctx, id, req.Rev, clean(req.Title, 80), req.Address, req.Share)
	case "task":
		t := req.Task
		t.Label, t.Info = cleanName(t.Label, 40), cleanName(t.Info, 300)
		if utf8.RuneCountInString(req.Task.Info) > 300 {
			writeErr(w, http.StatusBadRequest, "info: 300 characters")
			return
		}
		_, err = s.st.SaveTask(ctx, id, req.Rev, t)
	case "task-remove":
		_, err = s.st.RemoveTask(ctx, id, req.Rev, req.Task.ID, req.Restore)
	case "name":
		name := cleanName(req.Name, 60)
		if name == "" {
			writeErr(w, http.StatusBadRequest, "name required")
			return
		}
		_, err = s.st.AddTaskName(ctx, id, req.Task.ID, name, "commissie", nil)
	case "name-remove":
		err = s.st.RemoveTaskName(ctx, id, req.NameID, "commissie", req.Restore)
	case "link":
		if req.Kind == "commissie" && !owner || req.Kind == "plek" {
			writeErr(w, http.StatusForbidden, "not with this link")
			return
		}
		_, err = s.st.ProgrammeLink(ctx, id, req.Kind, 0, true, req.Renew)
	case "link-revoke":
		if req.Kind == "commissie" && !owner || req.Kind == "plek" {
			writeErr(w, http.StatusForbidden, "not with this link")
			return
		}
		err = s.st.RevokeProgrammeLink(ctx, id, req.Kind)
	case "uitloop":
		err = s.st.SetUitloop(ctx, id, req.Minutes)
	case "confirm":
		_, err = s.st.ConfirmLine(ctx, store.CardParty{Organiser: true}, id, req.Line, req.Rev)
	case "line":
		e := store.LineEdit{Fee: req.Fee, FeeNote: clean(req.FeeNote, 80), Included: clean(req.Included, 200)}
		if req.Fee != nil && (*req.Fee < 0 || *req.Fee > 10_000_000) {
			writeErr(w, http.StatusBadRequest, "fee")
			return
		}
		c, _ := s.st.EveningCard(ctx, id)
		if i := indexLine(c, req.Line); i < 0 || c.Lines[i].Party != "band" {
			writeErr(w, http.StatusNotFound, "not a band line")
			return
		}
		_, notified, err = s.st.UpdateLine(ctx, id, req.Line, req.Rev, e)
	case "volgend-jaar":
		if !validDay(req.Day) {
			writeErr(w, http.StatusBadRequest, "day")
			return
		}
		nid, err := s.st.NextYear(ctx, id, req.Day)
		if err != nil {
			mediationErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"request": nid})
		return
	default:
		http.NotFound(w, r)
		return
	}
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale revision", "stale": true})
		return
	}
	if errors.Is(err, store.ErrSlotTaken) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "taken"})
		return
	}
	if err != nil {
		mediationErr(w, err)
		return
	}
	s.pingNotices(r, notified)
	s.mediationChanged(r, s.cardBands(id)...)
	s.programmeOut(w, r, id, owner, len(notified))
}

func indexLine(c store.EveningCard, line int64) int {
	for i, l := range c.Lines {
		if l.ID == line {
			return i
		}
	}
	return -1
}

// bandBrings: a lid sets what the band brings and whether its stage plot
// goes on the programme's draaiboek.
func (s *server) bandBrings(w http.ResponseWriter, r *http.Request) {
	id, ok := s.eveningCardFor(w, r)
	if !ok {
		return
	}
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	var req struct {
		Brings []string `json:"brings"`
		Plot   bool     `json:"plot"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.SetLineBrings(r.Context(), m, id, req.Brings, req.Plot); err != nil {
		mediationErr(w, err)
		return
	}
	s.mediationChanged(r, s.cardBands(id)...)
	s.eveningCardOut(w, r, id)
}
