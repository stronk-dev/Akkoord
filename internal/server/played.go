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
// A planner event's entry fills itself from that night's recordings
// (store/playednight.go) until someone edits its songs by hand.

// playedItemReq is a band song, or (song 0) a title-only song ("los nummer").
type playedItemReq struct {
	Performance *store.Performance `json:"performance"`
	Song        int64              `json:"song"`
	Title       string             `json:"title"`
	Transpose   int                `json:"transpose"`
	Capo        *int               `json:"capo"`
	Version     int64              `json:"version"` // the song version played (a pinned setlist item); 0: the Bandversie
}

type playedReq struct {
	Day      string          `json:"day"`
	Kind     string          `json:"kind"`
	Place    string          `json:"place"`
	Note     string          `json:"note"`
	Setlist  int64           `json:"setlist"`
	Event    int64           `json:"event"`
	Items    []playedItemReq `json:"items"`
	Rev      int64           `json:"rev"`
	Reviewed bool            `json:"reviewed_performance"`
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
	if q.Kind != "optreden" && q.Kind != "repetitie" && q.Kind != "studio" {
		return store.Played{}, "kind must be optreden, repetitie or studio"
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
	for i, it := range q.Items {
		title := cleanName(it.Title, 120)
		if it.Song < 0 || (it.Song == 0 && title == "") {
			return store.Played{}, "item needs a song or a title"
		}
		if it.Song > 0 {
			title = ""
		}
		if it.Transpose < -11 || it.Transpose > 11 || (it.Capo != nil && (*it.Capo < 0 || *it.Capo > 12)) {
			return store.Played{}, "transpose or capo out of range"
		}
		var detail store.Performance
		if it.Performance != nil {
			detail = *it.Performance
			if utf8.RuneCountInString(detail.Note) > 300 {
				return store.Played{}, "performance note too long"
			}
			detail.Note = cleanNote(detail.Note)
			switch detail.Energy {
			case "", "rustig", "stevig", "voluit":
			default:
				return store.Played{}, "invalid energy"
			}
			if detail.Segue != "" && (i == len(q.Items)-1 || (detail.Segue != "door" && detail.Segue != "stop")) {
				return store.Played{}, "invalid transition"
			}
		}
		p.Items = append(p.Items, store.PlayedItem{Performance: detail, Song: it.Song, Title: title, Transpose: it.Transpose, Capo: it.Capo, Version: it.Version})
	}
	return p, ""
}

func playedErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "stale")
	case errors.Is(err, store.ErrBadRef):
		writeErr(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	default:
		serverErr(w, err)
	}
}

// listPlayed: ?song=ID&event=ID&from=YYYY-MM-DD&to=YYYY-MM-DD, all optional.
func (s *server) listPlayed(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var f store.PlayedFilter
	for _, d := range []struct {
		k   string
		dst *int64
	}{{"song", &f.Song}, {"event", &f.Event}} {
		if v := q.Get(d.k); v != "" {
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil || n <= 0 {
				writeErr(w, http.StatusBadRequest, "bad "+d.k)
				return
			}
			*d.dst = n
		}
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
	if errors.Is(err, store.ErrPlayedExists) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "exists", "current": p})
		return
	}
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
	cur, err := s.st.UpdatePlayed(r.Context(), member(r), req.Rev, p, req.Reviewed)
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

// Legacy clients omit rev. Only entries without performance details
// support that form. A malformed rev must never be treated as omitted.
func playedRev(r *http.Request) int64 {
	if !r.URL.Query().Has("rev") {
		return 0
	}
	v, err := strconv.ParseInt(r.URL.Query().Get("rev"), 10, 64)
	if err != nil || v <= 0 {
		return -1
	}
	return v
}

func (s *server) deletePlayed(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeletePlayed(r.Context(), member(r).Workspace.ID, id, playedRev(r)); err != nil {
		playedErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// resetPlayed ("Terug naar opname"): the event's entry follows its
// recordings again; 204 when they hold no songs (the entry is gone).
func (s *server) resetPlayed(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	p, err := s.st.ResetPlayed(r.Context(), member(r).Workspace.ID, id, playedRev(r))
	if err != nil {
		playedErr(w, err)
		return
	}
	if p.ID == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// adoptPlayed ("Maak er een liedje van"): {title} of a title-only song in
// the entry becomes a band song (status uitzoeken) and the entry points at it.
func (s *server) adoptPlayed(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Title string `json:"title"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	title := cleanName(req.Title, 120)
	if title == "" {
		writeErr(w, http.StatusBadRequest, "title required")
		return
	}
	m := member(r)
	song, p, err := s.st.AdoptPlayed(r.Context(), m, id, title)
	if err != nil {
		playedErr(w, err)
		return
	}
	// The band's song list changed too (the played topic is announced by auth).
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "songs", Path: "/api/songs/" + strconv.FormatInt(song, 10), By: m.DisplayName, Member: m.ID, Client: clientID(r)})
	writeJSON(w, http.StatusOK, map[string]any{"song": song, "entry": p})
}

// A scoped review uses the event id even when no played entry exists yet.
func (s *server) reviewRehearsal(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var edit *store.RehearsalCorrection
	if r.Method == http.MethodPost {
		edit = &store.RehearsalCorrection{}
		if !readJSON(w, r, edit) {
			return
		}
		if edit.Base == "" || len(edit.Add) == 0 || len(edit.Add) > 100 {
			writeErr(w, 400, "expected a review and additions")
			return
		}
	}
	review, err := s.st.ReviewRehearsal(r.Context(), member(r), id, edit)
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, 409, "stale")
	case err != nil:
		storeErr(w, err)
	case edit != nil:
		w.WriteHeader(http.StatusNoContent)
	default:
		writeJSON(w, 200, review)
	}
}
