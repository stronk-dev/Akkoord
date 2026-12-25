package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"strconv"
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
	liveMaxBody   = 16 << 10

	// DefaultLiveMax is how many streams one server keeps open at once
	// (-live-max). A device shares one stream between its tabs (live.ts), so
	// this is roughly the number of devices with Akkoord open. Past it a new
	// stream gets 503 with Retry-After and the page keeps polling.
	DefaultLiveMax = 5000

	// Reconnects are spread so a restart does not bring every page back in the
	// same second: each stream asks for its own retry delay, at least
	// liveRetryMin, spread over liveRetrySpread or, with many streams open,
	// liveRetryPer for each (so a restart brings back about 250 streams a
	// second: test/load measured the server's connect rate on two cores at
	// 240 to 380 a second). Streams end after liveMaxAge minus up to
	// liveAgeSpread, so streams opened together do not recycle together.
	liveRetryMin    = 2 * time.Second
	liveRetrySpread = 8 * time.Second
	liveRetryPer    = 4 * time.Millisecond
	liveAgeSpread   = 3 * time.Minute

	// Presence has three states (docs/UX.md, presence): a visible page,
	// a hidden page that is still connected ("away"), and a member whose
	// last shown page dropped ("left", "net nog hier"). liveGrace is how long
	// "left" lasts; liveAwayMax how long a hidden page counts as reachable
	// after it was last visible, so a forgotten tab does not show someone all
	// day; liveRejoin how long a dropped stream may take to come back (a
	// tab switch, a reload, the 15-minute recycle) before the band sees it.
	liveGrace   = 10 * time.Minute
	liveAwayMax = time.Hour
	liveRejoin  = 3 * time.Second
)

type liveEvent struct {
	Type    string          `json:"type"`              // changed | presence | relay | job | stage | away (to one page: it no longer counts as here)
	Topic   string          `json:"topic,omitempty"`   // songs | setlists | sheets | planner | played | ...
	Path    string          `json:"path,omitempty"`    // the API path that changed
	By      string          `json:"by,omitempty"`      // display name
	Member  int64           `json:"member,omitempty"`  // member id
	Client  string          `json:"client,omitempty"`  // the sending page, so it can skip its own echo
	Deleted bool            `json:"deleted,omitempty"` // changed: the call was a DELETE (a song gone while someone edits it names who, ROB-6)
	Data    json.RawMessage `json:"data,omitempty"`    // relay payload, opaque to the server
	Here    []livePresence  `json:"here,omitempty"`    // presence list
	// aanhang: a "recordings" event aanhang may hear, because it is about a
	// published take marked for them (recAudience, liveToAanhang). The
	// server filters on it (liveFor); it is never sent.
	aanhang bool
}

type livePresence struct {
	Client string      `json:"client"`
	Member int64       `json:"member"`
	Name   string      `json:"name"`
	Where  string      `json:"where,omitempty"` // the page's app path, e.g. "/liedjes/12"; the viewer's client names it
	Doing  string      `json:"doing,omitempty"` // one of liveDoing
	State  string      `json:"state,omitempty"` // "": a visible page; away: hidden but connected; left: just dropped
	scope  *placeScope // who may see Where as it is (presenceplace.go); nil: every full member
}

// liveDoing: the activities a page may announce beside where it is. The
// client words them ("bewerkt", "speelt mee", "neemt op", "luistert").
var liveDoing = map[string]bool{"edit": true, "play": true, "sing": true, "practice": true, "record": true, "listen": true}

// cleanWhere keeps an app path ("/…", at most 120 bytes) and drops anything
// else. Only the path travels: titles are resolved by each viewer from what
// they may open themselves, so the server never names anything. A path of
// something not every bandmate may open reaches the others only as its area
// (placeOf, presenceplace.go).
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
	coach   bool           // the coach label (coach.go): not someone who plays, so aanhang do not see them here
	acct    int64          // the person (docs/BANDS.md)
	mine    map[int64]bool // all the person's members, for their notices in any band
	sess    string         // the session's token hash: this device has Akkoord open (push.go)
	bg      bool           // a page in the background kept open for its notifications only: not in presence
	awayAt  time.Time      // a hidden page: when it was last visible (zero: visible)
	expire  *time.Timer    // ends awayAt's turn in presence
	gone    bool           // ended by sign-out or removal: no "net nog hier"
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
	publishAccounts(accts []int64, ev liveEvent, tierOK func(tier string) bool)
	publishScene(ev liveEvent)
	disconnect(id int64)
	disconnectAccount(acct int64)
	setShowWhere(acct int64, show bool)
	retier(id int64, tier string)
}

