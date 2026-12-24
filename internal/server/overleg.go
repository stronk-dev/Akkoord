package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"

	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Overleg: rehearsal agendas (per planner rehearsal), threads on any subject
// (band-wide or on a song, section, setlist or rehearsal) and proposals to add
// or drop a song. All band-only; none of it is song text. A note enters a song only through a
// normal song save by the client (a revision on a base), never from here.

func (s *server) overlegRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/agenda/{id}", s.auth(s.getAgenda))
	mux.Handle("PUT /api/agenda/{id}", s.auth(s.putAgenda))
	mux.Handle("POST /api/agenda/{id}/notes", s.auth(s.addNote))
	mux.Handle("PUT /api/songs/{id}/archived", s.auth(s.putArchived))
	mux.Handle("POST /api/songs/{id}/proposal", s.auth(s.songProposal)) // songs.go: the song's Kiezen conversation
	// Threads and comments are conversations and messages now (talk.go);
	// the old paths stay as aliases.
	mux.Handle("GET /api/threads", s.auth(s.listThreads))
	mux.Handle("GET /api/threads/counts", s.auth(s.talkCounts))
	mux.Handle("POST /api/threads/part", s.auth(s.proposePart))
	mux.Handle("POST /api/threads/change", s.auth(s.proposeChange))
	mux.Handle("POST /api/threads/{id}/decision", s.auth(s.decisionAction))
	mux.Handle("POST /api/threads", s.auth(s.createConv))
	mux.Handle("GET /api/threads/{id}", s.auth(s.getThread))
	mux.Handle("PUT /api/threads/{id}", s.auth(s.renameConv))
	mux.Handle("DELETE /api/threads/{id}", s.auth(s.deleteConv))
	mux.Handle("POST /api/threads/{id}/messages", s.auth(s.postMessage))
	mux.Handle("POST /api/threads/{id}/vote", s.auth(s.vote))
	mux.Handle("DELETE /api/threads/{id}/vote/{member}", s.auth(s.undoLinkVote))
	mux.Handle("POST /api/threads/{id}/apply", s.auth(s.applyProposal))
	mux.Handle("POST /api/threads/{id}/close", s.auth(s.closeProposal))
	mux.Handle("PUT /api/comments/{id}", s.auth(s.editMessage))
	mux.Handle("DELETE /api/comments/{id}", s.auth(s.deleteMessage))
	mux.Handle("POST /api/comments/{id}/promoted", s.auth(s.promoted))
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
		writeErr(w, http.StatusBadRequest, "not possible here")
	case errors.Is(err, store.ErrBadParent):
		writeErr(w, http.StatusBadRequest, "reply to a message of this conversation")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "conflict")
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
		"updated_by": a.UpdatedBy, "updated_at": a.UpdatedAt, "next": a.Next, "pending": a.Pending, "returned": a.Returned, "notes": a.Notes,
		"carried": a.Carried, "prev": a.Prev, "bounced": a.Bounced}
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
	if ev.Kind != "repetitie" && ev.Kind != "studio" {
		writeErr(w, http.StatusBadRequest, "only a rehearsal or a studio day has an agenda")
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

// addNote adds a note to an agenda item: a message in the item's thread (on a
// song item that thread is anchored to the song, so it shows there too).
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
	m := member(r)
	c, err := s.st.AddComment(r.Context(), m, store.Comment{Event: id, Item: req.Item, Song: req.Song, Section: cleanName(req.Section, 80), Body: text})
	if err != nil {
		storeErr(w, err)
		return
	}
	if conv, err := s.st.Conv(r.Context(), m, c.Conv); err == nil {
		// A note is written in the composer every message uses (W37): an @mention
		// tells the member named, as in Overleg; only people who can read it.
		people, _ := s.st.People(r.Context(), m, conv)
		s.pingTold(r, s.st.NotifyMessage(r.Context(), m, conv, c, people))
		s.pingConv(r, conv)
	}
	writeJSON(w, http.StatusCreated, c)
}

// ---------- helpers ----------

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

// cleanLink accepts an empty link or an http(s) URL.
func cleanLink(s string) (string, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", true
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || len(s) > 500 || strings.ContainsAny(s, " \n\t") {
		return "", false
	}
	return s, true
}

// putArchived puts a song on Niet meer or brings it back to the status it
// had. It stays readable by id (setlists, played log and links keep working).
func (s *server) putArchived(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Archived bool `json:"archived"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	ws := m.Workspace.ID
	if err := s.st.SetArchived(r.Context(), m, id, req.Archived); err != nil {
		storeErr(w, err)
		return
	}
	d, err := s.st.Song(r.Context(), ws, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, songOut(d))
}
