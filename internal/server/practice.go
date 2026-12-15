package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Practice: personal ratings and chord-change drill scores (docs/UX.md §4d).
// Members only ever see their own practice data; the queue itself is built
// client-side (web/src/music/practice.ts) from this.

const practiceDays = 400 // how much log a GET returns

// practiceAt is the time a tap happened: the client's (offline taps arrive
// late) when plausible, else now.
func practiceAt(at int64) int64 {
	now := time.Now().Unix()
	if at <= 0 || at > now+300 || at < now-60*86400 {
		return now
	}
	return at
}

func cleanSection(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, utf8.RuneCountInString(s) <= 60 && !strings.ContainsAny(s, "\n\r")
}

func (s *server) getPractice(w http.ResponseWriter, r *http.Request) {
	today := r.URL.Query().Get("today")
	if today == "" {
		today = time.Now().Format("2006-01-02")
	}
	if !validDay(today) {
		writeErr(w, http.StatusBadRequest, "today must be YYYY-MM-DD")
		return
	}
	p, err := s.st.Practice(r.Context(), member(r), today, time.Now().Unix()-practiceDays*86400)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *server) postRating(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Song    int64  `json:"song"`
		Section string `json:"section"`
		Rating  int    `json:"rating"`
		Seconds int    `json:"seconds"`
		At      int64  `json:"at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	sec, ok := cleanSection(req.Section)
	if !ok || req.Rating < store.Again || req.Rating > store.Easy || req.Seconds < 0 || req.Seconds > 6*3600 {
		writeErr(w, http.StatusBadRequest, "bad section, rating or seconds")
		return
	}
	m := member(r)
	if err := s.st.PracticeSong(r.Context(), m.Workspace.ID, req.Song); err != nil {
		practiceErr(w, err)
		return
	}
	it, id, err := s.st.RatePractice(r.Context(), m, req.Song, sec, req.Rating, req.Seconds, practiceAt(req.At))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": it, "id": id})
}

func (s *server) postDrill(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Song    int64  `json:"song"`
		Section string `json:"section"`
		Change  string `json:"change"`
		BPM     int    `json:"bpm"`
		Count   int    `json:"count"`
		Seconds int    `json:"seconds"`
		At      int64  `json:"at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	sec, ok := cleanSection(req.Section)
	ch := strings.TrimSpace(req.Change)
	if !ok || ch == "" || utf8.RuneCountInString(ch) > 40 || !strings.Contains(ch, ">") ||
		req.BPM < 0 || req.BPM > 300 || req.Count < 0 || req.Count > 1000 || req.Seconds < 1 || req.Seconds > 600 {
		writeErr(w, http.StatusBadRequest, "bad section, change, bpm, count or seconds")
		return
	}
	m := member(r)
	if err := s.st.PracticeSong(r.Context(), m.Workspace.ID, req.Song); err != nil {
		practiceErr(w, err)
		return
	}
	id, err := s.st.LogDrill(r.Context(), m, req.Song, sec, ch, req.BPM, req.Count, req.Seconds, practiceAt(req.At))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id})
}

func (s *server) deletePractice(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad id")
		return
	}
	if err := s.st.UndoPractice(r.Context(), member(r), id); err != nil {
		practiceErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func practiceErr(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	serverErr(w, err)
}
