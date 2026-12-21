package server

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) releaseDraftRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/releases/audience", s.auth(s.releaseCount))
	mux.Handle("GET /api/band/releases/drafts", s.auth(s.releaseDrafts))
	mux.Handle("POST /api/band/releases/drafts", s.auth(s.releaseDrafts))
	mux.Handle("PUT /api/band/releases/drafts/{id}/edit", s.auth(s.releaseDrafts))
	mux.Handle("DELETE /api/band/releases/drafts/{id}", s.auth(s.releaseDrafts))
	mux.Handle("GET /api/me/releases/audience", s.auth(s.releaseCount))
	mux.Handle("GET /api/me/releases/drafts", s.auth(s.releaseDrafts))
	mux.Handle("POST /api/me/releases/drafts", s.auth(s.releaseDrafts))
	mux.Handle("PUT /api/me/releases/drafts/{id}/edit", s.auth(s.releaseDrafts))
	mux.Handle("DELETE /api/me/releases/drafts/{id}", s.auth(s.releaseDrafts))
}

func draftScope(r *http.Request) store.DraftScope {
	m := member(r)
	if strings.HasPrefix(r.URL.Path, "/api/me/") {
		return store.DraftScope{Account: m.Account}
	}
	return store.DraftScope{Band: m.Workspace.ID}
}

type releaseCounts struct {
	Aanhang   int `json:"aanhang"`
	Followers int `json:"followers"`
}

// Preview notices, not potential plays. Count each account once, even
// when a member of the aanhang also explicitly follows the band.
func (s *server) releaseCount(w http.ResponseWriter, r *http.Request) {
	ctx, scope, q := r.Context(), draftScope(r), r.URL.Query()
	x := store.Release{Band: scope.Band, Account: scope.Account, Audience: q.Get("audience"), IncludeFollowers: q.Get("include_followers") == "1", OwnWork: q.Get("own_work") == "1"}
	if !store.ValidAudience(x.Audience) || x.Account != 0 && x.Audience == store.AudAanhang {
		writeErr(w, 400, "invalid audience")
		return
	}
	writeJSON(w, 200, s.previewCounts(ctx, x))
}

func (s *server) previewCounts(ctx context.Context, x store.Release) releaseCounts {
	var counts releaseCounts
	for _, a := range s.st.Followers(ctx, store.FollowOwner{Band: x.Band, Card: x.Account}) {
		if x.Account != 0 {
			if a != x.Account && (x.OwnWork || x.Audience == store.AudScene && s.st.ReleaseCoversOn(ctx)) && s.st.CardChannelVisible(ctx, a, x.Account) {
				counts.Followers++
			}
			continue
		}
		tiers, err := s.st.AccountTiers(ctx, a)
		tier := tiers[x.Band]
		if err != nil || store.Full(tier) || !s.st.ReleaseInAudience(ctx, a, tier, x, x.OwnWork) {
			continue
		}
		if tier == store.TierAanhang {
			counts.Aanhang++
		} else {
			counts.Followers++
		}
	}
	return counts
}

