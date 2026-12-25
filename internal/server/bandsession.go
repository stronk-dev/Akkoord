package server

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A closed vocabulary of read destinations. Rebuild the permitted value
// from scratch so unrelated fields can never hitch a ride on a valid page.
type destination struct {
	View        string  `json:"view"`
	Podium      bool    `json:"podium,omitempty"`
	ID          int64   `json:"id,omitempty"`
	Version     int64   `json:"version,omitempty"`
	Month       string  `json:"month,omitempty"`
	Day         string  `json:"day,omitempty"`
	Night       string  `json:"night,omitempty"`
	Rev         int64   `json:"rev,omitempty"`
	Index       int     `json:"index,omitempty"`
	Page        int     `json:"page,omitempty"`
	Section     int     `json:"section,omitempty"`
	Offset      float64 `json:"offset,omitempty"`
	Part        string  `json:"part,omitempty"`
	Panel       string  `json:"panel,omitempty"`
	Library     string  `json:"library,omitempty"`
	Scroll      int     `json:"scroll,omitempty"`
	Side        int     `json:"side,omitempty"`
	PanelScroll int     `json:"panelScroll,omitempty"`
	// Podium in Samen: the current chunk and the shared chunk breaks ("0-9,8-17,...").
	Chunk  int    `json:"chunk,omitempty"`
	Chunks string `json:"chunks,omitempty"`
	// Podium in Samen: set entries skipped for tonight ("2,5", E90/S43); the set itself is not changed.
	Skip string `json:"skip,omitempty"`
}

// validSkip accepts ascending entry indices inside a set of n entries.
func validSkip(s string, n int) bool {
	if s == "" {
		return true
	}
	if len(s) > 1000 {
		return false
	}
	prev := -1
	for _, part := range strings.Split(s, ",") {
		x, err := strconv.Atoi(part)
		if err != nil || len(part) > 4 || x <= prev || x >= n || strings.ContainsAny(part, "+- ") {
			return false
		}
		prev = x
	}
	return true
}

// validChunks accepts only the shared break form: ranges of unit indices, in
// order, each starting inside or at the end of the previous one.
func validChunks(s string) bool {
	if s == "" {
		return true
	}
	if len(s) > 2000 {
		return false
	}
	prevA, prevB, n := -1, -1, 0
	for _, part := range strings.Split(s, ",") {
		a, b, ok := strings.Cut(part, "-")
		if !ok || len(a) == 0 || len(a) > 4 || len(b) == 0 || len(b) > 4 {
			return false
		}
		x, err1 := strconv.Atoi(a)
		y, err2 := strconv.Atoi(b)
		if err1 != nil || err2 != nil || x < 0 || y <= x || strings.ContainsAny(part, "+ ") {
			return false
		}
		if n > 0 && (x < prevA || x > prevB) {
			return false
		}
		prevA, prevB = x, y
		n++
		if n > 200 {
			return false
		}
	}
	return true
}

func chunkCue(d destination) bool {
	return d.Chunk >= 0 && d.Chunk < 200 && validChunks(d.Chunks) && (d.Chunks != "" || d.Chunk == 0)
}

func sessionPart(part string) bool {
	switch part {
	case "agenda", "plan", "notities", "kosten", "gespeeld", "opnames":
		return true
	}
	return false
}

