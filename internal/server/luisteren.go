package server

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) listenRoutes(mux *http.ServeMux) {
	mux.Handle("PUT /api/releases/{id}/recommend", s.auth(s.recommend))
	mux.Handle("DELETE /api/releases/{id}/recommend/{rec}", s.auth(s.withdrawRec))
	mux.Handle("GET /api/scene/luisteren", s.auth(s.luisteren))
	mux.Handle("PUT /api/releases/{id}/offline", s.auth(s.setOfflineRelease))
	mux.Handle("GET /api/releases/{id}/offline", s.auth(s.offlineAudio))
	mux.Handle("GET /api/scene/luisteren/offline", s.auth(s.offlineList))
	mux.Handle("PUT /api/releases/{id}/save", s.auth(s.saveRelease))
}

func (s *server) saveRelease(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On == nil {
		writeErr(w, 400, "on required")
		return
	}
	if err := s.st.SaveRelease(r.Context(), member(r).Account, id, *req.On); err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"saved": *req.On})
}

type listenItem struct {
	releaseView
	Region string   `json:"region,omitempty"`
	Genres []string `json:"genres,omitempty"`
}
type listenPage struct {
	Supporters []store.AanhangFollow `json:"supporters,omitempty"`
	Items      []listenItem          `json:"items"`
	Before     string                `json:"before,omitempty"`
	Discover   bool                  `json:"public_discover,omitempty"`
	Local      bool                  `json:"local,omitempty"`
}
type listenFilter struct {
	part, region, genre, kind string
	at, id                    int64
	size                      int
}

func (f *listenFilter) cursor(before string) bool {
	if before == "" {
		return true
	}
	a, b, _ := strings.Cut(before, ".")
	var err, errID error
	f.at, err = strconv.ParseInt(a, 10, 64)
	f.id, errID = strconv.ParseInt(b, 10, 64)
	return err == nil && errID == nil && f.at > 0 && f.id > 0
}

func (f listenFilter) matchesGenre(genres []string) bool {
	if f.genre == "" {
		return true
	}
	for _, g := range genres {
		if strings.EqualFold(g, f.genre) {
			return true
		}
	}
	return false
}

func (s *server) luisteren(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := listenFilter{part: q.Get("part"), region: q.Get("region"), genre: strings.TrimSpace(q.Get("genre")), kind: q.Get("kind"), size: 20}
	if f.part == "" {
		f.part = "volg"
	}
	if f.part == "binnenkort" {
		items, err := s.upcomingList(r.Context(), member(r).Account, 0, false)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"items": items})
		return
	}
	if f.part == "live" {
		writeJSON(w, 200, listenPage{Items: []listenItem{}})
		return
	}
	if !store.ValidReleaseKind(f.kind) || len(f.genre) > 120 || len(f.region) > 80 {
		writeErr(w, 400, "invalid filter")
		return
	}
	if !f.cursor(q.Get("before")) {
		writeErr(w, 400, "invalid cursor")
		return
	}
	out, err := s.listeningPage(r.Context(), member(r), f)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, out)
}

