package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"github.com/stronk-dev/akkoord/internal/store"
)

func (s *server) broadcastRoutes(mux *http.ServeMux, limits *attempts) {
	s.publicLiveRoutes(mux, limits)
	s.liveChatRoutes(mux)
	s.liveReplayRoutes(mux)
	s.kijkRoutes(mux)
	mux.Handle("GET /api/live/options", s.auth(s.liveOptions))
	mux.Handle("PUT /api/live/events/{id}", s.auth(s.saveLiveOptions))
	mux.Handle("PUT /api/live/events/{id}/moderators", s.auth(s.saveLiveModerators))
	mux.Handle("POST /api/live/streams", s.auth(s.createBroadcast))
	mux.Handle("GET /api/live/streams", s.auth(s.listBroadcasts))
	mux.Handle("GET /api/live/streams/{id}", s.auth(s.getBroadcast))
	mux.Handle("POST /api/live/streams/{id}/start", s.auth(s.startBroadcast))
	mux.Handle("POST /api/live/streams/{id}/moments", s.auth(s.saveBroadcastMoment))
	mux.Handle("POST /api/live/streams/{id}/ingest", s.auth(s.resolvePublisher))
	mux.Handle("POST /api/live/streams/{id}/key", s.auth(s.rotatePublisher))
	mux.Handle("POST /api/live/streams/{id}/stop", s.auth(s.stopBroadcast))
	// A signed-in viewer cannot fall back to anonymous access on a failed
	// audience check. Public minting has a separate rate bucket.
	public := s.publicLiveLimit(limits, func(w http.ResponseWriter, r *http.Request) { s.playBroadcast(w, r, 0) })
	signed := s.auth(func(w http.ResponseWriter, r *http.Request) { s.playBroadcast(w, r, member(r).Account) })
	mux.HandleFunc("POST /api/live/streams/{id}/play", func(w http.ResponseWriter, r *http.Request) {
		if _, err := r.Cookie(sessionCookie); err == nil {
			signed.ServeHTTP(w, r)
			return
		}
		public(w, r)
	})
}

func (s *server) broadcastReady(w http.ResponseWriter, r *http.Request) (store.FWConfig, bool) {
	c, err := s.st.Frameworks(r.Context())
	if err != nil || !c.On || c.Disconnecting {
		writeErr(w, 404, "not found")
		return c, false
	}
	if !c.Ready() {
		writeErr(w, 503, "Live lukt nu niet.")
		return c, false
	}
	return c, true
}

type broadcastOptions struct {
	Events    []store.BroadcastChoice `json:"events,omitempty"`
	Retention int                     `json:"dvr_days"`
	Settings  store.LiveSettings      `json:"settings"`
	Budget    store.LiveBudget        `json:"budget"`
	Choices   map[string]string       `json:"audiences"` // empty reason means selectable
	// RecordOff: a shared evening where a band said no to its set: the
	// recording would hold that set, so it stays off (doublebill.go).
	RecordOff string `json:"record_off,omitempty"`
	// Bill: the per-set consent of a shared evening, for the start screen.
	Bill      *store.BillLive  `json:"bill,omitempty"`
	Probation int64            `json:"probation_until,omitempty"`
	Always    bool             `json:"always"`
	Notice    bool             `json:"notice_required"`
	Window    bool             `json:"window"`
	Bands     []int64          `json:"bands,omitempty"`
	Event     store.SceneEvent `json:"-"`
	// A night hosted by a person: the host picks a co-host among who is
	// going (CoHosts, CoHost by answer id); the co-host sees IsCoHost.
	CoHosts  []coHostChoice `json:"cohosts,omitempty"`
	CoHost   int64          `json:"cohost,omitempty"`
	IsCoHost bool           `json:"is_cohost,omitempty"`
	// Watch: the night's or card's one watch link (P0-32), once Live is on.
	Watch string `json:"watch,omitempty"`
	// Kijk: how many kijklinks of the night work now (E79); present when
	// this person may make them (Live on, not Openbaar).
	Kijk *int `json:"kijk,omitempty"`
	// Moderators picked before the show (only in the reply for one event).
	Moderators []store.ModeratorCandidate `json:"moderators,omitempty"`
}

func liveRank(a string) int { return map[string]int{"band": 1, "aanhang": 2, "hub": 3, "public": 4}[a] }

// Event authority is checked against the host, never just the open tab.
func (s *server) streamHost(ctx context.Context, acct, event int64) (store.SceneEvent, bool) {
	if acct == 0 {
		return store.SceneEvent{}, false
	}
	if event == 0 {
		return store.SceneEvent{}, s.st.CardChannelVisible(ctx, acct, acct)
	}
	e, err := s.st.SceneEvent(ctx, event)
	if err != nil {
		return e, false
	}
	if e.Band == 0 {
		if s.st.PersonName(ctx, acct) == "" || s.st.ProbationUntil(ctx, acct) != 0 {
			return e, false
		}
		return e, e.HostAccount == acct || s.coHost(ctx, e, acct)
	}
	tiers, err := s.st.AccountTiers(ctx, acct)
	// A shared evening (doublebill.go): a lid of either band may stream it.
	return e, err == nil && (tiers[e.Band] == store.TierLid || s.st.BillGuestLid(ctx, acct, event))
}

