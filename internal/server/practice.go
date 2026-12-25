package server

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Practice (docs/UX.md §4d): a personal work list and chord-change drill
// scores. Members only ever see their own practice data.

const practiceDays = 400 // how much drill history a GET returns

// practiceAt is the time a drill happened: the client's (offline drills
// arrive late) when plausible, else now.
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

// shapesOK: vorm keys as music/vorm.ts writes them ("guitar:x.3.2.0.1.0"),
// joined by | (a pair) or > (a loop).
func shapesOK(v string) bool {
	if len(v) > 2000 {
		return false
	}
	for _, c := range v {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || strings.ContainsRune(":.x|>-", c)) {
			return false
		}
	}
	return true
}

func (s *server) postDrill(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Song    int64  `json:"song"`
		Sheet   int64  `json:"sheet"`
		Section string `json:"section"`
		Kind    string `json:"kind"`
		Change  string `json:"change"`
		Shapes  string `json:"shapes"`
		BPM     int    `json:"bpm"`
		Count   int    `json:"count"`
		Seconds int    `json:"seconds"`
		At      int64  `json:"at"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Kind == "" {
		req.Kind = "drill"
	}
	sec, ok := cleanSection(req.Section)
	ch := strings.TrimSpace(req.Change)
	if !ok || ch == "" || utf8.RuneCountInString(ch) > 200 || strings.ContainsAny(ch, "\n\r") || !shapesOK(req.Shapes) ||
		(req.Kind != "drill" && req.Kind != "reeks" && req.Kind != "mix") || req.Song < 0 || req.Sheet < 0 ||
		req.BPM < 0 || req.BPM > 300 || req.Count < 0 || req.Count > 1000 || req.Seconds < 1 || req.Seconds > 1800 {
		writeErr(w, http.StatusBadRequest, "bad section, kind, change, shapes, bpm, count or seconds")
		return
	}
	m := member(r)
	if req.Song > 0 {
		if err := s.st.PracticeSong(r.Context(), m.Workspace.ID, req.Song); err != nil {
			practiceErr(w, err)
			return
		}
	}
	if req.Sheet > 0 {
		if _, err := s.st.SheetFor(r.Context(), m.Workspace.ID, m.Account, req.Sheet); err != nil {
			practiceErr(w, err)
			return
		}
	}
	id, err := s.st.LogDrill(r.Context(), m, store.PracticeEntry{Song: req.Song, Sheet: req.Sheet, Section: sec, Kind: req.Kind,
		Change: ch, Shapes: req.Shapes, BPM: req.BPM, Count: req.Count, Seconds: req.Seconds, At: practiceAt(req.At)})
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id})
}

func workNote(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, utf8.RuneCountInString(s) <= 200 && !strings.ContainsAny(s, "\n\r")
}

func workID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusBadRequest, "bad id")
		return 0, false
	}
	return id, true
}

// postWork accepts one visible source and optional private part or change.
func (s *server) postWork(w http.ResponseWriter, r *http.Request) {
	var req struct {
		store.WorkSource
		Note string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	src, ok := cleanWork(req.WorkSource)
	note, noteOK := workNote(req.Note)
	if !ok || !noteOK {
		writeErr(w, 400, "bad work target")
		return
	}
	if !s.takeHeard(w, r, src.Take) {
		return
	}
	it, created, err := s.st.AddWork(r.Context(), member(r), src, note)
	if err != nil {
		practiceErr(w, err)
		return
	}
	code := http.StatusOK
	if created {
		code = http.StatusCreated
	}
	writeJSON(w, code, it)
}

// patchWork edits the note, or ticks an item off / reopens it.
func (s *server) patchWork(w http.ResponseWriter, r *http.Request) {
	id, ok := workID(w, r)
	if !ok {
		return
	}
	var req struct {
		Note *string `json:"note"`
		Done *bool   `json:"done"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Note != nil {
		n, ok := workNote(*req.Note)
		if !ok {
			writeErr(w, http.StatusBadRequest, "bad note")
			return
		}
		req.Note = &n
	}
	it, err := s.st.UpdateWork(r.Context(), member(r), id, req.Note, req.Done)
	if err != nil {
		practiceErr(w, err)
		return
	}
	if req.Done != nil {
		s.learnTicked(r, it.Learn)
	}
	writeJSON(w, http.StatusOK, it)
}

