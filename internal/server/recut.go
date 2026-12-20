package server

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Knip aanpassen (K27, docs/UX.md): fix where a take starts or ends from the
// take itself. The routes hang on the take's id, so the source (often the
// uploader's private round) is named only to its uploader.
//
//	GET  /api/recordings/{take}/recut  source uploader -> {source, rev, duration, chapter, prev_end, next_start, proxy}
//	POST /api/recordings/{take}/recut  {rev, start, end, song?} or {rev, title} -> {state, render?, job?, rev, take}
//	PUT  /api/recordings/{id}/master   {master} lid -> the recording
//
// Klaar moves only that chapter's edges in the source (a new source
// revision, like any edit) and republishes only that take: same id, its
// conversation, favourites and ratings stay, timed comments move with the
// start (store.ReplaceTake).

func (s *server) recutRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/recordings/{id}/recut", s.auth(s.recEnabled(s.getRecut)))
	mux.Handle("POST /api/recordings/{id}/recut", s.auth(s.recEnabled(s.postRecut)))
	mux.Handle("PUT /api/recordings/{id}/master", s.auth(s.recEnabled(s.putMaster)))
	mux.Handle("GET /api/recordings/strook", s.auth(s.recEnabled(s.getStrook)))
}

type recutChapter struct {
	ID    string  `json:"id"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Title string  `json:"title"`
	Song  int64   `json:"song,omitempty"`
}

type recutView struct {
	Source    int64        `json:"source"`
	Rev       int64        `json:"rev"`
	Duration  float64      `json:"duration"`
	Chapter   recutChapter `json:"chapter"`
	PrevEnd   float64      `json:"prev_end"`
	NextStart float64      `json:"next_start"`
	Proxy     bool         `json:"proxy"`
}

// recutSource finds the take's source and its chapter for the source's
// uploader; otherwise it writes the refusal. i: the chapter's index.
func (s *server) recutSource(w http.ResponseWriter, r *http.Request) (take, src store.Recording, chs []recChapter, i int, ok bool) {
	take, ok = s.recording(w, r)
	if !ok {
		return
	}
	ok = false
	if !take.Take {
		writeErr(w, http.StatusBadRequest, "not a take")
		return
	}
	m := member(r)
	gone := func() { writeJSON(w, http.StatusGone, map[string]string{"error": "source gone"}) }
	if take.Source == 0 {
		gone()
		return
	}
	src, err := s.st.Recording(r.Context(), m.Workspace.ID, take.Source)
	if errors.Is(err, store.ErrNotFound) {
		gone()
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	if src.Uploader != m.ID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only the uploader", "uploader": take.UploadedBy})
		return
	}
	json.Unmarshal(src.Chapters, &chs)
	i = -1
	for k, c := range chs {
		if c.ID == take.SourceChapter {
			i = k
		}
	}
	if i < 0 {
		gone()
		return
	}
	return take, src, chs, i, true
}

// recutBounds: how far the chapter's edges may move (its neighbours).
func recutBounds(src store.Recording, chs []recChapter, i int) (float64, float64) {
	prev, next := 0.0, src.Duration
	if i > 0 {
		prev = chs[i-1].End
	}
	if i+1 < len(chs) {
		next = chs[i+1].Start
	}
	return prev, next
}

func (s *server) getRecut(w http.ResponseWriter, r *http.Request) {
	_, src, chs, i, ok := s.recutSource(w, r)
	if !ok {
		return
	}
	c := chs[i]
	prev, next := recutBounds(src, chs, i)
	writeJSON(w, http.StatusOK, recutView{Source: src.ID, Rev: src.Rev, Duration: src.Duration,
		Chapter: recutChapter{ID: c.ID, Start: c.Start, End: c.End, Title: c.Title, Song: c.Song},
		PrevEnd: prev, NextStart: next, Proxy: src.Proxy != ""})
}

func (s *server) postRecut(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Rev   int64   `json:"rev"`
		Start float64 `json:"start"`
		End   float64 `json:"end"`
		Song  int64   `json:"song"`
		Title *string `json:"title"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	take, src, chs, i, ok := s.recutSource(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(src.ID)
	defer unlock()
	m := member(r)
	ctx := r.Context()
	if q.Rev != src.Rev {
		writeErr(w, http.StatusConflict, "stale")
		return
	}
	if !s.mayPublish(w, m, src, q.Rev) {
		return
	}
	if q.Title != nil {
		// A rename must not publish a withdrawn take or edits still waiting
		// in the source. Keep its exact boundaries, gain, marks and identity.
		c := chs[i]
		title := cleanName(*q.Title, 120)
		if c.Song != 0 || q.Song != 0 || title == "" || q.Start != 0 || q.End != 0 {
			writeErr(w, http.StatusBadRequest, "expected a name for an unlinked take")
			return
		}
		var skips []recSpan
		json.Unmarshal(src.Skips, &skips)
		plan := planTake(src, skips, c, s.derives("publish"))
		if take.Visibility != "band" || c.Omit || plan == nil || plan.spec.String() != take.SourceSpec {
			writeErr(w, http.StatusConflict, "review pending edits before renaming")
			return
		}
		q.Start, q.End = c.Start, c.End
		chs[i].Title = title
	}
	prev, next := recutBounds(src, chs, i)
	start, end := roundMS(q.Start), roundMS(q.End)
	if start < roundMS(prev) || end > roundMS(next) || start >= end {
		writeErr(w, http.StatusBadRequest, "the take must stay between its neighbours")
		return
	}
	if q.Song < 0 {
		writeErr(w, http.StatusBadRequest, "bad song")
		return
	}
	if q.Song != 0 {
		ids, err := s.st.SongIDs(ctx, m.Workspace.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		if !ids[q.Song] {
			writeErr(w, http.StatusBadRequest, "unknown song")
			return
		}
	}
	edited := chs[i]
	edited.Start, edited.End = start, end
	if q.Song != 0 && q.Song != edited.Song {
		edited.Song, edited.Version, edited.Item = q.Song, 0, nil
	}
	nc := append([]recChapter(nil), chs...)
	nc[i] = edited
	raw, _ := json.Marshal(nc)
	raw, err := s.tagChapters(ctx, m.Workspace.ID, raw, src.Chapters)
	if err != nil {
		serverErr(w, err)
		return
	}
	upd := src
	upd.Chapters = raw
	cur, err := s.st.UpdateRecording(ctx, m.Workspace.ID, m.ID, q.Rev, upd, store.Levels{})
	if errors.Is(err, store.ErrStale) {
		writeErr(w, http.StatusConflict, "stale")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.recAudience(w, r, cur)
	res, status, msg, err := s.publishChapters(ctx, m, cur, cur.Rev, edited.ID)
	switch {
	case err != nil:
		serverErr(w, err)
	case status != 0:
		writeErr(w, status, msg)
	default:
		writeJSON(w, http.StatusOK, map[string]any{"state": res.State, "render": res.Render, "job": res.Job, "rev": cur.Rev, "take": take.ID})
	}
}

// putMaster marks a take or an own loose recording as the band's master for
// a release (lids, as with the reference).
func (s *server) putMaster(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Master *bool `json:"master"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Master == nil {
		writeErr(w, http.StatusBadRequest, "master required")
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	switch {
	case m.Tier != store.TierLid:
		writeErr(w, http.StatusForbidden, "only band members pick the master")
		return
	case rec.Visibility != "band" || rec.Parent != 0 || rec.State == "uploading":
		writeErr(w, http.StatusBadRequest, "only what the band hears")
		return
	case !rec.Take && rec.Kind != store.KindHome && rec.Kind != store.KindStem:
		writeErr(w, http.StatusBadRequest, "a take or a recording of our own")
		return
	}
	if err := s.st.SetMaster(r.Context(), m.Workspace.ID, rec.ID, *q.Master); err != nil {
		storeErr(w, err)
		return
	}
	s.recAudience(w, r, rec)
	s.publishChanged(m.Workspace.ID, rec.ID)
	s.writeRecording(w, r, rec.ID)
}