func (s *server) releaseDrafts(w http.ResponseWriter, r *http.Request) {
	ctx, m, scope := r.Context(), member(r), draftScope(r)
	var id int64
	if r.Method == "GET" {
		ds, err := s.st.ReleaseDrafts(ctx, scope)
		if err != nil {
			serverErr(w, err)
			return
		}
		visible := ds[:0]
		for _, d := range ds {
			// A private upload in progress belongs to the uploader alone.
			if d.UploadID != 0 && !s.draftSource(ctx, m, scope, d) {
				d.UploadID = 0
			}
			if s.draftSource(ctx, m, scope, d) {
				visible = append(visible, d)
			}
		}
		writeJSON(w, 200, visible)
		return
	}
	if r.Method != "POST" {
		var ok bool
		id, ok = pathID(w, r)
		if !ok {
			return
		}
	}
	if r.Method == "DELETE" {
		at, ok := queryID(r, "updated_at")
		if !ok || at == 0 {
			writeErr(w, 400, "missing revision")
			return
		}
		if err := s.st.DeleteReleaseDraft(ctx, scope, id, at); err == store.ErrStale {
			writeErr(w, 409, "draft changed")
		} else if err != nil {
			storeErr(w, err)
		} else {
			w.WriteHeader(204)
		}
		return
	}
	var d store.ReleaseDraft
	if !readJSON(w, r, &d) {
		return
	}
	d.ID = id
	if (id == 0) != (d.UpdatedAt == 0) || d.UpdatedAt < 0 {
		writeErr(w, 400, "invalid revision")
		return
	}
	if !s.draftSource(ctx, m, scope, d) {
		writeErr(w, 404, "not found")
		return
	}
	if d.Fields.SongID != 0 {
		if _, err := s.st.Song(ctx, scope.Band, d.Fields.SongID); scope.Band == 0 || err != nil {
			writeErr(w, 404, "not found")
			return
		}
	}
	if reason := s.checkDraft(ctx, scope, d.Fields); reason != "" {
		refuseRelease(w, reason)
		return
	}
	creator := m.ID
	if scope.Account != 0 {
		creator = 0
	}
	saved, err := s.st.SaveReleaseDraft(ctx, scope, creator, d)
	if err == store.ErrStale {
		writeErr(w, 409, "draft changed")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	if id == 0 {
		writeJSON(w, 201, saved)
	} else {
		writeJSON(w, 200, saved)
	}
}

func (s *server) draftSource(ctx context.Context, m store.Member, owner store.DraftScope, d store.ReleaseDraft) bool {
	if d.UploadID < 0 || d.SourceID < 0 || d.UploadID > 0 && (d.SourceID != 0 || d.SourceKind != "file") {
		return false
	}
	switch d.SourceKind {
	case "file":
		if d.SourceID == 0 {
			if d.UploadID == 0 {
				return true
			}
			if owner.Account != 0 {
				rec, err := s.st.CardRecording(ctx, d.UploadID)
				return err == nil && rec.Account == m.Account && rec.State == "uploading"
			}
			rec, err := s.st.Recording(ctx, owner.Band, d.UploadID)
			return err == nil && rec.ReleaseMaster && rec.Uploader == m.ID && (rec.State == "uploading" || rec.Visibility == "private")
		}
	case "video":
		_, err := s.st.ReleaseVideo(ctx, store.Release{Band: owner.Band, Account: owner.Account, MediaID: d.SourceID, CreatedBy: m.ID})
		return err == nil
	case "take", "recording":
	default:
		return false
	}
	if owner.Account != 0 {
		rec, err := s.st.CardRecording(ctx, d.SourceID)
		return err == nil && rec.Account == owner.Account && rec.Shareable()
	}
	rec, err := s.st.Recording(ctx, owner.Band, d.SourceID)
	return err == nil && rec.ReleaseSource()
}

func (s *server) checkDraft(ctx context.Context, owner store.DraftScope, f store.DraftFields) string {
	size := utf8.RuneCountInString
	if size(f.Title) > releaseTitleMax || size(f.Note) > releaseNoteMax || len(f.Links) > 12 || len(f.Credits) > store.LineupMax+store.GuestCreditMax ||
		f.Work != "" && f.Work != "own" && f.Work != "cover" || size(f.Makers) > 200 || size(f.SourceName) > 255 ||
		f.Audience != "" && !store.ValidAudience(f.Audience) || f.Replies != "" && !store.ValidReplies(f.Replies) ||
		!store.ValidReleaseKind(f.Kind) || f.Day != "" && !validDay(f.Day) || f.ReleaseAt < 0 || f.ReleaseAt > 253402300799999 ||
		f.Cover != "" && f.Cover != "none" && f.Cover != "logo" && f.Cover != "image" {
		return "details"
	}
	fields := []string{f.Title, f.Note, f.SourceName, f.Makers}
	guests := 0
	for _, c := range f.Credits {
		if c.Card == 0 && c.Member == 0 {
			guests++
		}
		if guests > store.GuestCreditMax || size(c.Name) > 80 || size(c.Role) > 80 {
			return "details"
		}
		fields = append(fields, c.Name, c.Role)
	}
	for _, raw := range f.Links {
		if _, ok := releaseLink(raw); !ok {
			return "details"
		}
	}
	if owner.Account != 0 && s.cardQuote(ctx, owner.Account, fields...) || owner.Band != 0 && s.quotesAnySong(ctx, owner.Band, strings.Join(fields, "\n")) {
		return "lyrics"
	}
	return ""
}