func (s *server) shareable(ctx context.Context, m store.Member, d destination) bool {
	if !store.Full(m.Tier) {
		return false
	}
	ws, id := m.Workspace.ID, d.ID
	// Fractions in ten-thousandths. No selectors, text or device dimensions.
	out := destination{View: d.View, Scroll: d.Scroll}
	if id < 0 || d.Scroll < 0 || d.Scroll > 10000 || d.Side < 0 || d.Side > 10000 || d.PanelScroll < 0 || d.PanelScroll > 10000 {
		return false
	}
	switch d.View {
	case "liedjes", "setlijsten", "opnames":
		out.Side = d.Side
	case "sessies", "vandaag", "oefenen", "band", "band/statistiek", "band/podium", "band/podiumplan", "band/leden", "band/leerlijst", "band/afspraken", "band/kroniek", "band/pot", "scene", "scene/prikbord", "scene/muzikanten", "scene/bands", "over", "afspraken", "nieuw":
	case "planner", "repetitie":
		if d.View == "repetitie" && sessionPart(d.Part) {
			out.Part = d.Part
		}
		if d.View == "planner" && (d.Day != "" || id != 0) {
			out.PanelScroll = d.PanelScroll
		}
		if d.View == "planner" && d.Month != "" {
			if _, err := time.Parse("2006-01", d.Month); err != nil {
				return false
			}
			out.Month = d.Month
			if d.Day != "" && id == 0 {
				date, err := time.Parse(time.DateOnly, d.Day)
				if err != nil || date.Format("2006-01") != d.Month {
					return false
				}
				out.Day = d.Day
			}
		}
		if id != 0 || d.View == "repetitie" {
			if _, err := s.st.Event(ctx, ws, id); err != nil {
				return false
			}
			out.ID = id
		}
	case "grepen":
		if id > 0 {
			sh, err := s.st.Sheet(ctx, ws, id)
			if err != nil || sh.Owner != 0 {
				return false
			}
			out.ID = id
		}
	case "song":
		song, err := s.st.Song(ctx, ws, id)
		if err != nil || song.VersionOf != 0 {
			return false
		}
		out.ID = id
		if d.Version != 0 {
			v, err := s.st.Song(ctx, ws, d.Version)
			if err != nil || v.VersionOf != id {
				return false
			}
			out.Version = d.Version
		}
		if d.Page < 0 || d.Page > 10000 || d.Section < -1 || d.Section > 10000 || !chunkCue(d) || (!d.Podium && d.Chunks != "") {
			return false
		}
		out.Page, out.Section, out.Podium, out.Chunk, out.Chunks = d.Page, d.Section, d.Podium, d.Chunk, d.Chunks
		if !d.Podium {
			if d.Library == "open" || d.Library == "closed" {
				out.Library = d.Library
			}
			if d.Library == "open" {
				out.Side = d.Side
			}
			if d.Panel == "actions" || d.Panel == "sources" {
				out.Panel, out.PanelScroll = d.Panel, d.PanelScroll
			}
		}
	case "set", "slot":
		if d.View == "set" {
			out.Side = d.Side
		}
		sl, err := s.st.Setlist(ctx, ws, id)
		if err != nil {
			return false
		}
		out.ID = id
		if d.View == "slot" || d.Rev != 0 {
			var b setBody
			if sl.Rev != d.Rev || json.Unmarshal(sl.Body, &b) != nil || d.Index < 0 || d.Index >= len(b.Items) || d.Page < 0 || d.Page > 10000 || d.Section < -1 || d.Section > 10000 || !chunkCue(d) || (d.View == "slot" && !validSkip(d.Skip, len(b.Items))) {
				return false
			}
			out.Rev, out.Index = d.Rev, d.Index
			if d.View == "slot" {
				out.Page, out.Section, out.Chunk, out.Chunks, out.Skip = d.Page, d.Section, d.Chunk, d.Chunks, d.Skip
			}
		}
	case "recording":
		out.Side = d.Side
		r, err := s.st.Recording(ctx, ws, id)
		if err != nil || r.Visibility != "band" || r.Parent != 0 || r.State == "uploading" || d.Offset < 0 || d.Offset > r.Duration {
			return false
		}
		ok, err := s.st.CanSee(ctx, ws, r, m.ID)
		if err != nil || !ok {
			return false
		}
		out.ID, out.Offset = id, d.Offset
	case "night", "album":
		out.Side = d.Side
		if d.View == "night" && sessionPart(d.Part) && d.Part != "agenda" && d.Part != "plan" && d.Part != "notities" {
			out.Part = d.Part
		}
		n, ok := store.ParseNight(d.Night)
		if !ok || n.Key() != d.Night {
			return false
		}
		_, shared, err := s.st.NightVisible(ctx, ws, m.ID, d.Night)
		if err != nil {
			return false
		}
		if !shared || d.View == "album" {
			items, err := s.st.NightMedia(ctx, ws, n)
			if err != nil || !slices.ContainsFunc(items, func(it store.Media) bool { return mayViewMedia(0, m.Tier, it, false) }) {
				return false
			}
		}
		out.Night = d.Night
	case "post":
		if _, err := s.st.PostFor(ctx, m, id); err != nil {
			return false
		}
		out.ID = id
	case "card":
		if _, err := s.st.BandCard(ctx, m, id); err != nil {
			return false
		}
		out.ID = id
	case "gig":
		e, err := s.st.SceneEvent(ctx, id)
		if err != nil {
			return false
		}
		tiers, err := s.st.AccountTiers(ctx, m.Account)
		if err != nil {
			return false
		}
		r, has := s.st.MyRSVP(ctx, id, m.Account)
		if !store.SceneVisible(e.Visibility, e.State, tiers[e.Band], has && r.Status != "removed") {
			return false
		}
		out.ID = id
	default:
		return false
	}
	return out == d
}

