package server

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One night, one identity (S96 B3). Every evening the band did something in
// is one night; its page is the afspraak page (/afspraak/{event}, or
// /afspraak/los/{night} for a losse opname, B4). /api/sessions keeps its
// answers as an alias of /api/nights for one release.
//
//	GET  /api/nights                 the index (Geweest); ?archived=1 the archived evenings, ?night=<id> one evening
//	GET  /api/nights/resolve?key=    an old text address → {key, event, night, home} (the privacy rule of ResolveNightKey)
//	POST /api/nights/link            Afspraak van maken by text address (as /api/sessions/link)
//	GET  /api/nights/{id}            a night for its page: its home, its day's afspraken, what was added to it
//	GET  /api/nights/afspraak/{event} an afspraak's night (id 0 without content) and its added losse opnames
//	POST /api/nights/{id}/merge      {event, base}  Bij een afspraak zetten
//	POST /api/nights/{id}/unmerge    {base}         Loshalen
//	POST /api/nights/{id}/afspraak   {base, part, kind, time, place, title}  Afspraak van maken by id
//	PUT  /api/nights/{id}/archive    {archived}     archive or Terughalen (a lid's call, tierrules.go)
//
// Lid and invaller may change a night they see something of (leader 23 Dec,
// S96 Q3); a night they see nothing of answers 404, like a missing one. A
// stale base answers 409 with the current night.
func (s *server) nightRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/nights", s.auth(s.nightIndex))
	mux.Handle("GET /api/nights/resolve", s.auth(s.resolveNight))
	mux.Handle("POST /api/nights/link", s.auth(s.linkNight))
	mux.Handle("GET /api/nights/{id}", s.auth(s.getNight))
	mux.Handle("GET /api/nights/afspraak/{event}", s.auth(s.afspraakNight))
	mux.Handle("POST /api/nights/{id}/merge", s.auth(s.mergeNight))
	mux.Handle("POST /api/nights/{id}/unmerge", s.auth(s.unmergeNight))
	mux.Handle("POST /api/nights/{id}/afspraak", s.auth(s.nightAfspraak))
	mux.Handle("PUT /api/nights/{id}/archive", s.auth(s.archiveNightID))
}

func (s *server) getNight(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	p, err := s.st.NightPageByID(r.Context(), member(r), id, mayViewMedia)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) afspraakNight(w http.ResponseWriter, r *http.Request) {
	event, err := strconv.ParseInt(r.PathValue("event"), 10, 64)
	if err != nil || event <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	p, err := s.st.AfspraakNightPage(r.Context(), member(r), event, mayViewMedia)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// nightChanged answers a night change: 409 with the current night on a
// stale base, else the error, else the night. Others hear a plain change
// of the band's recordings and planner: never which night or what it holds.
func (s *server) nightChanged(w http.ResponseWriter, r *http.Request, n store.NightRow, err error) {
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "night": n})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	m := member(r)
	for _, topic := range []string{"recordings", "planner"} {
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: topic, Path: "/api/nights", By: m.DisplayName, Member: m.ID, Client: clientID(r)})
	}
	writeJSON(w, http.StatusOK, n)
}

func (s *server) mergeNight(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Event int64 `json:"event"`
		Base  int64 `json:"base"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Event <= 0 || req.Base <= 0 {
		writeErr(w, http.StatusBadRequest, "event and base required")
		return
	}
	n, err := s.st.MergeNight(r.Context(), member(r), id, req.Base, req.Event, mayViewMedia)
	s.nightChanged(w, r, n, err)
}

func (s *server) unmergeNight(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Base int64 `json:"base"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Base <= 0 {
		writeErr(w, http.StatusBadRequest, "base required")
		return
	}
	n, err := s.st.UnmergeNight(r.Context(), member(r), id, req.Base, mayViewMedia)
	s.nightChanged(w, r, n, err)
}

func (s *server) nightAfspraak(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Base  int64  `json:"base"`
		Part  string `json:"part"`
		Kind  string `json:"kind"`
		Title string `json:"title"`
		Time  string `json:"time"`
		Place string `json:"place"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	cur, err := s.st.NightByID(r.Context(), m.Workspace.ID, id)
	if err != nil || req.Base <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if req.Part == "" {
		req.Part = cur.Part
	}
	e, msg := (eventReq{Day: cur.Day, Part: req.Part, Kind: req.Kind, Note: req.Title, Start: req.Time, Place: req.Place}).event()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	next, n, err := s.st.MakeAfspraak(r.Context(), m, id, req.Base, e, mayViewMedia)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "night": n})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner", Path: "/api/planner/events", By: m.DisplayName, Member: m.ID, Client: clientID(r)})
	s.pingLinkedBands(r)
	writeJSON(w, http.StatusCreated, map[string]any{"key": next.Key(), "event": next.Event, "night": n})
}

func (s *server) archiveNightID(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Archived *bool `json:"archived"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Archived == nil {
		writeErr(w, http.StatusBadRequest, "archived required")
		return
	}
	n, err := s.st.ArchiveNightID(r.Context(), member(r), id, *req.Archived, mayViewMedia)
	s.nightChanged(w, r, n, err)
}
