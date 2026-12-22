package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/pot"
	"github.com/stronk-dev/akkoord/internal/store"
)

// The band pot and shared costs (DESIGN §10.6). A ledger only: no payments,
// no payment links, no bank numbers. Amounts are euro cents.
//
//	GET    /api/pot?year=YYYY              lid: everything; invaller: own lines only
//	POST   /api/pot/entries                lid
//	PUT    /api/pot/entries/{id}           lid, {…, rev}; 409 on a stale rev
//	DELETE /api/pot/entries/{id}           lid
//	GET    /api/pot/export?year=YYYY       lid: CSV
//	POST   /api/pot/verrekenen             lid: {transfers:[{from,to,amount}]} as shown; 409 when the balances moved
//	POST   /api/pot/settlements/{id}/paid  the receiver (a lid for the pot): Betaald
//	DELETE /api/pot/settlements/{id}       lid: withdraw an open transfer
//	GET    /api/shared-costs               lid: the band's shared costs
//	GET    /api/shared-costs/candidates    lid: bands to share with
//	POST   /api/shared-costs               lid: {event, description, amount, split, bands:[{band, players}]}
//	POST   /api/shared-costs/{id}/accept   lid: {holder, shares:[member]}
//	POST   /api/shared-costs/{id}/decline  lid
//	DELETE /api/shared-costs/{id}          lid of the origin band, before another band accepted
//	rooms: see rooms below.

const maxCents = 10_000_000 // €100.000 a line

func validMonth(s string) bool { return len(s) == 7 && validDay(s+"-01") }

func (s *server) potRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/pot", s.auth(s.getPot))
	mux.Handle("POST /api/pot/entries", s.auth(s.createPotEntry))
	mux.Handle("PUT /api/pot/entries/{id}", s.auth(s.putPotEntry))
	mux.Handle("DELETE /api/pot/entries/{id}", s.auth(s.deletePotEntry))
	mux.Handle("GET /api/pot/export", s.auth(s.exportPot))
	mux.Handle("POST /api/pot/verrekenen", s.auth(s.verrekenen))
	mux.Handle("POST /api/pot/settlements/{id}/paid", s.auth(s.paySettlement))
	mux.Handle("DELETE /api/pot/settlements/{id}", s.auth(s.deleteSettlement))
	mux.Handle("GET /api/shared-costs", s.auth(s.listSharedCosts))
	mux.Handle("GET /api/shared-costs/candidates", s.auth(s.sharedCandidates))
	mux.Handle("POST /api/shared-costs", s.auth(s.createSharedCost))
	mux.Handle("POST /api/shared-costs/{id}/accept", s.auth(s.acceptSharedCost))
	mux.Handle("POST /api/shared-costs/{id}/decline", s.auth(s.declineSharedCost))
	mux.Handle("DELETE /api/shared-costs/{id}", s.auth(s.deleteSharedCost))
	mux.Handle("GET /api/rooms", s.auth(s.listRooms))
	mux.Handle("POST /api/rooms", s.auth(s.createRoom))
	mux.Handle("POST /api/rooms/join", s.auth(s.joinRoom))
	mux.Handle("GET /api/rooms/{id}", s.auth(s.getRoom))
	mux.Handle("PUT /api/rooms/{id}", s.auth(s.putRoom))
	mux.Handle("POST /api/rooms/{id}/code", s.auth(s.roomCode))
	mux.Handle("POST /api/rooms/{id}/leave", s.auth(s.leaveRoom))
	mux.Handle("POST /api/rooms/{id}/rent", s.auth(s.roomRent))
	mux.Handle("POST /api/rooms/{id}/bookings", s.auth(s.book))
	mux.Handle("DELETE /api/rooms/{id}/bookings/{booking}", s.auth(s.unbook))
}

func (s *server) potChanged(r *http.Request, bands ...int64) {
	for _, b := range bands {
		s.hub.publish(b, liveEvent{Type: "changed", Topic: "pot", Client: clientID(r)})
	}
}

func potText(v string, max int) (string, bool) {
	v = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, v))
	return v, utf8.RuneCountInString(v) <= max
}

func (s *server) getPot(w http.ResponseWriter, r *http.Request) {
	year := r.URL.Query().Get("year")
	if year == "" {
		year = time.Now().Format("2006")
	}
	if len(year) != 4 || !validDay(year+"-01-01") {
		writeErr(w, http.StatusBadRequest, "year must be YYYY")
		return
	}
	m := member(r)
	p, err := s.st.PotView(r.Context(), m, year)
	if err != nil {
		serverErr(w, err)
		return
	}
	// The account number of whoever the viewer owes (E53): only here.
	s.st.PotPayTo(r.Context(), m, &p.Money)
	writeJSON(w, http.StatusOK, p)
}

