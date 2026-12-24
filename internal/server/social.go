package server

import (
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Social events and open jams (docs/DESIGN.md §7.0.2; store/social.go holds
// the rules). Everything is signed-in only. A request acts as the member of
// the band in the URL ("Naam · Band"); host actions need a lid or invaller
// of the host band, acting in that band.
//
//	GET    /api/scene/agenda?from=YYYY-MM-DD        the hub agenda (followed bands first)
//	PUT    /api/scene/follow/{band}       {on}      Volgen (private; no counts anywhere)
//	GET    /api/scene/events/{id}                   the event page, trimmed to the viewer
//	PUT    /api/scene/events/{id}         {…}       host: visibility, kind, region, address, blurb, caps, rules…; day, part, start (the planner event)
//	PUT    /api/scene/events/{id}/series-follow {on}  follow this recurring jam privately
//	PUT    /api/scene/events/{id}/rsvp    {category, instrument, show_name, note, rules}
//	DELETE /api/scene/events/{id}/rsvp
//	POST   /api/scene/events/{id}/rsvps/{rid} {approve}   host: approve or remove
//	POST   /api/scene/events/{id}/pool    {song | title}  host: a band song; participant: a suggestion
//	PUT    /api/scene/events/{id}/pool/{pid} {added, original, remove}   host
//	GET    /api/scene/events/{id}/pool/{pid}        chords + scat (participants and host)
//	POST   /api/scene/events/{id}/votes   {pool, on}      participants: 3 votes
//	PUT    /api/scene/events/{id}/pool/{pid}/tracks {recording, on}  host: share a backing/karaoke track with the players
//	GET    /api/scene/events/{id}/pool/{pid}/tracks/{rid}/audio     players (the jam's day + 24 h) and host
//	PUT    /api/scene/events/{id}/takes   {recording, on} host: the night's takes
//	GET    /api/scene/events/{id}/takes/{rid}/audio       participants and host

func (s *server) sceneRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/scene/voorjou", s.auth(s.sceneForYou))
	mux.Handle("POST /api/scene/avonden", s.auth(s.putScene))
	mux.Handle("PUT /api/scene/avonden/{id}", s.auth(s.putScene))
	mux.Handle("POST /api/scene/avonden/{id}/oproep", s.auth(s.jamCall))
	mux.Handle("GET /api/scene/agenda", s.auth(s.sceneAgenda))
	mux.Handle("GET /api/scene/live", s.auth(s.sceneLive))
	mux.Handle("PUT /api/scene/follow/{id}", s.auth(s.sceneFollow))
	mux.Handle("GET /api/scene/events/{id}", s.auth(s.getScene))
	mux.Handle("PUT /api/scene/events/{id}", s.auth(s.putScene))
	mux.Handle("PUT /api/scene/events/{id}/announce", s.auth(s.announceGig))
	mux.Handle("PUT /api/scene/events/{id}/series-follow", s.auth(s.seriesFollow))
	mux.Handle("PUT /api/scene/events/{id}/rsvp", s.auth(s.putRSVP))
	mux.Handle("DELETE /api/scene/events/{id}/rsvp", s.auth(s.deleteRSVP))
	mux.Handle("POST /api/scene/events/{id}/rsvps/{rid}", s.auth(s.decideRSVP))
	mux.Handle("POST /api/scene/events/{id}/pool", s.auth(s.addPool))
	mux.Handle("PUT /api/scene/events/{id}/pool/{pid}", s.auth(s.putPool))
	mux.Handle("GET /api/scene/events/{id}/pool/{pid}", s.auth(s.getPoolSong))
	mux.Handle("PUT /api/scene/events/{id}/pool/{pid}/tracks", s.auth(s.putJamTrack))
	mux.Handle("GET /api/scene/events/{id}/pool/{pid}/tracks/{rid}/audio", s.auth(s.jamTrackAudio))
	mux.Handle("POST /api/scene/events/{id}/votes", s.auth(s.jamVote))
	mux.Handle("PUT /api/scene/events/{id}/takes", s.auth(s.putEventTake))
	mux.Handle("GET /api/scene/events/{id}/takes/{rid}/audio", s.auth(s.eventTakeAudio))
	s.samenRoutes(mux)      // "Nog eens spelen?" (samen.go)
	s.walkInRoutes(mux)     // walk-ins on a jam's night list (walkins.go)
	s.nightPlaceRoutes(mux) // the jam board's places (nightplaces.go)
}

// sceneView: an event as one viewer sees it.
type sceneView struct {
	e      store.SceneEvent
	tier   string // the viewer's tier in the host band ("" = none)
	host   bool   // a lid or invaller of the host band (any of their profiles)
	acting bool   // and acting as that band now (host actions)
	rsvp   store.RSVP
	has    bool // has an answer (any status)
}

// participant: an accepted player (meespelen, going).
func (v sceneView) participant() bool {
	return v.has && v.rsvp.Category == store.CatPlay && v.rsvp.Status == "going"
}

// insider: may see the jam's pool, line-up, songs and takes.
func (v sceneView) insider() bool { return v.host || v.participant() }

// scene loads event {id} for the viewer; 404 when they may not see it.
func (s *server) scene(w http.ResponseWriter, r *http.Request) (sceneView, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return sceneView{}, false
	}
	ctx := r.Context()
	m := member(r)
	e, err := s.st.SceneEvent(ctx, id)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return sceneView{}, false
	}
	tiers, err := s.st.AccountTiers(ctx, m.Account)
	if err != nil {
		serverErr(w, err)
		return sceneView{}, false
	}
	v := sceneView{e: e, tier: tiers[e.Band]}
	v.host = store.Full(v.tier)
	v.acting = m.Workspace.ID == e.Band && store.Full(m.Tier)
	if e.Band == 0 {
		v.host = e.HostAccount == m.Account
	}
	v.rsvp, v.has = s.st.MyRSVP(ctx, e.ID, m.Account)
	if !v.host && !store.SceneVisible(e.Visibility, e.State, v.tier, v.has && v.rsvp.Status != "removed") {
		writeErr(w, http.StatusNotFound, "not found")
		return v, false
	}
	return v, true
}

