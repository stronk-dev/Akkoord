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
	mux.Handle("GET /api/scene/luisteren", s.auth(s.luisteren))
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
	Items  []listenItem `json:"items"`
	Before string       `json:"before,omitempty"`
	Local  bool         `json:"local,omitempty"`
}
type listenFilter struct {
	part, region, genre, kind string
	at, id                    int64
	size                      int
}

func (s *server) luisteren(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := listenFilter{part: q.Get("part"), region: q.Get("region"), genre: strings.TrimSpace(q.Get("genre")), kind: q.Get("kind"), size: 20}
	if f.part == "" {
		f.part = "volg"
	}
	if f.part == "live" {
		writeJSON(w, 200, listenPage{Items: []listenItem{}})
		return
	}
	if !store.ValidReleaseKind(f.kind) || len(f.genre) > 120 || len(f.region) > 80 {
		writeErr(w, 400, "invalid filter")
		return
	}
	if before := q.Get("before"); before != "" {
		a, b, _ := strings.Cut(before, ".")
		var err, errID error
		f.at, err = strconv.ParseInt(a, 10, 64)
		f.id, errID = strconv.ParseInt(b, 10, 64)
		if err != nil || errID != nil || f.at <= 0 || f.id <= 0 {
			writeErr(w, 400, "invalid cursor")
			return
		}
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
	tiers, err := s.st.AccountTiers(ctx, m.Account)
	if err != nil {
		return out, err
	}
	local := map[string]bool{}
	if f.part == "nieuw" {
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
			if f.genre != "" {
				match := false
				for _, g := range it.Genres {
					if strings.EqualFold(g, f.genre) {
						match = true
						break
					}
				}
				if !match {
					continue
				}
			}
			c, err := s.releaseContext(ctx, m, x, tiers)
			if err != nil {
				return out, err
			}
			if !c.visible() {
				continue
			}
			if len(out.Items) == f.size {
				out.Before = last
				return out, nil
			}
			v := s.releaseOut(ctx, c, it.Owner)
			v.Saved = it.Saved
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
