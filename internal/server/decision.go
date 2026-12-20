package server

import (
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) proposePart(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var q store.PartProposal
	if !s.allowPost(w, m) || !readJSON(w, r, &q) {
		return
	}
	c, err := s.st.ProposePart(r.Context(), m, q)
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "stale")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingConv(r, c)
	writeJSON(w, 201, c)
}
func (s *server) decisionAction(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Action string `json:"action"`
		Review int64  `json:"review"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	c, err := s.st.DecisionAction(r.Context(), m, id, req.Action, req.Review)
	if errors.Is(err, store.ErrStale) {
		writeErr(w, 409, "stale")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if req.Action == "undo" || req.Action == "apply" && c.Decision.State == "applied" {
		s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "songroles", Path: "/api/songroles/" + strconv.FormatInt(c.Song, 10)})
	}
	if req.Action != "mute" && req.Action != "unmute" {
		s.pingConv(r, c)
	}
	writeJSON(w, 200, c)
}

// Run independently of connected clients and ffmpeg. Only the internal
// audience gets the thread ID. A role change has its own ordinary live topic.
func (s *server) startDecisions() {
	j := s.jobs
	j.wg.Add(1)
	go func() {
		defer j.wg.Done()
		ticks := time.NewTicker(5 * time.Second)
		defer ticks.Stop()
		for j.ctx.Err() == nil {
			updates, err := s.st.ResolveDecisions(j.ctx)
			if err != nil && j.ctx.Err() == nil {
				slog.Warn("decision deadlines", "err", err)
			}
			for _, u := range updates {
				if u.Applied {
					s.hub.publish(u.Workspace, liveEvent{Type: "changed", Topic: "songroles", Path: "/api/songroles"})
				}
				members, err := s.st.Members(j.ctx, u.Workspace)
				if err != nil {
					continue
				}
				var ids []int64
				for _, m := range members {
					if tierMay(m.Tier, ruleBeheer) {
						ids = append(ids, m.ID)
					}
				}
				s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(u.ID, 10)})
			}
			select {
			case <-ticks.C:
			case <-j.ctx.Done():
				return
			}
		}
	}()
}