func (s *server) deleteWork(w http.ResponseWriter, r *http.Request) {
	id, ok := workID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteWork(r.Context(), member(r), id); errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "a Leerlijst song is ticked off, not removed")
		return
	} else if err != nil {
		practiceErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// putWorkOrder sets the order of the open items.
func (s *server) putWorkOrder(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []int64 `json:"ids"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.IDs) > 1000 {
		writeErr(w, http.StatusBadRequest, "too many ids")
		return
	}
	if err := s.st.OrderWork(r.Context(), member(r), req.IDs); err != nil {
		serverErr(w, err)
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

func cleanWork(src store.WorkSource) (store.WorkSource, bool) {

	var ok bool
	src.Section, ok = cleanSection(src.Section)

	for _, field := range []*string{&src.Part, &src.PartLabel, &src.Instrument, &src.Change} {
		v, valid := workNote(*field)
		*field = v
		if !valid {
			return src, false
		}
	}
	pair := strings.Split(src.Change, ">")
	if !ok || src.Song < 0 || src.Sheet < 0 || (src.Song == 0) == (src.Sheet == 0) ||
		(src.Sheet != 0 && (src.Part != "" || src.Section != "")) ||
		(src.Part == "") != (src.PartLabel == "") || src.Part == "" && src.Instrument != "" ||
		src.Change != "" && (len(pair) != 2 || pair[0] == "" || pair[1] == "") ||
		src.Shapes != "" && (src.Change == "" || !shapesOK(src.Shapes) || strings.Count(src.Shapes, "|") != 1) {
		return src, false
	}
	// A take moment (M45): a span of at most ten minutes on a take of a song.
	if src.Take != 0 || src.Start != 0 || src.End != 0 {
		if src.Take <= 0 || src.Song == 0 || src.Change != "" || !(src.Start >= 0) || !(src.End > src.Start) || src.End-src.Start > 600 || src.End > 86400 {
			return src, false
		}
		src.Start, src.End = math.Round(src.Start*10)/10, math.Round(src.End*10)/10
	}
	return src, true
}

func (s *server) syncWork(w http.ResponseWriter, r *http.Request) {
	var e store.WorkEdit
	if !readJSON(w, r, &e) {
		return
	}
	ok := true
	switch e.Action {
	case "add":
		e.Src, ok = cleanWork(e.Src)
	case "note", "tick", "remove":
		ok = e.ID > 0
	case "order":
		ok = len(e.IDs) <= 1000 && len(e.BeforeIDs) <= 1000
	default:
		ok = false
	}
	note, noteOK := workNote(e.Note)
	_, beforeOK := workNote(e.BeforeNote)
	if !ok || !noteOK || !beforeOK || len(e.Token) < 16 || len(e.Token) > 64 {
		writeErr(w, 400, "bad work edit")
		return
	}
	e.Note = note
	if e.Action == "add" && !s.takeHeard(w, r, e.Src.Take) {
		return
	}
	it, err := s.st.SyncWork(r.Context(), member(r), e)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, 409, "work changed")
		return
	}
	if err != nil {
		practiceErr(w, err)
		return
	}
	if it != nil && e.Action == "tick" {
		s.learnTicked(r, it.Learn)
	}
	writeJSON(w, 200, map[string]any{"item": it})
}

// learnTicked: a tick on a Leerlijst song whose progress the band sees
// changes the count on Band → Leden; a private list tells nobody.
func (s *server) learnTicked(r *http.Request, list int64) {
	if list != 0 && s.st.LearnShared(r.Context(), member(r).Workspace.ID, list) {
		s.lineupChanged(r)
	}
}

// takeHeard reports whether the member may hear the take a werklijst item
// points at (M45): none, or one visible to them under the recordings rule;
// else it answers 404, the same as a take that does not exist.
func (s *server) takeHeard(w http.ResponseWriter, r *http.Request, take int64) bool {
	if take == 0 {
		return true
	}
	ok, err := s.st.RecordingVisible(r.Context(), take, member(r))
	if err != nil {
		writeErr(w, 500, "take check failed")
		return false
	}
	if !ok {
		writeErr(w, 404, "take not found")
	}
	return ok
}
