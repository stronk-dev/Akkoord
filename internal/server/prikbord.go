package server

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The prikbord (DESIGN §10.9, UX §4v, docs/SOCIAL.md §8.1–8.2): Overleg →
// Scene → Prikbord. The data rules are store/prikbord.go; this file holds the
// trust levels (docs/SOCIAL.md §8) and the routes. Lid and invaller, and
// anyone else with a home on the server as the person (store.TierHome,
// tiers.go homeRoutes): their own posts, reactions and searches, never a
// band's. Someone only waiting gets 403.
//
//	GET    /api/prikbord?kind=&commitment=&instrument=&region=&genre=   {posts, can, lists}
//	GET    /api/prikbord/mine                      my band's posts and my own, also closed or expired
//	GET    /api/prikbord/{id}                      {post, reactions?, interests?, about?, hats?}
//	POST   /api/prikbord                           {kind, as, commitments, instruments, region, genres, title, text, rhythm, gigs, trial}
//	PUT    /api/prikbord/{id}                      the same fields (the owner)
//	POST   /api/prikbord/{id}/renew                another 30 days (the owner)
//	POST   /api/prikbord/{id}/close   {outcome}    gevonden | niet-nodig (the owner)
//	POST   /api/prikbord/{id}/react   {text}       a band post: one message (≤ 500), at most 8 open
//	DELETE /api/prikbord/{id}/react                take it back
//	POST   /api/prikbord/{id}/reactions/{rid} {action}   accept | ignore (a lid of the band)
//	POST   /api/prikbord/{id}/interest {about}     a person post: my band's Interesse
//	DELETE /api/prikbord/{id}/interest
//	POST   /api/prikbord/{id}/interest/{iid} {member}    the person answers: mutual
//	GET    /api/prikbord-searches                  my saved searches
//	POST   /api/prikbord-searches     {kind, commitment, instrument, region, genre}
//	PUT    /api/prikbord-searches/{id} {paused}
//	DELETE /api/prikbord-searches/{id}
func (s *server) prikbordRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/prikbord", s.auth(s.prikBoard))
	mux.Handle("GET /api/prikbord/mine", s.auth(s.prikMine))
	mux.Handle("GET /api/prikbord/{id}", s.auth(s.prikPost))
	mux.Handle("POST /api/prikbord", s.auth(s.prikCreate))
	mux.Handle("PUT /api/prikbord/{id}", s.auth(s.prikUpdate))
	mux.Handle("POST /api/prikbord/{id}/renew", s.auth(s.prikRenew))
	mux.Handle("POST /api/prikbord/{id}/close", s.auth(s.prikClose))
	mux.Handle("POST /api/prikbord/{id}/react", s.auth(s.prikReact))
	mux.Handle("DELETE /api/prikbord/{id}/react", s.auth(s.prikUnreact))
	mux.Handle("POST /api/prikbord/{id}/reactions/{rid}", s.auth(s.prikDecide))
	mux.Handle("POST /api/prikbord/{id}/interest", s.auth(s.prikInterest))
	mux.Handle("DELETE /api/prikbord/{id}/interest", s.auth(s.prikUninterest))
	mux.Handle("POST /api/prikbord/{id}/interest/{iid}", s.auth(s.prikAnswer))
	mux.Handle("GET /api/prikbord-searches", s.auth(s.prikSearches))
	mux.Handle("POST /api/prikbord-searches", s.auth(s.prikSaveSearch))
	mux.Handle("PUT /api/prikbord-searches/{id}", s.auth(s.prikPauseSearch))
	mux.Handle("DELETE /api/prikbord-searches/{id}", s.auth(s.prikDeleteSearch))
}

// prikCan is one answer of "may I?": ok, or a code and a Dutch reason.
type prikCan struct {
	OK            bool   `json:"ok"`
	Code          string `json:"code,omitempty"` // frozen | probation | lid | young | card
	Message       string `json:"message,omitempty"`
	AvailableFrom string `json:"available_from,omitempty"` // same calendar day as Message, for localised display
}

func refuse(code, msg string) prikCan { return prikCan{Code: code, Message: msg} }

func refuseUntil(code, msg string, until int64) prikCan {
	c := refuse(code, msg)
	c.AvailableFrom = time.Unix(until, 0).Format(time.DateOnly)
	return c
}