type sessionView struct {
	// Internal wake-up only: a screen changed within the same membership.
	screenChanged bool
	Session       int64   `json:"session"`
	Seq           int64   `json:"seq"`
	Leader        int64   `json:"leader"`
	Followers     []int64 `json:"followers,omitempty"`
	// Screens of the following devices, for the leader's chunk breaks only.
	Screens []sessionScreen `json:"screens,omitempty"`
	Target  *destination    `json:"target,omitempty"`
	Return  *destination    `json:"return,omitempty"`
	Review  int64           `json:"review,omitempty"`
	// The sequence at which the leader carried this session over a server
	// restart. Each device that was in it says so once.
	Resumed int64 `json:"resumed,omitempty"`
}
type participant struct {
	member int64
	client string
}

// A follower's Podium screen: stage area in CSS px, text scale, margin, the
// character width of its font and its diagram size. Numbers only.
type sessionScreen struct {
	Member int64   `json:"member"`
	W      int     `json:"w"`
	H      int     `json:"h"`
	K      float64 `json:"k"`
	M      int     `json:"m"`
	CW     float64 `json:"cw"`
	D      float64 `json:"d"`
	// Complete lines in the current cue, as ordered half-open ranges.
	// An empty range with Seq set means there is no complete line in view.
	Seq     int64  `json:"seq,omitempty"`
	Visible string `json:"visible,omitempty"`
}

// Reject stale positions and anything except bounded numeric offsets.
// A follower may retain its own page between two turns of the leader.
func (s sessionScreen) current(p *presentation) bool {
	if p.Target == nil || p.Target.Chunks == "" && p.Target.View != "song" || s.Seq != p.Seq || len(s.Visible) > 2000 {
		return false
	}
	if s.Visible == "" {
		return true
	}
	limit := 9999 // an ordinary sheet has the same row keys, but no chunk plan
	if p.Target.Chunks != "" {
		limit, _ = strconv.Atoi(p.Target.Chunks[strings.LastIndexByte(p.Target.Chunks, '-')+1:])
	}
	prev := -1
	for _, span := range strings.Split(s.Visible, ",") {
		a, b, ok := strings.Cut(span, "-")
		if !ok || len(a) > 4 || len(b) > 4 || strings.ContainsAny(span, "+ ") {
			return false
		}
		x, ex := strconv.Atoi(a)
		y, ey := strconv.Atoi(b)
		if ex != nil || ey != nil || x < 0 || x <= prev || y <= x || y > limit {
			return false
		}
		prev = y
	}
	return true
}

func (s *sessionScreen) valid() bool {
	return s.W >= 100 && s.W <= 10000 && s.H >= 100 && s.H <= 10000 && s.K >= 0.25 && s.K <= 4 && s.M >= 0 && s.M <= 200 && s.CW >= 0.3 && s.CW <= 1 && s.D >= 0.2 && s.D <= 4
}

type watcher struct {
	until  time.Time
	screen *sessionScreen
}
type presentation struct {
	sessionView
	band     int64
	client   string
	until    time.Time
	watching map[participant]watcher
}
type bandSessions struct {
	sync.Mutex
	seq int64
	// The first identity this process could have handed out. Identities
	// are microsecond clock readings, so an unknown one below it was made
	// by an earlier process: the server restarted under that session.
	since int64
	// Earlier sessions already carried over once. They never come back
	// after a stop, an expiry or a takeover in this process.
	resumed map[int64]bool
	active  map[int64]*presentation
}

// restarted reports a session this process never knew and that an earlier
// process made. The caller holds the lock.
func (l *bandSessions) restarted(now time.Time, id int64) bool {
	if l.since == 0 {
		l.since = now.UnixMicro()
	}
	return id > 0 && id < l.since && l.active[id] == nil && !l.resumed[id]
}

// carriedOver is restarted for the handler, which validates a return point
// only when a beat may carry the session over.
func (l *bandSessions) carriedOver(now time.Time, id int64) bool {
	l.Lock()
	defer l.Unlock()
	return l.restarted(now, id)
}

type inkLook struct {
	Session int64 `json:"session"`
	Seq     int64 `json:"seq"`
	Song    int64 `json:"song"`
	Unit    *int  `json:"unit"`
}

func (l *bandSessions) inkViewers(now time.Time, ws, who int64, client string, c inkLook) map[int64]bool {
	l.Lock()
	defer l.Unlock()
	p := l.active[c.Session]
	if p == nil || p.band != ws || p.Leader != who || p.client != client || !now.Before(p.until) || p.Seq != c.Seq || p.Target == nil {
		return nil
	}
	switch p.Target.View {
	case "song":
		if p.Target.ID != c.Song {
			return nil
		}
	case "slot":
		// The receiving page also checks which song this slot opened.
	default:
		return nil
	}
	ids := map[int64]bool{}
	for k, w := range p.watching {
		if now.Before(w.until) {
			ids[k.member] = true
		}
	}
	return ids
}