// hub holds this process's streams, indexed so that a publish touches only
// the streams it is for: a band's (byWS), a member's (byMember), a person's
// (byAcct, and byMine for notices to any of their members) or a device's
// (bySess). Publishing takes the read lock; joining, leaving and presence
// changes take the write lock.
type hub struct {
	mu       sync.RWMutex
	conns    map[*liveConn]struct{}
	byWS     map[int64]map[*liveConn]struct{}
	byMember map[int64]map[*liveConn]struct{}
	byMine   map[int64]map[*liveConn]struct{}
	byAcct   map[int64]map[*liveConn]struct{}
	bySess   map[string]int
	max      int                          // most open streams (0: no limit); DefaultLiveMax
	left     map[int64]map[int64]leftMark // band → member whose last shown page dropped
	grace    time.Duration                // liveGrace
	awayMax  time.Duration                // liveAwayMax
	rejoin   time.Duration                // liveRejoin
	closing  chan struct{}
	once     sync.Once
}

// leftMark: a member who just left, shown as "net nog hier" until grace ends.
type leftMark struct {
	name   string
	at     time.Time
	player bool // a lid or invaller who plays: aanhang see them (G26 Q2)
}

func newHub() *hub {
	return &hub{conns: map[*liveConn]struct{}{}, byWS: map[int64]map[*liveConn]struct{}{}, byMember: map[int64]map[*liveConn]struct{}{},
		byMine: map[int64]map[*liveConn]struct{}{}, byAcct: map[int64]map[*liveConn]struct{}{}, bySess: map[string]int{},
		max: DefaultLiveMax, left: map[int64]map[int64]leftMark{}, grace: liveGrace, awayMax: liveAwayMax, rejoin: liveRejoin, closing: make(chan struct{})}
}

// WithLiveMax sets how many live streams the server keeps open at once
// (-live-max; 0 keeps DefaultLiveMax, a negative value means no limit).
func WithLiveMax(n int) Option {
	return func(s *server) {
		switch {
		case n < 0:
			s.streams.max = 0
		case n > 0:
			s.streams.max = n
		}
	}
}

func index(m map[int64]map[*liveConn]struct{}, k int64, c *liveConn) {
	if m[k] == nil {
		m[k] = map[*liveConn]struct{}{}
	}
	m[k][c] = struct{}{}
}

func unindex(m map[int64]map[*liveConn]struct{}, k int64, c *liveConn) {
	delete(m[k], c)
	if len(m[k]) == 0 {
		delete(m, k)
	}
}

// add registers c (h.mu held). It reports false when the server is full.
func (h *hub) add(c *liveConn) bool {
	if h.max > 0 && len(h.conns) >= h.max {
		return false
	}
	h.conns[c] = struct{}{}
	if c.ws != 0 { // a page in no band (tier geen) hears only its account: no band, no presence
		index(h.byWS, c.ws, c)
		index(h.byMember, c.pres.Member, c)
	}
	if c.acct != 0 {
		index(h.byAcct, c.acct, c)
	}
	for id := range c.mine {
		if id != 0 {
			index(h.byMine, id, c)
		}
	}
	if c.sess != "" {
		h.bySess[c.sess]++
	}
	return true
}

// drop unregisters c (h.mu held). It reports whether c was registered.
func (h *hub) drop(c *liveConn) bool {
	if _, ok := h.conns[c]; !ok {
		return false
	}
	delete(h.conns, c)
	if c.ws != 0 {
		unindex(h.byWS, c.ws, c)
		unindex(h.byMember, c.pres.Member, c)
	}
	if c.acct != 0 {
		unindex(h.byAcct, c.acct, c)
	}
	for id := range c.mine {
		if id != 0 {
			unindex(h.byMine, id, c)
		}
	}
	if c.sess != "" {
		if h.bySess[c.sess]--; h.bySess[c.sess] <= 0 {
			delete(h.bySess, c.sess)
		}
	}
	return true
}