type potReq struct {
	Kind        string           `json:"kind"`
	Category    string           `json:"category"`
	Day         string           `json:"day"`
	Event       int64            `json:"event"`
	Description string           `json:"description"`
	Amount      int64            `json:"amount"`
	Holder      int64            `json:"holder"`
	To          int64            `json:"to"`
	Split       string           `json:"split"`
	Km          int64            `json:"km"`
	Rate        int64            `json:"rate"`
	Seats       int64            `json:"seats"`
	Shares      []store.PotShare `json:"shares"`
	Rev         int64            `json:"rev"`
}

// entry validates a request into an entry; msg is the reason when it isn't one.
func (q potReq) entry() (store.PotEntry, string) {
	e := store.PotEntry{Kind: q.Kind, Category: q.Category, Day: q.Day, Event: q.Event, Amount: q.Amount, Holder: q.Holder, To: q.To, Split: q.Split}
	switch q.Kind {
	case pot.Income:
		if e.Category == "" {
			e.Category = "gage"
		}
	case pot.Cost:
		if e.Category == "" {
			e.Category = "overig"
		}
	case pot.Settled:
		e.Category, e.Event, e.Split = "", 0, "equal"
	default:
		return e, "kind must be inkomst, kosten or verrekend"
	}
	if !store.ValidPotCategory(e.Kind, e.Category) {
		return e, "bad category"
	}
	if !validDay(q.Day) {
		return e, "day must be YYYY-MM-DD"
	}
	var ok bool
	if e.Description, ok = potText(q.Description, 200); !ok {
		return e, "description too long"
	}
	if q.Event < 0 || q.Holder < 0 || q.To < 0 {
		return e, "bad reference"
	}
	if e.Category == "rijden" {
		amt, err := pot.Km(q.Km, q.Rate)
		if err != nil || q.Km == 0 || q.Rate == 0 || q.Seats < 0 || q.Seats > 9 {
			return e, "km and rate (cents per km) must be set"
		}
		e.Amount, e.Km, e.Rate, e.Seats = amt, q.Km, q.Rate, q.Seats
	}
	if e.Amount <= 0 || e.Amount > maxCents {
		return e, "amount must be 1..10000000 cents"
	}
	if e.Kind == pot.Settled {
		if e.Holder == e.To {
			return e, "verrekend needs two different accounts"
		}
		e.To = q.To
		e.Shares = []store.PotShare{}
		return e, ""
	}
	e.To = 0
	if e.Split == "" {
		e.Split = "equal"
	}
	if e.Split != "equal" && e.Split != "fixed" && e.Split != "custom" {
		return e, "split must be equal, fixed or custom"
	}
	if len(q.Shares) == 0 || len(q.Shares) > 50 {
		return e, "1..50 shares"
	}
	seen := map[int64]bool{}
	for _, sh := range q.Shares {
		if sh.Member < 0 || seen[sh.Member] {
			return e, "bad or repeated member in shares"
		}
		seen[sh.Member] = true
		out := store.PotShare{Member: sh.Member, Weight: 1}
		switch e.Split {
		case "custom":
			if sh.Weight < 0 || sh.Weight > 1000 {
				return e, "weight must be 0..1000"
			}
			out.Weight = sh.Weight
		case "fixed":
			if sh.Fee != nil {
				if *sh.Fee < 0 || *sh.Fee > maxCents {
					return e, "bad fee"
				}
				f := *sh.Fee
				out.Fee = &f
			}
		}
		e.Shares = append(e.Shares, out)
	}
	return e, ""
}

func potErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrPotRef):
		writeErr(w, http.StatusBadRequest, "unknown member or event")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusBadRequest, "the split does not work out (no shares, or every weight 0)")
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "not allowed")
	case errors.Is(err, store.ErrDecided):
		writeErr(w, http.StatusConflict, "already decided")
	case errors.Is(err, store.ErrExists):
		writeErr(w, http.StatusConflict, "already exists")
	case errors.Is(err, store.ErrBlocked):
		writeErr(w, http.StatusForbidden, "blocked")
	case errors.Is(err, store.ErrAlreadyIn):
		writeErr(w, http.StatusConflict, "already in this room")
	default:
		serverErr(w, err)
	}
}