func prikDate(unix int64) string {
	t := time.Unix(unix, 0)
	return strconv.Itoa(t.Day()) + " " + nlMonths[t.Month()-1]
}

// dayOneMay is shared by the board and stand-in list. A first-day
// exception never grants permission to contact someone or post links.
func (s *server) dayOneMay(ctx context.Context, m store.Member, what string) prikCan {
	if s.st.FrozenUntil(ctx, m.Account) != 0 {
		return refuse("frozen", reachMessage(errFrozen))
	}
	until := s.st.ProbationUntil(ctx, m.Account)
	if until == 0 {
		return prikCan{OK: true}
	}
	switch what {
	case "beschikbaar", "react", "search", "list", "answer":
		return prikCan{OK: true}
	case "gezocht", "avond":
		if s.st.CanRecruit(ctx, m.Workspace.ID) {
			return prikCan{OK: true}
		}
	}
	return refuseUntil("probation", "Dit kan na je proeftijd op "+prikDate(until)+". Je kunt al wel Beschikbaar plaatsen en reageren op Gezocht, zonder links.", until)
}

// postAction names the prikMay action for placing or editing a post. A
// support post (Gezocht voor een avond) is a band post that follows Gezocht's
// young-band rule (band leader's decision, 24 Dec 2026).
func postAction(kind string, band bool) string {
	if kind == "gezocht" || kind == "beschikbaar" {
		return kind
	}
	if kind == "support" && band {
		return "avond"
	}
	if band {
		return "band"
	}
	return "person"
}

func reactionAction(kind string) string {
	if kind == "support" {
		return "support"
	}
	if kind == "gezocht" {
		return "react"
	}
	return "otherReaction"
}

func (s *server) allowPostText(w http.ResponseWriter, r *http.Request, req postReq) bool {
	return s.allowSocialText(w, r, strings.Join([]string{req.Title, req.Text, req.Rhythm, req.Trial, strings.Join(req.Genres, " ")}, "\n"))
}

func (s *server) prikMay(ctx context.Context, m store.Member, what string) prikCan {
	home := m.Tier == store.TierHome // the person, without a band (store/home.go)
	if !store.Full(m.Tier) && !home {
		return refuse("tier", "Het prikbord is er voor leden en invallers.")
	}
	if home && (what == "support" || what == "band" || what == "gezocht" || what == "avond" || what == "interest") {
		return refuse("band", "Dat doe je namens een band waarin je speelt. Als jezelf kun je plaatsen en reageren.")
	}
	if c := s.dayOneMay(ctx, m, what); !c.OK {
		return c
	}
	switch what {
	case "support":
		if !tierMay(m.Tier, ruleBeheer) {
			return refuse("lid", "Een lid reageert namens de band.")
		}
	case "band", "gezocht", "avond":
		if !tierMay(m.Tier, ruleBeheer) {
			return refuse("lid", "Namens de band plaatst een lid.")
		}
		if ok, until := s.st.BandAgeOK(ctx, m.Workspace.ID); !ok && (what == "band" || !s.st.CanRecruit(ctx, m.Workspace.ID)) {
			return refuseUntil("young", "Jullie band is nog nieuw op deze server. Namens de band plaatsen kan vanaf "+prikDate(until)+".", until)
		}
	case "person", "beschikbaar":
		if !s.st.CardOn(ctx, m.Account) {
			return refuse("card", "Zet eerst je Muzikantkaart aan (Ik → Muzikantkaart). Je bericht toont hem niet; hij hoort erbij zodat er een echte muzikant achter staat.")
		}
	}
	return prikCan{OK: true}
}

// prikRefused answers a refused prikMay: 403 {error, code, message}.
func prikRefused(w http.ResponseWriter, c prikCan) {
	out := map[string]any{"error": "not allowed", "code": c.Code, "message": c.Message}
	if c.AvailableFrom != "" {
		out["available_from"] = c.AvailableFrom
	}
	writeJSON(w, http.StatusForbidden, out)
}

func (s *server) fillPost(p *store.Post) { p.RegionName = regionName(p.Region) }

