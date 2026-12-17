package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The live channel: one Server-Sent Events stream per open page (GET /api/live),
// small POSTs upstream (POST /api/live). Everything is per band and in memory;
// nothing here is stored. Used for "something changed" pings after saves,
// presence, and relayed ephemeral events (the ink pointer, stage follow).
//
// Behind Cloudflare: text/event-stream is passed through unbuffered as long as
// bytes keep flowing, hence the heartbeat well under its 100 s idle limit.

const (
	liveHeartbeat = 25 * time.Second
	liveMaxAge    = 15 * time.Minute // streams end now and then; EventSource reconnects
	liveMaxConns  = 400
	liveMaxBody   = 16 << 10
)

type liveEvent struct {
	Type   string          `json:"type"`             // changed | presence | relay | job | stage
	Topic  string          `json:"topic,omitempty"`  // songs | setlists | sheets | planner | played | ...
	Path   string          `json:"path,omitempty"`   // the API path that changed
	By     string          `json:"by,omitempty"`     // display name
	Member int64           `json:"member,omitempty"` // member id
	Client string          `json:"client,omitempty"` // the sending page, so it can skip its own echo
	Data   json.RawMessage `json:"data,omitempty"`   // relay payload, opaque to the server
	Here   []livePresence  `json:"here,omitempty"`   // presence list
}

type livePresence struct {
	Client string `json:"client"`
	Member int64  `json:"member"`
	Name   string `json:"name"`
	Where  string `json:"where,omitempty"` // the page's app path, e.g. "/liedjes/12"; the viewer's client names it
	Doing  string `json:"doing,omitempty"` // edit | play | record | listen (liveDoing)
}

// liveDoing: the activities a page may announce beside where it is. The
// client words them ("bewerkt", "speelt mee", "neemt op", "luistert").
var liveDoing = map[string]bool{"edit": true, "play": true, "record": true, "listen": true}

// cleanWhere keeps an app path ("/…", at most 120 bytes) and drops anything
// else. Only the path travels: titles are resolved by each viewer from what
// they may open themselves, so the server never names anything.
func cleanWhere(v string) string {
	if !strings.HasPrefix(v, "/") || len(v) > 120 || strings.ContainsAny(v, "\x00\n\r") {
		return ""
	}
	return v
}

// cleanDoing keeps a known activity, or "".
func cleanDoing(v string) string {
	if liveDoing[v] {
		return v
	}
	return ""
}

type liveConn struct {
	ws      int64
	tier    string         // the member's tier: what the stream may hear (liveFor, tiers.go)
	acct    int64          // the person (docs/BANDS.md)
	mine    map[int64]bool // all the person's members, for their notices in any band
	sess    string         // the session's token hash: this device has Akkoord open (push.go)
	bg      bool           // a page in the background kept open for its notifications: not in presence
	pres    livePresence
	hide    bool // the person switched off "Laat mijn band zien waar ik ben": where and doing stay empty
	ch      chan []byte
	revoked chan struct{}
}

// liveFanout is the global/cell delivery boundary. The local hub delivers
// to this process's SSE streams. A future relay must keep audience checks
// at the source, including private recording filters, and propagate every
// revocation. Presence, open session checks and socket lifetime stay local.
type liveFanout interface {
	publish(ws int64, ev liveEvent)
	publishTo(ws int64, ev liveEvent, allow func(member int64) bool)
	publishAll(ev liveEvent)
	publishMembers(ids []int64, ev liveEvent)
	publishAccount(acct int64, ev liveEvent)
	disconnect(id int64)
	disconnectAccount(acct int64)
	setShowWhere(acct int64, show bool)
	retier(id int64, tier string)
}

type hub struct {
	mu      sync.Mutex
	conns   map[*liveConn]struct{}
	closing chan struct{}
	once    sync.Once
}

func newHub() *hub { return &hub{conns: map[*liveConn]struct{}{}, closing: make(chan struct{})} }

func (h *hub) close() { h.once.Do(func() { close(h.closing) }) }

// publish sends ev to every stream of workspace ws. Slow streams drop events
// rather than block (the client re-syncs by polling anyway).
func (h *hub) publish(ws int64, ev liveEvent) { h.publishTo(ws, ev, nil) }

// publishTo sends ev to the streams of workspace ws whose member allow
// accepts (nil: all of them). Private recordings use it so nobody outside
// the round learns that one exists.
func (h *hub) publishTo(ws int64, ev liveEvent, allow func(member int64) bool) {
	b, _ := json.Marshal(ev)
	msg := []byte("data: " + string(b) + "\n\n")
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.ws != ws || allow != nil && !allow(c.pres.Member) || !liveFor(c.tier, ev) {
			continue
		}
		select {
		case c.ch <- msg:
		default:
		}
	}
}

// publishAll sends ev to every open stream, whatever the band (server-wide
// news: the broadcast bar, docs/UX.md §4k).
func (h *hub) publishAll(ev liveEvent) {
	b, _ := json.Marshal(ev)
	msg := []byte("data: " + string(b) + "\n\n")
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if !liveFor(c.tier, ev) {
			continue
		}
		select {
		case c.ch <- msg:
		default:
		}
	}
}