func (s *server) createPotEntry(w http.ResponseWriter, r *http.Request) {
	var q potReq
	if !readJSON(w, r, &q) {
		return
	}
	e, msg := q.entry()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	m := member(r)
	out, err := s.st.CreatePotEntry(r.Context(), m, e)
	if err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	writeJSON(w, http.StatusCreated, out)
}

func (s *server) putPotEntry(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q potReq
	if !readJSON(w, r, &q) {
		return
	}
	e, msg := q.entry()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	e.ID = id
	m := member(r)
	out, err := s.st.UpdatePotEntry(r.Context(), m, q.Rev, e)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale revision", "current": out})
		return
	}
	if err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	writeJSON(w, http.StatusOK, out)
}

func (s *server) deletePotEntry(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.DeletePotEntry(r.Context(), m.Workspace.ID, id); err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

// verrekenen: a lid sends the suggested transfers (Verrekenen). The body is
// the suggestion as the lid saw it; when the balances moved since, nothing
// is sent and the answer is 409 with the current Pot view.
func (s *server) verrekenen(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Transfers []pot.Transfer `json:"transfers"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	m := member(r)
	out, err := s.st.Verrekenen(r.Context(), m, q.Transfers)
	if errors.Is(err, store.ErrSettleChanged) {
		cur, _ := s.st.PotView(r.Context(), m, time.Now().Format("2006"))
		writeJSON(w, http.StatusConflict, map[string]any{"error": "balances changed", "current": cur.Money})
		return
	}
	if err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	writeJSON(w, http.StatusCreated, out)
}

func (s *server) paySettlement(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	out, err := s.st.PaySettlement(r.Context(), m, id)
	if err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	writeJSON(w, http.StatusOK, out)
}

func (s *server) deleteSettlement(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.DeleteSettlement(r.Context(), m.Workspace.ID, id); err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, m.Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) exportPot(w http.ResponseWriter, r *http.Request) {
	year := r.URL.Query().Get("year")
	if len(year) != 4 || !validDay(year+"-01-01") {
		writeErr(w, http.StatusBadRequest, "year must be YYYY")
		return
	}
	m := member(r)
	csv, err := s.st.PotCSV(r.Context(), m, year)
	if err != nil {
		serverErr(w, err)
		return
	}
	name := strings.Map(func(r rune) rune {
		if r < 0x80 && (r == '-' || r >= '0' && r <= '9' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z') {
			return r
		}
		return '-'
	}, m.Workspace.Name)
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="pot-`+name+`-`+year+`.csv"`)
	w.Write([]byte("\ufeff" + csv)) // the BOM: Excel reads UTF-8
}

// ---------- shared costs ----------

