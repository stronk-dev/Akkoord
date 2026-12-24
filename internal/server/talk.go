package server

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Conversations (DESIGN §10): one set of endpoints for every discussion —
// band channels, Overleg threads and proposals, a song's or recording's
// discussion, agenda notes and the channels of spaces shared between bands.
// Who may read what is decided in the store (convVisible); every handler here
// loads the conversation through it first.

func (s *server) talkRoutes(mux *http.ServeMux, limits *attempts) {
	mux.Handle("GET /api/convs", s.auth(s.listConvs))
	mux.Handle("GET /api/convs/counts", s.auth(s.talkCounts))
	mux.Handle("POST /api/convs", s.auth(s.createConv))
	mux.Handle("POST /api/recordings/{id}/conv", s.auth(s.recordingConv))
	mux.Handle("GET /api/convs/{id}", s.auth(s.getConv))
	mux.Handle("GET /api/convs/{id}/messages", s.auth(s.listMessages))
	mux.Handle("GET /api/convs/{id}/people", s.auth(s.convPeople))
	mux.Handle("PUT /api/convs/{id}", s.auth(s.renameConv))
	mux.Handle("PUT /api/convs/{id}/archived", s.auth(s.archiveConv))
	mux.Handle("DELETE /api/convs/{id}", s.auth(s.deleteConv))
	mux.Handle("POST /api/convs/{id}/seen", s.auth(s.seenConv))
	mux.Handle("POST /api/convs/seen", s.auth(s.seenAllConvs))
	mux.Handle("POST /api/convs/{id}/messages", s.auth(s.postMessage))
	mux.Handle("POST /api/convs/{id}/attachments", s.auth(s.mediaOn(s.createAttachment)))
	mux.Handle("POST /api/convs/{id}/vote", s.auth(s.vote))
	mux.Handle("POST /api/convs/{id}/apply", s.auth(s.applyProposal))
	mux.Handle("POST /api/convs/{id}/close", s.auth(s.closeProposal))
	mux.Handle("GET /api/messages/{id}", s.auth(s.getMessage))
	mux.Handle("PUT /api/messages/{id}", s.auth(s.editMessage))
	mux.Handle("DELETE /api/messages/{id}", s.auth(s.deleteMessage))
	mux.Handle("POST /api/messages/{id}/reactions", s.auth(s.react))
	mux.Handle("POST /api/messages/{id}/promoted", s.auth(s.promoted))
	mux.Handle("GET /api/reminders", s.auth(s.reminderSettings))
	mux.Handle("PUT /api/reminders", s.auth(s.reminderSettings))
	mux.Handle("POST /api/reminders", s.auth(s.remind))
	mux.Handle("GET /api/notices", s.auth(s.listNotices))
	mux.Handle("POST /api/notices/seen", s.auth(s.seenNotices))
	s.spaceRoutes(mux, limits)
	s.pleinRoutes(mux)
	s.pleinReportRoutes(mux)
	s.announceRoutes(mux)
	s.songRemarkRoutes(mux)
}

// ---------- live pings, to the conversation's audience only ----------

// pingConv tells everyone who can read c that it changed (topic "talk"):
// exactly the People of c (CanSeeConversation), whatever their band.
func (s *server) pingConv(r *http.Request, c store.Conv) {
	if c.Scope == store.ScopePlein {
		s.pingPlein(r, c)
		return
	}
	if c.Scope == store.ScopeKanaal {
		s.postChanged(r, c.Band(), c.ID) // posts.go
		return
	}
	m := member(r)
	if c.Scope == store.ScopeDirect {
		// A 1-on-1: both people, in every band they have open.
		ev := liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(c.ID, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)}
		for _, a := range c.DirectAccounts() {
			s.hub.publishAccount(a, ev)
		}
		return
	}
	ev := liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(c.ID, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)}
	ps, err := s.st.People(r.Context(), m, c)
	if err != nil {
		return
	}
	ids := make([]int64, len(ps))
	for i, p := range ps {
		ids[i] = p.ID
	}
	s.hub.publishMembers(ids, ev)
}