func (s *server) prikBoard(w http.ResponseWriter, r *http.Request) {
	ctx, m := r.Context(), member(r)
	q := r.URL.Query()
	f := store.PostFilter{Kind: q.Get("kind"), Commitment: q.Get("commitment"), Instrument: q.Get("instrument"), Region: q.Get("region"), Genre: strings.TrimSpace(q.Get("genre"))}
	posts, err := s.st.BoardSection(ctx, m, f, q.Get("section"))
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range posts {
		s.fillPost(&posts[i])
	}
	searches, _ := s.st.Searches(ctx, m.Account)
	writeJSON(w, http.StatusOK, map[string]any{
		"posts": posts,
		"can": map[string]prikCan{"gezocht": s.prikMay(ctx, m, "gezocht"), "beschikbaar": s.prikMay(ctx, m, "beschikbaar"), "band": s.prikMay(ctx, m, "band"), "avond": s.prikMay(ctx, m, "avond"), "person": s.prikMay(ctx, m, "person"), "react": s.prikMay(ctx, m, "react"),
			"interest": s.prikMay(ctx, m, "interest"), "search": s.prikMay(ctx, m, "search")},
		"kinds": store.PostKinds, "commitments": store.Commitments, "instruments": store.PrikInstruments, "regions": regionList(),
		"searches": len(searches), "searches_max": store.SearchesMax, "cap": store.ReactionCap, "days": store.PostDays,
	})
}

func (s *server) prikMine(w http.ResponseWriter, r *http.Request) {
	posts, err := s.st.MyPosts(r.Context(), member(r))
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range posts {
		s.fillPost(&posts[i])
	}
	writeJSON(w, http.StatusOK, posts)
}

// prikPost: one post. The band sees its reactions (lid and invaller; a lid
// decides); the person sees the Interesse in theirs (anonymous until
// mutual). A viewer of a person post gets their band's live posts to point
// their Interesse at.
func (s *server) prikPost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx, m := r.Context(), member(r)
	p, err := s.st.PostFor(ctx, m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.fillPost(&p)
	out := map[string]any{"post": p, "cap": store.ReactionCap, "lid": tierMay(m.Tier, ruleBeheer)}
	switch {
	case p.Mine && p.Band != 0:
		rs, err := s.st.Reactions(ctx, m, id)
		if err != nil {
			storeErr(w, err)
			return
		}
		for i := range rs {
			x := &rs[i]
			if x.Band == 0 {
				continue
			}
			if _, shown := s.pageShown(r, x.Band); !shown {
				x.Band = 0
				continue
			}
			if page, err := s.st.BandPageOf(ctx, x.Band); err == nil {
				x.Genres = page.Genres
				x.RegionName = regionName(page.Region)
			}
		}
		out["reactions"] = rs
	case p.Mine:
		is, err := s.st.Interests(ctx, m, id)
		if err != nil {
			storeErr(w, err)
			return
		}
		for i := range is {
			is[i].RegionName = regionName(is[i].Region)
			if is[i].About != nil {
				s.fillPost(is[i].About)
			}
		}
		out["interests"] = is
		hats := []map[string]any{}
		if ms, err := s.st.AccountMembers(ctx, m.Account); err == nil {
			for _, x := range ms {
				if store.Full(x.Tier) {
					hats = append(hats, map[string]any{"member": x.ID, "band": x.Workspace.Name, "name": x.DisplayName, "current": x.ID == m.ID})
				}
			}
		}
		out["hats"] = hats
	case p.Band == 0:
		mine, _ := s.st.MyPosts(ctx, m)
		about := []map[string]any{}
		for _, x := range mine {
			if x.Band == m.Workspace.ID && x.Live(time.Now().Unix()) {
				about = append(about, map[string]any{"id": x.ID, "title": store.PostTitle(x)})
			}
		}
		out["about"] = about
	}
	out["can"] = map[string]prikCan{"react": s.prikMay(ctx, m, reactionAction(p.Kind)), "interest": s.prikMay(ctx, m, "interest")}
	writeJSON(w, http.StatusOK, out)
}

type postReq struct {
	Kind        string   `json:"kind"`
	As          string   `json:"as"` // band | person (Te leen and Les may be either)
	Commitments []string `json:"commitments"`
	Instruments []string `json:"instruments"`
	Region      string   `json:"region"`
	Genres      []string `json:"genres"`
	Title       string   `json:"title"`
	Text        string   `json:"text"`
	Rhythm      string   `json:"rhythm"`
	Gigs        int      `json:"gigs"`
	Trial       string   `json:"trial"`
}