// send queues msg on c without blocking: a slow stream drops events rather
// than hold up the band (the client re-syncs by polling anyway).
func send(c *liveConn, msg []byte) {
	select {
	case c.ch <- msg:
	default:
	}
}

func eventMsg(ev liveEvent) []byte {
	b, _ := json.Marshal(ev)
	return []byte("data: " + string(b) + "\n\n")
}

// WithPresence sets how long "net nog hier" lasts and how long a hidden page
// counts as here (test servers shorten both; zero keeps the default).
func WithPresence(grace, away time.Duration) Option {
	return func(s *server) {
		if grace > 0 {
			s.streams.grace = grace
			s.streams.rejoin = min(liveRejoin, grace/3)
		}
		if away > 0 {
			s.streams.awayMax = away
		}
	}
}

// shown: this page puts its member in the band's presence list.
func (c *liveConn) shown(now time.Time, awayMax time.Duration) bool {
	return !c.bg && !c.gone && (c.awayAt.IsZero() || now.Sub(c.awayAt) < awayMax)
}

// leave unregisters a page. When it was the member's last shown page in the
// band (and not ended on purpose), the band sees "net nog hier" until the
// grace ends, but only once the page had time to come back: a tab switch or
// a reload reconnects within a moment and shows nothing.
func (h *hub) leave(c *liveConn) {
	now := time.Now()
	h.mu.Lock()
	was := h.drop(c)
	if c.expire != nil {
		c.expire.Stop()
	}
	if c.ws == 0 { // in no band: nobody saw this page
		h.mu.Unlock()
		return
	}
	mark := was && c.shown(now, h.awayMax)
	for o := range h.byMember[c.pres.Member] {
		if mark && o.ws == c.ws && o.shown(now, h.awayMax) {
			mark = false
		}
	}
	if mark {
		if h.left[c.ws] == nil {
			h.left[c.ws] = map[int64]leftMark{}
		}
		h.left[c.ws][c.pres.Member] = leftMark{name: c.pres.Name, at: now, player: c.plays()}
	}
	grace, rejoin := h.grace, h.rejoin
	h.mu.Unlock()
	if !mark {
		h.presence(c.ws)
		return
	}
	time.AfterFunc(rejoin, func() { h.presence(c.ws) })
	time.AfterFunc(grace+50*time.Millisecond, func() { h.presence(c.ws) }) // presence drops the mark
}

// endAway: a hidden page's time as "here" is up. The band stops seeing it,
// and the page is told, so it stays connected only for notifications.
func (h *hub) endAway(c *liveConn) {
	h.mu.Lock()
	_, ok := h.conns[c]
	if ok {
		c.bg = true
		send(c, []byte("data: {\"type\":\"away\"}\n\n"))
	}
	h.mu.Unlock()
	if ok {
		h.presence(c.ws)
	}
}

func (h *hub) close() { h.once.Do(func() { close(h.closing) }) }

// publish sends ev to every stream of workspace ws.
func (h *hub) publish(ws int64, ev liveEvent) { h.publishTo(ws, ev, nil) }

// publishTo sends ev to the streams of workspace ws whose member allow
// accepts (nil: all of them). Private recordings use it so nobody outside
// the round learns that one exists. Only the band's streams are visited.
func (h *hub) publishTo(ws int64, ev liveEvent, allow func(member int64) bool) {
	msg := eventMsg(ev)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.byWS[ws] {
		if allow != nil && !allow(c.pres.Member) || !liveFor(c.tier, ev) {
			continue
		}
		send(c, msg)
	}
}

// publishAll sends ev to every open stream, whatever the band (server-wide
// news: the broadcast bar, docs/UX.md §4k).
func (h *hub) publishAll(ev liveEvent) {
	msg := eventMsg(ev)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.conns {
		if liveFor(c.tier, ev) {
			send(c, msg)
		}
	}
}