// publishMembers sends ev to the streams of the given members only, whatever
// their band (a private conversation, a recording's audience, a space).
// Notices reach the person's pages in any of their bands (the bell is shared).
func (h *hub) publishMembers(ids []int64, ev liveEvent) {
	want := make(map[int64]bool, len(ids))
	for _, id := range ids {
		want[id] = true
	}
	b, _ := json.Marshal(ev)
	msg := []byte("data: " + string(b) + "\n\n")
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if !want[c.pres.Member] && !(ev.Topic == "notices" && anyOf(c.mine, want)) {
			continue
		}
		select {
		case c.ch <- msg:
		default:
		}
	}
}

// sessionOpen: a page of the device with this session (token hash) is open,
// so it shows notifications itself and needs no push.
func (h *hub) sessionOpen(sess string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.sess == sess {
			return true
		}
	}
	return false
}

func anyOf(a, b map[int64]bool) bool {
	for k := range a {
		if b[k] {
			return true
		}
	}
	return false
}

// publishAccount sends ev to every page of one person, in any band (their
// settings, their list of bands).
func (h *hub) publishAccount(acct int64, ev liveEvent) {
	b, _ := json.Marshal(ev)
	msg := []byte("data: " + string(b) + "\n\n")
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.acct != acct || acct == 0 {
			continue
		}
		select {
		case c.ch <- msg:
		default:
		}
	}
}

// disconnectAccount: every page of the person reconnects and authenticates
// again (sign out, recovery, linking).
func (h *hub) disconnectAccount(acct int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.acct == acct && c.revoked != nil {
			close(c.revoked)
			delete(h.conns, c)
		}
	}
}

// All tabs for this member reconnect and authenticate again. A revoked
// session cannot continue reading events on an already-open connection.
func (h *hub) disconnect(id int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.pres.Member == id && c.revoked != nil {
			close(c.revoked)
			delete(h.conns, c)
		}
	}
}

func (h *hub) retier(id int64, tier string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.conns {
		if c.pres.Member == id {
			c.tier = tier
		}
	}
}

// presence sends band ws who has a page open. Full members (lid, invaller)
// get where each page is and what it is doing; aanhang only who is there,
// as before presence detail (liveFor keeps wacht out altogether).
func (h *hub) presence(ws int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	here, bare := []livePresence{}, []livePresence{}
	for c := range h.conns {
		if c.ws == ws && !c.bg {
			p := c.pres
			if c.hide {
				p.Where, p.Doing = "", ""
			}
			here = append(here, p)
			bare = append(bare, livePresence{Client: p.Client, Member: p.Member, Name: p.Name})
		}
	}
	full, _ := json.Marshal(liveEvent{Type: "presence", Here: here})
	thin, _ := json.Marshal(liveEvent{Type: "presence", Here: bare})
	ev := liveEvent{Type: "presence"}
	for c := range h.conns {
		if c.ws != ws || !liveFor(c.tier, ev) {
			continue
		}
		b := thin
		if store.Full(c.tier) {
			b = full
		}
		select {
		case c.ch <- []byte("data: " + string(b) + "\n\n"):
		default:
		}
	}
}

// setShowWhere applies the person's presence-detail switch to their open
// pages at once and tells the bands concerned.
func (h *hub) setShowWhere(acct int64, show bool) {
	h.mu.Lock()
	wss := map[int64]bool{}
	for c := range h.conns {
		if c.acct == acct && acct != 0 {
			c.hide = !show
			if !show {
				c.pres.Where, c.pres.Doing = "", ""
			}
			wss[c.ws] = true
		}
	}
	h.mu.Unlock()
	for ws := range wss {
		h.presence(ws)
	}
}

// topicOf names what a successful mutating API call changed, or "".
func topicOf(path string) string {
	rest, ok := strings.CutPrefix(path, "/api/")
	if !ok {
		return ""
	}
	t, _, _ := strings.Cut(rest, "/")
	if rest == "recordings/judge/progress" {
		return "" // private cursor, notices refreshed separately
	}
	if strings.HasSuffix(rest, "/chunk") {
		return "" // upload progress is nobody else's business
	}
	if rest == "me/settings" {
		return "settings" // the member's other devices pick up the change (clients filter by member)
	}
	switch t {
	case "band", "songs", "songroles", "setlists", "sheets", "planner", "members", "ink", "played", "recordings", "agenda", "stageplot":
		return t
	case "approvals":
		return "members" // a tier changed: member lists show it
	}
	// Conversations, messages, spaces and notices are announced by their
	// handlers, to their audience only (talk.go), not to the poster's whole band.
	switch t {
	case "convs", "messages", "threads", "comments", "spaces", "space-invites", "notices", "directory", "connections", "blocks":
		return ""
	}
	return ""
}