func (s *server) listSharedCosts(w http.ResponseWriter, r *http.Request) {
	cs, err := s.st.SharedCosts(r.Context(), member(r), false)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

func (s *server) sharedCandidates(w http.ResponseWriter, r *http.Request) {
	ev, _ := strconv.ParseInt(r.URL.Query().Get("event"), 10, 64)
	bs, err := s.st.CostCandidates(r.Context(), member(r), ev)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

func (s *server) createSharedCost(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Event       int64  `json:"event"`
		Day         string `json:"day"`
		Description string `json:"description"`
		Amount      int64  `json:"amount"`
		Split       string `json:"split"`
		Bands       []struct {
			Band    int64 `json:"band"`
			Players int64 `json:"players"`
		} `json:"bands"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	desc, ok := potText(q.Description, 200)
	if !ok || desc == "" {
		writeErr(w, http.StatusBadRequest, "description required (max 200)")
		return
	}
	if q.Amount <= 0 || q.Amount > maxCents {
		writeErr(w, http.StatusBadRequest, "amount must be 1..10000000 cents")
		return
	}
	if q.Split != "band" && q.Split != "players" {
		writeErr(w, http.StatusBadRequest, "split must be band or players")
		return
	}
	if q.Event == 0 && !validDay(q.Day) {
		writeErr(w, http.StatusBadRequest, "an event or a day")
		return
	}
	if len(q.Bands) == 0 || len(q.Bands) > 20 {
		writeErr(w, http.StatusBadRequest, "1..20 bands")
		return
	}
	c := store.SharedCost{Event: q.Event, Day: q.Day, Description: desc, Amount: q.Amount, Split: q.Split}
	for _, b := range q.Bands {
		if b.Players < 0 || b.Players > 100 {
			writeErr(w, http.StatusBadRequest, "players must be 0..100")
			return
		}
		c.Bands = append(c.Bands, store.SharedBand{Band: b.Band, Players: b.Players})
	}
	m := member(r)
	out, err := s.st.CreateSharedCost(r.Context(), m, c)
	if err != nil {
		potErr(w, err)
		return
	}
	s.sharedChanged(r, out.ID)
	writeJSON(w, http.StatusCreated, out)
}

func (s *server) sharedChanged(r *http.Request, id int64) {
	bands, _ := s.st.SharedCostBands(r.Context(), id)
	s.potChanged(r, bands...)
}

func (s *server) acceptSharedCost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Holder int64   `json:"holder"`
		Shares []int64 `json:"shares"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Holder < 0 || len(q.Shares) > 50 {
		writeErr(w, http.StatusBadRequest, "bad holder or shares")
		return
	}
	shares := []store.PotShare{}
	seen := map[int64]bool{}
	for _, id := range q.Shares {
		if id < 0 || seen[id] {
			writeErr(w, http.StatusBadRequest, "bad or repeated member in shares")
			return
		}
		seen[id] = true
		shares = append(shares, store.PotShare{Member: id, Weight: 1})
	}
	m := member(r)
	c, e, err := s.st.AcceptSharedCost(r.Context(), m, id, q.Holder, shares)
	if err != nil {
		potErr(w, err)
		return
	}
	s.sharedChanged(r, id)
	writeJSON(w, http.StatusOK, map[string]any{"cost": c, "entry": e})
}

func (s *server) declineSharedCost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, err := s.st.DeclineSharedCost(r.Context(), member(r), id)
	if err != nil {
		potErr(w, err)
		return
	}
	s.sharedChanged(r, id)
	writeJSON(w, http.StatusOK, c)
}

func (s *server) deleteSharedCost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	bands, _ := s.st.SharedCostBands(r.Context(), id)
	if err := s.st.DeleteSharedCost(r.Context(), member(r), id); err != nil {
		potErr(w, err)
		return
	}
	s.potChanged(r, bands...)
	w.WriteHeader(http.StatusNoContent)
}

// ---------- shared rehearsal rooms ----------
//
//	GET    /api/rooms?day=                    lid, invaller: rooms, with slots if a day is given
//	POST   /api/rooms                         lid: {name, rent (cents a month), note}
//	POST   /api/rooms/join                    lid: {code} (from a lid of a member band)
//	GET    /api/rooms/{id}?from=&to=          lid, invaller: bands, shares, bookings with conflicts
//	PUT    /api/rooms/{id}                    lid: {name, rent, note, shares:{band: share}}
//	POST   /api/rooms/{id}/code               lid: a single-use join code (7 days)
//	POST   /api/rooms/{id}/leave              lid
//	POST   /api/rooms/{id}/rent               lid: {month}: the rent as a shared cost, by shares
//	POST   /api/rooms/{id}/bookings           lid, invaller: {day, start, until, note}
//	DELETE /api/rooms/{id}/bookings/{booking} lid, invaller: the band's own slot

func (s *server) roomsChanged(r *http.Request, id int64, also ...int64) {
	bands, _ := s.st.RoomBands(r.Context(), id)
	for _, b := range append(bands, also...) {
		s.hub.publish(b, liveEvent{Type: "changed", Topic: "rooms", Client: clientID(r)})
	}
}

type roomReq struct {
	Name   string           `json:"name"`
	Rent   int64            `json:"rent"`
	Note   string           `json:"note"`
	Shares map[string]int64 `json:"shares"`
}

func (q *roomReq) clean() string {
	var ok bool
	if q.Name, ok = potText(q.Name, 60); !ok || q.Name == "" {
		return "name required (max 60)"
	}
	if q.Note, ok = potText(q.Note, 300); !ok {
		return "note too long"
	}
	if q.Rent < 0 || q.Rent > maxCents {
		return "bad rent"
	}
	return ""
}

func (s *server) listRooms(w http.ResponseWriter, r *http.Request) {
	day := r.URL.Query().Get("day")
	if day != "" && !validDay(day) {
		writeErr(w, http.StatusBadRequest, "day must be YYYY-MM-DD")
		return
	}
	rs, err := s.st.RoomsOn(r.Context(), member(r), day)
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range rs {
		rs[i] = roomFor(member(r).Tier, rs[i])
	}
	writeJSON(w, http.StatusOK, rs)
}