// personalHost never grants access to the open band's songs or takes.
func (s *server) personalHost(w http.ResponseWriter, r *http.Request) (sceneView, bool) {
	v, ok := s.scene(w, r)
	if !ok {
		return v, false
	}
	if !v.host || v.e.Band != 0 {
		writeErr(w, 403, "only the organizer")
		return v, false
	}
	return v, true
}

// personalPublic: may the signed-in host of a night without a band mark it
// Openbaar? The server's public agenda and the basis plan decide, as for a
// band; the public agenda lists it only while its host is out of probation
// (store openbaar), so a host in probation is not offered the tick.
func (s *server) personalPublic(r *http.Request) bool {
	acct := member(r).Account
	return s.publicAgendaOn(r) && s.st.MayPublic(r.Context(), 0) && s.st.ProbationUntil(r.Context(), acct) == 0 && s.st.FrozenUntil(r.Context(), acct) == 0
}

func (s *server) canOrganize(r *http.Request) prikCan {
	m, ctx := member(r), r.Context()
	if s.st.PersonName(ctx, m.Account) == "" {
		return refuse("card", "Zet je muzikantkaart met je naam aan om een avond te organiseren.")
	}
	if s.st.FrozenUntil(ctx, m.Account) != 0 {
		return refuse("frozen", reachMessage(errFrozen))
	}
	if until := s.st.ProbationUntil(ctx, m.Account); until != 0 {
		return refuse("probation", "Een avond organiseren kan na je proeftijd op "+prikDate(until)+".")
	}
	return prikCan{OK: true}
}

// hostScene: the event, for a host action (a lid or invaller of the host band, in that band).
func (s *server) hostScene(w http.ResponseWriter, r *http.Request) (sceneView, bool) {
	v, ok := s.scene(w, r)
	if !ok {
		return v, false
	}
	if !v.acting {
		writeErr(w, http.StatusForbidden, "only the host band")
		return v, false
	}
	return v, true
}

func sceneErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeErr(w, http.StatusNotFound, "not found")
	case errors.Is(err, store.ErrHubState):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "hub_state": true})
	case errors.Is(err, store.ErrCategory):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "meespelen needs a lid or invaller profile, at a jam or open rehearsal, on an offered instrument", "category": true})
	case errors.Is(err, store.ErrRemoved):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": err.Error(), "removed": true})
	case errors.Is(err, store.ErrRules):
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "rules": true})
	case errors.Is(err, store.ErrLimit):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "limit": true})
	case errors.Is(err, store.ErrConflict):
		writeErr(w, http.StatusConflict, "already there")
	case errors.Is(err, store.ErrForbidden):
		writeErr(w, http.StatusForbidden, "closed")
	case errors.Is(err, errBlocked):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "Dat kan niet bij dit evenement.", "blocked": true})
	case errors.Is(err, errFrozen), errors.Is(err, errProbation):
		reachErr(w, err)
	default:
		serverErr(w, err)
	}
}

// pingScene: the event's page changed for the host band and everyone with an
// answer; an evening on the scene's agenda also tells every open Uitagenda.
func (s *server) pingScene(r *http.Request, e store.SceneEvent) {
	if e.Effective == store.VisHub {
		s.agendaChanged(r)
	}
	ev := liveEvent{Type: "changed", Topic: "scene", Path: "/api/scene/events/" + strconv.FormatInt(e.ID, 10), Client: clientID(r)}
	if e.Band == 0 {
		s.hub.publishAccount(e.HostAccount, ev)
	} else {
		s.hub.publish(e.Band, ev)
	}
	for _, a := range s.st.RSVPAccounts(r.Context(), e.ID) {
		s.hub.publishAccount(a, ev)
	}
}

// agendaChanged: an evening every musician may see came, moved, filled up or
// went, so open Uitagenda pages refetch now (W39). A bare ping (publishScene):
// no event id, band or place; GET /api/scene/agenda shows each viewer only the
// evenings they may see.
func (s *server) agendaChanged(r *http.Request) {
	s.hub.publishScene(liveEvent{Type: "changed", Topic: "scene", Path: "/api/scene/agenda", Client: clientID(r)})
}

// agendaAfter: after a planner change of an event (before: as it was), ping
// the agenda when the event was on it or is on it now.
func (s *server) agendaAfter(r *http.Request, before store.SceneEvent, deleted bool) {
	if before.ID == 0 || before.Band != member(r).Workspace.ID {
		return
	}
	on := before.Effective == store.VisHub
	if !on && !deleted {
		after, err := s.st.SceneEvent(r.Context(), before.ID)
		on = err == nil && after.Effective == store.VisHub
	}
	if on {
		s.agendaChanged(r)
	}
}

// sceneNotify: immediate notices (an answer that moved by someone else's
// action, an event that moved or was cancelled, a request for the host).
func (s *server) sceneNotify(r *http.Request, e store.SceneEvent, kind string, accts []int64, what string) {
	for _, a := range accts {
		s.st.AddSceneNotice(r.Context(), a, kind, e, what, 0)
		s.hub.publishAccount(a, liveEvent{Type: "changed", Topic: "notices"})
	}
}

func (s *server) notifyMoved(r *http.Request, e store.SceneEvent, moved []store.Moved) {
	for _, mv := range moved {
		s.sceneNotify(r, e, "rsvp", []int64{mv.Account}, mv.Status)
	}
}

