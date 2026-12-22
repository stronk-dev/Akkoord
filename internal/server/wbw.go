package server

import (
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Wie betaalde wat (DESIGN §10.7; store/wbw.go holds the rules). Costs are
// added on the event itself (its Kosten section); the balances live under
// Ik → Wie betaalde wat. A ledger only: no payments, no payment links.
//
//	GET    /api/wbw                           my balances, red flag, suggestions, Betalingen, recent expenses
//	PUT    /api/wbw/threshold     {cents}     lid: the band's red flag
//	GET    /api/wbw/events/{id}               the event's Kosten: who may be ticked, the expenses I am in (404: not there)
//	POST   /api/wbw/events/{id}/expenses {description, amount, mode, payer, parts:[{member, weight|amount}], pot}
//	GET    /api/wbw/free                      lid or invaller: a cost at no event: who may be ticked (the band's lids and invallers) and the band's recent evenings
//	POST   /api/wbw/expenses       {…, day}   the same body, at no event (the day defaults to today)
//	PUT    /api/wbw/expenses/{id}  {…, rev}   payer or creator; 409 on a stale rev
//	DELETE /api/wbw/expenses/{id}             payer or creator
//	POST   /api/wbw/payments       {other, i_pay, amount, note}
//	POST   /api/wbw/payments/{id}  {ok}       the other side: klopt / klopt niet
//	DELETE /api/wbw/payments/{id}             who recorded it

func (s *server) wbwRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/wbw", s.auth(s.wbwOverview))
	mux.Handle("PUT /api/wbw/threshold", s.auth(s.wbwThreshold))
	mux.Handle("GET /api/wbw/events/{id}", s.auth(s.wbwEvent))
	mux.Handle("POST /api/wbw/events/{id}/expenses", s.auth(s.wbwCreate))
	mux.Handle("GET /api/wbw/free", s.auth(s.wbwFree))
	mux.Handle("POST /api/wbw/expenses", s.auth(s.wbwCreateFree))
	mux.Handle("PUT /api/wbw/expenses/{id}", s.auth(s.wbwUpdate))
	mux.Handle("DELETE /api/wbw/expenses/{id}", s.auth(s.wbwDelete))
	mux.Handle("POST /api/wbw/payments", s.auth(s.wbwPay))
	mux.Handle("POST /api/wbw/payments/{id}", s.auth(s.wbwDecide))
	mux.Handle("DELETE /api/wbw/payments/{id}", s.auth(s.wbwUnpay))
}

func wbwErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound), errors.Is(err, store.ErrWbwNotThere):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "only the payer or who filled it in")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "changed by someone else")
	case errors.Is(err, store.ErrWbwPerson):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "someone in it cannot be ticked here", "person": true})
	case errors.Is(err, store.ErrWbwSplit):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "the weights or amounts do not add up", "split": true})
	default:
		serverErr(w, err)
	}
}

// wbwThere: the event {id} and the hat the viewer was there as; 404 when
// they may not see it or were not there.
func (s *server) wbwThere(w http.ResponseWriter, r *http.Request) (store.SceneEvent, store.Member, bool) {
	v, ok := s.scene(w, r)
	if !ok {
		return v.e, store.Member{}, false
	}
	m := member(r)
	hat, there := s.st.WbwAttendee(r.Context(), v.e, m.Account)
	if !there {
		writeErr(w, http.StatusNotFound, "not found")
		return v.e, m, false
	}
	by := m
	by.ID = hat
	return v.e, by, true
}

func (s *server) wbwOverview(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	v, err := s.st.WbwOverview(r.Context(), m.Account, s.st.WbwThreshold(r.Context(), m.Workspace.ID))
	if err != nil {
		serverErr(w, err)
		return
	}
	// The account number of whoever the viewer owes (E53): only here.
	s.st.WbwPayTo(r.Context(), m.Account, &v)
	// Only link into a private session for a member in its own workspace.
	for i := range v.Expenses {
		x := &v.Expenses[i]
		x.Session = store.Full(m.Tier) && x.EventWorkspace == m.Workspace.ID && x.Event != 0
	}
	writeJSON(w, http.StatusOK, map[string]any{"overview": v, "band": m.Workspace.Name, "lid": tierMay(m.Tier, ruleBeheer)})
}