// pingNotices tells members their notice list changed.
func (s *server) pingNotices(r *http.Request, ids []int64) {
	if len(ids) > 0 {
		s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "notices", Client: clientID(r)})
	}
}

// pingTold tells who got a notice (members, and people for the notices of
// their own conversations) that their notice list changed.
func (s *server) pingTold(r *http.Request, t store.Told) {
	s.pingNotices(r, t.Members)
	for _, a := range t.Accounts {
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices", Client: clientID(r)})
	}
}

// ---------- rate limit on posting ----------

// postLimit: a burst of 12 messages, then one every 3 seconds, per member.
type postLimit struct {
	mu sync.Mutex
	b  map[int64]*bucket
}

type bucket struct {
	tokens float64
	at     time.Time
}

const postBurst, postEvery = 12.0, 3 * time.Second

func (l *postLimit) allow(member int64) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.b == nil || len(l.b) > 10000 {
		l.b = map[int64]*bucket{}
	}
	now := time.Now()
	b := l.b[member]
	if b == nil {
		b = &bucket{tokens: postBurst, at: now}
		l.b[member] = b
	}
	b.tokens = math.Min(postBurst, b.tokens+now.Sub(b.at).Seconds()/postEvery.Seconds())
	b.at = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// ---------- conversations ----------

func queryID(r *http.Request, k string) (int64, bool) {
	v := r.URL.Query().Get(k)
	if v == "" {
		return 0, true
	}
	id, err := strconv.ParseInt(v, 10, 64)
	return id, err == nil && id > 0
}