// ---------- the agenda and following ----------

// scenePreferences uses only this viewer's own instrument choices. It
// never exposes the host band's private line-up to another musician.
func (s *server) scenePreferences(r *http.Request, card store.MusicianCard) (string, []string, error) {
	ctx, m := r.Context(), member(r)
	region := regionKey(card.Region)
	if m.Tier == store.TierHome && card.On {
		return region, card.Instruments, nil
	}
	if !store.Full(m.Tier) {
		return region, nil, nil
	}
	if region == "" {
		band, err := s.st.BandPageOf(ctx, m.Workspace.ID)
		if err != nil {
			return "", nil, err
		}
		region = regionKey(band.Region)
	}
	slots, _, err := s.st.BandLineup(ctx, m.Workspace.ID)
	if err != nil {
		return "", nil, err
	}
	profile, err := s.st.Profile(ctx, m)
	if err != nil {
		return "", nil, err
	}
	words := append([]string{}, card.Instruments...)
	for _, slot := range slots {
		if slot.Member == m.ID {
			words = append(words, slot.Role)
		}
	}
	words = append(words, profile.Roles...)
	if inst, ok := instruments.ByID(s.st.Instrument(ctx, m.ID)); ok {
		words = append(words, inst.Word)
	}
	return region, words, nil
}

func (s *server) matchOpenings(r *http.Request, items []store.AgendaItem, words []string) error {
	if len(words) == 0 {
		return nil
	}
	open, err := s.st.SceneOpenings(r.Context(), items)
	if err != nil {
		return err
	}
	for i, e := range items {
		if e.Mine != "" {
			continue
		}
		for _, word := range words {
			for _, slot := range open[e.ID] {
				if instruments.Meets(word, slot) {
					items[i].Match = slot
					break
				}
			}
			if items[i].Match != "" {
				break
			}
		}
	}
	return nil
}

