package server

import (
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Only positions travel over SSE. A client cannot supply a name, song text,
// audience or sequence. Each device renders the position from its own sheet.
type stagePoint struct {
	Index   int `json:"index"`
	Page    int `json:"page"`
	Section int `json:"section"`
}
type stageCue struct {
	stagePoint
	Set     int64 `json:"set"`
	Rev     int64 `json:"rev"`
	Seq     int64 `json:"seq"`
	Session int64 `json:"session"`
	Leader  int64 `json:"leader"`
}
type stageKey struct{ band, set int64 }
type stageLease struct {
	cue    stageCue
	client string
	until  time.Time
}
type stageLeads struct {
	sync.Mutex
	seq    int64
	leases map[stageKey]stageLease
}
type stageAction struct {
	Action string `json:"action"`
	Base   int64  `json:"base"`
	Rev    int64  `json:"rev"`
	stagePoint
}

// Monotonic time-based sequences fence late stops without exposing a
// count of activity in other bands. Unix microseconds fit JS integers.
// Followers resync on reconnect and periodically, also after a dropped cue.
func (s *server) lead(k stageKey, rev, member int64, client string, a stageAction, now time.Time) (stageCue, bool) {
	l := &s.leads
	l.Lock()
	defer l.Unlock()
	if l.leases == nil {
		l.leases = make(map[stageKey]stageLease)
	}
	for key, v := range l.leases {
		if !now.Before(v.until) || (key == k && v.cue.Rev != rev) {
			delete(l.leases, key)
			l.seq = max(l.seq+1, now.UnixMicro())
			s.stageSignal(key, stageCue{Set: key.set, Seq: l.seq})
		}
	}
	old, exists := l.leases[k]
	cue := old.cue
	if !exists {
		cue = stageCue{Set: k.set, Rev: rev, Seq: max(l.seq, now.UnixMicro())}
	}
	if a.Action == "" {
		return cue, true
	}
	if client == "" || a.Rev != rev {
		return cue, false
	}
	switch a.Action {
	case "lead":
		if exists {
			return cue, false
		}
	case "take":
		if !exists || a.Base != cue.Seq {
			return cue, false
		}
	case "beat", "stop":
		if !exists || cue.Leader != member || old.client != client || a.Base != cue.Seq {
			return cue, false
		}
		if a.Action == "beat" && a.stagePoint == cue.stagePoint {
			old.until = now.Add(time.Minute)
			l.leases[k] = old
			return cue, true
		}
	default:
		return cue, false
	}
	l.seq = max(l.seq+1, now.UnixMicro())
	cue = stageCue{Set: k.set, Rev: rev, Seq: l.seq}
	if a.Action == "stop" {
		delete(l.leases, k)
	} else {
		// A fresh claim or takeover starts a distinct presentation, even
		// when the same musician restarts the same set after a disconnect.
		cue.Session = cue.Seq
		if a.Action == "beat" {
			cue.Session = old.cue.Session
		}
		cue.Leader = member
		cue.stagePoint = a.stagePoint
		l.leases[k] = stageLease{cue, client, now.Add(time.Minute)}
	}
	s.stageSignal(k, cue)
	return cue, true
}

func (s *server) stageSignal(k stageKey, c stageCue) {
	data, _ := json.Marshal(c)
	s.hub.publish(k.band, liveEvent{Type: "stage", Data: data})
}

func (s *server) stagePosition(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, 403, "forbidden")
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	sl, err := s.st.Setlist(r.Context(), m.Workspace.ID, id)
	if err != nil {
		writeErr(w, 404, "setlist")
		return
	}
	var a stageAction
	if r.Method == http.MethodPost {
		if !readJSON(w, r, &a) {
			return
		}
		var body setBody
		if json.Unmarshal(sl.Body, &body) != nil || a.Action == "" || a.Index < 0 || a.Index >= len(body.Items) || a.Page < 0 || a.Page > 10000 || a.Section < -1 || a.Section > 10000 {
			writeErr(w, 400, "position")
			return
		}
	}
	if a.Action == "lead" || a.Action == "take" {
		if !s.admitActivity(w, r, "session") {
			return
		}
		defer s.admissions.Add(-1)
	}
	cue, ok := s.lead(stageKey{m.Workspace.ID, id}, sl.Rev, m.ID, clientID(r), a, time.Now())
	if !ok {
		writeJSON(w, 409, cue)
		return
	}
	writeJSON(w, 200, cue)
}

// leading lists the band's live set sessions (set, revision, leader, seq),
// so a member who opens the app later still sees who leads (leadbar.ts).
// Positions stay out: a follower fetches them from the set's own route.
func (s *server) leading(band int64, now time.Time) []stageCue {
	l := &s.leads
	l.Lock()
	defer l.Unlock()
	out := []stageCue{}
	for k, v := range l.leases {
		if k.band == band && now.Before(v.until) && v.cue.Leader != 0 {
			out = append(out, stageCue{Set: v.cue.Set, Rev: v.cue.Rev, Seq: v.cue.Seq, Session: v.cue.Session, Leader: v.cue.Leader})
		}
	}
	return out
}

func (s *server) stageLeads(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, 403, "forbidden")
		return
	}
	writeJSON(w, 200, s.leading(m.Workspace.ID, time.Now()))
}