// roomFor: who books a slot (tierrules.go oefenruimte) sees the room, its
// bands and the agenda; the rent and the shares are money, band management.
func roomFor(tier string, room store.Room) store.Room {
	if tierMay(tier, ruleBeheer) {
		return room
	}
	room.Rent = 0
	bands := make([]store.RoomBand, len(room.Bands))
	for i, b := range room.Bands {
		b.Share = 0
		bands[i] = b
	}
	room.Bands = bands
	return room
}

func (s *server) createRoom(w http.ResponseWriter, r *http.Request) {
	var q roomReq
	if !readJSON(w, r, &q) {
		return
	}
	if msg := q.clean(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	room, err := s.st.CreateRoom(r.Context(), member(r), q.Name, q.Rent, q.Note)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.roomsChanged(r, room.ID)
	writeJSON(w, http.StatusCreated, room)
}

func (s *server) getRoom(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if from == "" && to == "" {
		t := time.Now()
		from, to = t.Format("2006-01-02"), t.AddDate(0, 2, 0).Format("2006-01-02")
	}
	if !validDay(from) || !validDay(to) || to < from {
		writeErr(w, http.StatusBadRequest, "from and to must be YYYY-MM-DD")
		return
	}
	room, err := s.st.Room(r.Context(), member(r), id, from, to)
	if err != nil {
		potErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, roomFor(member(r).Tier, room))
}

func (s *server) putRoom(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q roomReq
	if !readJSON(w, r, &q) {
		return
	}
	if msg := q.clean(); msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	shares := map[int64]int64{}
	for k, v := range q.Shares {
		b, err := strconv.ParseInt(k, 10, 64)
		if err != nil || v < 0 || v > 1000 {
			writeErr(w, http.StatusBadRequest, "shares: {band id: 0..1000}")
			return
		}
		shares[b] = v
	}
	room, err := s.st.UpdateRoom(r.Context(), member(r), id, q.Name, q.Rent, q.Note, shares)
	if err != nil {
		potErr(w, err)
		return
	}
	s.roomsChanged(r, id)
	writeJSON(w, http.StatusOK, room)
}

func (s *server) roomCode(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	code, exp, err := s.st.RoomCode(r.Context(), member(r), id)
	if err != nil {
		potErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"code": code, "expires": exp})
}

func (s *server) joinRoom(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	code := store.NormalizeRoomCode(q.Code)
	if code == "" {
		writeErr(w, http.StatusNotFound, "unknown or expired code")
		return
	}
	// Joining links two bands (trust.go): not for a new account on probation, nor a frozen one.
	if !s.allowReach(w, r, 0, "link") {
		return
	}
	room, err := s.st.JoinRoom(r.Context(), member(r), code)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "unknown or expired code")
		return
	}
	if err != nil {
		potErr(w, err)
		return
	}
	s.roomsChanged(r, room.ID)
	writeJSON(w, http.StatusOK, room)
}

func (s *server) leaveRoom(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.LeaveRoom(r.Context(), m, id, time.Now().Format("2006-01-02")); err != nil {
		potErr(w, err)
		return
	}
	s.roomsChanged(r, id, m.Workspace.ID)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) roomRent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Month string `json:"month"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if !validMonth(q.Month) {
		writeErr(w, http.StatusBadRequest, "month must be YYYY-MM")
		return
	}
	c, err := s.st.RoomRent(r.Context(), member(r), id, q.Month)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusBadRequest, "the room has no rent")
		return
	}
	if err != nil {
		potErr(w, err)
		return
	}
	s.sharedChanged(r, c.ID)
	writeJSON(w, http.StatusCreated, c)
}

func (s *server) book(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q store.Booking
	if !readJSON(w, r, &q) {
		return
	}
	var okNote bool
	q.Note, okNote = potText(q.Note, 120)
	if !validDay(q.Day) || !startRe.MatchString(q.Start) || !startRe.MatchString(q.Until) || q.Until <= q.Start || !okNote {
		writeErr(w, http.StatusBadRequest, "day, start and until (HH:MM, after start) required")
		return
	}
	b, err := s.st.Book(r.Context(), member(r), id, q)
	if err != nil {
		potErr(w, err)
		return
	}
	s.roomsChanged(r, id)
	writeJSON(w, http.StatusCreated, b)
}

func (s *server) unbook(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	bid, err := strconv.ParseInt(r.PathValue("booking"), 10, 64)
	if err != nil || bid <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if err := s.st.Unbook(r.Context(), member(r), id, bid); err != nil {
		potErr(w, err)
		return
	}
	s.roomsChanged(r, id)
	w.WriteHeader(http.StatusNoContent)
}