func (s *server) sceneAgenda(w http.ResponseWriter, r *http.Request) {
	from := r.URL.Query().Get("from")
	if from == "" {
		from = s.now().Format(time.DateOnly)
	}
	if !validDay(from) {
		writeErr(w, http.StatusBadRequest, "from must be YYYY-MM-DD")
		return
	}
	m := member(r)
	items, err := s.st.SceneAgenda(r.Context(), m.Account, from, store.Full(m.Tier) || m.Tier == store.TierHome && s.st.Musician(r.Context(), m.Account))
	if err != nil {
		serverErr(w, err)
		return
	}
	card, err := s.st.Card(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	local, words, err := s.scenePreferences(r, card)
	if err != nil {
		serverErr(w, err)
		return
	}
	if err = s.matchOpenings(r, items, words); err != nil {
		serverErr(w, err)
		return
	}
	genres := map[int64][]string{}
	// The regions of what is on, for the filter: {id, name} like GET /api/regions.
	names := map[string]string{}
	for i := range items {
		ws := items[i].Band
		if _, ok := genres[ws]; ws != 0 && !ok && store.Full(m.Tier) {
			genres[ws] = nil
			if _, shown := s.pageShown(r, ws); shown {
				if page, err := s.st.BandPageOf(r.Context(), ws); err == nil {
					genres[ws] = page.Genres
				}
			}
		}
		items[i].Genres = genres[ws]
		items[i].Region, items[i].RegionName = shownRegion(items[i].Region)
		if items[i].Region != "" {
			names[items[i].Region] = items[i].RegionName
		}
	}
	rl := []map[string]string{}
	for id, n := range names {
		rl = append(rl, map[string]string{"id": id, "name": n})
	}
	sort.Slice(rl, func(i, j int) bool { return rl[i]["name"] < rl[j]["name"] })
	writeJSON(w, http.StatusOK, map[string]any{"organize": s.canOrganize(r), "organizer": s.st.PersonName(r.Context(), m.Account), "public_agenda": s.personalPublic(r), "items": items, "regions": rl, "local": local, "today": s.now().Format(time.DateOnly), "prefer_match": store.Full(m.Tier) && len(card.Instruments) > 0})
}

func (s *server) sceneFollow(w http.ResponseWriter, r *http.Request) {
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
	if err := s.st.Follow(r.Context(), member(r).Account, id, req.On); err != nil {
		sceneErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": req.On})
}

func (s *server) seriesFollow(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok {
		return
	}
	var req struct {
		On bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if v.e.Series == nil || req.On && (v.host || v.e.Kind != "jam" || v.e.State != "bevestigd" || v.e.Effective == store.VisBand) {
		sceneErr(w, store.ErrForbidden)
		return
	}
	if err := s.st.FollowSeries(r.Context(), member(r).Account, v.e.ID, req.On); err != nil {
		sceneErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"on": req.On})
}

// ---------- the event page ----------

type scenePerson struct {
	Coffee     int64  `json:"coffee,omitempty"` // named co-player's RSVP, never an account id
	Name       string `json:"name"`
	Band       string `json:"band"`
	Category   string `json:"category"`
	Instrument string `json:"instrument,omitempty"`
	Aanhang    bool   `json:"aanhang,omitempty"`
	PlayedWith bool   `json:"played_with,omitempty"` // "Speelde al met je" (samen.go)
}

func (s *server) getScene(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	m := member(r)
	e := v.e
	if e.Series != nil {
		following, err := s.st.FollowingSeries(ctx, m.Account, e.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		e.Series.Following = following
	}
	if !store.ShowAddress(v.host, v.rsvp.Status) {
		e.Address = ""
	}
	e.Region, e.RegionName = shownRegion(e.Region)
	tier, _ := s.st.MemberTier(ctx, m)
	personal := e.Band == 0
	owner := personal && v.host
	// A person's night is only said to be on the public agenda while it is
	// listed there (its host out of probation, the plan, the server switch):
	// a stored tick that no longer holds is never shown as fact.
	if personal && e.Public && e.State == "bevestigd" && !(s.publicAgendaOn(r) && s.st.PublicLiveEvent(ctx, e.ID)) {
		e.Public = false
	}
	player := store.Full(tier) || tier == store.TierHome && s.st.Musician(ctx, m.Account)
	if tier == store.TierHome {
		m.DisplayName = s.st.PersonName(ctx, m.Account)
	}
	follows, _ := s.st.Follows(ctx, m.Account)
	out := map[string]any{
		"event": e, "host": v.host, "acting": v.acting || owner, "followed": follows[e.Band],
		"profile":  map[string]any{"name": m.DisplayName, "band": m.Workspace.Name, "tier": tier},
		"can_play": (e.Kind == "jam" || e.Kind == "open") && player,
	}
	if e.State == "bevestigd" {
		if settings, err := s.st.LiveSettings(ctx, e.ID); err == nil && settings.Enabled {
			out["live_notice"] = true
			record := settings.Record
			_ = s.st.DB.QueryRowContext(ctx, `SELECT record FROM live_streams WHERE event_id=? AND NOT trial AND state IN ('starting','live','interrupted')`, e.ID).Scan(&record)
			out["live_recording"] = record
		}
	}
	if v.acting {
		// Openbaar (the public agenda): offered when the server and the band's
		// plan allow it; page_gig: a gig already Openbaar on the band page.
		out["public_agenda"] = s.publicAgendaOn(r) && s.st.MayPublic(ctx, e.Band)
		out["page_gig"] = s.st.PublicPageGig(ctx, e.Band, e.ID)
		if e.PlanKind == "optreden" && e.Kind == "gig" && m.Tier == store.TierLid {
			current, last, err := s.st.GigAnnouncements(ctx, e)
			if err != nil {
				serverErr(w, err)
				return
			}
			out["announcement"], out["last_announcement"] = current, last
		}
	}
	if owner {
		// A night hosted by a person may be Openbaar too (leader 22 Dec
		// 2026, P0-37): offered when the server and the basis plan allow it.
		out["public_agenda"] = s.personalPublic(r)
	} else if personal && s.coHost(ctx, e, m.Account) {
		out["cohost"] = true // its host named you: you may start the night's stream
	}
	if v.acting || owner {
		if e.Kind == "jam" { // the jam-oproep (invaller.go): which instruments were called; never who was asked
			out["calls"] = s.st.JamCalls(ctx, e.ID)
			if owner {
				can := s.canOrganize(r)
				if s.st.PersonCalls(ctx, m.Account) >= store.PersonCallsMax {
					can = refuse("dates", "Je hebt de afgelopen zeven dagen al drie oproepen gedaan.")
				}
				out["call_can"] = can
			} else {
				out["call_can"] = s.invalMay(ctx, m, "ask")
				out["call_limits"] = s.st.InvalLimitsOf(ctx, e.Band)
			}
			callable := []string{}
			if js, err := s.st.JamInstruments(ctx, e.ID); err == nil && e.Effective == store.VisHub && e.Day >= s.now().Format("2006-01-02") {
				for _, j := range js {
					if len(store.InvalMatch(j.Instrument)) > 0 {
						callable = append(callable, j.Instrument)
					}
				}
			}
			out["call_instruments"] = callable
		}
	}
	if v.host {
		var slug string
		s.st.DB.QueryRowContext(ctx, `SELECT coalesce(slug, '') FROM workspaces WHERE id = ?`, e.Band).Scan(&slug)
		out["host_slug"] = slug
	}
	if v.has {
		out["mine"] = v.rsvp
	}
	rs, err := s.st.RSVPs(ctx, e.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	// Only the host manages every answer. A fan profile never gets other
	// attendees' names, even if its account has another musician profile.
	host := owner || v.host && store.Full(tier)
	seeNames := host || player && v.has && v.rsvp.Status == "going" && v.rsvp.ShowName
	people := []scenePerson{}
	named := map[int64]bool{}
	namedMembers := map[int64]bool{}
	played := s.st.PlayedWith(ctx, m.Account)
	for i, x := range rs {
		rs[i].PlayedWith = played[x.Account]
		if !seeNames || x.Status != "going" || !x.ShowName {
			continue
		}
		if x.Aanhang {
			out["audience"] = true
		} else if x.Musician {
			people = append(people, scenePerson{Name: x.Name, Band: x.Band, Category: x.Category, Instrument: x.Instrument, PlayedWith: played[x.Account]})
			if e.Kind == "jam" && v.insider() && x.Category == store.CatPlay && x.Account != m.Account {
				people[len(people)-1].Coffee = x.ID
			}
			named[x.ID] = true
			namedMembers[x.Member] = true
		}
	}
	out["people"] = people
	if host {
		out["rsvps"] = rs
		if e.Kind == "jam" && (v.acting || owner) {
			// Walk-ins (walkins.go): only the night's hosts see them.
			walkins, err := s.st.WalkIns(ctx, e.ID)
			if err != nil {
				serverErr(w, err)
				return
			}
			out["walkins"] = walkins
			out["walkin_invite"] = s.walkInInvite(r, m.Account)
			// The board's places set by hand (nightplaces.go): the hosts only.
			places, err := s.st.NightPlaces(ctx, e.ID)
			if err != nil {
				serverErr(w, err)
				return
			}
			out["places"] = places
		}
	}
	if e.Kind == "jam" {
		js, err := s.st.JamInstruments(ctx, e.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
		type instrument struct {
			Instrument string `json:"instrument"`
			Cap        int    `json:"cap"`
			Full       bool   `json:"full"`
		}
		instruments := []instrument{}
		for _, j := range js {
			instruments = append(instruments, instrument{j.Instrument, j.Cap, j.Cap > 0 && j.Going >= j.Cap})
		}
		out["instruments"] = instruments
	}
	if !personal && v.insider() && store.Full(tier) {
		pool, err := s.st.Pool(ctx, e, m.Account)
		if err != nil {
			serverErr(w, err)
			return
		}
		if !host { // suggestions waiting for the host stay with their suggester's view only as "voorgesteld"
			kept := pool[:0]
			for _, p := range pool {
				if !namedMembers[p.By] {
					p.SuggestedBy = ""
				}
				if p.Added || p.By == m.ID {
					kept = append(kept, p)
				}
			}
			pool = kept
		}
		out["pool"] = pool
		if k := s.st.JamKnows(ctx, e, m, pool); k != nil {
			out["pool_knows"] = k
		}
		if lu, err := s.st.Lineup(ctx, e); err == nil {
			if !host {
				for i := range lu {
					slots := lu[i].Slots[:0]
					for _, slot := range lu[i].Slots {
						if named[slot.Player] {
							slots = append(slots, slot)
						}
					}
					lu[i].Slots = slots
				}
			}
			out["lineup"] = lu
		}
		takes, err := s.st.EventTakes(ctx, e)
		if err != nil {
			serverErr(w, err)
			return
		}
		out["takes"] = takes
		out["lyrics_now"] = e.ShareLyrics && store.JamWindow(e.Day, time.Now())
	}
	if c := s.samenCard(r, v); c != nil && store.Full(tier) {
		out["samen"] = c
	}
	if v.acting {
		// The night's published takes of the band, to attach.
		rows, err := s.st.DB.QueryContext(ctx, `SELECT r.id,r.name,r.day,r.duration,coalesce(s.title,''),coalesce(m.display_name,''),coalesce(r.event_id=?3,0)
 FROM recordings r LEFT JOIN members m ON m.id=r.uploaded_by
 LEFT JOIN songs s ON s.workspace_id=r.workspace_id AND s.id=json_extract(r.chapters_json,'$[0].song') AND s.deleted_at IS NULL
 WHERE r.workspace_id=?1 AND r.visibility='band' AND r.kind='session' AND r.source_rev>0 AND r.parent_id IS NULL
 AND ((r.day=?2 AND (r.event_id IS NULL OR r.event_id=?3)) OR EXISTS(SELECT 1 FROM event_takes t WHERE t.event_id=?3 AND t.recording_id=r.id))
 ORDER BY 7 DESC,r.id`, e.Band, e.Day, e.ID)
		if err == nil {
			cand := []store.EventTake{}
			for rows.Next() {
				var t store.EventTake
				if err := rows.Scan(&t.ID, &t.Name, &t.Day, &t.Duration, &t.Song, &t.Publisher, &t.Linked); err != nil {
					rows.Close()
					serverErr(w, err)
					return
				}
				cand = append(cand, t)
			}
			rows.Close()
			out["candidate_takes"] = cand
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func validLevel(level string) bool {
	return level == "" || level == "all" || level == "beginners" || level == "advanced"
}

// putScene: the host sets who sees the event and how it runs.
func (s *server) putScene(w http.ResponseWriter, r *http.Request) {
	create := r.Method == "POST"
	personal := create || strings.HasPrefix(r.Pattern, "PUT /api/scene/avonden/")
	var v sceneView
	var ok bool
	if create {
		m := member(r)
		v.e = store.SceneEvent{HostAccount: m.Account, BandName: s.st.PersonName(r.Context(), m.Account), State: "bevestigd"}
		ok = true
	} else if personal {
		v, ok = s.personalHost(w, r)
	} else {
		v, ok = s.hostScene(w, r)
	}
	if !ok {
		return
	}
	var req struct {
		store.SceneSettings
		Rev      *int64 `json:"rev"`
		SceneRev *int64 `json:"scene_rev"`
		// When: the planner's day, day part and start, changed from the
		// event page; everyone with an answer hears it moved (sceneChanged).
		Day   *string `json:"day"`
		Part  *string `json:"part"`
		Start *string `json:"start"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	in := req.SceneSettings
	if !validLevel(in.Level) {
		writeErr(w, http.StatusBadRequest, "unknown level")
		return
	}
	if in.Kind == "" {
		in.Kind = v.e.Kind
	}
	// A region from the one list (regions.go), stored as its id; an older
	// free text stays as long as the host leaves it alone.
	if k := regionKey(in.Region); k != "" {
		in.Region = k
	} else if in.Region = cleanName(in.Region, 60); in.Region != "" && in.Region != v.e.Region {
		writeErr(w, http.StatusBadRequest, "unknown region")
		return
	}
	in.Address = cleanName(in.Address, 200)
	if personal && !s.personalPublic(r) || !personal && (!s.publicAgendaOn(r) || !s.st.MayPublic(r.Context(), v.e.Band)) {
		in.Public = nil // not offered: keep what was stored (it is not listed anyway)
	}
	var okText bool
	if in.Blurb, okText = cleanText(in.Blurb, 1000); !okText && in.Blurb != "" {
		writeErr(w, http.StatusBadRequest, "text too long")
		return
	}
	if in.Rules, okText = cleanText(in.Rules, 2000); !okText && in.Rules != "" {
		writeErr(w, http.StatusBadRequest, "rules too long")
		return
	}
	if in.GuestCap < 0 || in.GuestCap > 10000 || in.PlayCap < 0 || in.PlayCap > 1000 {
		writeErr(w, http.StatusBadRequest, "bad cap")
		return
	}
	if in.Instruments != nil {
		clean := map[string]int{}
		for k, n := range in.Instruments {
			// A jam's instrument is a word of the one list (internal/instruments): "Bassist" is bas.
			k = instruments.PartWord(cleanName(k, 30))
			if k == "" || n < 0 || n > 100 {
				continue
			}
			clean[k] = max(clean[k], n)
		}
		if len(clean) > 20 {
			writeErr(w, http.StatusBadRequest, "too many instruments")
			return
		}
		in.Instruments = clean
	}
	if in.MonthlyCount != 0 && (in.MonthlyCount < 2 || in.MonthlyCount > 12 || in.Kind != "jam" || v.e.State == "geschrapt" || in.Cancel || !create && (req.Rev == nil || req.SceneRev == nil)) {
		writeErr(w, 400, "invalid series")
		return
	}
	if req.Rev != nil && *req.Rev != v.e.Rev || req.SceneRev != nil && *req.SceneRev != v.e.SceneRev {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale"})
		return
	}
	day, part, start := v.e.Day, v.e.Part, v.e.Start
	if req.Day != nil {
		day = *req.Day
	}
	if req.Part != nil {
		part = *req.Part
	}
	if req.Start != nil {
		start = strings.TrimSpace(*req.Start)
	}
	if !validDay(day) || !validPart(part) || (start != "" && !startRe.MatchString(start)) {
		writeErr(w, 400, "bad day, part or start (HH:MM)")
		return
	}
	if in.Kind == "jam" && len(in.Instruments) == 0 {
		existing, err := s.st.JamInstruments(r.Context(), v.e.ID)
		if err != nil {
			sceneErr(w, err)
			return
		}
		if in.Instruments != nil || len(existing) == 0 {
			writeErr(w, 400, "missing instruments")
			return
		}
	}
	if personal {
		if !in.Cancel || create {
			if c := s.canOrganize(r); !c.OK {
				prikRefused(w, c)
				return
			}
		}
		// Cancelling is also available to a frozen organizer, without a way to publish changes.
		if in.Cancel && !create {
			day, part, start = v.e.Day, v.e.Part, v.e.Start
			e := v.e
			in = store.SceneSettings{Kind: e.Kind, Visibility: e.Visibility, Venue: e.Venue, City: e.City, Level: e.Level, Region: e.Region, Address: e.Address, Blurb: e.Blurb, Rules: e.Rules, GuestCap: e.GuestCap, PlayCap: e.PlayCap, Approval: e.Approval, Cancel: true}
		}
		in.Venue = cleanName(in.Venue, 100)
		in.City = cleanName(in.City, 80)
		if (in.Kind != "jam" && in.Kind != "open") || in.ShareLyrics || in.Visibility != store.VisHub || in.Venue == "" || in.City == "" || in.Region == "" || day < s.now().Format(time.DateOnly) && !in.Cancel || create && in.Cancel || !create && (req.Rev == nil || req.SceneRev == nil) {
			writeErr(w, 400, "invalid evening")
			return
		}
		if !in.Cancel && !s.allowSocialText(w, r, strings.Join([]string{in.Venue, in.City, in.Blurb, in.Rules, in.Address}, "\n")) {
			return
		}
	}
	e, err := s.st.SetScene(r.Context(), member(r), v.e, in, day, part, start)
	if errors.Is(err, store.ErrStale) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "stale"})
		return
	}
	if err != nil {
		sceneErr(w, err)
		return
	}
	if create {
		if e.Effective == store.VisHub {
			s.agendaChanged(r) // a new open evening: the Uitagenda shows it now (W39)
		}
		writeJSON(w, http.StatusCreated, e)
		return
	}
	moved := day != v.e.Day || part != v.e.Part || start != v.e.Start || personal && in.Cancel
	if moved {
		s.sceneChanged(r, v.e, false)
	}
	if !personal && (moved || in.MonthlyCount != 0) {
		s.pingLinkedBands(r)
		s.hub.publish(v.e.Band, liveEvent{Type: "changed", Topic: "planner", Client: clientID(r)})
	}
	s.pingScene(r, e)
	writeJSON(w, http.StatusOK, e)
}

// ---------- RSVPs ----------

func (s *server) putRSVP(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok {
		return
	}
	var in store.RSVPIn
	if !readJSON(w, r, &in) {
		return
	}
	in.Note = cleanName(in.Note, 200)
	if v.e.State == "geschrapt" || v.e.Day < time.Now().AddDate(0, 0, -1).Format("2006-01-02") {
		writeErr(w, http.StatusConflict, "this event is over or cancelled")
		return
	}
	m := member(r)
	action := "rsvp"
	if in.Category == store.CatPlay && v.e.Kind == "jam" {
		action = "jam-signup"
	}
	e := v.e
	if err := s.mayReach(r.Context(), m.Account, e.HostAccount, action); err != nil {
		if !errors.Is(err, errProbation) {
			sceneErr(w, err)
			return
		}
		e.Approval = true // a new account (probation) may sign up; the host approves (SOCIAL §4)
	}
	if v.host && !v.acting {
		v.host = false // signing up from another band: like anyone else
	}
	rv, moved, err := s.st.SetRSVP(r.Context(), e, m, in, v.acting)
	if err != nil {
		sceneErr(w, err)
		return
	}
	s.notifyMoved(r, e, moved)
	if rv.Status == "pending" && (!v.has || v.rsvp.Status != "pending") {
		hosts := []int64{e.HostAccount}
		if e.Band != 0 {
			hosts = s.st.HostAccounts(r.Context(), e.Band)
		}
		s.sceneNotify(r, e, "request", hosts, "")
	}
	s.pingScene(r, e)
	writeJSON(w, http.StatusOK, rv)
}

func (s *server) deleteRSVP(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok {
		return
	}
	moved, err := s.st.CancelRSVP(r.Context(), v.e, member(r).Account)
	if err != nil {
		sceneErr(w, err)
		return
	}
	s.notifyMoved(r, v.e, moved)
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

// decideRSVP {approve}: the host approves a pending answer or removes someone.
func (s *server) decideRSVP(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if ok && !(v.acting || v.e.Band == 0 && v.host) {
		writeErr(w, 403, "only the organizer")
		return
	}
	if !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Approve *bool `json:"approve"`
	}
	if !readJSON(w, r, &req) || req.Approve == nil {
		if req.Approve == nil {
			writeErr(w, http.StatusBadRequest, "missing decision")
		}
		return
	}
	moved, err := s.st.DecideRSVP(r.Context(), v.e, rid, *req.Approve)
	if err != nil {
		sceneErr(w, err)
		return
	}
	s.notifyMoved(r, v.e, moved)
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

// ---------- the open jam ----------

func jamOnly(w http.ResponseWriter, v sceneView) bool {
	if v.e.Band == 0 || v.e.Kind != "jam" {
		writeErr(w, http.StatusNotFound, "not a jam")
		return false
	}
	return true
}

// addPool {song} or {title}: the host adds a song of the band (in the pool at
// once); a participant suggests a song of their own band (it crosses as
// scat) or a title; the host takes suggestions in.
func (s *server) addPool(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok || !jamOnly(w, v) {
		return
	}
	if !v.acting && !v.participant() {
		writeErr(w, http.StatusForbidden, "participants and the host")
		return
	}
	var req struct {
		Song  int64  `json:"song"`
		Title string `json:"title"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	title := cleanName(req.Title, 120)
	if req.Song == 0 && title == "" {
		writeErr(w, http.StatusBadRequest, "song or title")
		return
	}
	if !v.acting {
		if err := s.mayReach(r.Context(), m.Account, v.e.HostAccount, "jam-signup"); err != nil && !errors.Is(err, errProbation) {
			sceneErr(w, err)
			return
		}
		if t, _ := s.st.MemberTier(r.Context(), m); req.Song != 0 && !store.Full(t) {
			writeErr(w, http.StatusForbidden, "a song of your own band")
			return
		}
	}
	ws := int64(0)
	if req.Song != 0 {
		ws = m.Workspace.ID
	}
	id, err := s.st.AddPool(r.Context(), v.e, ws, req.Song, title, m, v.acting)
	if err != nil {
		sceneErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	writeJSON(w, http.StatusCreated, map[string]any{"id": id})
}

func (s *server) putPool(w http.ResponseWriter, r *http.Request) {
	v, ok := s.hostScene(w, r)
	if !ok || !jamOnly(w, v) {
		return
	}
	pid, err := strconv.ParseInt(r.PathValue("pid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	// No "original" any more: the host's own songs are those marked eigen
	// werk in the band (leader 23 Dec, G26 Q1); an old client's field is ignored.
	var req struct {
		Added  *bool `json:"added"`
		Remove bool  `json:"remove"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.SetPool(r.Context(), v.e, pid, req.Added, req.Remove); err != nil {
		sceneErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

// getPoolSong: a pool song for participants and the host: title, key,
// chords and scat (seeded per pool entry; the seed never leaves the server).
// The real words only for the host's own original when the host shares them
// ("tekst delen met deelnemers"), to accepted participants, during the jam
// window (AGENTS rule 1: covers and other bands' songs never).
func (s *server) getPoolSong(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok || !jamOnly(w, v) {
		return
	}
	if !v.insider() {
		writeErr(w, http.StatusForbidden, "participants and the host")
		return
	}
	pid, err := strconv.ParseInt(r.PathValue("pid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	p, err := s.st.PoolEntry(r.Context(), v.e, pid)
	if err != nil || p.Song == 0 || !p.Item.Added && !v.host {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	d, err := s.st.Song(r.Context(), p.Band, p.Song)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	chords := []Grip{}
	if d.Sheet != nil {
		if c, ok := sheetOut(*d.Sheet)["chords"].([]Grip); ok {
			chords = c
		}
	}
	// Real lyrics reach the other bands' players only for the host band's
	// eigen werk, read from the song now; a cover stays scat (G26 Q1).
	lyrics := d.OwnWork() && p.Band == v.e.Band && v.e.ShareLyrics && v.participant() && store.JamWindow(v.e.Day, time.Now())
	body := scat.Render(d.Body, scatSeed("jam\x00"+p.Seed))
	kind := "scat"
	if lyrics {
		body, kind = d.Body, "lyrics"
	}
	out := map[string]any{"kind": kind, "title": d.Title, "artist": d.Artist, "key": d.Key, "capo": d.Capo,
		"body": body, "chords": chords, "band": p.Item.Band}
	// Backing tracks the host shared with the players (TRACKS.md): only here,
	// from the pool; the acting host also gets the band's others to pick from.
	if p.Band == v.e.Band && (v.host || v.participant() && store.JamTrackWindow(v.e.Day, time.Now())) {
		if ts, err := s.st.JamTracks(r.Context(), v.e, p.Song, v.acting); err == nil {
			out["tracks"] = ts
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// jamPoolSong: the pool entry {pid} of a jam, when it is a song of the host band.
func (s *server) jamPoolSong(w http.ResponseWriter, r *http.Request, v sceneView) (store.PoolSong, bool) {
	pid, err := strconv.ParseInt(r.PathValue("pid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return store.PoolSong{}, false
	}
	p, err := s.st.PoolEntry(r.Context(), v.e, pid)
	if err != nil || p.Song == 0 || p.Band != v.e.Band || !p.Item.Added && !v.host {
		writeErr(w, http.StatusNotFound, "not found")
		return store.PoolSong{}, false
	}
	return p, true
}

// putJamTrack {recording, on}: the host shares (or stops sharing) one of the
// band's backing or karaoke tracks of a pool song with the jam's players.
func (s *server) putJamTrack(w http.ResponseWriter, r *http.Request) {
	v, ok := s.hostScene(w, r)
	if !ok || !jamOnly(w, v) {
		return
	}
	p, ok := s.jamPoolSong(w, r, v)
	if !ok {
		return
	}
	var req struct {
		Recording int64 `json:"recording"`
		On        bool  `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On {
		rec, err := s.st.Recording(r.Context(), v.e.Band, req.Recording)
		if err != nil || rec.SongID != p.Song || rec.Parent != 0 || rec.State == "uploading" || rec.Visibility != "band" || !mayShareTrack(rec, shareJam) {
			writeErr(w, http.StatusBadRequest, "only a backing or karaoke track of this song, shared with the band")
			return
		}
	}
	if err := s.st.AttachTake(r.Context(), v.e.ID, req.Recording, req.On); err != nil {
		serverErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

// jamTrackAudio streams a shared backing track to the host band and, for the
// jam's day plus 24 hours, to its players. Never cached.
func (s *server) jamTrackAudio(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok || !jamOnly(w, v) {
		return
	}
	if !v.insider() || s.recDir == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	p, ok := s.jamPoolSong(w, r, v)
	if !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	ts, err := s.st.JamTracks(r.Context(), v.e, p.Song, false)
	found := false
	for _, t := range ts {
		found = found || t.ID == rid
	}
	if err != nil || !found {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	rec, err := s.st.Recording(r.Context(), v.e.Band, rid)
	if err != nil || !mayHearJamTrack(rec, v.host, v.participant(), v.e.Day, time.Now()) {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	s.serveTakeFile(w, r, rec)
}

func (s *server) jamVote(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok || !jamOnly(w, v) {
		return
	}
	if !v.participant() {
		writeErr(w, http.StatusForbidden, "participants vote")
		return
	}
	var req struct {
		Pool int64 `json:"pool"`
		On   bool  `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if err := s.st.JamVote(r.Context(), v.e, member(r).Account, req.Pool, req.On); err != nil {
		sceneErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

// putEventTake {recording, on}: the host attaches a published take of the band (of that night).
func (s *server) putEventTake(w http.ResponseWriter, r *http.Request) {
	v, ok := s.hostScene(w, r)
	if !ok {
		return
	}
	var req struct {
		Recording int64 `json:"recording"`
		On        bool  `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.On {
		rec, err := s.st.Recording(r.Context(), v.e.Band, req.Recording)
		if err != nil || !rec.Take || rec.Visibility != "band" || rec.Parent != 0 || rec.Kind != "session" || rec.Day != v.e.Day || (rec.Event != 0 && rec.Event != v.e.ID) {
			writeErr(w, http.StatusBadRequest, "only a published take of the band")
			return
		}
	}
	if err := s.st.AttachTake(r.Context(), v.e.ID, req.Recording, req.On); err != nil {
		serverErr(w, err)
		return
	}
	s.pingScene(r, v.e)
	w.WriteHeader(http.StatusNoContent)
}

// eventTakeAudio streams an attached take to participants and the host,
// while it is attached and still a published take of the host band.
func (s *server) eventTakeAudio(w http.ResponseWriter, r *http.Request) {
	v, ok := s.scene(w, r)
	if !ok {
		return
	}
	rid, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if err != nil || !v.insider() || s.recDir == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	takes, err := s.st.EventTakes(r.Context(), v.e)
	found := false
	for _, t := range takes {
		found = found || t.ID == rid
	}
	if err != nil || !found {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	rec, err := s.st.Recording(r.Context(), v.e.Band, rid)
	if err != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	s.serveTakeFile(w, r, rec)
}

// ---------- planner changes reach the people with an answer ----------

// sceneBefore: the event's scene side before a planner change (ok=false: not shared).
func (s *server) sceneBefore(r *http.Request, id int64) (store.SceneEvent, bool) {
	e, err := s.st.SceneEvent(r.Context(), id)
	if err != nil || e.Band != member(r).Workspace.ID {
		return e, false
	}
	return e, len(s.st.RSVPAccounts(r.Context(), id)) > 0
}

// sceneChanged: after a planner change, tell everyone with an answer at once
// when the event moved (day, part or time) or was cancelled.
func (s *server) sceneChanged(r *http.Request, before store.SceneEvent, deleted bool) {
	accts := s.st.RSVPAccounts(r.Context(), before.ID)
	if deleted {
		s.sceneNotify(r, before, "event", accts, "cancelled")
		return
	}
	after, err := s.st.SceneEvent(r.Context(), before.ID)
	if err != nil {
		return
	}
	switch {
	case after.State == "geschrapt" && before.State != "geschrapt":
		s.sceneNotify(r, after, "event", accts, "cancelled")
	case after.Day != before.Day || after.Part != before.Part || after.Start != before.Start:
		s.sceneNotify(r, after, "event", accts, "moved")
	default:
		return
	}
	s.pingScene(r, after)
}

// sceneDigest: the weekly digest, made when the person's notices are counted.
func (s *server) sceneDigest(r *http.Request) {
	now := s.now()
	s.st.MaybeDigest(r.Context(), member(r).Account, now.In(s.st.PleinPrefsOf(r.Context(), member(r).Account).Location()))
	s.st.MaybeSeries(r.Context(), member(r).Account, now)
	s.pushNotices(s.st.MaybeSamen(r.Context(), member(r).Account)) // "Nog eens spelen?" (samen.go)
}
