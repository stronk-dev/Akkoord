package server

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Recordings follow-ups (DESIGN §9): condensed versions, timed comments and
// favourite takes. All band-only, like the recordings themselves.
//
//	POST   /api/recordings                       {parent, cuts, duration, size} -> a condensed version (uploaded like any recording)
//	GET    /api/recordings/{id}/comments
//	POST   /api/recordings/{id}/comments         {at, body, parent?}
//	PUT    /api/recordings/{id}/comments/{cid}   {body}  (own only)
//	DELETE /api/recordings/{id}/comments/{cid}           (own only)
//	GET    /api/recordings/takes?song=N
//	PUT    /api/recordings/takes                 {song, recording, chapter}
//	DELETE /api/recordings/takes?song=N

const (
	maxCuts        = 4000
	maxCommentBody = 2000
)

// shortMeta validates the start of a condensed version's upload. On a refusal
// it writes the error and returns a recording with Parent 0.
func (s *server) shortMeta(w http.ResponseWriter, r *http.Request, q *recReq) (store.Recording, string) {
	m := member(r)
	p, err := s.st.Recording(r.Context(), m.Workspace.ID, q.Parent)
	if err == nil {
		if ok, cerr := s.st.CanSee(r.Context(), m.Workspace.ID, p, m.ID); cerr != nil {
			err = cerr
		} else if !ok {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) || err == nil && (p.State == "uploading" || p.Parent != 0) {
		writeErr(w, http.StatusBadRequest, "unknown recording")
		return store.Recording{}, ""
	}
	if err == nil && p.Pupil { // a pupil's take stays with the teacher (lessoninbox.go)
		writeErr(w, http.StatusForbidden, "a pupil's take stays with the teacher")
		return store.Recording{}, ""
	}
	if err != nil {
		serverErr(w, err)
		return store.Recording{}, ""
	}
	limit := p.Duration + durationSlack
	if len(q.Cuts) > maxCuts || !spansOK(len(q.Cuts), func(i int) (float64, float64) { return q.Cuts[i].Start, q.Cuts[i].End }, limit) {
		writeErr(w, http.StatusBadRequest, "cuts must be sorted, not overlapping and within the duration")
		return store.Recording{}, ""
	}
	if math.IsNaN(q.Duration) || q.Duration <= 0 || q.Duration > limit {
		writeErr(w, http.StatusBadRequest, "duration out of range")
		return store.Recording{}, ""
	}
	cuts := make([]recSpan, len(q.Cuts))
	for i, c := range q.Cuts {
		cuts[i] = recSpan{roundMS(c.Start), roundMS(c.End)}
	}
	rec := store.Recording{Name: p.Name, Day: p.Day, Part: p.Part, Parent: p.ID, Duration: roundMS(q.Duration)}
	rec.Cuts, _ = json.Marshal(cuts)
	return rec, ""
}

// dropShorts removes a recording's condensed versions (rows and files), except keep.
func (s *server) dropShorts(ctx context.Context, ws, parent, keep int64) {
	shorts, err := s.st.Shorts(ctx, ws, parent)
	if err != nil {
		return
	}
	for _, sh := range shorts {
		if sh.ID == keep {
			continue
		}
		if _, err := s.st.DeleteRecording(ctx, ws, sh.ID); err == nil {
			s.removeFiles(sh)
		}
	}
}

// ---------- timed comments ----------

// commentable loads a recording members can comment on (complete, not a condensed version).
func (s *server) commentable(w http.ResponseWriter, r *http.Request) (store.Recording, bool) {
	rec, ok := s.recording(w, r)
	if ok && (rec.State == "uploading" || rec.Parent != 0) {
		writeErr(w, http.StatusNotFound, "not found")
		return rec, false
	}
	if ok {
		s.recAudience(w, r, rec) // comments on a private round stay in the round
	}
	return rec, ok
}

func (s *server) listRecComments(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.commentable(w, r)
	if !ok {
		return
	}
	cs, err := s.st.RecComments(r.Context(), member(r), rec.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cs)
}

func cleanBody(s string) string {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\r\n", "\n"))
	if len([]rune(s)) > maxCommentBody {
		s = string([]rune(s)[:maxCommentBody])
	}
	return s
}

func (s *server) addRecComment(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.commentable(w, r)
	if !ok {
		return
	}
	var q struct {
		At     float64 `json:"at"`
		Body   string  `json:"body"`
		Parent int64   `json:"parent"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	m := member(r)
	c := store.RecComment{At: q.At, Body: cleanBody(q.Body)}
	if c.Body == "" {
		writeErr(w, http.StatusBadRequest, "empty comment")
		return
	}
	limit := float64(maxRecDuration)
	if rec.Duration > 0 {
		limit = rec.Duration + durationSlack
	}
	if q.Parent != 0 {
		p, err := s.st.RecComment(r.Context(), m, rec.ID, q.Parent)
		if err != nil || p.Parent != 0 {
			writeErr(w, http.StatusBadRequest, "reply to a comment of this recording")
			return
		}
		c.Parent, c.At = p.ID, p.At
	} else if math.IsNaN(q.At) || q.At < 0 || q.At > limit {
		writeErr(w, http.StatusBadRequest, "time out of range")
		return
	}
	c.At = roundMS(c.At)
	out, err := s.st.AddRecComment(r.Context(), m, rec.ID, c)
	if err != nil {
		serverErr(w, err)
		return
	}
	// Mentions, replies and the take's followers get a notice, as in any conversation.
	if conv, err := s.st.RecordingConv(r.Context(), m, rec.ID); err == nil {
		people, _ := s.st.People(r.Context(), m, conv)
		s.pingTold(r, s.st.NotifyMessage(r.Context(), m, conv, store.Message{ID: out.ID, Body: out.Body, Parent: out.Parent}, people))
	}
	writeJSON(w, http.StatusCreated, out)
}

func commentID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("cid"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return 0, false
	}
	return id, true
}

// ownComment: 404 when it does not exist, 403 when it is someone else's.
func (s *server) ownComment(w http.ResponseWriter, r *http.Request) (store.Recording, int64, bool) {
	rec, ok := s.commentable(w, r)
	if !ok {
		return rec, 0, false
	}
	cid, ok := commentID(w, r)
	if !ok {
		return rec, 0, false
	}
	m := member(r)
	c, err := s.st.RecComment(r.Context(), m, rec.ID, cid)
	switch {
	case errors.Is(err, store.ErrNotFound) || err == nil && c.Deleted:
		writeErr(w, http.StatusNotFound, "not found")
		return rec, 0, false
	case err != nil:
		serverErr(w, err)
		return rec, 0, false
	case c.Member != m.ID:
		writeErr(w, http.StatusForbidden, "only your own comments")
		return rec, 0, false
	}
	return rec, cid, true
}

func (s *server) editRecComment(w http.ResponseWriter, r *http.Request) {
	rec, cid, ok := s.ownComment(w, r)
	if !ok {
		return
	}
	var q struct {
		Body string `json:"body"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	body := cleanBody(q.Body)
	if body == "" {
		writeErr(w, http.StatusBadRequest, "empty comment")
		return
	}
	c, err := s.st.EditRecComment(r.Context(), member(r), rec.ID, cid, body)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, c)
}

func (s *server) deleteRecComment(w http.ResponseWriter, r *http.Request) {
	rec, cid, ok := s.ownComment(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteRecComment(r.Context(), member(r), rec.ID, cid); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- favourite takes ----------

func (s *server) listTakes(w http.ResponseWriter, r *http.Request) {
	song, _ := strconv.ParseInt(r.URL.Query().Get("song"), 10, 64)
	m := member(r)
	ts, err := s.st.Takes(r.Context(), m.Workspace.ID, max(song, 0), m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ts)
}

func (s *server) setTake(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Song      int64  `json:"song"`
		Recording int64  `json:"recording"`
		Chapter   string `json:"chapter"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	m := member(r)
	rec, err := s.st.Recording(r.Context(), m.Workspace.ID, q.Recording)
	if err == nil {
		if ok, cerr := s.st.CanSee(r.Context(), m.Workspace.ID, rec, m.ID); cerr != nil {
			err = cerr
		} else if !ok {
			err = store.ErrNotFound
		}
	}
	if errors.Is(err, store.ErrNotFound) || err == nil && (rec.State == "uploading" || rec.Parent != 0) {
		writeErr(w, http.StatusBadRequest, "unknown recording")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	var chs []recChapter
	json.Unmarshal(rec.Chapters, &chs)
	found := false
	for _, c := range chs {
		if c.ID != "" && c.ID == q.Chapter && c.Song == q.Song && q.Song != 0 {
			found = true
		}
	}
	if !found {
		writeErr(w, http.StatusBadRequest, "no chapter of that song with that id")
		return
	}
	if err := s.st.SetTake(r.Context(), m, q.Song, rec.ID, q.Chapter); err != nil {
		serverErr(w, err)
		return
	}
	s.recAudience(w, r, rec)
	ts, err := s.st.Takes(r.Context(), m.Workspace.ID, q.Song, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ts)
}

func (s *server) clearTake(w http.ResponseWriter, r *http.Request) {
	song, err := strconv.ParseInt(r.URL.Query().Get("song"), 10, 64)
	if err != nil || song <= 0 {
		writeErr(w, http.StatusBadRequest, "song required")
		return
	}
	if err := s.st.ClearTake(r.Context(), member(r), song); err != nil {
		serverErr(w, err)
		return
	}
	liveAudience(w, nil) // names no recording
	w.WriteHeader(http.StatusNoContent)
}
