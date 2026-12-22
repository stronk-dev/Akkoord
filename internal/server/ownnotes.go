package server

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Own kanttekeningen (P61 A/B, DESIGN §4d): a member's private note at one
// place in one version of a song. Every route works on the caller's own
// notes only: another member's id is not found, and nothing tells anyone
// else that a note exists. Changes reach only the author's own pages.
//
//	GET    /api/margin/{song}                 my notes on the song (all its versions)
//	POST   /api/margin/{song}       {rev_id, from, to, whole, text}: the version row is rev_id's
//	PUT    /api/margin/{song}/{id}  {base, rev_id, from, to, whole, text}  409 {current} on a stale base
//
// A note lists row (its version row) and band (that row is the Bandversie now).
//	DELETE /api/margin/{song}/{id}

func marginIDs(r *http.Request) (song, id int64, ok bool) {
	song, err := strconv.ParseInt(r.PathValue("song"), 10, 64)
	if err != nil || song <= 0 {
		return 0, 0, false
	}
	if p := r.PathValue("id"); p != "" {
		id, err = strconv.ParseInt(p, 10, 64)
		if err != nil || id <= 0 {
			return 0, 0, false
		}
	}
	return song, id, true
}

func (s *server) marginErr(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrBadAnchor):
		writeErr(w, http.StatusBadRequest, "not a revision of this song")
	default:
		serverErr(w, err)
	}
	return false
}

// readMargin reads a note; text is trimmed to one line of at most 200 characters.
func readMargin(w http.ResponseWriter, r *http.Request) (store.MarginNote, int64, bool) {
	var in struct {
		Base  int64  `json:"base"`
		RevID int64  `json:"rev_id"`
		From  int64  `json:"from"`
		To    int64  `json:"to"`
		Whole bool   `json:"whole"`
		Text  string `json:"text"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if !readJSON(w, r, &in) {
		return store.MarginNote{}, 0, false
	}
	text := strings.Join(strings.Fields(in.Text), " ")
	if text == "" || utf8.RuneCountInString(text) > 200 || in.RevID <= 0 || in.From < 0 || in.To < in.From || in.To > 100000 {
		writeErr(w, http.StatusBadRequest, "invalid note")
		return store.MarginNote{}, 0, false
	}
	return store.MarginNote{RevID: in.RevID, From: in.From, To: in.To, Whole: in.Whole, Text: text}, in.Base, true
}

func (s *server) getMargin(w http.ResponseWriter, r *http.Request) {
	song, _, ok := marginIDs(r)
	if !ok {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	m := member(r)
	ns, err := s.st.MarginNotes(r.Context(), m.Workspace.ID, song, m.ID)
	if s.marginErr(w, err) {
		writeJSON(w, http.StatusOK, ns)
	}
}

func (s *server) addMargin(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	liveAudience(w, func(id int64) bool { return id == m.ID })
	song, _, ok := marginIDs(r)
	if !ok {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	n, _, ok := readMargin(w, r)
	if !ok {
		return
	}
	n, err := s.st.AddMarginNote(r.Context(), m.Workspace.ID, song, m.ID, n)
	if s.marginErr(w, err) {
		writeJSON(w, http.StatusOK, n)
	}
}

func (s *server) putMargin(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	liveAudience(w, func(id int64) bool { return id == m.ID })
	song, id, ok := marginIDs(r)
	if !ok || id == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	n, base, ok := readMargin(w, r)
	if !ok {
		return
	}
	n, err := s.st.UpdateMarginNote(r.Context(), m.Workspace.ID, song, m.ID, id, base, n)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale", "current": n})
		return
	}
	if s.marginErr(w, err) {
		writeJSON(w, http.StatusOK, n)
	}
}

func (s *server) deleteMargin(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	liveAudience(w, func(id int64) bool { return id == m.ID })
	song, id, ok := marginIDs(r)
	if !ok || id == 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if s.marginErr(w, s.st.DeleteMarginNote(r.Context(), m.Workspace.ID, song, m.ID, id)) {
		w.WriteHeader(http.StatusNoContent)
	}
}
