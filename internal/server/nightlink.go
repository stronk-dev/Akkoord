package server

import (
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

type nightLocation struct {
	Key   string `json:"key"`
	Event int64  `json:"event"`
}

// Only redirect a viewer who can see something at the destination. Never
// disclose whether an inaccessible loose session exists or has been moved.
func (s *server) resolveNight(w http.ResponseWriter, r *http.Request) {
	n, ok := store.ParseNight(r.URL.Query().Get("key"))
	if !ok || !validDay(n.Day) {
		writeErr(w, 400, "bad session key")
		return
	}
	next, err := s.st.LinkedNight(r.Context(), member(r), n, mayViewMedia)
	if err != nil {
		serverErr(w, err)
		return
	}
	out := struct {
		nightLocation
		Plan   string   `json:"plan,omitempty"`
		Groups []string `json:"groups,omitempty"`
	}{nightLocation: nightLocation{next.Key(), next.Event}}
	if r.URL.Query().Get("groups") == "1" {
		out.Plan, out.Groups, err = s.st.SessionGroups(r.Context(), member(r), next, mayViewMedia)
		if err != nil {
			serverErr(w, err)
			return
		}
	}
	writeJSON(w, 200, out)
}

func (s *server) linkNight(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key   string `json:"key"`
		Part  string `json:"part"`
		Kind  string `json:"kind"`
		Title string `json:"title"`
		Time  string `json:"time"`
		Place string `json:"place"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	n, ok := store.ParseNight(req.Key)
	if !ok || n.Event != 0 || n.Key() != req.Key || n.Part != "" && req.Part != "" && req.Part != n.Part {
		writeErr(w, 400, "expected a loose session")
		return
	}
	if req.Part == "" {
		req.Part = n.Part
	}
	e, msg := (eventReq{Day: n.Day, Part: req.Part, Kind: req.Kind, Note: req.Title, Start: req.Time, Place: req.Place}).event()
	if msg != "" {
		writeErr(w, 400, msg)
		return
	}
	m := member(r)
	next, err := s.st.LinkNight(r.Context(), m, n, e, mayViewMedia)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, 409, map[string]any{"error": "stale", "key": next.Key(), "event": next.Event})
		return
	}
	if err != nil {
		eventErr(w, err)
		return
	}
	// Other members can see an ordinary planner change. Never announce the
	// previous session key, recording count or the existence of private media.
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "planner", Path: "/api/planner/events", By: m.DisplayName, Member: m.ID, Client: clientID(r)})
	s.pingLinkedBands(r)
	writeJSON(w, 201, nightLocation{next.Key(), next.Event})
}
