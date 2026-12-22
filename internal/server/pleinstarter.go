package server

// The starter set of pleinen (P0-44): on a scene's first day the admin opens
// a set of instrument and topic pleinen in one tap (Beheer → Moderatie →
// Pleinen). The client sends the titles in the admin's language; the server
// opens each one that is not there yet, so a second tap or a retry after a
// failure never makes a duplicate. Afterwards they are ordinary pleinen.
//
//	POST /api/admin/pleinen/starter {moderator, pleinen: [{title, kind, about}]}
//	  → 201 {made: [Plein], skipped: [title]}

import (
	"net/http"
	"strings"
	"sync"

	"github.com/stronk-dev/akkoord/internal/store"
)

// starterMu: one starter set at a time, so two taps cannot both see a title as missing.
var starterMu sync.Mutex

const maxStarter = 12

func (s *server) adminStarterPleinen(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var req struct {
		Moderator int64      `json:"moderator"`
		Pleinen   []pleinReq `json:"pleinen"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Pleinen) == 0 || len(req.Pleinen) > maxStarter {
		writeErr(w, http.StatusBadRequest, "between 1 and 12 pleinen")
		return
	}
	if req.Moderator == 0 {
		writeErr(w, http.StatusBadRequest, "moderator required")
		return
	}
	ins := make([]store.PleinIn, 0, len(req.Pleinen))
	for _, p := range req.Pleinen {
		// A starter set is instruments and topics; a genre or a region stays a choice of its own.
		if p.Kind != "instrument" && p.Kind != "onderwerp" {
			writeErr(w, http.StatusBadRequest, "a starter plein is an instrument or a topic")
			return
		}
		p.Owner, p.Moderator = 0, 0
		in, ok := pleinIn(w, p)
		if !ok {
			return
		}
		in.First = req.Moderator
		ins = append(ins, in)
	}
	starterMu.Lock()
	defer starterMu.Unlock()
	all, err := s.st.AllPleinen(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	exists := func(title string) bool {
		for _, p := range all {
			if strings.EqualFold(strings.TrimSpace(p.Title), title) {
				return true
			}
		}
		return false
	}
	made, skipped := []store.Plein{}, []string{}
	for _, in := range ins {
		if exists(in.Title) {
			skipped = append(skipped, in.Title)
			continue
		}
		p, err := s.st.CreatePlein(r.Context(), s.actor(r), in, m.Workspace.ID, m, store.PleinOpen)
		if err != nil {
			adminErr(w, err)
			return
		}
		all = append(all, p)
		made = append(made, p)
	}
	if len(made) > 0 {
		s.adminChanged()
		s.pingPleinList(r, store.Plein{})
	}
	writeJSON(w, http.StatusCreated, map[string]any{"made": made, "skipped": skipped})
}