// coHost: on a night hosted by a person, did its host name acct as the
// co-host who may start the stream (leader 22 Dec 2026, P0-37)? Only while
// acct is still signed up for the night.
func (s *server) coHost(ctx context.Context, e store.SceneEvent, acct int64) bool {
	v, err := s.st.LiveSettings(ctx, e.ID)
	if err != nil || v.CoHost == 0 || v.CoHost != acct || acct == e.HostAccount {
		return false
	}
	a, has := s.st.MyRSVP(ctx, e.ID, acct)
	return has && a.Status == "going"
}

// coHostChoice: someone signed up for the host's night, by their answer's
// id (never an account id), who could be named co-host.
type coHostChoice struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// coHostChoices: for the host of a night hosted by a person, who is going
// and which of them is the co-host now (by answer id, 0: none).
func (s *server) coHostChoices(ctx context.Context, e store.SceneEvent, cohost int64) ([]coHostChoice, int64) {
	rs, err := s.st.RSVPs(ctx, e.ID)
	if err != nil {
		return nil, 0
	}
	out, chosen := []coHostChoice{}, int64(0)
	for _, r := range rs {
		if r.Status != "going" || r.Account == 0 || r.Account == e.HostAccount {
			continue
		}
		out = append(out, coHostChoice{r.ID, r.Name})
		if r.Account == cohost {
			chosen = r.ID
		}
	}
	return out, chosen
}

func (s *server) broadcastOptions(ctx context.Context, c store.FWConfig, acct, event int64) (o broadcastOptions, err error) {
	e, ok := s.streamHost(ctx, acct, event)
	if !ok || s.st.FrozenUntil(ctx, acct) != 0 {
		return o, store.ErrNotFound
	}
	o.Event = e
	o.Window = event == 0 || store.JamWindow(e.Day, time.Now())
	owner := acct
	if e.Band != 0 {
		if s.st.BandStatusOf(ctx, e.Band).State == store.BandReadonly {
			return o, store.ErrNotFound
		}
		owner = 0
	}
	if o.Budget, err = s.st.LiveBudget(ctx, e.Band, owner); err != nil {
		return o, err
	}
	if o.Settings, err = s.st.LiveSettings(ctx, event); err != nil {
		return o, err
	}
	o.Retention = c.DVRDays
	o.Always = c.DVRDays == 0 && c.Tier != "" && !strings.EqualFold(c.Tier, "free")
	o.Probation = s.st.ProbationUntil(ctx, acct)
	public := !s.publicOff && o.Budget.Public
	if event == 0 {
		o.Choices = map[string]string{"hub": "", "followers": "", "band": "", "public": ""}
		tiers, err := s.st.AccountTiers(ctx, acct)
		if err != nil {
			return o, err
		}
		for ws, t := range tiers {
			if store.Full(t) {
				o.Bands = append(o.Bands, ws)
			}
		}
		if len(o.Bands) == 0 {
			o.Choices["band"] = "Je speelt nog niet in een band."
		}
	} else {
		if e.State != "bevestigd" {
			return o, store.ErrNotFound
		}
		cap := e.Effective
		// A night hosted by a person may go Openbaar too, under the same
		// rules: on the public agenda (its host out of probation), the plan.
		if public && !s.st.PublicAgendaOff(ctx) && (e.Band == 0 || !s.st.ModHidden(ctx, "band", e.Band)) && s.st.PublicLiveEvent(ctx, event) {
			cap = "public"
		}
		o.Notice = e.Band == 0 || e.Effective == "hub" && (e.Kind == "jam" || e.Kind == "open")
		o.Choices = map[string]string{"hub": "", "public": ""}
		if e.Band != 0 {
			o.Choices["band"] = ""
			o.Choices["aanhang"] = ""
		}
		for a := range o.Choices {
			if liveRank(a) > liveRank(cap) {
				o.Choices[a] = "Dit is ruimer dan de zichtbaarheid van het evenement."
			}
		}
		if o.Settings.Audience == "" {
			o.Settings.Audience = cap
		}
		if l, ok := s.billLiveGate(ctx, event); ok {
			o.Bill = &l
			for _, set := range l.Sets {
				if set.Live == "nee" {
					o.RecordOff = "Een band zei nee tegen uitzenden van haar set: opnemen staat uit."
				}
			}
		}
	}
	if !public {
		o.Choices["public"] = "Openbaar uitzenden staat uit."
	}
	if o.Probation != 0 {
		o.Choices["public"] = "Je account is nog in de proeftijd."
	}
	return o, nil
}
func (o broadcastOptions) permitted(v store.LiveSettings) bool {
	reason, allowed := o.Choices[v.Audience]
	if !allowed || reason != "" || !o.Budget.Live || v.Record && (!o.Budget.Video || o.RecordOff != "") {
		return false
	}
	if v.Session && (!v.Record || o.Event.Band == 0) {
		return false
	}
	if v.Replay == "30d" && o.Retention > 0 && o.Retention < 30 {
		return false
	}
	if v.Replay != "none" && (!v.Record || v.Audience != "public" || v.Replay != "30d" && (v.Replay != "always" || !o.Always)) {
		return false
	}
	return true
}
func (o broadcastOptions) check(b store.LiveStream) error {
	if !o.Settings.Enabled || !o.permitted(b.LiveSettings) || o.Event.Band != b.Workspace {
		return store.ErrNotFound
	}
	if b.Event > 0 {
		if !store.JamWindow(o.Event.Day, time.Now()) || liveRank(b.Audience) > liveRank(o.Settings.Audience) || o.Notice && !b.Notice {
			return store.ErrNotFound
		}
	}
	if b.Audience == "public" && !b.Rights {
		return store.ErrNotFound
	}
	if b.Event == 0 && b.Audience == "band" {
		ok := false
		for _, id := range o.Bands {
			if id == b.Band {
				ok = true
			}
		}
		if !ok {
			return store.ErrNotFound
		}
	} else if b.Band != 0 {
		return store.ErrBadChoice
	}
	if o.Budget.Hours > 0 && o.Budget.Seconds >= o.Budget.Hours*3600 {
		return store.ErrLiveLimit
	}
	if b.Record {
		return o.Budget.Check(0)
	}
	return nil
}