func (s *server) wbwThreshold(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "lid only")
		return
	}
	var q struct {
		Cents int64 `json:"cents"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Cents < 0 || q.Cents > maxCents {
		writeErr(w, http.StatusBadRequest, "bad threshold")
		return
	}
	if err := s.st.SetWbwThreshold(r.Context(), m.Workspace.ID, q.Cents); err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"cents": q.Cents})
}

func (s *server) wbwEvent(w http.ResponseWriter, r *http.Request) {
	e, by, ok := s.wbwThere(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	cands, err := s.st.WbwCandidates(ctx, e, by.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	xs, err := s.st.WbwEventExpenses(ctx, e.ID, by.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	m := member(r)
	out := map[string]any{"event": e.ID, "label": store.WbwEventLabel(e), "me": by.ID, "candidates": cands, "expenses": xs}
	if e.Band != 0 && tierMay(m.Tier, ruleBeheer) {
		out["pot_band"] = m.Workspace.Name // "naar de pot": this band's, for its own members as payer
		if e.Band == m.Workspace.ID && m.Tier == store.TierLid {
			v, err := s.st.Venue(ctx, m, e.ID)
			if err != nil {
				serverErr(w, err)
				return
			}
			if v != nil && v.Phase == "confirmed" && !v.Review && !v.Paid && v.Amount > 0 {
				out["venue"] = v
			}
		}
		costs, err := s.st.EventPotCosts(ctx, m, e)
		if err != nil {
			serverErr(w, err)
			return
		}
		if len(costs) > 0 {
			out["pot_costs"] = costs
		}
	}
	writeJSON(w, http.StatusOK, out)
}

type wbwReq struct {
	VenueRev int64 `json:"venue_rev"`
	store.WbwExpenseIn
	Pot bool   `json:"pot"`
	Day string `json:"day"` // at no event only: when it was paid
}

// wbwFree: a cost at no event (strings, a taxi), added from Ik → Wie betaalde
// wat. Only a lid or invaller, for the people of the band they act in; the
// band's recent evenings let them put it on one after all.
func (s *server) wbwFree(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	ctx := r.Context()
	today := time.Now().Format("2006-01-02")
	cands, err := s.st.WbwCandidates(ctx, store.WbwNoEvent(m.Workspace.ID, m.Workspace.Name, today), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	evs, err := s.st.WbwRecentEvents(ctx, m.Workspace.ID, today)
	if err != nil {
		serverErr(w, err)
		return
	}
	type ev struct {
		ID    int64  `json:"id"`
		Label string `json:"label"`
		Day   string `json:"day"`
	}
	events := []ev{}
	for _, e := range evs {
		events = append(events, ev{e.ID, store.WbwEventLabel(e), e.Day})
	}
	out := map[string]any{"event": 0, "label": "", "me": m.ID, "candidates": cands, "expenses": []store.WbwExpense{}, "events": events, "today": today}
	if m.Tier == store.TierLid {
		out["pot_band"] = m.Workspace.Name
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) wbwCreateFree(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var q wbwReq
	if !readJSON(w, r, &q) {
		return
	}
	if msg := q.clean(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	day := time.Now().Format("2006-01-02")
	if q.Day != "" {
		if !validDay(q.Day) || q.Day > day {
			writeErr(w, http.StatusBadRequest, "day: a date up to today")
			return
		}
		day = q.Day
	}
	s.wbwAdd(w, r, store.WbwNoEvent(m.Workspace.ID, m.Workspace.Name, day), m, q)
}

// clean validates the text and amounts; msg is the reason when it fails.
func (q *wbwReq) clean() string {
	var ok bool
	if q.Description, ok = potText(q.Description, 200); !ok || q.Description == "" {
		return "description: 1..200 characters"
	}
	if q.Amount <= 0 || q.Amount > maxCents {
		return "amount must be 1..10000000 cents"
	}
	if q.Mode == "" {
		q.Mode = "weights"
	}
	if q.Mode != "weights" && q.Mode != "exact" {
		return "mode must be weights or exact"
	}
	return ""
}

func (s *server) wbwCreate(w http.ResponseWriter, r *http.Request) {
	e, by, ok := s.wbwThere(w, r)
	if !ok {
		return
	}
	var q wbwReq
	if !readJSON(w, r, &q) {
		return
	}
	if msg := q.clean(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	s.wbwAdd(w, r, e, by, q)
}

// wbwAdd records a cost at e (ID 0: at no event) filled in by `by`, or with
// pot a band cost in the acting band's pot.
func (s *server) wbwAdd(w http.ResponseWriter, r *http.Request, e store.SceneEvent, by store.Member, q wbwReq) {
	ctx := r.Context()
	category := "overig"
	if q.VenueRev != 0 {
		m := member(r)
		if m.Tier != store.TierLid || e.ID == 0 || e.Band != m.Workspace.ID || by.ID != m.ID {
			writeErr(w, 403, "lid only")
			return
		}
		q.WbwExpenseIn.VenueRev = q.VenueRev
		category = "oefenruimte"
	}
	if q.Pot {
		// Naar de pot: a band cost in the acting band's pot (a lid), paid by one of its members.
		m := member(r)
		if e.Band == 0 || !tierMay(m.Tier, ruleBeheer) {
			writeErr(w, http.StatusForbidden, "lid only")
			return
		}
		ev := int64(0)
		if e.Band == m.Workspace.ID {
			ev = e.ID
		}
		pe, err := s.st.CreatePotEntry(ctx, m, store.PotEntry{Kind: "kosten", Category: category, VenueRev: q.VenueRev, Day: e.Day, Event: ev, Description: q.Description,
			Amount: q.Amount, Holder: q.Payer, Split: "equal", Shares: []store.PotShare{{Member: 0, Weight: 1}}})
		if q.VenueRev != 0 && errors.Is(err, store.ErrConflict) {
			wbwErr(w, err)
			return
		}
		if err != nil {
			potErr(w, err)
			return
		}
		s.potChanged(r, m.Workspace.ID)
		writeJSON(w, http.StatusCreated, map[string]any{"pot": pe.ID})
		return
	}
	x, err := s.st.CreateWbwExpense(ctx, e, by, q.WbwExpenseIn)
	if err != nil {
		wbwErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, x)
}

func (s *server) wbwUpdate(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q wbwReq
	if !readJSON(w, r, &q) {
		return
	}
	if msg := q.clean(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	x, err := s.st.UpdateWbwExpense(r.Context(), member(r), id, q.WbwExpenseIn)
	if err != nil {
		wbwErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, x)
}

func (s *server) wbwDelete(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteWbwExpense(r.Context(), member(r), id); err != nil {
		wbwErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *server) wbwPay(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Other  int64  `json:"other"`
		IPay   bool   `json:"i_pay"`
		Amount int64  `json:"amount"`
		Note   string `json:"note"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	note, ok := potText(q.Note, 200)
	if !ok || q.Amount <= 0 || q.Amount > maxCents || q.Other == 0 {
		writeErr(w, http.StatusBadRequest, "amount 1..10000000 cents, a person, a note up to 200 characters")
		return
	}
	p, err := s.st.CreateWbwPayment(r.Context(), member(r), q.Other, q.IPay, q.Amount, note)
	if err != nil {
		wbwErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

func (s *server) wbwDecide(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		OK bool `json:"ok"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	p, err := s.st.DecideWbwPayment(r.Context(), member(r).Account, id, q.OK)
	if err != nil {
		wbwErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) wbwUnpay(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteWbwPayment(r.Context(), member(r).Account, id); err != nil {
		wbwErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