// listConvs: the band's own conversations (channels, threads, proposals,
// private ones, recording discussions), or with space=ID that space's; filters
// song, setlist, event, recording, kind.
func (s *server) listConvs(w http.ResponseWriter, r *http.Request) {
	var f store.ConvFilter
	for _, p := range []struct {
		k string
		v *int64
	}{{"song", &f.Song}, {"setlist", &f.Setlist}, {"event", &f.Event}, {"recording", &f.Recording}, {"space", &f.Space}} {
		id, ok := queryID(r, p.k)
		if !ok {
			writeErr(w, http.StatusBadRequest, "bad "+p.k)
			return
		}
		*p.v = id
	}
	f.Kind = r.URL.Query().Get("kind")
	if f.Space > 0 {
		if ok, err := s.st.InSpace(r.Context(), member(r).Workspace.ID, f.Space); err != nil || !ok {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
	}
	cs, err := s.st.Convs(r.Context(), member(r), f)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

// listThreads: the band's subject threads and proposals; song=ID: that song's.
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

// talkCounts: the unread dots — per song, channel, space, recording,
// setlist, band-wide, and the unread notices.
func (s *server) talkCounts(w http.ResponseWriter, r *http.Request) {
	s.sceneDigest(r) // the weekly "Deze week in de scene" (social.go)
	s.releaseHeld(r)
	c, err := s.st.TalkCounts(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// createConv starts a conversation: a channel (kind channel; space=ID for a
// space channel; people=[ids] for a private one), a subject thread (kind
// topic, optional anchor), or a proposal to add a song (title + artist,
// optional link and existing song) or to drop one (song). text: an optional
// first message.
func (s *server) createConv(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind     string  `json:"kind"`
		Title    string  `json:"title"`
		Song     int64   `json:"song"`
		Version  int64   `json:"version"` // a version of song (migration 0049); 0: the song as a whole
		Section  string  `json:"section"`
		Setlist  int64   `json:"setlist"`
		Event    int64   `json:"event"`
		Space    int64   `json:"space"`
		People   []int64 `json:"people"`
		Audience string  `json:"audience"` // "" (band), internal or aanhang (channels)
		Artist   string  `json:"artist"`
		Link     string  `json:"link"`
		Text     string  `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Kind == "" {
		req.Kind = store.KindTopic
	}
	t := store.Conv{Kind: req.Kind, Title: cleanName(req.Title, 120), Song: req.Song, Version: req.Version, Section: cleanName(req.Section, 80),
		Setlist: req.Setlist, Event: req.Event, Space: req.Space, Artist: cleanName(req.Artist, 120)}
	switch req.Audience {
	case "", store.ScopeBand:
	case store.ScopeInternal, store.ScopeAanhang:
		t.Scope = req.Audience
	default:
		writeErr(w, http.StatusBadRequest, "audience must be band, internal or aanhang")
		return
	}
	link, ok := cleanLink(req.Link)
	text, hasText := cleanText(req.Text, 4000)
	switch {
	case !ok:
		writeErr(w, http.StatusBadRequest, "link must be an http(s) URL")
		return
	case t.Title == "" || req.Song < 0 || req.Setlist < 0 || req.Event < 0 || req.Space < 0 || len(req.People) > 30:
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
	case store.KindTopic, store.KindChannel:
		if req.Artist != "" || link != "" {
			writeErr(w, http.StatusBadRequest, "artist and link belong to a proposal to add a song")
			return
		}
		if t.Kind == store.KindChannel {
			t.Song, t.Section, t.Setlist, t.Event = 0, "", 0, 0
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
		writeErr(w, http.StatusBadRequest, "kind must be channel, topic, add or drop")
		return
	}
	if !tierMay(member(r).Tier, ruleBeheer) && (t.Scope == store.ScopeInternal || t.Kind == store.KindAdd || t.Kind == store.KindDrop) {
		// "Alleen leden" talk and repertoire proposals are for lids (an invaller would not see them).
		writeErr(w, http.StatusForbidden, "only for lids")
		return
	}
	if (t.Kind == store.KindAdd || t.Kind == store.KindDrop) && (req.Space != 0 || len(req.People) > 0) {
		writeErr(w, http.StatusBadRequest, "proposals are for the whole band")
		return
	}
	m := member(r)
	people := slices.DeleteFunc(slices.Clone(req.People), func(id int64) bool { return id == m.ID })
	// In a space other bands read along: the trust rules apply (trust.go).
	if req.Space != 0 && !s.st.BeheerSpace(r.Context(), req.Space) && !s.allowSocialText(w, r, t.Title+"\n"+text) {
		return
	}
	if !s.allowPost(w, m) {
		return
	}
	th, err := s.st.CreateConv(r.Context(), m, t, text, people)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "song is archived already")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingConv(r, th)
	writeJSON(w, http.StatusCreated, th)
}

func (s *server) allowPost(w http.ResponseWriter, m store.Member) bool {
	key := m.ID
	if key == 0 { // someone in no band (their Gesprek): by account
		key = -m.Account
	}
	if s.posts.allow(key) {
		return true
	}
	w.Header().Set("Retry-After", "5")
	writeErr(w, http.StatusTooManyRequests, "slow down")
	return false
}

// recordingConv finds or starts the discussion of a recording the member may see.
func (s *server) recordingConv(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, err := s.st.RecordingConv(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// getConv: a conversation with its newest page of messages (cards resolved).
// seen=1 marks it read for me (and its notices).
func (s *server) getConv(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	readAt := s.st.ReadAt(r.Context(), m, id) // before marking: the client draws the "Nieuw" line from it
	if r.URL.Query().Get("seen") == "1" {
		if err := s.st.MarkRead(r.Context(), m, id); err != nil {
			storeErr(w, err)
			return
		}
		s.st.SeenConvNotices(r.Context(), m, id)
	}
	c, err := s.st.Conv(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	p, err := s.st.ConvMessages(r.Context(), m, id, 0, 50, false)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.cards(r, c, p.Messages)
	s.withAnnounce(r, m, &c)
	writeJSON(w, http.StatusOK, map[string]any{"conv": c, "messages": p.Messages, "more": p.More, "read_at": readAt})
}

// getThread (old path): the thread with all its messages.
func (s *server) getThread(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if r.URL.Query().Get("seen") == "1" {
		if err := s.st.MarkRead(r.Context(), m, id); err != nil {
			storeErr(w, err)
			return
		}
	}
	t, err := s.st.Conv(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	cs, err := s.st.ThreadComments(r.Context(), m, id)
	if err != nil {
		serverErr(w, err)
		return
	}
	s.cards(r, t, cs)
	writeJSON(w, http.StatusOK, map[string]any{"thread": t, "messages": cs})
}

// listMessages pages back (before=<message id>, limit) or, with
// changed=<unix ms>, returns what changed since (live sync). timed=1: only
// messages with a position (a recording's comment lane).
func (s *server) listMessages(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	q := r.URL.Query()
	c, err := s.st.Conv(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	if v := q.Get("changed"); v != "" {
		since, err := strconv.ParseInt(v, 10, 64)
		if err != nil || since < 0 {
			writeErr(w, http.StatusBadRequest, "bad changed")
			return
		}
		ms, err := s.st.ChangedMessages(r.Context(), m, id, since)
		if err != nil {
			storeErr(w, err)
			return
		}
		s.cards(r, c, ms)
		writeJSON(w, http.StatusOK, map[string]any{"messages": ms})
		return
	}
	before, ok1 := queryID(r, "before")
	limit, err := strconv.Atoi(q.Get("limit"))
	if q.Get("limit") == "" {
		limit, err = 50, nil
	}
	if !ok1 || err != nil || limit < 1 || limit > 200 {
		writeErr(w, http.StatusBadRequest, "bad before or limit")
		return
	}
	var p store.Page
	if q.Get("all") == "1" {
		p.Messages, err = s.st.AllMessages(r.Context(), m, id)
	} else {
		p, err = s.st.ConvMessages(r.Context(), m, id, before, limit, q.Get("timed") == "1")
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.cards(r, c, p.Messages)
	writeJSON(w, http.StatusOK, p)
}

// convPeople: who can read the conversation (for @mentions).
func (s *server) convPeople(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	c, err := s.st.Conv(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	ps, err := s.st.People(r.Context(), m, c)
	if err != nil {
		serverErr(w, err)
		return
	}
	if m.Tier == store.TierAanhang && c.Scope != store.ScopeDirect && c.Scope != store.ScopePlein {
		// Aanhang see only who plays in their band (G26 Q2): not the other aanhang reading along.
		shown := s.shownToAanhang(r)
		kept := ps[:0]
		for _, p := range ps {
			if shown[p.ID] {
				kept = append(kept, p)
			}
		}
		ps = kept
	}
	writeJSON(w, http.StatusOK, ps)
}

func (s *server) renameConv(w http.ResponseWriter, r *http.Request) {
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
	t, err := s.st.RenameConv(r.Context(), member(r), id, title)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingConv(r, t)
	writeJSON(w, http.StatusOK, t)
}

func (s *server) archiveConv(w http.ResponseWriter, r *http.Request) {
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
	c, err := s.st.ArchiveConv(r.Context(), member(r), id, req.Archived)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingConv(r, c)
	writeJSON(w, http.StatusOK, c)
}

func (s *server) deleteConv(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	c, err := s.st.Conv(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	err = s.st.DeleteConv(r.Context(), m, id)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "others wrote in it")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.sweepAttachments(r.Context()) // its attachments, sent or not
	s.pingConv(r, c)
	w.WriteHeader(http.StatusNoContent)
}

// seenAllConvs: Overleg's "Alles gelezen": every conversation I can read
// (the band's and its spaces'), and their notices.
func (s *server) seenAllConvs(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	ids, err := s.st.UnreadConvs(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, id := range ids {
		if err := s.st.MarkRead(r.Context(), m, id); err != nil {
			storeErr(w, err)
			return
		}
		s.st.SeenConvNotices(r.Context(), m, id)
	}
	// The person's 1-on-1s too (gesprekken.go).
	ds, err := s.st.Directs(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	for _, c := range ds {
		if c.Unread == 0 {
			continue
		}
		s.st.MarkRead(r.Context(), m, c.ID)
		s.st.SeenConvNotices(r.Context(), m, c.ID)
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) seenConv(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if err := s.st.MarkRead(r.Context(), m, id); err != nil {
		storeErr(w, err)
		return
	}
	s.st.SeenConvNotices(r.Context(), m, id)
	w.WriteHeader(http.StatusNoContent)
}

// cardIn is a card as the composer sends it: one of the band's own items.
type cardIn struct {
	Kind    string `json:"kind"`
	ID      int64  `json:"id"`
	Chapter string `json:"chapter,omitempty"`
	Promo   bool   `json:"promo,omitempty"` // a plein: a take posted as promo (a gig always is)
}

// postMessage: {text, parent?, at?, end?, card?, attachments?}. A position
// needs a recording anchor (seconds, within its duration); a card is checked
// against the poster's band and, in a space, turned into a space item first;
// attachments are the poster's own uploads for this conversation
// (attachments.go).
func (s *server) postMessage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Text   string   `json:"text"`
		Parent int64    `json:"parent"`
		At     *float64 `json:"at"`
		End    *float64 `json:"end"`
		Card   *cardIn  `json:"card"`
		AsBand bool     `json:"as_band"` // a plein: post as the band (lid only)
		// A Mededeling for the band (announce.go): a band channel only.
		Announce bool `json:"announce"`
		// Photos, videos, a voice message or files (attachments.go).
		Attachments []int64 `json:"attachments"`
		// The part a take's remark is for (G25 B8 role lanes); '' = Hele band.
		Role string `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	text, ok := cleanText(req.Text, 4000)
	if (!ok && req.Card == nil && len(req.Attachments) == 0) || (req.Text != "" && !ok && strings.TrimSpace(req.Text) != "") || req.Parent < 0 {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	m := member(r)
	c, err := s.st.Conv(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	msg := store.Message{Conv: id, Body: text, Parent: req.Parent, Announce: req.Announce}
	if role := strings.TrimSpace(req.Role); role != "" {
		// Only a take's own remark is for a part; a reply follows its remark.
		if c.Recording == 0 || req.Parent != 0 || utf8.RuneCountInString(role) > 40 || strings.ContainsAny(role, "\r\n") {
			writeErr(w, http.StatusBadRequest, "a part is for a take's remark")
			return
		}
		msg.Role = role
	}
	var attach []int64
	if len(req.Attachments) > 0 {
		if attach, ok = s.takeAttachments(w, r, c, req.Attachments); !ok {
			return
		}
	}
	if req.Announce && !store.CanAnnounce(c, m) {
		writeErr(w, http.StatusForbidden, "an announcement is for a band channel")
		return
	}
	if c.Scope == store.ScopePlein {
		if req.At != nil || req.End != nil {
			writeErr(w, http.StatusBadRequest, "a position needs a recording")
			return
		}
		s.postPlein(w, r, c, msg, req.Card, req.AsBand)
		return
	}
	if c.Scope == store.ScopeKanaal {
		// A reply on a band's channel: text only (posts.go).
		if req.Card != nil || req.At != nil || req.End != nil || req.AsBand {
			writeErr(w, http.StatusBadRequest, "a reply takes text only")
			return
		}
		s.postReply(w, r, c, text)
		return
	}
	if req.AsBand {
		writeErr(w, http.StatusBadRequest, "as_band is for pleinen")
		return
	}
	if c.Scope == store.ScopeDirect {
		// A 1-on-1 across bands: text only (cards carry band material, and
		// lyrics never leave the band; a share link is text), and the trust
		// layer as for reaching that person: a block, a freeze.
		if req.Card != nil || req.At != nil || req.End != nil {
			writeErr(w, http.StatusBadRequest, "a 1-on-1 takes text only")
			return
		}
		if c.Gone {
			writeErr(w, http.StatusConflict, "archived")
			return
		}
		if !s.allowReach(w, r, c.DirectOther(m.Account), "post") || hasLink(text) && !s.allowReach(w, r, 0, "link") {
			return
		}
	}
	if req.At != nil || req.End != nil {
		if c.Recording == 0 || req.At == nil {
			writeErr(w, http.StatusBadRequest, "a position needs a recording")
			return
		}
		rec, err := s.st.Recording(r.Context(), m.Workspace.ID, c.Recording)
		if err != nil {
			storeErr(w, err)
			return
		}
		limit := float64(maxRecDuration)
		if rec.Duration > 0 {
			limit = rec.Duration + durationSlack
		}
		at := *req.At
		if math.IsNaN(at) || at < 0 || at > limit || (req.End != nil && (math.IsNaN(*req.End) || *req.End < at || *req.End > limit)) {
			writeErr(w, http.StatusBadRequest, "time out of range")
			return
		}
		at = roundMS(at)
		msg.At = &at
		if req.End != nil {
			e := roundMS(*req.End)
			msg.End = &e
		}
	}
	if req.Card != nil {
		raw, code, err := s.cardRef(r, c, *req.Card)
		if err != nil {
			writeErr(w, code, err.Error())
			return
		}
		msg.Card = raw
	}
	// In a space other bands read along: the trust rules apply (trust.go).
	if c.Scope == store.ScopeSpace && !s.st.BeheerSpace(r.Context(), c.Space) && !s.allowSocialText(w, r, text) {
		return
	}
	if !s.allowPost(w, m) {
		return
	}
	out, err := s.st.AddMessage(r.Context(), m, msg)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "archived")
		return
	}
	if errors.Is(err, store.ErrAnnounceBrake) {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "one announcement per day", "next": s.st.NextAnnounce(r.Context(), m)})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if err := s.st.AttachToMessage(r.Context(), m.ID, id, out.ID, attach); err != nil {
		s.st.DeleteMessage(r.Context(), m, out.ID) // nothing half-sent
		writeJSON(w, http.StatusConflict, map[string]any{"error": "attachment gone", "code": "gone"})
		return
	}
	people, _ := s.st.People(r.Context(), m, c)
	s.pingTold(r, s.st.NotifyMessage(r.Context(), m, c, out, people))
	s.pingConv(r, c)
	ms := []store.Message{out}
	s.cards(r, c, ms)
	writeJSON(w, http.StatusCreated, ms[0])
}

func (s *server) getMessage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	msg, err := s.st.Message(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	if c, err := s.st.Conv(r.Context(), m, msg.Conv); err == nil {
		ms := []store.Message{msg}
		s.cards(r, c, ms)
		msg = ms[0]
	}
	writeJSON(w, http.StatusOK, msg)
}

// msgConv loads the conversation of message id for the live ping.
func (s *server) msgConv(r *http.Request, convID int64) {
	if c, err := s.st.Conv(r.Context(), member(r), convID); err == nil {
		s.pingConv(r, c)
	}
}

func (s *server) editMessage(w http.ResponseWriter, r *http.Request) {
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
	text, ok := cleanText(req.Text, 4000)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	if old, err := s.st.Message(r.Context(), member(r), id); err == nil {
		if cv, err := s.st.Conv(r.Context(), member(r), old.Conv); err == nil && cv.Scope == store.ScopeKanaal && !s.channelEdit(w, r, old, text) {
			return
		} else if err == nil && (cv.Scope == store.ScopeSpace && !s.st.BeheerSpace(r.Context(), cv.Space) && !s.allowSocialText(w, r, text) || cv.Scope == store.ScopePlein && !s.pleinText(w, r, text) ||
			cv.Scope == store.ScopeDirect && (!s.allowReach(w, r, cv.DirectOther(member(r).Account), "post") || hasLink(text) && !s.allowReach(w, r, 0, "link"))) {
			return
		}
	}
	c, err := s.st.EditMessage(r.Context(), member(r), id, text)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.msgConv(r, c.Conv)
	writeJSON(w, http.StatusOK, c)
}

func (s *server) deleteMessage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if old, err := s.st.Message(r.Context(), member(r), id); err == nil && old.Parent == 0 && s.st.PostWorkspace(r.Context(), old.Conv) != 0 {
		writeErr(w, http.StatusBadRequest, "a post is removed with DELETE /api/band/posts/{id}")
		return
	}
	c, err := s.st.DeleteMessage(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.dropAttachments(r.Context(), id)
	s.msgConv(r, c.Conv)
	w.WriteHeader(http.StatusNoContent)
}

// react: {key, on}; key is one emoji.
func (s *server) react(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Key string `json:"key"`
		On  bool   `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !store.ValidReaction(req.Key) {
		writeErr(w, http.StatusBadRequest, "unknown reaction")
		return
	}
	if old, err := s.st.Message(r.Context(), member(r), id); err == nil && s.st.PostWorkspace(r.Context(), old.Conv) != 0 {
		writeErr(w, http.StatusBadRequest, "no reactions on a channel") // no likes (SOCIAL §2.3)
		return
	}
	c, err := s.st.React(r.Context(), member(r), id, req.Key, req.On)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.msgConv(r, c.Conv)
	writeJSON(w, http.StatusOK, c)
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
	s.msgConv(r, c.Conv)
	writeJSON(w, http.StatusOK, c)
}

// ---------- proposals ----------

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
	if t.Decision != nil && t.Decision.State == "applied" {
		s.decisionChanged(member(r).Workspace.ID, t.Decision)
	}
	s.pingConv(r, t)
	writeJSON(w, http.StatusOK, t)
}

// undoLinkVote: take back a vote given via de groepslink (S89, Q3): the
// member or any other voter of the band, one tap, until the proposal closes.
func (s *server) undoLinkVote(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	target, err := strconv.ParseInt(r.PathValue("member"), 10, 64)
	if err != nil || target <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	t, err := s.st.UndoLinkVote(r.Context(), member(r), id, target)
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "current": t})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingConv(r, t)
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
		s.pingConv(r, t)
		writeJSON(w, http.StatusOK, t)
	}
}

// closeProposal: close an open proposal without carrying it out.
func (s *server) closeProposal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	// retire=1: the band decided against a proposed song; it goes to Niet meer.
	t, err := s.st.CloseProposal(r.Context(), member(r), id, r.URL.Query().Get("retire") == "1")
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "closed", "current": t})
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingConv(r, t)
	writeJSON(w, http.StatusOK, t)
}

// ---------- notices ----------

func (s *server) listNotices(w http.ResponseWriter, r *http.Request) {
	s.releaseHeld(r)                                               // plein notices held in quiet hours
	ns, err := s.st.AccountNotices(r.Context(), member(r).Account) // one bell for all the person's bands
	if err != nil {
		serverErr(w, err)
		return
	}
	out := s.noticeLanguage(r.Context(), member(r).Account).withAlerts(ns)
	if len(out) > 0 {
		now := s.now()
		if until := store.QuietUntil(s.st.PleinPrefsOf(r.Context(), member(r).Account), now); !until.IsZero() {
			// An open tab defers its notifications, never the bell itself.
			out[0].QuietMS = until.Sub(now).Milliseconds()
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// seenNotices: {ids: [...]} or {} for all.
func (s *server) seenNotices(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []int64 `json:"ids"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &req) {
		return
	}
	if len(req.IDs) > 200 {
		writeErr(w, http.StatusBadRequest, "too many")
		return
	}
	if err := s.st.SeenAccountNotices(r.Context(), member(r).Account, req.IDs); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// jsonRaw marshals v (cards are small maps).
func jsonRaw(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}
