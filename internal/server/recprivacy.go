package server

import (
	"context"
	"errors"
	"net/http"
	"slices"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Private until shared (DESIGN §9). A new recording is its uploader's own
// round ("eigen ronde"): only the uploader and the members they invited to
// help ("meekijken") see it, everywhere: lists, the recording, its audio,
// peaks, proxy and renders, comments, takes, its condensed version and the
// live channel. "Delen met band" makes it the band's (and marks it unread for
// everyone); the uploader can take it back into their own round.
//
//	POST /api/recordings/{id}/share     {band: true|false}   uploader only
//	PUT  /api/recordings/{id}/helpers   {members: [id...]}   uploader only
//	POST /api/recordings/{id}/seen                            the unread marker
//	GET  /api/recordings/unread         {count, latest: [{id, name, day}] (the newest two)}
//
// Every check goes through s.recording (404 for what you may not see, so a
// private round's existence does not leak) or the store's SQL filter.

// rootOf is the recording itself, or the parent of a condensed version.
func (s *server) rootOf(ctx context.Context, ws int64, rec store.Recording) (store.Recording, error) {
	if rec.Parent == 0 {
		return rec, nil
	}
	return s.st.Recording(ctx, ws, rec.Parent)
}

// audienceOf: who may hear about changes to rec on the live channel (nil: the band).
func (s *server) audienceOf(ctx context.Context, ws int64, rec store.Recording) func(int64) bool {
	root, err := s.rootOf(ctx, ws, rec)
	if err != nil {
		return func(int64) bool { return false }
	}
	if rec.State == "uploading" {
		up := rec.Uploader
		return func(id int64) bool { return id == up }
	}
	if root.ReleaseMaster {
		members, _ := s.st.Members(ctx, ws)
		allowed := map[int64]bool{}
		for _, m := range members {
			if m.Tier == store.TierLid && root.VisibleTo(m.ID) {
				allowed[m.ID] = true
			}
		}
		return func(id int64) bool { return allowed[id] }
	}
	if root.Visibility != "private" {
		return nil
	}
	return root.VisibleTo
}

// recAudience sets this request's live audience to rec's.
func (s *server) recAudience(w http.ResponseWriter, r *http.Request, rec store.Recording) {
	liveAudience(w, s.audienceOf(r.Context(), member(r).Workspace.ID, rec))
	if forAanhang(rec) {
		liveToAanhang(w)
	}
}

// forAanhang: aanhang may hear live events about rec, a published take of
// the band marked for them (never a condensed version, an upload or a
// private round); every other recording event stays with the players.
func forAanhang(rec store.Recording) bool { return rec.Parent == 0 && rec.ForAanhangOK() }

func (s *server) shareRecording(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Band *bool  `json:"band"`
		Rev  *int64 `json:"rev"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	if q.Band == nil {
		writeErr(w, http.StatusBadRequest, "band required")
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	switch {
	case rec.Parent != 0:
		writeErr(w, http.StatusBadRequest, "a condensed version follows its recording")
		return
	case rec.Uploader != m.ID:
		writeErr(w, http.StatusForbidden, "only the uploader shares a recording")
		return
	case rec.State == "uploading":
		writeErr(w, http.StatusConflict, "upload not complete")
		return
	case *q.Band && rec.Origin == store.OriginLes:
		writeErr(w, http.StatusBadRequest, "a lesson stays personal")
		return
	}
	before := s.audienceOf(r.Context(), m.Workspace.ID, rec)
	var rev int64
	if q.Rev != nil {
		if *q.Rev <= 0 {
			writeErr(w, http.StatusBadRequest, "invalid revision")
			return
		}
		rev = *q.Rev
	}
	if err := s.st.ChangeAudience(r.Context(), m.Workspace.ID, rec.ID, *q.Band, rev); err != nil {
		if errors.Is(err, store.ErrConflict) {
			writeErr(w, http.StatusConflict, "stale recording")
			return
		}
		serverErr(w, err)
		return
	}
	if *q.Band {
		rec.Visibility = "band"
		s.recAudience(w, r, rec) // release masters stay with the lids
	} else {
		liveAudience(w, before) // those who could see it drop it
		if forAanhang(rec) {
			liveToAanhang(w)
		}
	}
	s.writeRecording(w, r, rec.ID)
}

func (s *server) setHelpers(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Members []int64 `json:"members"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if rec.Parent != 0 {
		writeErr(w, http.StatusBadRequest, "a condensed version follows its recording")
		return
	}
	if rec.Uploader != m.ID {
		writeErr(w, http.StatusForbidden, "only the uploader invites helpers")
		return
	}
	if rec.ReleaseMaster {
		writeErr(w, http.StatusBadRequest, "release master has no helpers")
		return
	}
	if len(q.Members) > 100 {
		writeErr(w, http.StatusBadRequest, "too many members")
		return
	}
	err := s.st.SetHelpers(r.Context(), m.Workspace.ID, rec.ID, rec.Uploader, q.Members)
	if errors.Is(err, store.ErrNotFound) {
		writeErr(w, http.StatusBadRequest, "unknown member")
		return
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	// Old and new helpers both hear about it (one gains, the other loses it).
	old := rec.Helpers
	now := slices.Clone(q.Members)
	if rec.Visibility == "private" {
		up := rec.Uploader
		liveAudience(w, func(id int64) bool { return id == up || slices.Contains(old, id) || slices.Contains(now, id) })
	} else {
		liveAudience(w, nil)
	}
	s.writeRecording(w, r, rec.ID)
}

func (s *server) recordingSeen(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	liveAudience(w, func(int64) bool { return false }) // nobody else's business
	if err := s.st.MarkRecordingSeen(r.Context(), member(r), rec.ID); err != nil {
		serverErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) unreadRecordings(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	n, err := s.st.UnreadRecordings(r.Context(), m.Workspace.ID, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	latest := []store.UnreadRecording{}
	if n > 0 {
		if latest, err = s.st.LatestUnreadRecordings(r.Context(), m.Workspace.ID, m.ID, 2); err != nil {
			serverErr(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": n, "latest": latest})
}
