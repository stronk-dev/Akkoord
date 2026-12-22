package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// What the band needs from a rehearsal room (store/needs.go, DESIGN §10.6b).
//
//	GET  /api/planner/events/{id}/needs        lid, invaller: the evening's list
//	PUT  /api/planner/events/{id}/needs        lid: {rev, op}; 409 + current on a stale rev
//	POST /api/planner/events/{id}/needs/asked  lid: {text} the copied request for the room
//	GET  /api/needs/profile                    lid, invaller: the band profile
//	PUT  /api/needs/profile                    lid: {rev, role, items | extras | plot}
//	GET  /api/needs/brings                     lid, invaller: what I bring per role
//	PUT  /api/needs/brings                     lid, invaller: {role, kinds} (only my own)
//	GET  /api/needs/tasks                      lid: open lists I organise, within a week
//	PUT  /api/rooms/{id}/gear                  lid of a band in the room: {rev, gear}
//
// Live events carry only the path. Nothing is sent to other bands except the
// shared room list, and nothing reaches the calendar feed, public pages or push.
func (s *server) needsRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/planner/events/{id}/venue", s.auth(s.venue))
	mux.Handle("PUT /api/planner/events/{id}/venue", s.auth(s.venue))
	mux.Handle("GET /api/planner/events/{id}/needs", s.auth(s.getNeeds))
	mux.Handle("PUT /api/planner/events/{id}/needs", s.auth(s.putNeeds))
	mux.Handle("POST /api/planner/events/{id}/needs/asked", s.auth(s.askNeeds))
	mux.Handle("GET /api/needs/profile", s.auth(s.getNeedsProfile))
	mux.Handle("PUT /api/needs/profile", s.auth(s.putNeedsProfile))
	mux.Handle("GET /api/needs/brings", s.auth(s.getBrings))
	mux.Handle("PUT /api/needs/brings", s.auth(s.putBrings))
	mux.Handle("GET /api/needs/tasks", s.auth(s.needsTasks))
	mux.Handle("GET /api/needs/upcoming", s.auth(s.needsUpcoming))
	mux.Handle("PUT /api/rooms/{id}/gear", s.auth(s.putRoomGear))
}

func (s *server) venue(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m, ctx := member(r), r.Context()
	if r.Method == http.MethodPut {
		var q struct {
			EventRev int64 `json:"event_rev"`
			store.VenueChoice
		}
		if !readJSON(w, r, &q) {
			return
		}
		err := s.st.ChangeVenue(ctx, m, id, q.EventRev, q.VenueChoice)
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, 409, "overlap")
			return
		}
		if err != nil && !errors.Is(err, store.ErrStale) {
			storeErr(w, err)
			return
		}
		if err == nil {
			s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner"})
		}
		cur, readErr := s.st.Event(ctx, m.Workspace.ID, id)
		if readErr != nil {
			storeErr(w, readErr)
			return
		}
		needsOut(w, cur, err)
		return
	}
	if _, err := s.st.Event(ctx, m.Workspace.ID, id); err != nil {
		storeErr(w, err) // no such event in this band: 404, not "not enabled"
		return
	}
	v, err := s.st.Venue(ctx, m, id)
	if err != nil || v == nil {
		needsOut(w, map[string]any{"enabled": false}, err)
		return
	}
	needs, err := s.st.Needs(ctx, m, id)
	needsOut(w, map[string]any{"enabled": true, "choice": v, "kan": needs.Kan, "lines": needs.Lines}, err)
}

func needsOut(w http.ResponseWriter, v any, err error) {
	switch {
	case errors.Is(err, store.ErrStale):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": v})
	case err != nil:
		storeErr(w, err)
	default:
		writeJSON(w, http.StatusOK, v)
	}
}

func (s *server) getNeeds(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	v, err := s.st.Needs(r.Context(), member(r), id)
	needsOut(w, v, err)
}

func (s *server) putNeeds(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Rev int64         `json:"rev"`
		Op  store.NeedsOp `json:"op"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	v, err := s.st.ChangeNeeds(r.Context(), member(r), id, q.Rev, q.Op)
	needsOut(w, v, err)
}

func (s *server) askNeeds(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	v, err := s.st.AskNeeds(r.Context(), member(r), id, q.Text)
	needsOut(w, v, err)
}

func (s *server) getNeedsProfile(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.NeedsProfileFor(r.Context(), member(r))
	needsOut(w, v, err)
}

func (s *server) putNeedsProfile(w http.ResponseWriter, r *http.Request) {
	var q store.NeedsProfileChange
	if !readJSON(w, r, &q) {
		return
	}
	v, err := s.st.ChangeNeedsProfile(r.Context(), member(r), q)
	needsOut(w, v, err)
}

func (s *server) getBrings(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.Brings(r.Context(), member(r))
	needsOut(w, v, err)
}

func (s *server) putBrings(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Role  string   `json:"role"`
		Kinds []string `json:"kinds"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	v, err := s.st.SetBrings(r.Context(), member(r), q.Role, q.Kinds)
	needsOut(w, v, err)
}

func (s *server) needsUpcoming(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.NeedsUpcoming(r.Context(), member(r))
	needsOut(w, v, err)
}

func (s *server) needsTasks(w http.ResponseWriter, r *http.Request) {
	v, err := s.st.NeedsTasks(r.Context(), member(r))
	needsOut(w, v, err)
}

func (s *server) putRoomGear(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var q struct {
		Rev  int64            `json:"rev"`
		Gear []store.NeedItem `json:"gear"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	room, err := s.st.SetRoomGear(r.Context(), member(r), id, q.Rev, q.Gear)
	if err == nil {
		s.roomsChanged(r, id)
	}
	needsOut(w, room, err)
}