type sessionCommand struct {
	Action  string         `json:"action"`
	Session int64          `json:"session"`
	Base    int64          `json:"base"`
	Target  *destination   `json:"target"`
	Screen  *sessionScreen `json:"screen"`
	// The leader's last return point into the set, kept by its device. Read
	// only when a beat carries the session over a restart.
	Return *destination `json:"return"`
}

func (l *bandSessions) update(now time.Time, ws, who int64, client string, a sessionCommand) ([]sessionView, bool, bool) {
	list, changed, why := l.apply(now, ws, who, client, a)
	return list, changed, why == ""
}

// One lease per leader per band. A takeover needs the observed sequence
// and creates a new identity. Seeing somebody online never enrolls them.
// After a restart only a beat carries an earlier session over, once, with
// the same identity and a fresh sequence; until then every other request
// naming it hears "restarted". The mutex covers only memory. Never perform
// DB work or publish under it.
func (l *bandSessions) apply(now time.Time, ws, who int64, client string, a sessionCommand) ([]sessionView, bool, string) {
	l.Lock()
	defer l.Unlock()
	if l.active == nil {
		l.active = map[int64]*presentation{}
	}
	if l.resumed == nil {
		l.resumed = map[int64]bool{}
	}
	restarted := l.restarted(now, a.Session)
	changed, screenChanged := false, false
	for id, p := range l.active {
		if !now.Before(p.until) {
			delete(l.active, id)
			continue
		}
		for k, w := range p.watching {
			if !now.Before(w.until) {
				delete(p.watching, k)
			}
		}
	}
	next := func() int64 { l.seq = max(l.seq+1, now.UnixMicro()); changed = true; return l.seq }
	p := l.active[a.Session]
	if p != nil && p.band != ws {
		p = nil
	}
	until := now.Add(time.Minute)
	key := participant{who, client}
	if a.Action != "" && client == "" {
		return nil, false, "session"
	}
	if restarted && a.Action != "beat" && a.Action != "start" {
		return nil, false, "restarted"
	}
	switch a.Action {
	case "":
	case "start", "take":
		if a.Action == "take" && (p == nil || a.Base != p.Seq) {
			return nil, false, "session"
		}
		for _, v := range l.active {
			if v.band == ws && v.Leader == who && !(a.Action == "take" && v == p) {
				return nil, false, "session"
			}
		}
		if a.Action == "take" {
			delete(l.active, p.Session)
		}
		id := next()
		p = &presentation{sessionView: sessionView{Session: id, Seq: id, Leader: who, Target: a.Target}, band: ws, client: client, until: until, watching: map[participant]watcher{}}
		l.active[id] = p
	case "stop", "beat":
		if restarted {
			// The leader's device carries its session over: the same
			// identity, so followers find it again, and the place it shows.
			for _, v := range l.active {
				if v.band == ws && v.Leader == who {
					return nil, false, "session"
				}
			}
			if a.Return != nil && a.Return.View != "slot" {
				a.Return = nil
			}
			l.resumed[a.Session] = true
			seq := next()
			p = &presentation{sessionView: sessionView{Session: a.Session, Seq: seq, Leader: who, Target: a.Target, Return: a.Return, Resumed: seq}, band: ws, client: client, until: until, watching: map[participant]watcher{}}
			l.active[a.Session] = p
			break
		}
		if p == nil || p.client != client || p.Leader != who || p.Seq != a.Base {
			return nil, false, "session"
		}
		if a.Action == "stop" {
			delete(l.active, p.Session)
			changed = true
		} else {
			p.until = until
			// An omitted target renews while the leader is looking privately.
			if a.Target != nil && (p.Target == nil || *a.Target != *p.Target) {
				// Only a validated live position can become a return point.
				// Keep it through subsequent pages, never across takeover.
				if p.Target != nil && p.Target.View == "slot" {
					p.Return = p.Target
				}
				if a.Target.View == "slot" {
					p.Return = nil
				}
				p.Target = a.Target
				p.Seq = next()
			}
		}
	case "follow", "leave":
		if p == nil {
			return nil, false, "session"
		}
		old, exists := p.watching[key]
		if a.Action == "leave" {
			delete(p.watching, key)
			changed = exists
		} else {
			if !exists && len(p.watching) >= 512 {
				return nil, false, "session"
			}
			var screen *sessionScreen
			if a.Screen != nil && a.Screen.valid() {
				c := *a.Screen
				c.Member = who
				if !c.current(p) {
					c.Seq, c.Visible = 0, ""
				}
				screen = &c
			}
			p.watching[key] = watcher{until: until, screen: screen}
			// An existing follower's page turn or scroll concerns only the
			// leader. It must not wake the entire band on every new row.
			changed = !exists
			screenChanged = exists && ((screen == nil) != (old.screen == nil) || (screen != nil && *screen != *old.screen))
		}
	default:
		return nil, false, "session"
	}
	out := []sessionView{}
	for _, v := range l.active {
		if v.band != ws {
			continue
		}
		item := v.sessionView
		item.screenChanged = v == p && screenChanged
		if v != p || v.Leader != who || v.client != client {
			item.Return = nil
		}
		if v != p {
			item.Target = nil
		}
		for k, w := range v.watching {
			item.Followers = append(item.Followers, k.member)
			if v == p && v.Leader == who && v.client == client && w.screen != nil {
				screen := *w.screen
				if screen.Seq != v.Seq {
					screen.Seq, screen.Visible = 0, ""
				}
				item.Screens = append(item.Screens, screen)
			}
		}
		slices.SortFunc(item.Screens, func(a, b sessionScreen) int { return int(a.Member - b.Member) })
		slices.Sort(item.Followers)
		item.Followers = slices.Compact(item.Followers)
		out = append(out, item)
	}
	slices.SortFunc(out, func(a, b sessionView) int { return int(a.Session - b.Session) })
	return out, changed, ""
}

