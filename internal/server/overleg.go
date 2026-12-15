package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Overleg: rehearsal agendas (per planner rehearsal), song threads and polls.
// All band-only; none of it is song text. A note enters a song only through a
// normal song save by the client (a revision on a base), never from here.

func (s *server) overlegRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/agenda/{id}", s.auth(s.getAgenda))
	mux.Handle("PUT /api/agenda/{id}", s.auth(s.putAgenda))
	mux.Handle("POST /api/agenda/{id}/notes", s.auth(s.addNote))
	mux.Handle("GET /api/comments", s.auth(s.listComments))
	mux.Handle("GET /api/comments/counts", s.auth(s.talkCounts))
	mux.Handle("POST /api/comments", s.auth(s.addComment))
	mux.Handle("PUT /api/comments/{id}", s.auth(s.editComment))
	mux.Handle("DELETE /api/comments/{id}", s.auth(s.deleteComment))
	mux.Handle("POST /api/comments/{id}/promoted", s.auth(s.promoted))
	mux.Handle("GET /api/polls", s.auth(s.listPolls))
	mux.Handle("POST /api/polls", s.auth(s.createPoll))
	mux.Handle("POST /api/polls/{id}/vote", s.auth(s.vote))
	mux.Handle("POST /api/polls/{id}/close", s.auth(s.closePoll))
	mux.Handle("POST /api/polls/{id}/applied", s.auth(s.pollApplied))
	mux.Handle("DELETE /api/polls/{id}", s.auth(s.deletePoll))
}

// cleanText trims and drops control characters except newlines; ok=false when
// it is empty or longer than max runes.
func cleanText(s string, max int) (string, bool) {
	if utf8.RuneCountInString(s) > max {
		return "", false
	}
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if (r < 0x20 && r != '\n') || r == 0x7f {
			return -1
		}
		return r
	}, strings.ReplaceAll(s, "\r\n", "\n")))
	return s, s != ""
}

func storeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "not yours")
	case errors.Is(err, store.ErrBadChoice):
		writeErr(w, http.StatusBadRequest, "no such option")
	default:
		serverErr(w, err)
	}
}

// ---------- agenda ----------

// agendaItem: a song (optionally one section) or a free topic, with a time box.
type agendaItem struct {
	ID      string `json:"id"`
	Song    int64  `json:"song,omitempty"`
	Section string `json:"section,omitempty"`
	Topic   string `json:"topic,omitempty"`
	Minutes int    `json:"minutes,omitempty"`
	Done    bool   `json:"done,omitempty"`
	From    int64  `json:"from,omitempty"`  // carried over from this rehearsal
	Moved   int64  `json:"moved,omitempty"` // carried over to this rehearsal
}

type agendaBody struct {
	Current string       `json:"current,omitempty"` // "Nu bezig"
	Started int64        `json:"started,omitempty"` // when the current item started (unix ms)
	Items   []agendaItem `json:"items"`
}

var itemIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{1,24}$`)

func (b *agendaBody) validate() string {
	if len(b.Items) > 100 {
		return "too many items (max 100)"
	}
	seen := map[string]bool{}
	for i := range b.Items {
		it := &b.Items[i]
		if !itemIDRe.MatchString(it.ID) || seen[it.ID] {
			return "bad or duplicate item id"
		}
		seen[it.ID] = true
		it.Topic = cleanName(it.Topic, 200)
		it.Section = cleanName(it.Section, 80)
		if it.Song < 0 || it.From < 0 || it.Moved < 0 || (it.Song == 0 && it.Topic == "") {
			return "item must be a song or a topic"
		}
		if it.Minutes < 0 || it.Minutes > 240 {
			return "minutes out of range"
		}
	}
	if b.Current != "" && !seen[b.Current] {
		b.Current = ""
	}
	if b.Current == "" {
		b.Started = 0
	}
	return ""
}

func agendaOut(a store.Agenda) map[string]any {
	var b agendaBody
	json.Unmarshal(a.Body, &b)
	if b.Items == nil {
		b.Items = []agendaItem{}
	}
	return map[string]any{"event": a.Event, "rev": a.Rev, "current": b.Current, "started": b.Started, "items": b.Items,
		"updated_by": a.UpdatedBy, "updated_at": a.UpdatedAt, "next": a.Next, "notes": a.Notes}
}

func (s *server) getAgenda(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	a, err := s.st.Agenda(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, agendaOut(a))
}

// putAgenda needs the rev the client last saw (0 for a first save); a stale
// rev gets 409 + current, and the client re-applies its change on top.
func (s *server) putAgenda(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		agendaBody
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if msg := req.validate(); msg != "" || req.Rev < 0 {
		writeErr(w, http.StatusBadRequest, msg+" (or bad rev)")
		return
	}
	m := member(r)
	ev, err := s.st.Event(r.Context(), m.Workspace.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	if ev.Kind != "repetitie" {
		writeErr(w, http.StatusBadRequest, "only a rehearsal has an agenda")
		return
	}
	body, _ := json.Marshal(req.agendaBody)
	a, err := s.st.SaveAgenda(r.Context(), m, id, req.Rev, body)
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": agendaOut(a)})
	case err != nil:
		storeErr(w, err)
	default:
		writeJSON(w, http.StatusOK, agendaOut(a))
	}
}

// addNote adds a note to an agenda item. On a song item it also joins the song's thread.
func (s *server) addNote(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Item    string `json:"item"`
		Song    int64  `json:"song"`
		Section string `json:"section"`
		Text    string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	text, ok := cleanText(req.Text, 2000)
	if !ok || !itemIDRe.MatchString(req.Item) || req.Song < 0 {
		writeErr(w, http.StatusBadRequest, "bad item or text")
		return
	}
	c, err := s.st.AddComment(r.Context(), member(r), store.Comment{Event: id, Item: req.Item, Song: req.Song, Section: cleanName(req.Section, 80), Body: text})
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

// ---------- comments ----------

func querySong(w http.ResponseWriter, r *http.Request) (int64, bool) {
	v := r.URL.Query().Get("song")
	if v == "" {
		return 0, true
	}
	id, err := strconv.ParseInt(v, 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, http.StatusBadRequest, "bad song")
		return 0, false
	}
	return id, true
}

// listComments: a song's thread. With seen=1 it is marked read for me.
func (s *server) listComments(w http.ResponseWriter, r *http.Request) {
	song, ok := querySong(w, r)
	if !ok {
		return
	}
	if song == 0 {
		writeErr(w, http.StatusBadRequest, "song required")
		return
	}
	m := member(r)
	cs, err := s.st.SongComments(r.Context(), m.Workspace.ID, song)
	if err != nil {
		storeErr(w, err)
		return
	}
	if r.URL.Query().Get("seen") == "1" {
		if err := s.st.MarkRead(r.Context(), m, song); err != nil {
			serverErr(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, cs)
}

// talkCounts: per song, unread comments, all comments and open polls.
func (s *server) talkCounts(w http.ResponseWriter, r *http.Request) {
	t, err := s.st.TalkCounts(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	out := map[string]store.Talk{}
	for id, v := range t {
		out[strconv.FormatInt(id, 10)] = v
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) addComment(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Song    int64  `json:"song"`
		Section string `json:"section"`
		Text    string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	text, ok := cleanText(req.Text, 2000)
	if !ok || req.Song <= 0 {
		writeErr(w, http.StatusBadRequest, "song and text required")
		return
	}
	c, err := s.st.AddComment(r.Context(), member(r), store.Comment{Song: req.Song, Section: cleanName(req.Section, 80), Body: text})
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

func (s *server) editComment(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	text, ok := cleanText(req.Text, 2000)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	c, err := s.st.EditComment(r.Context(), member(r), id, text)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *server) deleteComment(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteComment(r.Context(), member(r), id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// promoted records which song revision took a note in as "> note". The client
// made that revision through the normal song save.
func (s *server) promoted(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	c, err := s.st.MarkPromoted(r.Context(), member(r), id, req.Rev)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusBadRequest, "not a revision of the note's song")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// ---------- polls ----------

func (s *server) listPolls(w http.ResponseWriter, r *http.Request) {
	song, ok := querySong(w, r)
	if !ok {
		return
	}
	ps, err := s.st.Polls(r.Context(), member(r).Workspace.ID, song, r.URL.Query().Get("open") == "1")
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ps)
}

func (s *server) createPoll(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Song     int64              `json:"song"`
		Question string             `json:"question"`
		Options  []store.PollOption `json:"options"`
		Quorum   string             `json:"quorum"`
		Deadline int64              `json:"deadline"` // unix seconds, 0: none
	}
	if !readJSON(w, r, &req) {
		return
	}
	q := cleanName(req.Question, 200)
	if q == "" || req.Song < 0 || req.Deadline < 0 || (req.Quorum != "meerderheid" && req.Quorum != "iedereen") {
		writeErr(w, http.StatusBadRequest, "question and quorum (meerderheid or iedereen) required")
		return
	}
	if len(req.Options) < 2 || len(req.Options) > 8 {
		writeErr(w, http.StatusBadRequest, "2 to 8 options")
		return
	}
	for i := range req.Options {
		o := &req.Options[i]
		o.Label = cleanName(o.Label, 80)
		if o.Label == "" {
			writeErr(w, http.StatusBadRequest, "empty option")
			return
		}
		if o.Status != "" && (req.Song == 0 || !slices.Contains(store.Statuses, o.Status)) {
			writeErr(w, http.StatusBadRequest, "a status option needs a song and a known status")
			return
		}
	}
	p, err := s.st.CreatePoll(r.Context(), member(r), store.Poll{Song: req.Song, Question: q, Options: req.Options, Quorum: req.Quorum, Deadline: req.Deadline})
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

// vote: one vote per member (a second vote changes it) while the poll is
// open. The vote that reaches the quorum closes the poll.
func (s *server) vote(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Choice *int `json:"choice"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Choice == nil {
		writeErr(w, http.StatusBadRequest, "choice required")
		return
	}
	p, err := s.st.Vote(r.Context(), member(r), id, *req.Choice)
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "current": p})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) closePoll(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	p, err := s.st.ClosePoll(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// pollApplied: the client changed the song status to the result; first one
// wins (200), a later one gets 409 (already applied).
func (s *server) pollApplied(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ws := member(r).Workspace.ID
	done, err := s.st.MarkApplied(r.Context(), ws, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	p, err := s.st.Poll(r.Context(), ws, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	code := http.StatusOK
	if !done {
		code = http.StatusConflict
	}
	writeJSON(w, code, p)
}

func (s *server) deletePoll(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeletePoll(r.Context(), member(r), id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
