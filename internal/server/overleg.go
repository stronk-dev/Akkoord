package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"slices"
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
	mux.Handle("GET /api/threads", s.auth(s.listThreads))
	mux.Handle("GET /api/threads/counts", s.auth(s.talkCounts))
	mux.Handle("POST /api/threads", s.auth(s.createThread))
	mux.Handle("GET /api/threads/{id}", s.auth(s.getThread))
	mux.Handle("PUT /api/threads/{id}", s.auth(s.renameThread))
	mux.Handle("DELETE /api/threads/{id}", s.auth(s.deleteThread))
	mux.Handle("POST /api/threads/{id}/messages", s.auth(s.addMessage))
	mux.Handle("POST /api/threads/{id}/vote", s.auth(s.vote))
	mux.Handle("POST /api/threads/{id}/apply", s.auth(s.applyProposal))
	mux.Handle("POST /api/threads/{id}/close", s.auth(s.closeProposal))
	mux.Handle("PUT /api/songs/{id}/archived", s.auth(s.putArchived))
	mux.Handle("PUT /api/comments/{id}", s.auth(s.editComment))
	mux.Handle("DELETE /api/comments/{id}", s.auth(s.deleteComment))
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
		writeErr(w, http.StatusBadRequest, "not a proposal")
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
	c, err := s.st.AddComment(r.Context(), member(r), store.Comment{Event: id, Item: req.Item, Song: req.Song, Section: cleanName(req.Section, 80), Body: text})
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

// ---------- threads ----------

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

// listThreads: all of the band's threads, newest activity first; song=ID: the
// threads anchored to that song.
func (s *server) listThreads(w http.ResponseWriter, r *http.Request) {
	song, ok := querySong(w, r)
	if !ok {
		return
	}
	ts, err := s.st.Threads(r.Context(), member(r), song)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ts)
}

// talkCounts: per song (threads, messages, unread, open proposals) and the
// number of threads with something unread.
func (s *server) talkCounts(w http.ResponseWriter, r *http.Request) {
	t, unread, err := s.st.TalkCounts(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	songs := map[string]store.Talk{}
	for id, v := range t {
		songs[strconv.FormatInt(id, 10)] = v
	}
	writeJSON(w, http.StatusOK, map[string]any{"songs": songs, "unread": unread})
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

// createThread starts a thread on a subject (kind topic), or a proposal to add
// a song (title + artist, optional link and existing song) or to drop one
// (song). text is an optional first message.
func (s *server) createThread(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind    string `json:"kind"`
		Title   string `json:"title"`
		Song    int64  `json:"song"`
		Section string `json:"section"`
		Setlist int64  `json:"setlist"`
		Event   int64  `json:"event"`
		Artist  string `json:"artist"`
		Link    string `json:"link"`
		Text    string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Kind == "" {
		req.Kind = store.KindTopic
	}
	t := store.Thread{Kind: req.Kind, Title: cleanName(req.Title, 120), Song: req.Song, Section: cleanName(req.Section, 80),
		Setlist: req.Setlist, Event: req.Event, Artist: cleanName(req.Artist, 120)}
	link, ok := cleanLink(req.Link)
	text, hasText := cleanText(req.Text, 2000)
	switch {
	case !ok:
		writeErr(w, http.StatusBadRequest, "link must be an http(s) URL")
		return
	case t.Title == "" || req.Song < 0 || req.Setlist < 0 || req.Event < 0:
		writeErr(w, http.StatusBadRequest, "title required")
		return
	case t.Section != "" && t.Song == 0:
		writeErr(w, http.StatusBadRequest, "a section needs a song")
		return
	case req.Text != "" && !hasText && strings.TrimSpace(req.Text) != "":
		writeErr(w, http.StatusBadRequest, "text too long")
		return
	}
	switch t.Kind {
	case store.KindTopic:
		if req.Artist != "" || link != "" {
			writeErr(w, http.StatusBadRequest, "artist and link belong to a proposal to add a song")
			return
		}
	case store.KindAdd:
		t.Link, t.Section, t.Setlist, t.Event = link, "", 0, 0
	case store.KindDrop:
		if t.Song == 0 {
			writeErr(w, http.StatusBadRequest, "which song?")
			return
		}
		t.Section, t.Setlist, t.Event, t.Artist = "", 0, 0, ""
	default:
		writeErr(w, http.StatusBadRequest, "kind must be topic, add or drop")
		return
	}
	th, err := s.st.CreateThread(r.Context(), member(r), t, text)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "song is archived already")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, th)
}

// getThread: a thread with its messages. With seen=1 it is marked read for me.
func (s *server) getThread(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if r.URL.Query().Get("seen") == "1" {
		if err := s.st.MarkThreadRead(r.Context(), m, id); err != nil {
			serverErr(w, err)
			return
		}
	}
	t, err := s.st.Thread(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	cs, err := s.st.ThreadComments(r.Context(), m.Workspace.ID, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"thread": t, "messages": cs})
}

func (s *server) renameThread(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Title string `json:"title"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	title := cleanName(req.Title, 120)
	if title == "" {
		writeErr(w, http.StatusBadRequest, "title required")
		return
	}
	t, err := s.st.RenameThread(r.Context(), member(r), id, title)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (s *server) deleteThread(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	err := s.st.DeleteThread(r.Context(), member(r), id)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "others wrote in it")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) addMessage(w http.ResponseWriter, r *http.Request) {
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
	c, err := s.st.AddComment(r.Context(), member(r), store.Comment{Thread: id, Body: text})
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

// vote: ja, nee or neutraal on an open proposal; a second vote changes it.
func (s *server) vote(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Choice string `json:"choice"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !slices.Contains(store.Choices, req.Choice) {
		writeErr(w, http.StatusBadRequest, "choice must be ja, nee or neutraal")
		return
	}
	t, err := s.st.Vote(r.Context(), member(r), id, req.Choice)
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "current": t})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

// applyProposal: a member carries out an accepted proposal (add: the song is
// in, status uitzoeken; drop: archived). First one wins; later ones get 409.
func (s *server) applyProposal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	t, err := s.st.ApplyProposal(r.Context(), m, id)
	switch {
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "current": t})
	case errors.Is(err, store.ErrNotAccepted):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "not accepted", "current": t})
	case err != nil:
		storeErr(w, err)
	default:
		// The song lists changed too.
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "songs", Path: "/api/songs/" + strconv.FormatInt(t.Song, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)})
		writeJSON(w, http.StatusOK, t)
	}
}

// closeProposal: close an open proposal without carrying it out.
func (s *server) closeProposal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	t, err := s.st.CloseProposal(r.Context(), member(r), id)
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "current": t})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

// putArchived takes a song out of the repertoire or brings it back. It stays
// readable by id (setlists, played log and links keep working).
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
	ws := member(r).Workspace.ID
	if err := s.st.SetArchived(r.Context(), ws, id, req.Archived); err != nil {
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

// ---------- messages ----------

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
