package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Following tells you (DESIGN §7.0.5, "Following and telling"). Volgen is
// one tap on a band's card, a release page or a Muzikantkaart; it is
// private: nobody sees who follows, and no response carries a count.
//
//	PUT /api/scene/follow/{band}      {on}  a band (social.go)
//	PUT /api/muzikanten/{id}/follow   {on}  a Muzikantkaart (by its id)
//
// A new release that a follower may hear makes one bell notice per owner
// per day (store.TellFollower): pushed to devices that chose "Nieuw van wie
// je volgt" (kind volgen, off by default; held at night), mailed when the
// person chose that kind for e-mail, and listed in the weekly digest. All
// at once, in the first version (band leader's decision, 18 Dec 2026).

func (s *server) followRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/muzikanten/{id}/follow", s.auth(s.cardFollow))
}

func (s *server) cardFollow(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	switch err := s.st.CardFollow(r.Context(), member(r).Account, id, req.On); {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusBadRequest, "that is your own card")
	case err != nil:
		serverErr(w, err)
	default:
		writeJSON(w, http.StatusOK, map[string]any{"on": req.On})
	}
}

// releaseAudience: the followers of x's band who may hear it now. The
// band's own lids and invallers are left out: a release of their own band
// is not news to them.
func (s *server) releaseAudience(ctx context.Context, x store.Release) map[int64]bool {
	out := map[int64]bool{}
	for _, a := range s.st.Followers(ctx, store.FollowOwner{Band: x.Band}) {
		tiers, err := s.st.AccountTiers(ctx, a)
		if err != nil || store.Full(tiers[x.Band]) {
			continue
		}
		if s.st.ReleaseShownTo(ctx, a, tiers[x.Band], x) {
			out[a] = true
		}
	}
	return out
}

// tellFollowers: release x is new to its band's followers who may hear it,
// except those in told (who could already hear it before an edit).
func (s *server) tellFollowers(ctx context.Context, x store.Release, told map[int64]bool) {
	if x.State != "live" || x.ReleaseAt != 0 {
		return
	}
	b, err := s.st.Band(ctx, x.Band)
	if err != nil {
		return
	}
	now := time.Now()
	for a := range s.releaseAudience(ctx, x) {
		if told[a] {
			continue
		}
		s.st.TellFollower(ctx, a, store.FollowOwner{Band: x.Band, Name: b.Name}, x.NoticeKind(now.UnixMilli()), x.ID, x.Title, now)
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
	}
}

// tellPostFollowers: post conv on band ws's channel is new to the band's
// followers who may read it (one notice per band per day, kind post). The
// notice, push and mail name the band and a fixed line, never the post's
// text. A post that announces a release tells nobody: the release did.
func (s *server) tellPostFollowers(ctx context.Context, ws, conv int64) {
	b, err := s.st.Band(ctx, ws)
	if err != nil {
		return
	}
	now := time.Now()
	for _, a := range s.st.Followers(ctx, store.FollowOwner{Band: ws}) {
		tiers, err := s.st.AccountTiers(ctx, a)
		if err != nil || store.Full(tiers[ws]) || !s.st.PostShownTo(ctx, a, conv) {
			continue
		}
		s.st.TellFollower(ctx, a, store.FollowOwner{Band: ws, Name: b.Name}, "post", 0, "", now)
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
	}
}

// A recommendation never grants access to the release. Repeat both
// audience checks when the listener opens the notification later.
func (s *server) tellRecFollowers(ctx context.Context, x store.Release, o store.FollowOwner, id int64) {
	now := time.Now()
	for _, a := range s.st.Followers(ctx, o) {
		tiers, err := s.st.AccountTiers(ctx, a)
		if err != nil || !s.st.ReleaseShownTo(ctx, a, tiers[x.Band], x) {
			continue
		}
		for _, rec := range s.st.Recs(ctx, a, x.ID, false, true) {
			if rec.ID != id || rec.Mine {
				continue
			}
			if s.st.TellRec(ctx, a, o, id, now) == nil {
				s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
			}
			break
		}
	}
}