// publishMembers sends ev to the streams of the given members only, whatever
// their band (a private conversation, a recording's audience, a space).
// Notices reach the person's pages in any of their bands (the bell is shared).
func (h *hub) publishMembers(ids []int64, ev liveEvent) {
	msg := eventMsg(ev)
	idx := h.byMember
	if ev.Topic == "notices" {
		idx = h.byMine
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	sent := map[*liveConn]bool{}
	for _, id := range ids {
		for c := range idx[id] {
			if !sent[c] {
				sent[c] = true
				send(c, msg)
			}
		}
	}
}

// sessionOpen: a page of the device with this session (token hash) is open,
// so it shows notifications itself and needs no push.
func (h *hub) sessionOpen(sess string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.bySess[sess] > 0
}

// publishAccount sends ev to every page of one person, in any band (their
// settings, their list of bands).
func (h *hub) publishAccount(acct int64, ev liveEvent) {
	if acct == 0 {
		return
	}
	msg := eventMsg(ev)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.byAcct[acct] {
		send(c, msg)
	}
}

// publishAccounts sends ev once to every page of these people, in any band
// or in none: the cross-band surfaces (Pleinen, a Prikbord post) belong to the
// person, and a page in no band (R10's home) has no band or member index,
// only its account. tierOK, when set, leaves out a page whose open band tab
// may not show the surface (waiting to be let in, say).
func (h *hub) publishAccounts(accts []int64, ev liveEvent, tierOK func(tier string) bool) {
	msg := eventMsg(ev)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for _, a := range accts {
		if a == 0 {
			continue
		}
		for c := range h.byAcct[a] {
			if tierOK == nil || tierOK(c.tier) {
				send(c, msg)
			}
		}
	}
}

// publishScene sends a bare ping about a scene-wide list (the Uitagenda, the
// Prikbord) to every open page that may show the Scene, in a band or in none.
// It carries only the topic and the list's path, never an id, a band or a
// name, so it tells nobody more than that the list may have changed: each page
// refetches the list, and the server shows it only what it may see there.
func (h *hub) publishScene(ev liveEvent) {
	ev.By, ev.Member, ev.Data = "", 0, nil
	msg := eventMsg(ev)
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.conns {
		if sceneTier(c.tier) {
			send(c, msg)
		}
	}
}

// sceneTier: a page in this tier may show the Scene (everyone let in, also in
// no band; not someone still waiting at a band's door).
func sceneTier(tier string) bool { return tier != store.TierWacht }

// disconnectAccount: every page of the person reconnects and authenticates
// again (sign out, recovery, linking).
func (h *hub) disconnectAccount(acct int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.byAcct[acct] {
		h.revoke(c)
	}
}

// All tabs for this member reconnect and authenticate again. A revoked
// session cannot continue reading events on an already-open connection.
func (h *hub) disconnect(id int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.byMember[id] {
		h.revoke(c)
	}
}

// revoke ends c's stream on purpose (h.mu held): no "net nog hier".
func (h *hub) revoke(c *liveConn) {
	if c.revoked == nil {
		return
	}
	c.gone = true
	close(c.revoked)
	h.drop(c)
}

func (h *hub) retier(id int64, tier string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for c := range h.byMember[id] {
		c.tier = tier
	}
}

// count is how many streams are open.
func (h *hub) count() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.conns)
}

