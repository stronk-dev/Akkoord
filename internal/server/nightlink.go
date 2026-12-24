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
		// Night and Home (S96 B3): the night behind the address through
		// night_keys, and the night whose page shows it; absent when the
		// viewer sees nothing there.
		Night int64 `json:"night,omitempty"`
		Home  int64 `json:"home,omitempty"`
	}{nightLocation: nightLocation{next.Key(), next.Event}}
	if m := member(r); store.Full(m.Tier) {
		// Rows an older binary wrote have no night yet; give them one first.
		if err := s.st.SyncNights(r.Context(), m.Workspace.ID, m.ID); err != nil {
			serverErr(w, err)
			return
		}
		if own, home, err := s.st.ResolveNightID(r.Context(), m, n.Key(), mayViewMedia); err == nil {
			out.Night, out.Home = own.ID, home.ID
			// An address whose evening was added to an afspraak opens that afspraak.
			if home.Event != 0 && next.Event == 0 {
				out.nightLocation = nightLocation{home.Legacy().Key(), home.Event}
			}
		} else if !errors.Is(err, store.ErrNotFound) {
			serverErr(w, err)
			return
		}
	}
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
