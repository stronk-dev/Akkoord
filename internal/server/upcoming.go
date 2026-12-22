package server

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// This is deliberately separate from releaseView. Titles, artwork and
// timing may be announced before a release. Tracks, notes, credits, audio,
// video and conversations still go through visibleRelease.
type upcomingView struct {
	ID        int64  `json:"id"`
	Band      int64  `json:"band"`
	Card      int64  `json:"card,omitempty"`
	BandName  string `json:"band_name"`
	Title     string `json:"title"`
	Page      string `json:"page"`
	Cover     string `json:"cover_url,omitempty"`
	ReleaseAt int64  `json:"release_at"`
	Premiere  bool   `json:"premiere,omitempty"`
	ServerNow int64  `json:"server_now"`
	Reminded  bool   `json:"reminded"`
}

func (s *server) announcedTo(ctx context.Context, acct int64, tiers map[int64]string, x store.Release) bool {
	if acct == 0 || !x.Announce || x.ReleaseAt == 0 || x.Account == acct || tiers[x.Band] == store.TierLid {
		return false
	}
	// Evaluate the current source, audience, opt-outs and blocks as if the
	// release were live. Never use this local copy to serve media.
	x.ReleaseAt = 0
	return s.st.ReleaseShownTo(ctx, acct, tiers[x.Band], x)
}

func (s *server) upcomingOut(ctx context.Context, acct int64, x store.Release) (upcomingView, error) {
	id := strconv.FormatInt(x.ID, 10)
	v := upcomingView{ID: x.ID, Band: x.Band, Title: x.Title, ReleaseAt: x.ReleaseAt, Premiere: x.Premiere, ServerNow: s.now().UnixMilli(), Reminded: s.st.ReleaseReminder(ctx, x.ID, acct)}
	if x.Band != 0 {
		b, err := s.st.Band(ctx, x.Band)
		if err != nil {
			return v, err
		}
		v.BandName = b.Name
		v.Page = "/scene/bands/" + strconv.FormatInt(x.Band, 10) + "/r/" + id
	} else {
		c, err := s.st.Card(ctx, x.Account)
		if err != nil {
			return v, err
		}
		v.BandName, v.Card = c.Name, c.ID
		v.Page = musicianPath(c.ID) + "/r/" + id
	}
	if x.Cover == "image" && x.CoverV != 0 || x.Cover == "logo" && x.Band != 0 {
		v.Cover = "/api/releases/" + id + "/upcoming/cover"
	}
	return v, nil
}

func (s *server) upcomingList(ctx context.Context, acct, band int64, public bool) ([]upcomingView, error) {
	var tiers map[int64]string
	if !public {
		var err error
		tiers, err = s.st.AccountTiers(ctx, acct)
		if err != nil {
			return nil, err
		}
	}
	out := []upcomingView{}
	var at, id int64
	for {
		rows, err := s.st.UpcomingCandidates(ctx, band, at, id)
		if err != nil {
			return nil, err
		}
		for _, x := range rows {
			at, id = x.ReleaseAt, x.ID
			if public {
				if x.Audience != store.AudPublic || band == 0 {
					continue
				}
				if _, ok := s.publicCandidate(ctx, band, x.ID, true); !ok {
					continue
				}
				out = append(out, upcomingView{ID: x.ID, Title: x.Title, ReleaseAt: x.ReleaseAt, Premiere: x.Premiere, Cover: x.Cover})
			} else if s.announcedTo(ctx, acct, tiers, x) {
				v, err := s.upcomingOut(ctx, acct, x)
				if err != nil {
					return nil, err
				}
				out = append(out, v)
			}
			if len(out) == 12 {
				return out, nil
			}
		}
		if len(rows) < store.FeedBatch {
			return out, nil
		}
	}
}

func (s *server) upcomingFor(w http.ResponseWriter, r *http.Request) (store.Release, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Release{}, false
	}
	ctx, acct := r.Context(), member(r).Account
	x, err := s.st.ReleaseByID(ctx, id)
	tiers, e := s.st.AccountTiers(ctx, acct)
	if err != nil || e != nil || !s.announcedTo(ctx, acct, tiers, x) {
		writeErr(w, 404, "not found")
		return store.Release{}, false
	}
	return x, true
}

func (s *server) upcomingRelease(w http.ResponseWriter, r *http.Request) {
	x, ok := s.upcomingFor(w, r)
	if !ok {
		return
	}
	v, err := s.upcomingOut(r.Context(), member(r).Account, x)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) setReminder(w http.ResponseWriter, r *http.Request) {
	x, ok := s.upcomingFor(w, r)
	if !ok {
		return
	}
	var body struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.On == nil {
		writeErr(w, 400, "missing choice")
		return
	}
	if err := s.st.SetReleaseReminder(r.Context(), x, member(r).Account, *body.On); err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"reminded": *body.On})
}

func (s *server) upcomingCover(w http.ResponseWriter, r *http.Request) {
	if x, ok := s.upcomingFor(w, r); ok {
		s.serveAnnouncementCover(w, r, x)
	}
}

func (s *server) publicUpcomingCover(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.publicBand(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	c, ok := s.publicCandidate(r.Context(), ws, id, true)
	if err != nil || !ok {
		notFoundPage(w, r)
		return
	}
	s.serveAnnouncementCover(w, r, c.x)
}

func (s *server) publicUpcoming(ctx context.Context, ws int64, slug string) []publicRel {
	rows, err := s.upcomingList(ctx, 0, ws, true)
	if err != nil {
		return nil
	}
	var out []publicRel
	for _, x := range rows {
		at := time.UnixMilli(x.ReleaseAt)
		date := nlDate(at.Format(time.DateOnly)) + " · " + at.Format("15:04 MST")
		if x.Premiere {
			date = "Première · " + date
		}
		id := strconv.FormatInt(x.ID, 10)
		rel := publicRel{Title: x.Title, Date: date, Href: "/scene/bands/" + strconv.FormatInt(ws, 10) + "/r/" + id}
		if x.Cover == "image" || x.Cover == "logo" {
			rel.Cover = "/p/" + slug + "/r/" + id + "/upcoming-cover"
		}
		out = append(out, rel)
	}
	return out
}