// presence sends band ws who has a page open. Full members (lid, invaller)
// get where each page is and what it is doing; aanhang only who of the
// players is there (G26 Q2), as before presence detail (liveFor keeps wacht out altogether). A hidden
// page and a member who just left carry their state and never where or doing.
func (h *hub) presence(ws int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := time.Now()
	here, bare, shown := []livePresence{}, []livePresence{}, map[int64]bool{}
	player := map[int64]bool{} // members who play: the only ones aanhang see (G26 Q2)
	for c := range h.byWS[ws] {
		if c.shown(now, h.awayMax) {
			p := c.pres
			if c.hide || !c.awayAt.IsZero() {
				p.Where, p.Doing = "", ""
			}
			if !c.awayAt.IsZero() {
				p.State = "away"
			}
			here = append(here, p)
			bare = append(bare, livePresence{Client: p.Client, Member: p.Member, Name: p.Name, State: p.State})
			shown[p.Member] = true
			player[p.Member] = player[p.Member] || c.plays()
		}
	}
	for id, l := range h.left[ws] {
		if shown[id] || now.Sub(l.at) >= h.grace {
			delete(h.left[ws], id)
			continue
		}
		p := livePresence{Member: id, Name: l.name, State: "left"}
		here, bare = append(here, p), append(bare, p)
		player[id] = l.player
	}
	if len(h.left[ws]) == 0 {
		delete(h.left, ws)
	}
	scoped := false // a page not every full member may see named: each gets their own list
	for _, p := range here {
		scoped = scoped || p.scope != nil && p.Where != ""
	}
	full, _ := json.Marshal(liveEvent{Type: "presence", Here: here})
	thin, _ := json.Marshal(liveEvent{Type: "presence", Here: bare})
	ev := liveEvent{Type: "presence"}
	fullMsg, thinMsg := []byte("data: "+string(full)+"\n\n"), []byte("data: "+string(thin)+"\n\n")
	for c := range h.byWS[ws] {
		if !liveFor(c.tier, ev) {
			continue
		}
		switch {
		case store.Full(c.tier) && scoped:
			mine := make([]livePresence, len(here))
			for i, p := range here {
				mine[i] = p.forViewer(c.pres.Member)
			}
			b, _ := json.Marshal(liveEvent{Type: "presence", Here: mine})
			send(c, []byte("data: "+string(b)+"\n\n"))
		case store.Full(c.tier):
			send(c, fullMsg)
		case c.tier == store.TierAanhang:
			// Who plays, and the viewer's own pages; never the other aanhang.
			mine := []livePresence{}
			for _, p := range bare {
				if player[p.Member] || p.Member == c.pres.Member {
					mine = append(mine, p)
				}
			}
			b, _ := json.Marshal(liveEvent{Type: "presence", Here: mine})
			send(c, []byte("data: "+string(b)+"\n\n"))
		default:
			send(c, thinMsg)
		}
	}
}

// plays: the stream is of someone who plays in the band (lid or invaller, not
// a coach).
func (c *liveConn) plays() bool {
	return (c.tier == store.TierLid || c.tier == store.TierInvaller) && !c.coach
}