// Continue past hidden rows until a full visible page is found. Both cursor
// values come from the last visible release, never from a skipped one.
func (s *server) listeningPage(ctx context.Context, m store.Member, f listenFilter) (listenPage, error) {
	out := listenPage{Items: []listenItem{}}
	if f.part == "volg" && f.at == 0 {
		rows, err := s.st.AanhangFollows(ctx, m.Account)
		if err != nil {
			return out, err
		}
		out.Supporters = rows
	}
	tiers, err := s.st.AccountTiers(ctx, m.Account)
	if err != nil {
		return out, err
	}
	local := map[string]bool{}
	if f.part == "nieuw" {
		out.Discover = !s.publicOff && s.st.PublicDiscoverOn(ctx)
		regions, err := s.st.ListeningRegions(ctx, m.Account)
		if err != nil {
			return out, err
		}
		for _, region := range regions {
			if k := regionKey(region); k != "" {
				local[k] = true
			}
		}
		out.Local = len(local) > 0
	}
	canRecommend := len(s.st.RecOwners(ctx, m.Account)) != 0
	var last string
	for {
		batch, err := s.st.ListeningCandidates(ctx, m.Account, f.part, f.kind, f.at, f.id)
		if err != nil {
			return out, err
		}
		for _, it := range batch {
			x := it.Release
			f.at, f.id = it.At, x.ID
			if x.ModHidden {
				continue
			}
			switch f.region {
			case "", "overal":
			case "mijn":
				if out.Local && !local[regionKey(it.Region)] {
					continue
				}
			default:
				if key := regionKey(f.region); key == "" || key != regionKey(it.Region) {
					continue
				}
			}
			if !f.matchesGenre(it.Genres) {
				continue
			}
			c, err := s.releaseContext(ctx, m, x, tiers)
			if err != nil {
				return out, err
			}
			if !c.visible() {
				continue
			}
			var recs []store.Rec
			if f.part == "volg" {
				recs = s.st.Recs(ctx, m.Account, x.ID, false, true)
				if !it.Following && len(recs) == 0 {
					continue
				}
			}
			if len(out.Items) == f.size {
				out.Before = last
				return out, nil
			}
			v := s.releaseOut(ctx, c, it.Owner)
			v.Saved = it.Saved
			v.Recs = recs
			if !v.Mine {
				v.Recommendable = canRecommend
			}
			if !store.Full(c.tier) {
				following := it.Following
				v.Followed = &following
			}
			out.Items = append(out.Items, listenItem{v, regionName(it.Region), it.Genres})
			last = fmt.Sprintf("%d.%d", f.at, f.id)
		}
		if len(batch) < store.FeedBatch {
			return out, nil
		}
	}
}

func (s *server) recommend(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	var req struct {
		Band, Card int64
		Note       string
	}
	if !readJSON(w, r, &req) {
		return
	}
	if s.st.ProbationUntil(ctx, m.Account) != 0 {
		reachErr(w, errProbation)
		return
	}
	if c.tier == store.TierLid {
		writeErr(w, 403, "own release")
		return
	}
	var owner store.RecOwner
	for _, o := range s.st.RecOwners(ctx, m.Account) {
		if o.Band == req.Band && o.Card == req.Card {
			owner = o
			break
		}
	}
	if owner.Band == 0 && owner.Card == 0 {
		writeErr(w, 403, "not your band or musician card")
		return
	}
	note, valid := cleanText(req.Note, 280)
	if req.Note != "" && (!valid || strings.ContainsAny(note, "\r\n")) {
		writeErr(w, 400, "one line up to 280 characters")
		return
	}
	if !s.allowSocialText(w, r, note) || !s.allowPost(w, m) {
		return
	}
	if note != "" && (s.cardQuote(ctx, m.Account, note) || c.x.Band != 0 && s.quotesAnySong(ctx, c.x.Band, note) || c.x.Account != 0 && s.cardQuote(ctx, c.x.Account, note)) {
		refuseRelease(w, "lyrics")
		return
	}
	id, err := s.st.Recommend(ctx, m.Account, c.x.ID, owner, note)
	if err != nil {
		storeErr(w, err)
		return
	}
	o := store.FollowOwner{Band: owner.Band, Name: owner.Name}
	if owner.Card != 0 {
		o.Card = m.Account
	}
	s.tellRecFollowers(ctx, c.x, o, id)
	writeJSON(w, 200, store.Rec{ID: id, RecOwner: owner, Note: note, Mine: true})
}

func (s *server) withdrawRec(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rec, err := strconv.ParseInt(r.PathValue("rec"), 10, 64)
	if err != nil || rec <= 0 {
		writeErr(w, 400, "invalid recommendation")
		return
	}
	if err = s.st.WithdrawRec(r.Context(), member(r).Account, id, rec); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func init() {
	reportKinds["rec"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx, m := r.Context(), member(r)
		c, err := s.loadRelease(ctx, m, s.st.RecRelease(ctx, id))
		if err != nil || !c.visible() {
			return reportTarget{}, store.ErrNotFound
		}
		for _, o := range s.st.Recs(ctx, m.Account, c.x.ID, c.tier == store.TierLid, false) {
			if o.ID == id {
				return reportTarget{Account: o.Actor, Band: o.Band, Label: o.Name, Snapshot: []store.SnapItem{{ID: id, Who: o.Name, Text: strings.TrimSpace("Aanrader · " + c.x.Title + "\n" + o.Note), Reported: true}}}, nil
			}
		}
		return reportTarget{}, store.ErrNotFound
	}
}
