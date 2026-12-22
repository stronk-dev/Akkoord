package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The kladblok of an evening (docs/DESIGN.md §10.17, store/pad.go): loose
// typed lines per night, for the author alone or for the band. Lines never
// make a notice, a push or a mail. Live pings go to the line's audience only:
// a band line to the band's lid and invaller streams (topic "pad" is not
// delivered to aanhang, tiers.go liveFor), a line for Alleen ik to the
// author's own pages, so nobody learns that a private line exists.

const padMax = 2000 // runes per line

func (s *server) padRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/pad/today", s.auth(s.padToday))
	mux.Handle("GET /api/pad/night/{key}", s.auth(s.padNight))
	mux.Handle("POST /api/pad/night/{key}", s.auth(s.padAdd))
	mux.Handle("PUT /api/pad/lines/{id}", s.auth(s.padEdit))
	mux.Handle("DELETE /api/pad/lines/{id}", s.auth(s.padDelete))
	mux.Handle("POST /api/pad/lines/{id}/agenda", s.auth(s.padToAgenda))
}

// padToday: the band's appointments of the device's session day, for the
// device to tell which evening runs (web padnight.ts).
func (s *server) padToday(w http.ResponseWriter, r *http.Request) {
	day := r.URL.Query().Get("day")
	if !validDay(day) {
		writeErr(w, 400, "bad day")
		return
	}
	evs, err := s.st.PadToday(r.Context(), member(r), day)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"day": day, "events": evs})
}

func padKey(w http.ResponseWriter, r *http.Request) (store.Night, bool) {
	n, ok := store.ParseNight(r.PathValue("key"))
	if !ok || !validDay(n.Day) {
		writeErr(w, 400, "bad night")
		return n, false
	}
	return n, true
}

func (s *server) padNight(w http.ResponseWriter, r *http.Request) {
	n, ok := padKey(w, r)
	if !ok {
		return
	}
	night, lines, err := s.st.PadLines(r.Context(), member(r), n)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"night": night, "lines": lines})
}

func padBody(w http.ResponseWriter, v string) (string, bool) {
	if utf8.RuneCountInString(v) > padMax {
		writeErr(w, 400, "line too long")
		return "", false
	}
	// One line of the pad may hold a pasted paragraph; keep its newlines.
	body, ok := cleanText(v, padMax)
	if !ok {
		writeErr(w, 400, "empty line")
		return "", false
	}
	return body, true
}

func (s *server) padAdd(w http.ResponseWriter, r *http.Request) {
	n, ok := padKey(w, r)
	if !ok {
		return
	}
	var q struct {
		Scope  string `json:"scope"`
		Body   string `json:"body"`
		At     int64  `json:"at"`
		Client string `json:"client"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	body, ok := padBody(w, q.Body)
	if !ok {
		return
	}
	if len(q.Client) > 40 || strings.ContainsFunc(q.Client, func(c rune) bool { return !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') }) {
		writeErr(w, 400, "bad client id")
		return
	}
	m := member(r)
	l, created, err := s.st.AddPadLine(r.Context(), m, n, q.Scope, body, q.At, q.Client)
	if err != nil {
		storeErr(w, err)
		return
	}
	code := 200
	if created {
		code = 201
		s.pingPad(r, l, "")
	}
	writeJSON(w, code, l)
}

func padID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "bad id")
		return 0, false
	}
	return id, true
}

func (s *server) padEdit(w http.ResponseWriter, r *http.Request) {
	id, ok := padID(w, r)
	if !ok {
		return
	}
	var q struct {
		Body  *string `json:"body"`
		Scope *string `json:"scope"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Body != nil {
		body, ok := padBody(w, *q.Body)
		if !ok {
			return
		}
		q.Body = &body
	}
	before, after, err := s.st.EditPadLine(r.Context(), member(r), id, q.Body, q.Scope)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingPad(r, after, before.Scope)
	writeJSON(w, 200, after)
}

func (s *server) padDelete(w http.ResponseWriter, r *http.Request) {
	id, ok := padID(w, r)
	if !ok {
		return
	}
	l, err := s.st.DeletePadLine(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingPad(r, l, "")
	w.WriteHeader(http.StatusNoContent)
}

// pingPad tells the line's audience its night changed: the band when the
// line is (or was, before a scope change) for the band, else the author.
func (s *server) pingPad(r *http.Request, l store.PadLine, was string) {
	m := member(r)
	ev := liveEvent{Type: "changed", Topic: "pad", Path: "/api/pad/night/" + l.Night, Member: m.ID, Client: clientID(r)}
	if l.Scope == store.PadBand || was == store.PadBand {
		ev.By = m.DisplayName
		s.hub.publishTo(m.Workspace.ID, ev, nil) // liveFor: lid and invaller streams only
		return
	}
	s.hub.publishMembers([]int64{m.ID}, ev)
}

// padToAgenda puts a line on the agenda of the band's next rehearsal as a
// topic (Doorsturen: Op de volgende repetitie). The line stays in the pad.
func (s *server) padToAgenda(w http.ResponseWriter, r *http.Request) {
	id, ok := padID(w, r)
	if !ok {
		return
	}
	var q struct {
		Today string `json:"today"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if !validDay(q.Today) {
		writeErr(w, 400, "bad day")
		return
	}
	ctx, m := r.Context(), member(r)
	l, err := s.st.PadLineOf(ctx, m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	n, _ := store.ParseNight(l.Night)
	ev, err := s.st.PadNextRehearsal(ctx, m, n.Day, q.Today)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, 404, map[string]any{"error": "no next rehearsal", "none": true})
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	for try := 0; ; try++ {
		a, err := s.st.Agenda(ctx, m.Workspace.ID, ev.ID)
		if err != nil {
			storeErr(w, err)
			return
		}
		var b agendaBody
		if err := json.Unmarshal(a.Body, &b); err != nil {
			serverErr(w, err)
			return
		}
		raw := make([]byte, 6)
		rand.Read(raw)
		b.Items = append(b.Items, agendaItem{ID: "k" + hex.EncodeToString(raw), Topic: l.Body})
		if msg := b.validate(); msg != "" {
			writeErr(w, 400, msg)
			return
		}
		body, _ := json.Marshal(b)
		_, err = s.st.SaveAgenda(ctx, m, ev.ID, a.Rev, body)
		if errors.Is(err, store.ErrStale) && try < 2 {
			continue
		}
		if err != nil {
			storeErr(w, err)
			return
		}
		break
	}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "agenda", Path: "/api/agenda/" + strconv.FormatInt(ev.ID, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)})
	writeJSON(w, 200, map[string]any{"event": ev.ID, "day": ev.Day, "kind": ev.Kind})
}
