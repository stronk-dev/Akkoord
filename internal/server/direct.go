package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) sendDirect(w http.ResponseWriter, c store.DirectCard, err error, changed bool) {
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, 409, "stale revision")
	case errors.Is(err, store.ErrEveningState):
		writeErr(w, 400, "invalid change")
	case err != nil:
		eventErr(w, err)
	default:
		if changed {
			s.hub.publish(c.Workspace, liveEvent{Type: "changed", Topic: "planner"})
		}
		writeJSON(w, 200, c)
	}
}

// A direct agreement never registers a mediation request or a payment.
// Only a full member can propose or change the terms and issue a code.
func (s *server) directAgreement(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if m.Tier != store.TierLid {
		writeErr(w, 403, "members only")
		return
	}
	var change *store.DirectEdit
	if r.Method == "POST" {
		change = &store.DirectEdit{}
		if !readJSON(w, r, change) {
			return
		}
		if change.Action == "save" {
			t := &change.Terms
			t.Label = cleanName(t.Label, 100)
			if t.Label == "" || t.Fee < 0 || t.Fee > 1000000000 || t.SetStart != "" && !startRe.MatchString(t.SetStart) || t.SetEnd != "" && !startRe.MatchString(t.SetEnd) {
				writeErr(w, 400, "check the name, times and fee")
				return
			}
			for _, text := range []*string{&t.FeeNote, &t.VAT, &t.Included, &t.FeeForm, &t.PayStatus, &t.Cancellation} {
				if strings.TrimSpace(*text) == "" {
					*text = ""
					continue
				}
				if *text, ok = cleanText(*text, 500); !ok {
					writeErr(w, 400, "invalid agreement text")
					return
				}
			}
		} else if change.Action != "share" && change.Action != "revoke" {
			writeErr(w, 400, "invalid action")
			return
		}
	}
	c, err := s.st.DirectAgreement(r.Context(), m.Workspace.ID, id, change)
	s.sendDirect(w, c, err, change != nil)
}

// The unauthenticated organiser can inspect and confirm only the one
// current agreement. The band, event and code are never taken from a URL.
func (s *server) directOrganiser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code    string `json:"code"`
		Confirm bool   `json:"confirm"`
		Rev     int64  `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	c, err := s.st.DirectOrganiser(r.Context(), req.Code, req.Confirm, req.Rev)
	s.sendDirect(w, c, err, req.Confirm)
}

type organiserSong struct {
	Title    string `json:"title"`
	Composer string `json:"composer"`
}

// Read explicit music credits in the metadata block only. Performers,
// lyricists, general credits and the first line of a song are not evidence
// of composition. Preserve duplicate titles and the running order.
func organiserEntry(body string) organiserSong {
	var song organiserSong
	var composers []string
	for _, line := range strings.Split(body, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		key, value, ok := strings.Cut(line, ":")
		if !ok || strings.HasPrefix(line, "[") {
			break
		}
		value = strings.TrimSpace(value)
		switch strings.ToLower(strings.TrimSpace(key)) {
		case "title", "titel", "song":
			song.Title = value
		case "composer", "componist", "muziek":
			if value != "" {
				composers = append(composers, value)
			}
		}
	}
	song.Composer = strings.Join(composers, ", ")
	return song
}

// This export is a signed-in band action in Erna. The existing public
// brief and both kinds of organiser code grant no access to this endpoint.
func (s *server) organiserSet(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	m := member(r)
	if m.Tier != store.TierLid {
		writeErr(w, 403, "members only")
		return
	}
	ws, ctx := m.Workspace.ID, r.Context()
	e, err := s.st.Event(ctx, ws, id)
	if err != nil {
		eventErr(w, err)
		return
	}
	if e.Kind != "optreden" || e.State != "bevestigd" || e.Day > time.Now().Format(time.DateOnly) || e.Setlist == 0 {
		writeErr(w, 404, "no setlist")
		return
	}
	sl, err := s.st.Setlist(ctx, ws, e.Setlist)
	if err != nil {
		eventErr(w, err)
		return
	}
	var b struct {
		Items []struct {
			Song int64 `json:"song"`
		} `json:"items"`
	}
	if json.Unmarshal(sl.Body, &b) != nil {
		writeErr(w, 400, "invalid setlist")
		return
	}
	out := []organiserSong{}
	for _, it := range b.Items {
		if it.Song == 0 {
			continue
		}
		d, err := s.st.Song(ctx, ws, it.Song)
		if errors.Is(err, store.ErrNotFound) {
			continue
		}
		if err != nil {
			serverErr(w, err)
			return
		}
		out = append(out, organiserEntry(d.Body))
	}
	writeJSON(w, 200, out)
}
