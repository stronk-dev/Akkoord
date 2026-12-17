package server

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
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
		if d.Page < 0 || d.Page > 10000 || d.Section < -1 || d.Section > 10000 {
			return false
		}
		out.Page, out.Section, out.Podium = d.Page, d.Section, d.Podium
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
			if sl.Rev != d.Rev || json.Unmarshal(sl.Body, &b) != nil || d.Index < 0 || d.Index >= len(b.Items) || d.Page < 0 || d.Page > 10000 || d.Section < -1 || d.Section > 10000 {
				return false
			}
			out.Rev, out.Index = d.Rev, d.Index
			if d.View == "slot" {
				out.Page, out.Section = d.Page, d.Section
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
	Session   int64        `json:"session"`
	Seq       int64        `json:"seq"`
	Leader    int64        `json:"leader"`
	Followers []int64      `json:"followers,omitempty"`
	Target    *destination `json:"target,omitempty"`
	Return    *destination `json:"return,omitempty"`
	Review    int64        `json:"review,omitempty"`
}
type participant struct {
	member int64
	client string
}
type presentation struct {
	sessionView
	band     int64
	client   string
	until    time.Time
	watching map[participant]time.Time
}
type bandSessions struct {
	sync.Mutex
	seq    int64
	active map[int64]*presentation
}
type sessionCommand struct {
	Action  string       `json:"action"`
	Session int64        `json:"session"`
	Base    int64        `json:"base"`
	Target  *destination `json:"target"`
}

// One lease per leader per band. A takeover needs the observed sequence
// and creates a new identity. Seeing somebody online never enrolls them.
// The mutex covers only memory. Never perform DB work or publish under it.
func (l *bandSessions) update(now time.Time, ws, who int64, client string, a sessionCommand) ([]sessionView, bool, bool) {
	l.Lock()
	defer l.Unlock()
	if l.active == nil {
		l.active = map[int64]*presentation{}
	}
	changed := false
	for id, p := range l.active {
		if !now.Before(p.until) {
			delete(l.active, id)
			continue
		}
		for k, expiry := range p.watching {
			if !now.Before(expiry) {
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
		return nil, false, false
	}
	switch a.Action {
	case "":
	case "start", "take":
		if a.Action == "take" && (p == nil || a.Base != p.Seq) {
			return nil, false, false
		}
		for _, v := range l.active {
			if v.band == ws && v.Leader == who && !(a.Action == "take" && v == p) {
				return nil, false, false
			}
		}
		if a.Action == "take" {
			delete(l.active, p.Session)
		}
		id := next()
		p = &presentation{sessionView: sessionView{Session: id, Seq: id, Leader: who, Target: a.Target}, band: ws, client: client, until: until, watching: map[participant]time.Time{}}
		l.active[id] = p
	case "stop", "beat":
		if p == nil || p.client != client || p.Leader != who || p.Seq != a.Base {
			return nil, false, false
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
			return nil, false, false
		}
		_, exists := p.watching[key]
		if a.Action == "leave" {
			delete(p.watching, key)
			changed = exists
		} else {
			if !exists && len(p.watching) >= 512 {
				return nil, false, false
			}
			p.watching[key] = until
			changed = !exists
		}
	default:
		return nil, false, false
	}
	out := []sessionView{}
	for _, v := range l.active {
		if v.band != ws {
			continue
		}
		item := v.sessionView
		if v != p || v.Leader != who || v.client != client {
			item.Return = nil
		}
		if v != p {
			item.Target = nil
		}
		for k := range v.watching {
			item.Followers = append(item.Followers, k.member)
		}
		slices.Sort(item.Followers)
		item.Followers = slices.Compact(item.Followers)
		out = append(out, item)
	}
	slices.SortFunc(out, func(a, b sessionView) int { return int(a.Session - b.Session) })
	return out, changed, true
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
	list, changed, ok := s.presenting.update(time.Now(), m.Workspace.ID, m.ID, clientID(r), a)
	if !ok {
		writeErr(w, 409, "session")
		return
	}
	if changed {
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "session"})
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
			v.Target = nil
		}
	}
	writeJSON(w, 200, list)
}
