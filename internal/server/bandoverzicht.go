package server

import (
	"net/http"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Band → Overzicht (UX §4ad): the band as a whole. *Klaar voor {dag}?*
// (store.Readiness), *Dit jaar* (store.BandYear) and, for lids, what waits
// on them in Leden, the band's releases and its plan. Band totals only:
// nothing per person. Read-only: it marks nothing seen.
//
//	GET /api/band/overzicht → {ready?, year, waiting?, releases?, plan?, loop?}
//	GET /api/band/klaar     → {ready?} (the start page's Straks tile)
//	GET /api/band/klaar?event=<id> → {ready?} for that appointment (the gig page)
//
// Players only (lid and invaller): aanhang and someone waiting are refused
// by the tier gate (tiers.go), as these routes are on no list of theirs.

func (s *server) bandOverzichtRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/overzicht", s.auth(s.bandOverzicht))
	mux.Handle("GET /api/band/klaar", s.auth(s.bandKlaar))
}

type bovReleases struct {
	Live   int `json:"live"`
	Public int `json:"public"`
}
type bovPlan struct {
	Label      string `json:"label"`
	Storage    int64  `json:"storage"`
	StorageMax int64  `json:"storage_max"`
	Members    int    `json:"members"`
	MaxMembers int    `json:"max_members"`
}
type bovOut struct {
	Ready    *store.Readiness `json:"ready,omitempty"`
	Year     store.BandYear   `json:"year"`
	Waiting  *int             `json:"waiting,omitempty"`
	Releases *bovReleases     `json:"releases,omitempty"`
	Plan     *bovPlan         `json:"plan,omitempty"`
	// Loop: Muziek maken (startloop.go), the band's song loop with the
	// member's next step. It moved here from Vandaag: it is the band's state.
	Loop *startLoop `json:"loop,omitempty"`
}

// bandLoop: the band's loop for this member, as Vandaag built it before
// (startloop.go), with the next step picked from everything it knows.
func (s *server) bandLoop(r *http.Request, m store.Member, now time.Time) *startLoop {
	b := store.MyBand{ID: m.Workspace.ID, Name: m.Workspace.Name, Slug: m.Workspace.Slug, Member: m.ID, Tier: m.Tier}
	var o startOut
	var threads []startThread
	if s.sub(r, b.Slug, "/api/threads", &threads) == http.StatusOK {
		for _, t := range threads {
			if p, ok := t.proposal(m.ID); ok {
				o.proposals = append(o.proposals, p)
			}
		}
	}
	// Begin hier says whether the member is new here: then the line explains how the band works.
	s.startBegin(r, b, &o, now)
	s.startLoop(r, b, &o, now, true, o.proposals)
	if len(o.Loops) == 0 {
		return nil
	}
	l := o.Loops[0]
	l.Next = pickLoop(l.cands, map[string]bool{})
	if l.Next == nil && l.Calm == nil && l.Mode != "ghost" {
		l.Calm = loopAllDone(l)
	}
	return l
}

func (s *server) bandKlaar(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	}
	s.syncStatus(r, m.Workspace.ID)
	var ready *store.Readiness
	var err error
	// ?event=<id>: the readiness of that rehearsal or gig (its own page, I09).
	if id, perr := strconv.ParseInt(r.URL.Query().Get("event"), 10, 64); perr == nil && id > 0 {
		ready, err = s.st.ReadinessFor(r.Context(), m, id)
		if err == nil {
			// Wie antwoordt nog (S97 P1): names only for who may manage the date.
			err = s.st.FillWaiting(r.Context(), m, ready)
		}
	} else {
		ready, err = s.st.Readiness(r.Context(), m, time.Now().Format("2006-01-02"))
	}
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Ready *store.Readiness `json:"ready,omitempty"`
	}{ready})
}

func (s *server) bandOverzicht(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	m := member(r)
	if !store.Full(m.Tier) {
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	}
	now := time.Now()
	var out bovOut
	var err error
	// The loop reads the songs (and syncs their derived status) first, so
	// readiness counts what the facts say.
	out.Loop = s.bandLoop(r, m, now)
	if out.Ready, err = s.st.Readiness(ctx, m, now.Format("2006-01-02")); err != nil {
		serverErr(w, err)
		return
	}
	if out.Year, err = s.st.BandYear(ctx, m.Workspace.ID, now); err != nil {
		serverErr(w, err)
		return
	}
	if tierMay(m.Tier, ruleBeheer) {
		// What waits for the lids in Leden: requests to join and tier approvals they may decide.
		var reqs []struct {
			Device bool `json:"device"`
		}
		var aps []struct {
			CanDecide bool `json:"can_decide"`
		}
		n := 0
		if s.sub(r, m.Workspace.Slug, "/api/requests", &reqs) == http.StatusOK {
			for _, q := range reqs {
				if !q.Device {
					n++
				}
			}
		}
		if s.sub(r, m.Workspace.Slug, "/api/approvals", &aps) == http.StatusOK {
			for _, a := range aps {
				if a.CanDecide {
					n++
				}
			}
		}
		out.Waiting = &n
		if rs, err := s.st.BandReleases(ctx, m.Workspace.ID, true); err == nil {
			x := &bovReleases{}
			for _, rel := range rs {
				x.Live++
				if rel.Audience == store.AudPublic {
					x.Public++
				}
			}
			out.Releases = x
		}
		if p, err := s.st.BandPlanOf(ctx, m.Workspace.ID, s.mediaQuota); err == nil {
			out.Plan = &bovPlan{Label: p.Plan.Label, Storage: p.Storage, StorageMax: p.StorageMax, Members: p.Members, MaxMembers: p.MaxMembers}
		}
	}
	writeJSON(w, http.StatusOK, out)
}
