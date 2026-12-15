package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Played log ("Gespeeld"): what the band actually played at a gig or
// rehearsal, frozen at the time. Stats are computed client-side from the list.

type playedItemReq struct {
	Song      int64 `json:"song"`
	Transpose int   `json:"transpose"`
	Capo      *int  `json:"capo"`
	Encore    bool  `json:"encore"`
}

type playedReq struct {
	Day     string          `json:"day"`
	Kind    string          `json:"kind"`
	Place   string          `json:"place"`
	Note    string          `json:"note"`
	Setlist int64           `json:"setlist"`
	Event   int64           `json:"event"`
	Items   []playedItemReq `json:"items"`
	Rev     int64           `json:"rev"`
}

func cleanNote(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if (r < 0x20 && r != '\n') || r == 0x7f {
			return -1
		}
		return r
	}, s))
}

func (q playedReq) played() (store.Played, string) {
	if !validDay(q.Day) {
		return store.Played{}, "bad day"
	}
	if q.Kind != "optreden" && q.Kind != "repetitie" {
		return store.Played{}, "kind must be optreden or repetitie"
	}
	if utf8.RuneCountInString(q.Note) > 1000 {
		return store.Played{}, "note too long"
	}
	if q.Setlist < 0 || q.Event < 0 {
		return store.Played{}, "bad setlist or event"
	}
	if len(q.Items) == 0 || len(q.Items) > 200 {
		return store.Played{}, "between 1 and 200 songs"
	}
	p := store.Played{Day: q.Day, Kind: q.Kind, Place: cleanName(q.Place, 120), Note: cleanNote(q.Note), Setlist: q.Setlist, Event: q.Event,
		Items: make([]store.PlayedItem, 0, len(q.Items))}
	for _, it := range q.Items {
		if it.Song <= 0 {
			return store.Played{}, "item needs a song"
		}
		if it.Transpose < -11 || it.Transpose > 11 || (it.Capo != nil && (*it.Capo < 0 || *it.Capo > 12)) {
			return store.Played{}, "transpose or capo out of range"
		}
		p.Items = append(p.Items, store.PlayedItem{Song: it.Song, Transpose: it.Transpose, Capo: it.Capo, Encore: it.Encore})
	}
	return p, ""
}

func playedErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrBadRef):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	default:
		serverErr(w, err)
	}
}

// listPlayed: ?song=ID&from=YYYY-MM-DD&to=YYYY-MM-DD, all optional.
func (s *server) listPlayed(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var f store.PlayedFilter
	if v := q.Get("song"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			writeErr(w, http.StatusBadRequest, "bad song")
			return
		}
		f.Song = n
	}
	for _, d := range []struct {
		v   string
		dst *string
	}{{q.Get("from"), &f.From}, {q.Get("to"), &f.To}} {
		if d.v != "" && !validDay(d.v) {
			writeErr(w, http.StatusBadRequest, "bad date")
			return
		}
		*d.dst = d.v
	}
	ps, err := s.st.PlayedLog(r.Context(), member(r).Workspace.ID, f)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ps)
}

func (s *server) getPlayed(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	p, err := s.st.PlayedEntry(r.Context(), member(r).Workspace.ID, id)
	if err != nil {
		playedErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) createPlayed(w http.ResponseWriter, r *http.Request) {
	var req playedReq
	if !readJSON(w, r, &req) {
		return
	}
	p, msg := req.played()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	p, err := s.st.CreatePlayed(r.Context(), member(r), p)
	if err != nil {
		playedErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

// putPlayed needs the rev the client last saw; a stale rev gets 409 + current.
func (s *server) putPlayed(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req playedReq
	if !readJSON(w, r, &req) {
		return
	}
	if req.Rev <= 0 {
		writeErr(w, http.StatusBadRequest, "rev required")
		return
	}
	p, msg := req.played()
	if msg != "" {
		writeErr(w, http.StatusBadRequest, msg)
		return
	}
	p.ID = id
	cur, err := s.st.UpdatePlayed(r.Context(), member(r), req.Rev, p)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": cur})
		return
	}
	if err != nil {
		playedErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cur)
}

func (s *server) deletePlayed(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeletePlayed(r.Context(), member(r).Workspace.ID, id); err != nil {
		playedErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