func (s *server) liveOptions(w http.ResponseWriter, r *http.Request) {
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	var id int64
	if v := r.URL.Query().Get("event"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n <= 0 {
			writeErr(w, 400, "event")
			return
		}
		id = n
	}
	o, err := s.broadcastOptions(r.Context(), c, member(r).Account, id)
	if err != nil {
		writeErr(w, 404, "not found")
		return
	}
	if id != 0 && o.Event.Band == 0 {
		if acct := member(r).Account; acct == o.Event.HostAccount {
			o.CoHosts, o.CoHost = s.coHostChoices(r.Context(), o.Event, o.Settings.CoHost)
		} else {
			o.IsCoHost = true
		}
	}
	if id != 0 && o.Settings.Enabled && o.Settings.Audience != "public" && o.Event.State != "geschrapt" {
		n := s.st.KijkCount(r.Context(), id, 0)
		o.Kijk = &n
	}
	if id != 0 && o.Settings.Enabled {
		o.Watch = s.nightWatchPath(r.Context(), id)
	} else if id == 0 {
		o.Watch = s.cardWatchPath(r.Context(), member(r).Account)
	}
	if id != 0 {
		if o.Moderators, err = s.st.EventModeratorCandidates(r.Context(), o.Event, member(r).Account); err != nil {
			serverErr(w, err)
			return
		}
	}
	if id == 0 {
		choices, err := s.st.BroadcastChoices(r.Context(), member(r).Account)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, choice := range choices {
			v, err := s.broadcastOptions(r.Context(), c, member(r).Account, choice.ID)
			if err != nil || !v.Window || !v.Budget.Live || v.Budget.Hours > 0 && v.Budget.Seconds >= v.Budget.Hours*3600 {
				continue
			}
			choice.Enabled = v.Settings.Enabled
			o.Events = append(o.Events, choice)
		}
	}
	writeJSON(w, 200, o)
}

func (s *server) saveLiveOptions(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	in := struct {
		store.LiveSettings
		CoHost *int64 `json:"cohost"` // an answer id of someone going; 0 clears; absent keeps
	}{LiveSettings: store.LiveSettings{Chat: true, Replay: "none"}}
	if !readJSON(w, r, &in) {
		return
	}
	v := in.LiveSettings
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	o, err := s.broadcastOptions(r.Context(), c, member(r).Account, id)
	if err != nil {
		writeErr(w, 404, "not found")
		return
	}
	if o.Event.Band == 0 && id != 0 {
		// Only the host sets up the night's stream; a co-host starts it.
		if member(r).Account != o.Event.HostAccount {
			writeErr(w, 403, "only the organizer")
			return
		}
		v.CoHost = o.Settings.CoHost
		if in.CoHost != nil {
			v.CoHost = 0
			if *in.CoHost != 0 {
				rs, _ := s.st.RSVPs(r.Context(), id)
				for _, a := range rs {
					if a.ID == *in.CoHost && a.Status == "going" && a.Account != 0 && a.Account != o.Event.HostAccount {
						v.CoHost = a.Account
					}
				}
				if v.CoHost == 0 {
					writeErr(w, 400, "co-host")
					return
				}
			}
		}
	} else if in.CoHost != nil && *in.CoHost != 0 {
		writeErr(w, 400, "co-host")
		return
	}
	if v.Audience == "" {
		v.Audience = o.Settings.Audience
	}
	if v.Enabled && !o.permitted(v) {
		writeErr(w, 403, "audience or plan")
		return
	}
	if !v.Enabled {
		v = store.LiveSettings{Rev: v.Rev, Chat: true, Replay: "none", CoHost: v.CoHost}
	}
	if err = s.st.SaveLiveSettings(r.Context(), id, v); err != nil {
		if errors.Is(err, store.ErrStale) {
			writeErr(w, 409, "stale")
			return
		}
		serverErr(w, err)
		return
	}
	v.Rev++
	writeJSON(w, 200, v)
}