// postIn validates a post; "" = fine, else what is wrong (400).
func prikPostIn(req postReq, kind string, asBand bool) (store.PostIn, string) {
	in := store.PostIn{Kind: kind, AsBand: asBand}
	for _, c := range req.Commitments {
		if !slices.Contains(store.Commitments, c) {
			return in, "unknown commitment"
		}
		if !slices.Contains(in.Commitments, c) {
			in.Commitments = append(in.Commitments, c)
		}
	}
	// Vast bandlid first, as in the form and the filters.
	slices.SortFunc(in.Commitments, func(a, b string) int { return slices.Index(store.Commitments, a) - slices.Index(store.Commitments, b) })
	switch kind {
	case "gezocht":
		if len(in.Commitments) == 0 {
			in.Commitments = []string{"vast"}
		}
		if len(in.Commitments) != 1 {
			return in, "a Gezocht is about one kind of commitment"
		}
	case "beschikbaar":
		if len(in.Commitments) == 0 {
			return in, "pick at least one commitment"
		}
	default:
		in.Commitments = nil
	}
	for _, x := range req.Instruments {
		x = strings.ToLower(strings.TrimSpace(x))
		w, ok := store.PrikWord(x)
		if !ok {
			return in, "unknown instrument"
		}
		x = w
		if !slices.Contains(in.Instruments, x) {
			in.Instruments = append(in.Instruments, x)
		}
	}
	if len(in.Instruments) > 6 {
		return in, "at most 6 instruments"
	}
	if in.Instruments == nil {
		in.Instruments = []string{}
	}
	if (kind == "gezocht" || kind == "beschikbaar" || kind == "les") && len(in.Instruments) == 0 {
		return in, "instrument required"
	}
	if req.Region != "" && regionName(req.Region) == "" {
		return in, "unknown region"
	}
	in.Region = req.Region
	if (kind == "gezocht" || kind == "beschikbaar") && in.Region == "" {
		return in, "region required"
	}
	in.Genres = cleanList(req.Genres, 6, 30)
	if utf8.RuneCountInString(req.Text) > store.PostTextMax {
		return in, "at most 600 characters"
	}
	in.Text = cleanBio(req.Text, store.PostTextMax)
	if kind != "gezocht" && kind != "beschikbaar" {
		in.Title = cleanName(req.Title, 60)
		if in.Title == "" && kind != "les" {
			return in, "title required"
		}
	}
	if kind == "gezocht" && in.Commitments[0] == "vast" {
		in.Rhythm = cleanName(req.Rhythm, 80)
		in.Trial = cleanName(req.Trial, 120)
		if req.Gigs < 0 || req.Gigs > 300 {
			return in, "gigs per year: 0–300"
		}
		in.Gigs = req.Gigs
		if in.Rhythm == "" {
			return in, "rehearsal rhythm required"
		}
	}
	return in, ""
}

func (s *server) prikCreate(w http.ResponseWriter, r *http.Request) {
	var req postReq
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	if !slices.Contains(store.PostKinds, req.Kind) {
		writeErr(w, http.StatusBadRequest, "unknown kind")
		return
	}
	asBand := store.BandKind(req.Kind) || (!store.PersonKind(req.Kind) && req.As != "person")
	who := postAction(req.Kind, asBand)
	if c := s.prikMay(ctx, m, who); !c.OK {
		prikRefused(w, c)
		return
	}
	if !s.allowPostText(w, r, req) {
		return
	}
	in, bad := prikPostIn(req, req.Kind, asBand)
	if bad != "" {
		writeErr(w, http.StatusBadRequest, bad)
		return
	}
	p, err := s.st.CreatePost(ctx, m, in)
	switch {
	case errors.Is(err, store.ErrRate):
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many posts today", "per_day": store.PostsPerDay})
		return
	case errors.Is(err, store.ErrPostLimit):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already an open post of this kind", "limit": true})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	s.fillPost(&p)
	s.boardChanged(r)
	writeJSON(w, http.StatusCreated, p)
}

// boardChanged: a post came, changed or went, so open Prikbord pages refetch
// now (W39: R10 sees a new Gezocht without leaving and coming back). A bare
// ping to every page that may show the Scene: no post id, band or kind, and
// GET /api/prikbord shows each viewer only what they may see (blocks,
// filters, the musician rule). Reactions and Interesse already reach the
// post's own side through their notices ping, which the post page follows.
func (s *server) boardChanged(r *http.Request) {
	s.hub.publishScene(liveEvent{Type: "changed", Topic: "prikbord", Path: "/api/prikbord", Client: clientID(r)})
}

// prikOwned: the post exists and m may manage it (a lid for a band post, the
// person for theirs). It answers the refusal itself.
func (s *server) prikOwned(w http.ResponseWriter, r *http.Request) (store.Post, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Post{}, false
	}
	m := member(r)
	p, err := s.st.PostFor(r.Context(), m, id)
	if err != nil || !p.Mine {
		writeErr(w, http.StatusNotFound, "not found")
		return p, false
	}
	if p.Band != 0 && !tierMay(m.Tier, ruleBeheer) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "a lid manages the band's posts", "code": "lid", "message": "Een lid beheert de berichten van de band."})
		return p, false
	}
	return p, true
}

