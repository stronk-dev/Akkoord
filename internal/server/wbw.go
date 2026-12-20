package server

import (
	"errors"
	"net/http"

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
	if tierMay(m.Tier, ruleBeheer) {
		out["pot_band"] = m.Workspace.Name // "naar de pot": this band's, for its own members as payer
	}
	writeJSON(w, http.StatusOK, out)
}

type wbwReq struct {
	store.WbwExpenseIn
	Pot bool `json:"pot"`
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
	ctx := r.Context()
	if q.Pot {
		// Naar de pot: a band cost in the acting band's pot (a lid), paid by one of its members.
		m := member(r)
		if !tierMay(m.Tier, ruleBeheer) {
			writeErr(w, http.StatusForbidden, "lid only")
			return
		}
		ev := int64(0)
		if e.Band == m.Workspace.ID {
			ev = e.ID
		}
		pe, err := s.st.CreatePotEntry(ctx, m, store.PotEntry{Kind: "kosten", Category: "overig", Day: e.Day, Event: ev, Description: q.Description,
			Amount: q.Amount, Holder: q.Payer, Split: "equal", Shares: []store.PotShare{{Member: 0, Weight: 1}}})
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
	if !ok || q.Amount <= 0 || q.Amount > maxCents || q.Other <= 0 {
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