// setShowWhere applies the person's presence-detail switch to their open
// pages at once and tells the bands concerned.
func (h *hub) setShowWhere(acct int64, show bool) {
	h.mu.Lock()
	wss := map[int64]bool{}
	for c := range h.byAcct[acct] { // acct 0 is never indexed
		c.hide = !show
		if !show {
			c.pres.Where, c.pres.Doing = "", ""
		}
		wss[c.ws] = true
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
	case "band", "songs", "songroles", "setlists", "sheets", "planner", "members", "ink", "played", "recordings", "agenda", "stageplot", "needs":
		return t
	case "margin":
		return t // own kanttekeningen: only the author's pages (server.go)
	case "approvals":
		return "members" // a tier changed: member lists show it
	case "merges":
		return "songs" // splitting a merge back changes two songs, like the merge itself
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
	// away=<ms since 1970>: a hidden page, connected so the band can see the
	// member is reachable, since the moment it was last visible.
	var awayAt time.Time
	if ms, err := strconv.ParseInt(r.URL.Query().Get("away"), 10, 64); err == nil && ms > 0 && !bg {
		awayAt = time.UnixMilli(ms)
		if now := time.Now(); awayAt.After(now) {
			awayAt = now
		}
	}
	if hide || bg || !awayAt.IsZero() {
		where = ""
	}
	scope := s.placeOf(r.Context(), m, where)
	mine := map[int64]bool{m.ID: true}
	if ms, err := s.st.AccountMembers(r.Context(), m.Account); err == nil {
		for _, o := range ms {
			mine[o.ID] = true
		}
	}
	c := &liveConn{ws: m.Workspace.ID, tier: m.Tier, coach: m.Coach, acct: m.Account, mine: mine, hide: hide, sess: string(store.HashToken(sessionToken(r))), bg: bg, awayAt: awayAt, ch: make(chan []byte, 64), revoked: make(chan struct{}),
		pres: livePresence{Client: clientID(r), Member: m.ID, Name: m.DisplayName, Where: where, scope: scope}}
	s.streams.mu.Lock()
	if !s.streams.add(c) {
		s.streams.mu.Unlock()
		// The page keeps polling and tries again later; spread the retries.
		w.Header().Set("Retry-After", strconv.Itoa(int(liveRetryMin/time.Second)+rand.IntN(int(4*liveRetrySpread/time.Second))))
		writeErr(w, http.StatusServiceUnavailable, "too many live connections")
		return
	}
	if !awayAt.IsZero() {
		c.expire = time.AfterFunc(max(0, s.streams.awayMax-time.Since(awayAt)), func() { s.streams.endAway(c) })
	}
	s.streams.mu.Unlock()
	defer s.streams.leave(c)

	// Revocation could have raced initial authentication and registration.
	if _, err := s.st.SessionMember(r.Context(), sessionToken(r)); err != nil && !errors.Is(err, store.ErrNoMembership) {
		writeErr(w, 401, "not logged in")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store, no-transform")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	fmt.Fprintf(w, "retry: %d\n\n", liveRetry(s.streams.count()).Milliseconds())
	fl.Flush()
	if c.ws != 0 {
		s.streams.presence(c.ws)
	}

	beat := time.NewTicker(liveHeartbeat)
	defer beat.Stop()
	end := time.After(liveMaxAge - rand.N(liveAgeSpread))
	for {
		select {
		case msg := <-c.ch:
			if _, err := w.Write(msg); err != nil {
				return
			}
			fl.Flush()
		case <-beat.C:
			// The heartbeat renews the reconnect delay for the streams open
			// now: one that joined while the server was filling up asked for
			// a short delay then.
			if _, err := fmt.Fprintf(w, "retry: %d\n\n", liveRetry(s.streams.count()).Milliseconds()); err != nil {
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

// liveRetry is the reconnect delay one stream asks its EventSource for,
// with n streams open.
func liveRetry(n int) time.Duration {
	return liveRetryMin + rand.N(max(liveRetrySpread, time.Duration(n)*liveRetryPer))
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
		var where string
		var scope *placeScope
		if in.Where != nil {
			where = cleanWhere(*in.Where)
			scope = s.placeOf(r.Context(), m, where)
		}
		s.streams.mu.Lock()
		for c := range s.streams.byMember[m.ID] {
			if c.ws != m.Workspace.ID || c.pres.Client != client || client == "" {
				continue
			}
			p := c.pres
			if in.Where != nil {
				p.Where, p.scope = where, scope
			}
			if in.Doing != nil {
				p.Doing = cleanDoing(*in.Doing)
			}
			if c.hide {
				p.Where, p.Doing, p.scope = "", "", nil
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
		ev := liveEvent{Type: "relay", By: m.DisplayName, Member: m.ID, Client: client, Data: in.Data}
		// A request to turn a page is not an ordinary pointer. Only an
		// authenticated leader may send it to people following this exact cue.
		var kind struct {
			Kind string `json:"kind"`
		}
		if json.Unmarshal(in.Data, &kind) == nil && kind.Kind == "song-share" {
			s.relaySongChoice(w, r, m, client, in.Data) // Deel dit nummer: checked, and answered with who it reached
			return
		}
		if kind.Kind == "ink-look" {
			var cue inkLook
			if json.Unmarshal(in.Data, &cue) != nil || cue.Unit == nil || *cue.Unit < 0 || *cue.Unit > 9999 || cue.Song <= 0 {
				writeErr(w, 400, "ink cue")
				return
			}
			viewers := s.presenting.inkViewers(time.Now(), m.Workspace.ID, m.ID, client, cue)
			if viewers == nil {
				writeErr(w, 409, "session")
				return
			}
			ev.Topic = "ink-look"
			ev.Data, _ = json.Marshal(cue)
			s.hub.publishTo(m.Workspace.ID, ev, func(id int64) bool { return viewers[id] })
		} else {
			s.hub.publish(m.Workspace.ID, ev)
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// recorder remembers the status a handler wrote, and who may hear about it.
type recorder struct {
	http.ResponseWriter
	status   int
	audience func(member int64) bool // nil: the whole band (or, for recordings, only the actor)
	audSet   bool
	aanhang  bool // recordings: aanhang may hear it too (liveToAanhang)
}

// liveToAanhang lets this request's "recordings" event reach aanhang as
// well: it concerns a take marked for them. Without it aanhang never hear
// about recordings (liveFor); the browser does not filter for them.
func liveToAanhang(w http.ResponseWriter) {
	if rec, ok := w.(*recorder); ok {
		rec.aanhang = true
	}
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