func (s *server) bandSession(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, 403, "forbidden")
		return
	}
	ctx := r.Context()
	var a sessionCommand
	if r.Method == http.MethodPost {
		if !readJSON(w, r, &a) {
			return
		}
		switch a.Action {
		case "start", "take", "beat":
			if a.Target == nil && a.Action != "beat" {
				writeErr(w, 400, "destination")
				return
			}
			if a.Target != nil && !s.shareable(ctx, m, *a.Target) {
				writeErr(w, 404, "destination")
				return
			}
		case "follow", "leave", "stop":
		default:
			writeErr(w, 400, "action")
			return
		}
	} else {
		a.Session, _ = strconv.ParseInt(r.URL.Query().Get("session"), 10, 64)
	}
	if a.Action == "start" || a.Action == "take" {
		if !s.admitActivity(w, r, "session") {
			return
		}
		defer s.admissions.Add(-1)
	}
	now := time.Now()
	if a.Return != nil && (a.Action != "beat" || !s.presenting.carriedOver(now, a.Session) || a.Return.View != "slot" || !s.shareable(ctx, m, *a.Return)) {
		a.Return = nil
	}
	list, changed, why := s.presenting.apply(now, m.Workspace.ID, m.ID, clientID(r), a)
	if why != "" {
		writeErr(w, 409, why)
		return
	}
	if changed {
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "session"})
	} else {
		for _, v := range list {
			if v.screenChanged {
				s.hub.publishTo(m.Workspace.ID, liveEvent{Type: "session"}, func(id int64) bool { return id == v.Leader })
			}
		}
	}
	// Resolve again for every observer, including reconnects. No target at
	// all on denial, even when the recipient knows the session identifier.
	if len(list) == 0 {
		writeJSON(w, 200, list)
		return
	}
	// One membership snapshot per read, even for a whole room of followers.
	members, err := s.st.Members(ctx, m.Workspace.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	allowed := make(map[int64]bool, len(members))
	for _, member := range members {
		allowed[member.ID] = store.Full(member.Tier)
	}
	valid := func(id int64) bool { return allowed[id] }
	list = slices.DeleteFunc(list, func(v sessionView) bool { return !valid(v.Leader) })
	for i := range list {
		v := &list[i]
		v.Followers = slices.DeleteFunc(v.Followers, func(id int64) bool { return !valid(id) })
		v.Screens = slices.DeleteFunc(v.Screens, func(x sessionScreen) bool { return !valid(x.Member) })
		if v.Return != nil && !s.shareable(ctx, m, *v.Return) {
			// A reordered set needs review. Deleted or inaccessible sets
			// do not even yield a link.
			id := v.Return.ID
			v.Return = nil
			if s.shareable(ctx, m, destination{View: "set", ID: id}) {
				v.Review = id
			}
		}
		if v.Target != nil && !s.shareable(ctx, m, *v.Target) {
			v.Screens = nil
			v.Target = nil
		}
	}
	writeJSON(w, 200, list)
}