// clientID is the page's own random id, sent as X-Akkoord-Client.
func clientID(r *http.Request) string {
	c := r.Header.Get("X-Akkoord-Client")
	if c == "" {
		c = r.URL.Query().Get("client")
	}
	if len(c) > 40 {
		c = c[:40]
	}
	return c
}

func (s *server) liveStream(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	fl, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	hide := !s.st.ShowWhere(r.Context(), m.Account)
	where := cleanWhere(r.URL.Query().Get("where"))
	// bg=1: a hidden page that stays connected only for this device's
	// notifications (notify.ts). Not "here" for the band.
	bg := r.URL.Query().Get("bg") == "1"
	if hide || bg {
		where = ""
	}
	mine := map[int64]bool{m.ID: true}
	if ms, err := s.st.AccountMembers(r.Context(), m.Account); err == nil {
		for _, o := range ms {
			mine[o.ID] = true
		}
	}
	c := &liveConn{ws: m.Workspace.ID, tier: m.Tier, acct: m.Account, mine: mine, hide: hide, sess: string(store.HashToken(sessionToken(r))), bg: bg, ch: make(chan []byte, 64), revoked: make(chan struct{}),
		pres: livePresence{Client: clientID(r), Member: m.ID, Name: m.DisplayName, Where: where}}
	s.streams.mu.Lock()
	if len(s.streams.conns) >= liveMaxConns {
		s.streams.mu.Unlock()
		writeErr(w, http.StatusServiceUnavailable, "too many live connections")
		return
	}
	s.streams.conns[c] = struct{}{}
	s.streams.mu.Unlock()
	defer func() {
		s.streams.mu.Lock()
		delete(s.streams.conns, c)
		s.streams.mu.Unlock()
		s.streams.presence(c.ws)
	}()

	// Revocation could have raced initial authentication and registration.
	if _, err := s.st.SessionMember(r.Context(), sessionToken(r)); err != nil {
		writeErr(w, 401, "not logged in")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store, no-transform")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	fmt.Fprint(w, "retry: 3000\n\n")
	fl.Flush()
	s.streams.presence(c.ws)

	beat := time.NewTicker(liveHeartbeat)
	defer beat.Stop()
	end := time.After(liveMaxAge)
	for {
		select {
		case msg := <-c.ch:
			if _, err := w.Write(msg); err != nil {
				return
			}
			fl.Flush()
		case <-beat.C:
			if _, err := fmt.Fprint(w, ": hb\n\n"); err != nil {
				return
			}
			fl.Flush()
		case <-c.revoked:
			return
		case <-end:
			return
		case <-s.streams.closing:
			return
		case <-r.Context().Done():
			return
		}
	}
}

// livePost relays an ephemeral event to the rest of the band: {data: any}.
// The server only adds who sent it. {where, doing} updates this page's
// presence instead (both dropped when the person hides where they are).
func (s *server) livePost(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var in struct {
		Data  json.RawMessage `json:"data"`
		Where *string         `json:"where"`
		Doing *string         `json:"doing"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, liveMaxBody)
	if !readJSON(w, r, &in) {
		return
	}
	client := clientID(r)
	if in.Doing != nil && *in.Doing != "" && !liveDoing[*in.Doing] {
		writeErr(w, http.StatusBadRequest, "unknown doing")
		return
	}
	if in.Where != nil || in.Doing != nil { // presence update: where this page is now, what it does
		changed := false
		s.streams.mu.Lock()
		for c := range s.streams.conns {
			if c.ws != m.Workspace.ID || c.pres.Client != client || client == "" || c.pres.Member != m.ID {
				continue
			}
			p := c.pres
			if in.Where != nil {
				p.Where = cleanWhere(*in.Where)
			}
			if in.Doing != nil {
				p.Doing = cleanDoing(*in.Doing)
			}
			if c.hide {
				p.Where, p.Doing = "", ""
			}
			if p != c.pres {
				c.pres, changed = p, true
			}
		}
		s.streams.mu.Unlock()
		if changed {
			s.streams.presence(m.Workspace.ID)
		}
	}
	if len(in.Data) > 0 && store.Full(m.Tier) { // relays (stage follow, ink) are band material
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "relay", By: m.DisplayName, Member: m.ID, Client: client, Data: in.Data})
	}
	w.WriteHeader(http.StatusNoContent)
}

// recorder remembers the status a handler wrote, and who may hear about it.
type recorder struct {
	http.ResponseWriter
	status   int
	audience func(member int64) bool // nil: the whole band (or, for recordings, only the actor)
	audSet   bool
}

// liveAudience limits the "changed" event of this request to the members
// allow accepts (nil: the whole band). Recording handlers must call it: their
// events go only to the acting member otherwise.
func liveAudience(w http.ResponseWriter, allow func(member int64) bool) {
	if rec, ok := w.(*recorder); ok {
		rec.audience, rec.audSet = allow, true
	}
}

func (r *recorder) WriteHeader(code int) {
	if r.status == 0 {
		r.status = code
	}
	r.ResponseWriter.WriteHeader(code)
}

func (r *recorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.ResponseWriter.Write(b)
}

func (r *recorder) Flush() {
	if f, ok := r.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