// Moderators picked before the show are kept apart from the settings: a
// change to them never stops a running stream and applies to its chat at
// once. Whoever may edit the night's Live settings may pick them.
func (s *server) saveLiveModerators(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct {
		Members []int64 `json:"members"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	m := member(r)
	o, err := s.broadcastOptions(r.Context(), c, m.Account, id)
	if err != nil || id <= 0 {
		writeErr(w, 404, "not found")
		return
	}
	if err = s.st.SetEventModerators(r.Context(), o.Event, m.Account, in.Members); err != nil {
		storeErr(w, err)
		return
	}
	list, err := s.st.EventModeratorCandidates(r.Context(), o.Event, m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"moderators": list})
}

func (s *server) visibleLiveNotice(ctx context.Context, id, acct int64) bool {
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.Ready() {
		return false
	}
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.Trial || !s.mayWatch(ctx, c, b, acct) {
		return false
	}
	return b.Event == 0 || b.Workspace != 0 && !s.st.ModHidden(ctx, "band", b.Workspace)
}

// Re-evaluate the entire gate on every grant, including renewals and the
// viewer list. No precomputed stream URL implies access.
func (s *server) mayWatch(ctx context.Context, c store.FWConfig, b store.LiveStream, viewer int64) bool {
	if b.State != "live" && b.State != "interrupted" || b.Object.State != "ready" || b.Started == 0 {
		return false
	}
	return s.inBroadcastAudience(ctx, c, b, viewer)
}

// A signed-in viewer can still learn that the stream ended, without a
// grant or a way around current audience and host checks.
func (s *server) inBroadcastAudience(ctx context.Context, c store.FWConfig, b store.LiveStream, viewer int64) bool {
	if b.Trial && viewer != b.Streamer {
		return false
	}
	o, err := s.broadcastOptions(ctx, c, b.Streamer, b.Event)
	if err != nil || o.check(b) != nil {
		return false
	}
	return s.broadcastAudience(ctx, b, viewer)
}

// Live chat and replays enforce the same audience and blocks as the player.
func (s *server) broadcastAudience(ctx context.Context, b store.LiveStream, viewer int64) bool {
	ok, _ := s.broadcastAudienceSet(ctx, b, viewer)
	return ok
}

// broadcastAudienceSet also says when a viewer of the stream's own
// audience is held back only by the set playing now on a shared evening
// (doublebill.go: per set, the band that plays decides; never wider than
// its consent): paused is that band's name.
func (s *server) broadcastAudienceSet(ctx context.Context, b store.LiveStream, viewer int64) (bool, string) {
	if viewer == b.Streamer {
		return true, ""
	}
	if b.Event != 0 {
		if l, ok := s.billLiveGate(ctx, b.Event); ok {
			bands := []int64{b.Workspace, l.Guest}
			if !s.broadcastAudienceOf(ctx, b, viewer, b.Audience, bands) {
				return false, ""
			}
			now := b.Audience
			if l.Allowed == "" {
				now = ""
			} else if liveRank(l.Allowed) < liveRank(now) {
				now = l.Allowed
			}
			if now != "" && s.broadcastAudienceOf(ctx, b, viewer, now, bands) {
				return true, ""
			}
			name := l.Name
			if name == "" {
				name = "-"
			}
			return false, name
		}
	}
	return s.broadcastAudienceOf(ctx, b, viewer, b.Audience, []int64{b.Workspace}), ""
}

func (s *server) broadcastAudienceOf(ctx context.Context, b store.LiveStream, viewer int64, audience string, bands []int64) bool {
	full := func(tiers map[int64]string, aanhang bool) bool {
		for _, ws := range bands {
			if store.Full(tiers[ws]) || aanhang && tiers[ws] == store.TierAanhang {
				return true
			}
		}
		return false
	}
	if viewer == 0 {
		return audience == "public"
	}
	if s.st.BlockedBy(ctx, b.Streamer, viewer) || s.st.BlockedBy(ctx, viewer, b.Streamer) {
		return false
	}
	tiers, err := s.st.AccountTiers(ctx, viewer)
	if err != nil {
		return false
	}
	if b.Event != 0 {
		if b.Workspace != 0 && s.st.ReleaseBlocked(ctx, b.Workspace, viewer) {
			return false
		}
		if a, has := s.st.MyRSVP(ctx, b.Event, viewer); has && a.Status == "removed" {
			return false
		}
		if tiers[b.Workspace] == store.TierWacht {
			return false
		}
	}
	switch audience {
	case "band":
		if b.Event != 0 {
			return full(tiers, false)
		}
		return store.Full(tiers[b.Band])
	case "aanhang":
		return full(tiers, true)
	case "hub", "public":
		return true
	case "followers":
		follows, err := s.st.CardFollows(ctx, viewer)
		return err == nil && follows[b.Streamer]
	}
	return false
}

type broadcastRequest struct {
	Event    int64  `json:"event"`
	Band     int64  `json:"band"`
	Audience string `json:"audience"`
	Record   *bool  `json:"record"`
	Session  *bool  `json:"session"`
	Chat     *bool  `json:"chat"`
	Replay   string `json:"replay"`
	Rights   bool   `json:"rights"`
	Notice   bool   `json:"notice"`
	Trial    bool   `json:"trial"`
	Encoder  bool   `json:"encoder"`
	Device   bool   `json:"device"`
	Preview  bool   `json:"preview"`
}

func (s *server) createBroadcast(w http.ResponseWriter, r *http.Request) {
	var in broadcastRequest
	if !readJSON(w, r, &in) {
		return
	}
	if in.Event < 0 || in.Band < 0 || in.Event != 0 && in.Band != 0 {
		writeErr(w, 400, "event or band")
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	o, err := s.broadcastOptions(ctx, c, acct, in.Event)
	if err != nil {
		writeErr(w, 404, "not found")
		return
	}
	v := o.Settings
	if in.Audience != "" {
		v.Audience = in.Audience
	}
	if in.Record != nil {
		v.Record = *in.Record
	}
	if in.Session != nil {
		v.Session = *in.Session
	}
	if in.Chat != nil {
		v.Chat = *in.Chat
	}
	if in.Replay != "" {
		v.Replay = in.Replay
	}
	if in.Trial {
		v.Record = false
		v.Chat = false
		v.Session = false
		v.Replay = "none"
	}
	b := store.LiveStream{LiveSettings: v, Streamer: acct, Event: in.Event, Workspace: o.Event.Band, Band: in.Band, Rights: in.Rights, Notice: in.Notice, Trial: in.Trial, Encoder: in.Encoder, ExpectDevice: in.Device && !in.Encoder && !in.Trial && in.Event != 0 && v.Record}
	key, ok := s.openBroadcast(w, r, c, o, &b, in.Preview)
	if !ok {
		return
	}
	out := map[string]any{"id": b.ID, "state": b.State, "endpoint": c.Endpoint, "record": b.Record, "chat": b.Chat, "audience": b.Audience, "trial": b.Trial}
	if key != "" {
		out["key"] = key
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 201, out)
}

// openBroadcast checks b against o, reserves it and prepares its publisher.
// It answers the error itself; the caller holds s.fw.broadcast. The key is
// returned once, for the device that asked (a camera link's included).
func (s *server) openBroadcast(w http.ResponseWriter, r *http.Request, c store.FWConfig, o broadcastOptions, b *store.LiveStream, preview bool) (string, bool) {
	ctx := r.Context()
	var err error
	if err = o.check(*b); err != nil {
		switch err {
		case store.ErrFWLimit:
			writeErr(w, 507, "frameworks_gb")
		case store.ErrLiveLimit:
			writeErr(w, 403, "live_hours")
		default:
			writeErr(w, 403, "audience, event or plan")
		}
		return "", false
	}
	if !s.admitActivity(w, r, "recording") {
		return "", false
	}
	defer s.admissions.Add(-1)
	if err = s.st.ReserveBroadcast(ctx, b); err != nil {
		if err == store.ErrAlreadyLive {
			writeErr(w, 409, "already live")
			return "", false
		}
		serverErr(w, err)
		return "", false
	}
	api, k, err := s.broadcastClient(ctx, c)
	var key string
	if err == nil {
		key, err = s.preparePublisher(ctx, c, api, k, b, preview)
	}
	if err != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
		defer cancel()
		if got, e := s.st.LiveStream(cleanup, b.ID); e == nil {
			if got.Object.ID == 0 {
				_ = s.st.TransitionBroadcast(cleanup, got, "ended")
			} else {
				_ = s.st.TransitionBroadcast(cleanup, got, "stopping")
			}
		}
		if err == store.ErrStale || err == store.ErrNotFound {
			writeErr(w, 409, "changed")
			return "", false
		}
		s.fwProblem(cleanup, c, err)
		writeErr(w, 503, "Live lukt nu niet.")
		return "", false
	}
	return key, true
}

func (s *server) broadcastClient(ctx context.Context, c store.FWConfig) (*fw.Client, fwSecret, error) {
	api, k, err := s.fwClient(c, "")
	if err == nil && s.fw.file != "" {
		facts, e := api.Facts(ctx)
		if e != nil {
			err = e
		} else if facts.Tenant != k.Tenant {
			err = fw.Auth
		}
	}
	return api, k, err
}

func (s *server) streamPolicy(ctx context.Context, api *fw.Client, k fwSecret, o store.FWObject) error {
	origin := ""
	if s.rp != nil {
		origin = s.rp.Origin
	}
	return api.Policy(ctx, fwObject(o), []string{k.Signing.Key.Kid}, origin)
}

func (s *server) preparePublisher(ctx context.Context, c store.FWConfig, api *fw.Client, k fwSecret, b *store.LiveStream, preview bool) (string, error) {
	var err error
	if b.Event == 0 && b.Encoder {
		b.Object, err = s.st.HomeEncoder(ctx, b.Streamer)
		if err != nil {
			return "", err
		}
	}
	o := &b.Object
	o.Kind, o.Name = "stream", c.Prefix+"stream-"+fw.RandomID()
	created := o.ID == 0
	if created {
		o.Workspace, o.Event = b.Workspace, b.Event
		if b.Workspace == 0 {
			o.Account = b.Streamer
		}
		if o.Remote, err = api.CreateBroadcast(ctx, o.Name, b.Record && !preview); err != nil {
			return "", err
		}
		// A cancelled request must not leave a public object, even with no key handed out.
		defer func() {
			if b.State == "" {
				cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
				defer cancel()
				if o.ID == 0 {
					_ = api.Delete(cleanup, fwObject(*o))
				} else {
					o.State = "pending"
					_ = s.st.FinishFW(cleanup, *o, "deleting", "")
				}
			}
		}()
		if o.ID, err = s.st.TrackFW(ctx, *o); err != nil {
			return "", err
		}
	}
	// Change the JWT audience even for a fixed encoder. A previous stream's
	// five-minute pass must not open the next broadcast.
	if err = s.streamPolicy(ctx, api, k, *o); err != nil {
		return "", err
	}
	if b.Playback, err = api.ConfigureBroadcast(ctx, o.Remote, b.Record && !preview); err != nil {
		return "", err
	}
	if err = s.st.BindBroadcast(ctx, *b); err != nil {
		return "", err
	}
	b.State = "preview"
	var key string
	if created {
		key, err = api.PublisherKey(ctx, o.Remote)
		if err != nil {
			return "", err
		}
	}
	if err = s.recheckBroadcast(ctx, c, *b); err != nil {
		return "", err
	}
	if !preview {
		if err = s.st.TransitionBroadcast(ctx, *b, "starting"); err != nil {
			return "", err
		}
		b.State = "starting"
	}
	return key, nil
}

func (s *server) recheckBroadcast(ctx context.Context, c store.FWConfig, b store.LiveStream) error {
	current, err := s.st.Frameworks(ctx)
	if err != nil || !current.Ready() || current.Rev != c.Rev {
		return store.ErrStale
	}
	o, err := s.broadcastOptions(ctx, c, b.Streamer, b.Event)
	if err != nil || o.check(b) != nil || b.Camera != 0 && !s.cameraStreamOK(ctx, b) {
		return store.ErrStale
	}
	return nil
}

func (s *server) startBroadcast(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.LiveStream(ctx, id)
	if err == nil && b.Streamer == member(r).Account && b.Trial && !b.Encoder && b.State == "live" {
		s.promoteBroadcast(w, r, c, b)
		return
	}
	if err != nil || b.Streamer != member(r).Account || b.State != "preview" || s.recheckBroadcast(ctx, c, b) != nil {
		writeErr(w, 404, "not found")
		return
	}
	s.beginBroadcast(w, r, c, b)
}

// beginBroadcast takes a prepared encoder stream (preview, signal seen)
// live. The caller holds s.fw.broadcast and checked who asks.
func (s *server) beginBroadcast(w http.ResponseWriter, r *http.Request, c store.FWConfig, b store.LiveStream) {
	ctx := r.Context()
	if b.Record {
		api, _, err := s.broadcastClient(ctx, c)
		// Never save the encoder's pre-start material. A recording starts on
		// a fresh ingest session, so OBS must reconnect after this response.
		if err == nil {
			err = api.EndPublisher(ctx, b.Object.Remote, true)
		}
		if err == nil {
			_, err = api.ConfigureBroadcast(ctx, b.Object.Remote, true)
		}
		if err != nil {
			s.fwProblem(ctx, c, err)
			writeErr(w, 503, "Live lukt nu niet.")
			return
		}
	}
	if s.recheckBroadcast(ctx, c, b) != nil || s.st.TransitionBroadcast(ctx, b, "starting") != nil {
		writeErr(w, 409, "changed")
		return
	}
	writeJSON(w, 200, map[string]any{"id": b.ID, "state": "starting", "reconnect": b.Record})
}

// The browser already has a secured ingest. Only the publisher can
// choose the actual audience and opt into recording at this boundary.
func (s *server) promoteBroadcast(w http.ResponseWriter, r *http.Request, c store.FWConfig, trial store.LiveStream) {
	var in broadcastRequest
	if !readJSON(w, r, &in) {
		return
	}
	if in.Event != trial.Event || in.Trial || in.Encoder || in.Preview || in.Record == nil || in.Chat == nil || in.Session == nil {
		writeErr(w, 400, "live settings")
		return
	}
	ctx := r.Context()
	b := trial
	b.Trial, b.Band, b.Rights, b.Notice = false, in.Band, in.Rights, in.Notice
	b.LiveSettings = store.LiveSettings{Audience: in.Audience, Record: *in.Record, Chat: *in.Chat, Session: *in.Session, Replay: in.Replay}
	b.ExpectDevice = in.Device && b.Workspace != 0 && b.Record
	if s.recheckBroadcast(ctx, c, b) != nil {
		writeErr(w, 403, "audience, event or plan")
		return
	}
	api, _, err := s.broadcastClient(ctx, c)
	var signal bool
	if err == nil {
		signal, err = api.BroadcastState(ctx, b.Object.Remote)
	}
	if err != nil {
		s.fwProblem(ctx, c, err)
		writeErr(w, 503, "Live lukt nu niet.")
		return
	}
	if !signal {
		writeErr(w, 409, "no signal")
		return
	}
	b.Started = time.Now().Unix()
	b.Seen = b.Started
	if b.Record {
		// Start this chapter now. Apply the same choice to future
		// reconnects without touching the key or the current peer.
		if err = api.StartDVR(ctx, b.Object.Remote); err == nil {
			var playback string
			playback, err = api.ConfigureBroadcast(ctx, b.Object.Remote, true)
			if err == nil && playback != trial.Playback {
				err = fw.Invalid
			}
		}
	}
	if err == nil {
		err = s.recheckBroadcast(ctx, c, b)
		if err == nil {
			err = s.st.PromoteBroadcast(ctx, b)
		}
	} else {
		s.fwProblem(ctx, c, err)
	}
	if err != nil {
		// Once recording may have started, never resume a private check
		// on that signal. A durable stop also covers a cancelled POST.
		if b.Record {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
			defer cancel()
			if s.st.TransitionBroadcast(cleanup, trial, "stopping") == nil {
				trial.State = "stopping"
				s.pollBroadcast(cleanup, c, trial)
			}
		}
		writeErr(w, 409, "changed")
		return
	}
	v := broadcastView(b)
	v["trial"], v["audience"], v["now"] = false, b.Audience, time.Now().UnixMilli()
	writeJSON(w, 200, v)
}

func (s *server) stopBroadcast(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	ctx, acct := r.Context(), member(r).Account
	c, err := s.st.Frameworks(ctx)
	if err != nil || !c.On {
		writeErr(w, 404, "not found")
		return
	}
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.State == "ended" {
		writeErr(w, 404, "not found")
		return
	}
	if acct != b.Streamer {
		_, host := s.streamHost(ctx, acct, b.Event)
		if b.Event == 0 || !host {
			writeErr(w, 404, "not found")
			return
		}
	}
	// Stop local grants even when the provider is down. The durable state
	// keeps retrying key invalidation and blocks competing starts.
	if b.State != "stopping" {
		if err = s.st.TransitionBroadcast(ctx, b, "stopping"); err != nil {
			writeErr(w, 409, "changed")
			return
		}
		b.State = "stopping"
	}
	if c.Ready() {
		s.pollBroadcast(ctx, c, b)
	}
	writeJSON(w, 200, map[string]any{"id": id, "stopped": true})
}

func broadcastView(b store.LiveStream) map[string]any {
	return map[string]any{"id": b.ID, "state": b.State, "started": b.Started, "chat": b.Chat, "record": b.Record, "rewind": b.Record && b.Started > 0}
}

func (s *server) listBroadcasts(w http.ResponseWriter, r *http.Request) {
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	ids, err := s.st.OpenBroadcasts(ctx)
	if err != nil {
		serverErr(w, err)
		return
	}
	list := []map[string]any{}
	for _, id := range ids {
		b, err := s.st.LiveStream(ctx, id)
		if err != nil || b.Trial || !s.mayWatch(ctx, c, b, acct) {
			continue
		}
		v := broadcastView(b)
		if b.Event != 0 {
			v["event"] = b.Event
		} else if card, err := s.st.Card(ctx, b.Streamer); err == nil && card.On {
			v["card"], v["title"], v["owner"] = card.ID, card.Name, acct == b.Streamer
		} else {
			continue
		}
		list = append(list, v)
	}
	writeJSON(w, 200, list)
}

func (s *server) getBroadcast(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx, acct := r.Context(), member(r).Account
	b, err := s.st.LiveStream(ctx, id)
	finished := b.Started > 0 && (b.State == "stopping" || b.State == "ended")
	if err == nil && acct != b.Streamer && !finished && b.Event > 0 && !b.Trial {
		// A shared evening: the set playing now has no consent for this
		// viewer. Say so, with no grant; the player resumes at the next set.
		if ok, band := s.broadcastAudienceSet(ctx, b, acct); !ok && band != "" {
			v := map[string]any{"id": b.ID, "state": b.State, "set_paused": band, "now": time.Now().UnixMilli(), "event": b.Event, "audience": b.Audience, "started": b.Started}
			if e, err := s.st.SceneEvent(ctx, b.Event); err == nil {
				v["title"] = e.BandName
			}
			writeJSON(w, 200, v)
			return
		}
	}
	if err != nil || acct != b.Streamer && !s.mayWatch(ctx, c, b, acct) && !(finished && s.inBroadcastAudience(ctx, c, b, acct)) {
		writeErr(w, 404, "not found")
		return
	}
	v := broadcastView(b)
	s.viewerStatus(ctx, b, acct, v)
	if a := s.archiveView(ctx, b, acct); a != nil {
		v["archive"] = a
	}
	v["now"] = time.Now().UnixMilli()
	v["event"], v["audience"] = b.Event, b.Audience
	if b.Event > 0 {
		if e, err := s.st.SceneEvent(ctx, b.Event); err == nil {
			v["title"] = e.BandName
			if _, host := s.streamHost(ctx, acct, b.Event); host && !finished {
				v["can_stop"] = true
			}
		}
	} else if card, err := s.st.Card(ctx, b.Streamer); err == nil && card.On {
		v["title"], v["card"] = card.Name, card.ID
	}
	// A helper's camera (camera.go): the band's own viewers see whose
	// camera it is and may send it a hint; nobody outside the band does.
	if b.Camera != 0 && s.cameraHinter(ctx, c, b, acct) {
		v["camera"], v["can_hint"] = s.cameraPerson(ctx, b), b.State == "live" || b.State == "interrupted"
	}
	if s.canClip(ctx, b, acct) && s.mayWatch(ctx, c, b, acct) {
		moments, err := s.st.LiveMoments(ctx, id, acct)
		if err != nil {
			serverErr(w, err)
			return
		}
		v["moments"] = moments
	}
	if acct == b.Streamer {
		v["owner"] = true
		if finished {
			v["stopped"] = b.Stopped
			if b.Record {
				// Return only the publisher's queue status. The ordinary album
				// and account library still authorize every video and clip.
				var failed, pending bool
				err := s.st.DB.QueryRowContext(ctx, `SELECT archive_error!='',
 EXISTS(SELECT 1 FROM live_moments m WHERE m.stream_id=l.id AND m.account_id=l.streamer AND m.to_ms>m.from_ms AND m.rendered_at IS NULL)
 FROM live_streams l WHERE l.id=? AND l.streamer=?`, id, acct).Scan(&failed, &pending)
				if err != nil {
					serverErr(w, err)
					return
				}
				v["archive_failed"], v["clips_pending"] = failed, pending
			}
		}
		v["audience"], v["replay"], v["trial"] = b.Audience, b.Replay, b.Trial
		if o, e := s.broadcastOptions(ctx, c, acct, b.Event); e == nil {
			v["budget"] = o.Budget
			if b.State == "preview" && o.check(b) == nil {
				if api, _, err := s.broadcastClient(ctx, c); err == nil {
					if live, e := api.BroadcastState(ctx, b.Object.Remote); e == nil {
						v["signal"] = live
					}
				}
			}
			if b.State == "live" && !b.Trial && o.check(b) == nil {
				if api, _, err := s.broadcastClient(ctx, c); err == nil {
					if count, e := api.Viewers(ctx, b.Object.Remote); e == nil {
						v["viewers"] = count
					}
				}
			}
		}
	}
	writeJSON(w, 200, v)
}

func (s *server) playBroadcast(w http.ResponseWriter, r *http.Request, acct int64) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || !s.mayWatch(ctx, c, b, acct) {
		writeErr(w, 404, "not found")
		return
	}
	if b.State != "live" {
		writeErr(w, 503, "De uitzending is even weg.")
		return
	}
	api, k, err := s.fwClient(c, "")
	if err != nil {
		writeErr(w, 503, "Even niet beschikbaar.")
		return
	}
	name, play := b.Object.Name, b.Playback
	var parts []store.BroadcastPart
	if b.Record {
		parts, err = s.st.BroadcastParts(ctx, b.ID)
		if err != nil {
			serverErr(w, err)
			return
		}
	}
	if part := r.URL.Query().Get("part"); part != "" {
		n, _ := strconv.ParseInt(part, 10, 64)
		name, play = "", ""
		for _, p := range parts {
			if p.ID == n && p.State == "ready" {
				name, play = p.Name, p.Playback
			}
		}
	}
	if name == "" || play == "" {
		writeErr(w, 404, "not found")
		return
	}
	now := time.Now()
	token, err := k.Signing.Mint(name, now)
	if err != nil {
		writeErr(w, 503, "Even niet beschikbaar.")
		return
	}
	v := broadcastView(b)
	v["token"], v["expires"], v["playback"], v["endpoint"] = token, now.Unix()+300, play, c.Endpoint
	if protocol := r.URL.Query().Get("protocol"); protocol != "" {
		if protocol != "HLS" && protocol != "WHEP" {
			writeErr(w, 400, "protocol")
			return
		}
		origin := ""
		if s.rp != nil {
			origin = s.rp.Origin
		}
		edge, e := api.Viewer(ctx, play, protocol, token, origin)
		if e != nil {
			writeErr(w, 503, "Live kijken lukt nu niet.")
			return
		}
		// The audience or connection may have changed during resolution.
		current, e := s.st.LiveStream(ctx, b.ID)
		cfg, ok := s.broadcastReady(w, r)
		if !ok {
			return
		}
		if e != nil || current.State != "live" || !s.mayWatch(ctx, cfg, current, acct) {
			writeErr(w, 404, "not found")
			return
		}
		v["url"] = edge
	}
	if b.Record {
		ready := make([]store.BroadcastPart, 0, len(parts))
		for _, part := range parts {
			if part.State == "ready" {
				ready = append(ready, part)
			}
		}
		v["parts"] = ready
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, v)
}

// The original key is never re-displayed. Only the publisher can recover
// from a lost key and only while preparing, before viewers are admitted.
func (s *server) rotatePublisher(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.Streamer != member(r).Account || !b.Encoder || b.State != "preview" || s.recheckBroadcast(ctx, c, b) != nil {
		writeErr(w, 404, "not found")
		return
	}
	api, k, err := s.broadcastClient(ctx, c)
	var key string
	if err == nil {
		err = api.EndPublisher(ctx, b.Object.Remote, false)
	}
	if err == nil {
		err = s.streamPolicy(ctx, api, k, b.Object)
	}
	if err == nil {
		key, err = api.PublisherKey(ctx, b.Object.Remote)
	}
	if err != nil {
		s.fwProblem(ctx, c, err)
		writeErr(w, 503, "Live lukt nu niet.")
		return
	}
	if s.recheckBroadcast(ctx, c, b) != nil {
		writeErr(w, 409, "changed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]string{"key": key})
}

// Ingest keys are shown only once. Resolve a fresh, protocol-specific edge
// for the same publisher without storing or reissuing the key on reconnect.
func (s *server) resolvePublisher(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in struct{ Key, Protocol string }
	if !readJSON(w, r, &in) {
		return
	}
	s.fw.broadcast.Lock()
	defer s.fw.broadcast.Unlock()
	c, ok := s.broadcastReady(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	b, err := s.st.LiveStream(ctx, id)
	if err != nil || b.Streamer != member(r).Account || b.State == "stopping" || b.State == "ended" || b.State == "preparing" ||
		b.Encoder != (in.Protocol == "RTMP" || in.Protocol == "SRT") || !b.Encoder && in.Protocol != "WHIP" || s.recheckBroadcast(ctx, c, b) != nil {
		writeErr(w, 404, "not found")
		return
	}
	s.publisherEdge(w, r, c, b, in.Key, in.Protocol)
}

// publisherEdge resolves a fresh ingest edge for the stream's key; the key
// itself is never shown again. The caller holds s.fw.broadcast and checked
// who asks.
func (s *server) publisherEdge(w http.ResponseWriter, r *http.Request, c store.FWConfig, b store.LiveStream, given, protocol string) {
	ctx := r.Context()
	api, _, err := s.broadcastClient(ctx, c)
	var key, edge string
	if err == nil {
		key, err = api.PublisherKey(ctx, b.Object.Remote)
	}
	if err == nil {
		if key == "" || key != given {
			writeErr(w, 404, "not found")
			return
		}
		edge, err = api.Ingest(ctx, key, protocol)
	}
	if err != nil {
		writeErr(w, 503, "Live lukt nu niet.")
		return
	}
	if s.recheckBroadcast(ctx, c, b) != nil {
		writeErr(w, 409, "changed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, 200, map[string]string{"url": edge})
}
