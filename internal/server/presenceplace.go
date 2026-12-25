package server

import (
	"context"
	"regexp"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Presence names a page only to those who may open what it shows (AGENTS.md:
// visibility on the server for every live event). The band's songs, sets,
// planner and the like are every full member's, so their paths travel as
// they are. A recording or a conversation travels as its path only to the
// members who may see it; everyone else gets the area ("/opnames",
// "/overleg") without what the person does there. A page of a kind this
// list does not know travels as its first segment only, to everyone but
// the person themselves.

// placeScope: who besides the person sees the full path of a presence
// (seen), and what everyone else gets instead (coarse). A nil scope: every
// full member sees the path.
type placeScope struct {
	coarse string
	seen   map[int64]bool
}

var (
	// Pages every full member of the band may open, ids and all.
	bandWidePlace  = regexp.MustCompile(`^/(?:$|liedjes(?:/\d+)?$|songs(?:/\d+)?$|setlijsten(?:/\d+)?$|planner(?:/\d{4}-\d{2})?$|oefenen$|repetitie/\d+$|afspraak/\d+$|grepen$|band(?:/(?:statistiek|leden|instellingen))?$|agenda$|beheer$|over$|afspraken$|nieuw$|opnames$|overleg$|scene/pleinen$|(?:ik|account|privacy)(?:/|$))`)
	recordingPlace = regexp.MustCompile(`^/opnames/(\d+)(?:/bewerken)?$`)
	convPlace      = regexp.MustCompile(`^/overleg/(\d+)$`)
)

// placeOf decides the scope of where for member m's presence. It reads the
// store, so it runs before the hub's lock is taken.
func (s *server) placeOf(ctx context.Context, m store.Member, where string) *placeScope {
	path, _, _ := strings.Cut(where, "?")
	path, _, _ = strings.Cut(path, "#")
	if len(path) > 1 {
		path = strings.TrimRight(path, "/")
	}
	if where == "" || bandWidePlace.MatchString(path) {
		return nil
	}
	if g := recordingPlace.FindStringSubmatch(path); g != nil {
		return s.seenBy(ctx, m, "/opnames", func(o store.Member) bool {
			id, _ := strconv.ParseInt(g[1], 10, 64)
			rec, err := s.st.Recording(ctx, m.Workspace.ID, id)
			if err != nil {
				return false
			}
			ok, err := s.st.CanSee(ctx, m.Workspace.ID, rec, o.ID)
			return err == nil && ok
		})
	}
	if g := convPlace.FindStringSubmatch(path); g != nil {
		id, _ := strconv.ParseInt(g[1], 10, 64)
		return s.seenBy(ctx, m, "/overleg", func(o store.Member) bool {
			_, err := s.st.Conv(ctx, o, id)
			return err == nil
		})
	}
	first, _, _ := strings.Cut(strings.TrimPrefix(path, "/"), "/")
	return &placeScope{coarse: "/" + first, seen: map[int64]bool{}}
}

// seenBy: the members of m's band besides m for whom may holds; the rest get coarse.
func (s *server) seenBy(ctx context.Context, m store.Member, coarse string, may func(store.Member) bool) *placeScope {
	sc := &placeScope{coarse: coarse, seen: map[int64]bool{}}
	members, err := s.st.Members(ctx, m.Workspace.ID)
	if err != nil {
		return sc
	}
	for _, o := range members {
		if o.ID == m.ID || !store.Full(o.Tier) {
			continue // the person sees their own pages; aanhang get no detail at all
		}
		o.Workspace = m.Workspace
		if may(o) {
			sc.seen[o.ID] = true
		}
	}
	return sc
}

// forViewer is p as viewer sees it.
func (p livePresence) forViewer(viewer int64) livePresence {
	if p.scope == nil || p.Member == viewer || p.scope.seen[viewer] || p.Where == "" {
		return p
	}
	p.Where, p.Doing = p.scope.coarse, ""
	return p
}
