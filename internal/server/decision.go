package server

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) proposeChange(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var req struct {
		store.ChangeProposal
		Sheet *struct {
			ID     int64  `json:"id"`
			Rev    int64  `json:"rev"`
			Chords []Grip `json:"chords"`
		} `json:"sheet"`
	}
	if !s.allowPost(w, m) || !readJSON(w, r, &req) || !validSongBody(w, req.Body) {
		return
	}
	q := req.ChangeProposal
	// An invaller or coach (no band management) offers only a key change of
	// a song, from the Proberen bar (J11, S66); the store marks it a guest's.
	if !memberMay(m, ruleBeheer) && (q.Kind != "key" || q.Setlist != 0) {
		writeErr(w, 403, "forbidden")
		return
	}
	if sh := req.Sheet; sh != nil {
		_, body, msg := (&sheetReq{Chords: sh.Chords}).validate()
		if msg != "" {
			writeErr(w, 400, msg)
			return
		}
		q.Sheet = &store.Sheet{ID: sh.ID, Rev: sh.Rev, Body: body}
	}
	c, err := s.st.ProposeChange(r.Context(), m, q)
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

func (s *server) decisionChanged(ws int64, d *store.Decision) {
	kind := ""
	if d.Change != nil {
		kind = d.Change.Kind
	}
	s.publishDecision(ws, kind, d.Target)
}

func (s *server) publishDecision(ws int64, kind string, t store.SongRoleTarget) {
	topic, path := "songroles", "/api/songroles/"+strconv.FormatInt(t.Song, 10)
	switch kind {
	case "setlist":
		topic, path = "setlists", "/api/setlists/"+strconv.FormatInt(t.Set, 10)
		// A proposal taken or undone changed the set: the gig's invallers hear it (S87).
		if ids := s.st.NotifySetChange(context.Background(), store.Member{Workspace: store.Workspace{ID: ws}}, t.Set, 0); len(ids) > 0 {
			s.hub.publishMembers(ids, liveEvent{Type: "changed", Topic: "notices"})
		}
	case "reference":
		topic, path = "recordings", "/api/recordings/refs"
	case "key", "tempo", "ending", "stop":
		topic, path = "songs", "/api/songs/"+strconv.FormatInt(t.Song, 10)
	}
	s.hub.publish(ws, liveEvent{Type: "changed", Topic: topic, Path: path})
}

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
	// Without band management only the author's own steps on a proposal:
	// withdraw (the store checks the author), mute and unmute.
	if !memberMay(m, ruleBeheer) && req.Action != "withdraw" && req.Action != "mute" && req.Action != "unmute" {
		writeErr(w, 403, "forbidden")
		return
	}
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
		s.decisionChanged(m.Workspace.ID, c.Decision)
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
					s.publishDecision(u.Workspace, u.Kind, u.Target)
				}
				members, err := s.st.Members(j.ctx, u.Workspace)
				if err != nil {
					continue
				}
				var ids []int64
				for _, m := range members {
					if tierMay(m.Tier, ruleBeheer) || m.ID == u.Author {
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