func (s *server) prikUpdate(w http.ResponseWriter, r *http.Request) {
	p, ok := s.prikOwned(w, r)
	if !ok {
		return
	}
	var req postReq
	if !readJSON(w, r, &req) {
		return
	}
	if c := s.prikMay(r.Context(), member(r), postAction(p.Kind, p.Band != 0)); !c.OK {
		prikRefused(w, c)
		return
	}
	if !s.allowPostText(w, r, req) {
		return
	}
	in, bad := prikPostIn(req, p.Kind, p.Band != 0)
	if bad != "" {
		writeErr(w, http.StatusBadRequest, bad)
		return
	}
	p, err := s.st.UpdatePost(r.Context(), member(r), p.ID, in)
	if errors.Is(err, store.ErrPostClosed) {
		writeErr(w, http.StatusConflict, "closed")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.fillPost(&p)
	s.boardChanged(r)
	writeJSON(w, http.StatusOK, p)
}

func (s *server) prikRenew(w http.ResponseWriter, r *http.Request) {
	p, ok := s.prikOwned(w, r)
	if !ok {
		return
	}
	if c := s.prikMay(r.Context(), member(r), postAction(p.Kind, p.Band != 0)); !c.OK {
		prikRefused(w, c)
		return
	}
	p, err := s.st.RenewPost(r.Context(), member(r), p.ID)
	if errors.Is(err, store.ErrPostClosed) {
		writeErr(w, http.StatusConflict, "closed")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.fillPost(&p)
	s.boardChanged(r)
	writeJSON(w, http.StatusOK, p)
}

func (s *server) prikClose(w http.ResponseWriter, r *http.Request) {
	p, ok := s.prikOwned(w, r)
	if !ok {
		return
	}
	var req struct {
		Outcome string `json:"outcome"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	err := s.st.ClosePost(r.Context(), member(r), p.ID, req.Outcome)
	if errors.Is(err, store.ErrPostClosed) {
		writeErr(w, http.StatusConflict, "closed")
		return
	}
	if errors.Is(err, store.ErrBadChoice) {
		writeErr(w, http.StatusBadRequest, "outcome must be gevonden or niet-nodig")
		return
	}
	if err == nil {
		s.boardChanged(r)
	}
	s.done(w, err)
}

// prikReact {text}: one message to a band post. Someone the band's people
// blocked is stored as dropped and answered as sent (they cannot tell).
func (s *server) prikReact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Text string `json:"text"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.prikMay(ctx, m, "react"); !c.OK {
		prikRefused(w, c)
		return
	}
	if utf8.RuneCountInString(req.Text) > store.ReactionMax {
		writeErr(w, http.StatusBadRequest, "at most 500 characters")
		return
	}
	text, ok := cleanText(req.Text, store.ReactionMax)
	if !ok {
		writeErr(w, http.StatusBadRequest, "text required")
		return
	}
	p, err := s.st.PostFor(ctx, m, id)
	if err != nil || p.Band == 0 || p.Mine {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	if c := s.prikMay(ctx, m, reactionAction(p.Kind)); !c.OK {
		prikRefused(w, c)
		return
	}
	if !s.allowSocialText(w, r, text) {
		return
	}
	deliver := true
	for _, a := range s.st.HostAccounts(ctx, p.Band) {
		if s.st.BlockedBy(ctx, a, m.Account) {
			deliver = false
		}
	}
	err = s.st.ReactToPost(ctx, m, id, text, deliver)
	switch {
	case errors.Is(err, store.ErrFull):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "full", "full": true})
		return
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already reacted", "sent": true})
		return
	case errors.Is(err, store.ErrRate):
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many reactions today", "per_day": store.ReactionsPerDay})
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	if deliver {
		s.pingAccounts(s.st.HostAccounts(ctx, p.Band), m.Account)
	}
	writeJSON(w, http.StatusCreated, map[string]any{"sent": true})
}

func (s *server) prikUnreact(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.WithdrawReaction(r.Context(), member(r), id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// prikDecide {action}: a lid of the band accepts a reaction (a space opens)
// or lets it lie (silent; the slot frees).
func (s *server) prikDecide(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.prikOwned(w, r); !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Action string `json:"action"`
		Mode   string `json:"mode"` // accept: pair ("Alleen wij tweeën", default) or bands
	}
	if !readJSON(w, r, &req) || !pairMode(w, req.Mode) {
		return
	}
	ctx, m := r.Context(), member(r)
	if req.Action == "accept" {
		if c := s.prikMay(ctx, m, "accept"); !c.OK {
			prikRefused(w, c)
			return
		}
	}
	p, err := s.st.DecideReaction(ctx, m, rid, req.Action, req.Mode)
	switch {
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your bands blocked each other", "band_blocked": true})
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	s.pingPair(ctx, p)
	writeJSON(w, http.StatusOK, pairAnswer(p))
}

// prikInterest {about}: my band's Interesse in a person post. The person
// sees "een band" (its region and genres, and the post it points at, without
// its name); names show only once they answer.
func (s *server) prikInterest(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		About int64 `json:"about"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.prikMay(ctx, m, "interest"); !c.OK {
		prikRefused(w, c)
		return
	}
	p, err := s.st.PostFor(ctx, m, id)
	if err != nil || p.Band != 0 || p.Mine {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	err = s.st.ShowInterest(ctx, m, id, req.About, true)
	switch {
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already", "sent": true})
		return
	case errors.Is(err, store.ErrRate):
		w.Header().Set("Retry-After", "3600")
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many today", "per_day": store.InterestPerDay})
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	s.pingAccounts([]int64{p.Account()}, 0)
	writeJSON(w, http.StatusCreated, map[string]any{"sent": true})
}

func (s *server) prikUninterest(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.WithdrawInterest(r.Context(), member(r), id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// prikAnswer {member}: the person taps Interesse back, speaking from one of
// their bands (member; default this tab's). Mutual: a space opens between
// that band and the interested band.
func (s *server) prikAnswer(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.prikOwned(w, r); !ok {
		return
	}
	iid, err := strconv.ParseInt(r.PathValue("iid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Member int64  `json:"member"`
		Mode   string `json:"mode"` // pair ("Alleen wij tweeën", default) or bands
	}
	if !readJSON(w, r, &req) || !pairMode(w, req.Mode) {
		return
	}
	ctx, m := r.Context(), member(r)
	// Answering is the person's own (the post is theirs), also in the home
	// without a band: the same rule as reacting, not a band's Interesse.
	if c := s.prikMay(ctx, m, "answer"); !c.OK {
		prikRefused(w, c)
		return
	}
	p, err := s.st.AnswerInterest(ctx, m, iid, req.Member, req.Mode)
	switch {
	case errors.Is(err, store.ErrBlocked):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "your bands blocked each other", "band_blocked": true})
		return
	case errors.Is(err, store.ErrPostClosed):
		writeErr(w, http.StatusConflict, "closed")
		return
	case err != nil:
		storeErr(w, err)
		return
	}
	s.pingPair(ctx, p)
	writeJSON(w, http.StatusOK, pairAnswer(p))
}

// pingAccounts: these people's bells refetch (but not skip's).
func (s *server) pingAccounts(accts []int64, skip int64) {
	for _, a := range accts {
		if a != skip {
			s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
		}
	}
}

// pingNewSpace: a space opened: its bands see it and their bells refetch.
func (s *server) pingNewSpace(ctx context.Context, space int64) {
	bands, _ := s.st.SpaceBands(ctx, space)
	ev := liveEvent{Type: "changed", Topic: "spaces", Path: "/api/spaces/" + strconv.FormatInt(space, 10)}
	for _, b := range bands {
		s.hub.publish(b, ev)
		s.hub.publish(b, liveEvent{Type: "changed", Topic: "notices"})
	}
}

// ---------- saved searches ----------

func (s *server) prikSearches(w http.ResponseWriter, r *http.Request) {
	xs, err := s.st.Searches(r.Context(), member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	for i := range xs {
		xs[i].RegionName = regionName(xs[i].Region)
	}
	writeJSON(w, http.StatusOK, map[string]any{"searches": xs, "max": store.SearchesMax})
}

func (s *server) prikSaveSearch(w http.ResponseWriter, r *http.Request) {
	var x store.Search
	if !readJSON(w, r, &x) {
		return
	}
	ctx, m := r.Context(), member(r)
	if c := s.prikMay(ctx, m, "search"); !c.OK {
		prikRefused(w, c)
		return
	}
	x.Instrument = strings.ToLower(strings.TrimSpace(x.Instrument))
	x.Genre = cleanName(x.Genre, 30)
	if (x.Kind != "" && !slices.Contains(store.PostKinds, x.Kind)) || (x.Commitment != "" && !slices.Contains(store.Commitments, x.Commitment)) ||
		(x.Instrument != "" && !store.KnownPrik(&x.Instrument)) || (x.Region != "" && regionName(x.Region) == "") {
		writeErr(w, http.StatusBadRequest, "unknown filter value")
		return
	}
	if x.Kind == "" && x.Commitment == "" && x.Instrument == "" && x.Region == "" && x.Genre == "" {
		writeErr(w, http.StatusBadRequest, "pick at least one filter")
		return
	}
	x, err := s.st.SaveSearch(ctx, m.Account, x)
	switch {
	case errors.Is(err, store.ErrPostLimit):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "at most 5 saved searches", "max": store.SearchesMax})
		return
	case errors.Is(err, store.ErrConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": "already saved", "already": true, "id": x.ID})
		return
	case err != nil:
		serverErr(w, err)
		return
	}
	x.RegionName = regionName(x.Region)
	writeJSON(w, http.StatusCreated, x)
}

func (s *server) prikPauseSearch(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Paused *bool `json:"paused"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Paused == nil {
		writeErr(w, http.StatusBadRequest, "missing paused")
		return
	}
	s.done(w, s.st.PauseSearch(r.Context(), member(r).Account, id, *req.Paused))
}

func (s *server) prikDeleteSearch(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteSearch(r.Context(), member(r).Account, id); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Melden on a post and on a reaction (trust.go's reportKinds). Reporting a
// post also hides it from the reporter (store.shownTo).
func init() {
	reportKinds["prikbord"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx, m := r.Context(), member(r)
		p, err := s.st.PostFor(ctx, m, id)
		if err != nil || p.Mine {
			return reportTarget{}, store.ErrNotFound
		}
		label := p.BandName
		if p.Band == 0 {
			c, _ := s.st.Card(ctx, p.Account())
			label = c.Name + " (persoonlijk bericht)"
		}
		text := "Prikbord: " + store.PostTitle(p)
		for _, x := range []string{regionName(p.Region), strings.Join(p.Genres, ", "), p.Rhythm, p.Trial, p.Text} {
			if x != "" {
				text += " · " + x
			}
		}
		return reportTarget{Account: p.Account(), Member: p.Member(), Band: p.Band, Label: label, Snapshot: []store.SnapItem{{ID: id, Who: label, Text: text, Reported: true}}}, nil
	}
	reportKinds["prikbord-reactie"] = func(s *server, r *http.Request, id int64, _ []int64) (reportTarget, error) {
		ctx, m := r.Context(), member(r)
		var post int64
		if err := s.st.DB.QueryRowContext(ctx, `SELECT post_id FROM prikbord_reactions WHERE id = ?`, id).Scan(&post); err != nil {
			return reportTarget{}, store.ErrNotFound
		}
		rs, err := s.st.Reactions(ctx, m, post)
		if err != nil {
			return reportTarget{}, store.ErrNotFound
		}
		for _, x := range rs {
			if x.ID == id {
				label, acct, ws, _ := s.st.MemberLabel(ctx, x.Member)
				if label == "" {
					label = x.Who
				}
				return reportTarget{Account: acct, Member: x.Member, Band: ws, Label: label, Snapshot: []store.SnapItem{{ID: id, Who: x.Who, Text: "Reactie op het prikbord: " + x.Text, Reported: true}}}, nil
			}
		}
		return reportTarget{}, store.ErrNotFound
	}
}
