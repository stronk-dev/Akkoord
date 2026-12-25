package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/scat"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Pleinen (docs/SOCIAL.md §6, DESIGN §10.4, UX "Pleinen"): signed-in
// channels for the scene. The messages go through the normal conversation
// endpoints (talk.go: /api/convs/{id}, /api/messages/{id}), which call into
// this file for a plein's rules; what is plein-only lives here:
//
//	GET  /api/pleinen                          the pleinen I may see (+ my proposals, my prefs)
//	POST /api/pleinen/propose {title, kind, region?, about?, audience}   a musician proposes one
//	PUT  /api/pleinen/{id} {title, about}      a moderator (and admins); a pending proposal: its proposer, all fields
//	POST /api/pleinen/{id}/join {on}           join or leave (per person)
//	PUT  /api/pleinen/{id}/slow {secs}         moderators
//	PUT  /api/pleinen/{id}/moderators {members}  a moderator, or an admin
//	GET  /api/pleinen/{id}/handover            who it can be handed to (moderators)
//	POST /api/pleinen/{id}/handover {member}   offer it to one of them (0: withdraw); also while the band rests
//	POST /api/pleinen/{id}/handover/answer {accept}  the one it is offered to
//	POST /api/pleinen/{id}/messages/{msg}/hide {hide, reason}  moderators
//	GET  /api/pleinen/{id}/log                 moderators
//	GET  /api/pleinen/{id}/messages/{msg}/scat a song card: scat only
//	GET  /api/pleinen/{id}/messages/{msg}/audio  a take card (a take in the hub)
//	GET  /api/pleinen/{id}/messages/{msg}/avatar the author's band-member picture, or the band logo (als band)
//	GET  /api/pleinen/prefs, PUT /api/pleinen/prefs   quiet hours, the weekly digest
//	GET  /api/pleinen/digest                   "deze week in je pleinen" (joined, per topic, + the weekly tick)
//	GET  /api/pleinen/hubtakes                 my band's takes in the hub (the card picker)
//	GET  /api/pleinen/promogigs                my band's bevestigde gigs to come, each with openbaar (the card picker)
//	PUT  /api/recordings/{id}/hub {on}         a published take into the hub (uploader or lid)
//
// Admin (/beheer, admin.go's gate): GET/POST /api/admin/pleinen,
// POST /api/admin/pleinen/{id} {approve, note}, PUT /api/admin/pleinen/{id},
// PUT /api/admin/pleinen/{id}/owner {moderator}, GET /api/admin/pleinen/log.

// pleinRegionIDs: a regional plein's region as the app reads it, the id of
// the one list (regions.go); pleinen made before it stored the city name.
func pleinRegionIDs(ps []store.Plein) []store.Plein {
	for i := range ps {
		if k := regionKey(ps[i].Region); k != "" {
			ps[i].Region = k
		}
	}
	return ps
}

// pleinSlow: the slow-mode steps a moderator can pick (seconds).
var pleinSlow = []int{0, 30, 120, 600, 3600}

const promoWeek = 7 * 24 * time.Hour

func (s *server) pleinRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/pleinen", s.auth(s.listPleinen))
	mux.Handle("GET /api/pleinen/{id}/topics", s.auth(s.listTopics))
	mux.Handle("POST /api/pleinen/{id}/topics", s.auth(s.startTopic))
	mux.Handle("PUT /api/topics/{id}/moderation", s.auth(s.moderateTopic))
	mux.Handle("GET /api/pleinen/{id}/moderation", s.auth(s.moderationLog))
	mux.Handle("GET /api/topics/{id}", s.auth(s.topicPage))
	mux.Handle("PUT /api/topics/{id}/follow", s.auth(s.followTopic))
	mux.Handle("POST /api/pleinen/propose", s.auth(s.proposePlein))
	mux.Handle("GET /api/pleinen/prefs", s.auth(s.getPleinPrefs))
	mux.Handle("PUT /api/pleinen/prefs", s.auth(s.putPleinPrefs))
	mux.Handle("GET /api/pleinen/digest", s.auth(s.pleinDigest))
	mux.Handle("GET /api/pleinen/hubtakes", s.auth(s.hubTakes))
	mux.Handle("GET /api/pleinen/promogigs", s.auth(s.promoGigs))
	mux.Handle("PUT /api/pleinen/{id}", s.auth(s.editPlein))
	mux.Handle("POST /api/pleinen/{id}/join", s.auth(s.joinPlein))
	mux.Handle("PUT /api/pleinen/{id}/slow", s.auth(s.slowPlein))
	mux.Handle("PUT /api/pleinen/{id}/moderators", s.auth(s.pleinModerators))
	mux.Handle("GET /api/pleinen/{id}/handover", s.auth(s.pleinCandidates))
	mux.Handle("POST /api/pleinen/{id}/handover", s.auth(s.offerPlein))
	mux.Handle("POST /api/pleinen/{id}/handover/answer", s.auth(s.answerPleinOffer))
	mux.Handle("GET /api/pleinen/{id}/log", s.auth(s.pleinLog))
	mux.Handle("POST /api/pleinen/{id}/messages/{msg}/hide", s.auth(s.hidePleinMessage))
	mux.Handle("GET /api/pleinen/{id}/messages/{msg}/scat", s.auth(s.pleinScat))
	mux.Handle("GET /api/pleinen/{id}/messages/{msg}/audio", s.auth(s.pleinAudio))
	mux.Handle("GET /api/pleinen/{id}/messages/{msg}/avatar", s.auth(s.pleinAvatar))
	mux.Handle("PUT /api/recordings/{id}/hub", s.auth(s.setHubTake))
	go s.sweepPleinOrphans()
}

// ---------- listing, joining, proposing ----------

func (s *server) listPleinen(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	ps, err := s.st.Pleinen(r.Context(), m)
	if err != nil {
		serverErr(w, err)
		return
	}
	mine := []store.Plein{}
	if s.st.PleinReader(r.Context(), m, m.Tier) {
		if mine, err = s.st.MyProposals(r.Context(), m.Account); err != nil {
			serverErr(w, err)
			return
		}
	}
	news, err := s.st.ForumNews(r.Context(), m, ps)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"pleinen": pleinRegionIDs(ps), "news": news, "proposals": pleinRegionIDs(mine), "regions": regionList(), "slow": pleinSlow,
		"prefs": s.st.PleinPrefsOf(r.Context(), m.Account), "admin": s.st.IsAdmin(r.Context(), m.Account)})
}

func (s *server) joinPlein(w http.ResponseWriter, r *http.Request) {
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
	m := member(r)
	if err := s.st.JoinPlein(r.Context(), m, id, req.On); err != nil {
		storeErr(w, err)
		return
	}
	p, err := s.st.Plein(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

// pleinReq is what an admin seeds (owner: a band id) or a musician proposes.
type pleinReq struct {
	Title     string `json:"title"`
	Kind      string `json:"kind"`
	Region    string `json:"region"`
	About     string `json:"about"`
	Audience  string `json:"audience"`
	Owner     int64  `json:"owner"`
	Moderator int64  `json:"moderator"`
}

// pleinIn cleans and checks a pleinReq.
func pleinIn(w http.ResponseWriter, req pleinReq) (store.PleinIn, bool) {
	in := store.PleinIn{Title: cleanName(req.Title, 60), Kind: req.Kind, Region: req.Region, About: cleanName(req.About, 280), Audience: req.Audience}
	// The forum is for musicians only: a plein is never open to aanhang.
	if in.Audience == "" {
		in.Audience = store.AudienceMusicians
	}
	if in.Audience != store.AudienceMusicians {
		writeErr(w, http.StatusBadRequest, "a plein is for musicians only (audience muzikanten)")
		return in, false
	}
	in.Region = ""
	if in.Title == "" || !slices.Contains(store.PleinKinds, in.Kind) {
		writeErr(w, http.StatusBadRequest, "title and kind (genre, instrument, onderwerp) required")
		return in, false
	}
	return in, true
}

// proposePlein: a musician proposes a plein; an admin decides.
func (s *server) proposePlein(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !s.st.PleinReader(r.Context(), m, m.Tier) {
		writeErr(w, 403, "musicians only")
		return
	}
	if err := s.mayReach(r.Context(), m.Account, 0, "channel-create"); err != nil {
		trustErr(w, err)
		return
	}
	var req pleinReq
	if !readJSON(w, r, &req) {
		return
	}
	in, ok := pleinIn(w, req)
	if !ok {
		return
	}
	p, err := s.st.CreatePlein(r.Context(), store.Actor{}, in, m.Workspace.ID, m, store.PleinProposed)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, http.StatusCreated, p)
}

// trustErr answers a refusal of the trust layer (mayReach) in Dutch: like
// reachErr (trust.go), with the code also as a flag (probation, blocked,
// frozen) and the Dutch text as error, for the plein composer.
func trustErr(w http.ResponseWriter, err error) {
	for _, e := range []error{errBlocked, errProbation, errFrozen} {
		if errors.Is(err, e) {
			msg := reachMessage(err)
			writeJSON(w, http.StatusForbidden, map[string]any{"error": msg, "reach": e.Error(), "message": msg, e.Error(): true})
			return
		}
	}
	serverErr(w, err)
}

// ---------- moderation ----------

// pleinFor loads plein {id} for the member (404 unless they may see it).
func (s *server) pleinFor(w http.ResponseWriter, r *http.Request) (store.Plein, bool) {
	id, ok := pathID(w, r)
	if !ok {
		return store.Plein{}, false
	}
	p, err := s.st.Plein(r.Context(), member(r), id)
	if err != nil {
		storeErr(w, err)
		return p, false
	}
	return p, true
}

func (s *server) slowPlein(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	var req struct {
		Secs int `json:"secs"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !p.Moderator {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	if !slices.Contains(pleinSlow, req.Secs) {
		writeErr(w, http.StatusBadRequest, "secs must be 0, 30, 120, 600 or 3600")
		return
	}
	if err := s.st.SetPleinSlow(r.Context(), s.actor(r), p.ID, req.Secs); err != nil {
		storeErr(w, err)
		return
	}
	s.pingPleinList(r, p)
	p.Slow = req.Secs
	writeJSON(w, http.StatusOK, p)
}

func (s *server) pleinModerators(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	var req struct {
		Members []int64 `json:"members"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !p.Manager {
		writeErr(w, http.StatusForbidden, "a moderator")
		return
	}
	viewer := member(r)
	if !s.st.IsAdmin(r.Context(), viewer.Account) {
		choices, err := s.st.ModeratorChoices(r.Context(), p, viewer)
		if err != nil {
			serverErr(w, err)
			return
		}
		for _, id := range req.Members {
			if !slices.ContainsFunc(choices, func(x store.PleinPerson) bool { return x.ID == id }) {
				writeErr(w, 400, "unknown participant")
				return
			}
		}
	}
	if _, err := s.st.SetPleinModerators(r.Context(), s.actor(r), p.ID, req.Members); err != nil {
		if errors.Is(err, store.ErrPlein) {
			writeErr(w, http.StatusBadRequest, "one to five musicians")
			return
		}
		storeErr(w, err)
		return
	}
	s.sweepPleinen(clientID(r))
	s.pingPleinList(r, p)
	out, err := s.st.Plein(r.Context(), member(r), p.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) pleinLog(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	if !p.Moderator {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	l, err := s.st.PleinLog(r.Context(), p.ID, 200)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, l)
}

// hidePleinMessage: {hide, reason}. A moderator hides a message; its author
// sees the reason, everyone else that a moderator hid it.
func (s *server) hidePleinMessage(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	msg, err := strconv.ParseInt(r.PathValue("msg"), 10, 64)
	if err != nil || msg <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	var req struct {
		Hide          *bool  `json:"hide"`
		PublishReason bool   `json:"publish_reason"`
		Reason        string `json:"reason"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !p.Moderator {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	hide := req.Hide == nil || *req.Hide
	reason := cleanName(req.Reason, 200)
	if hide && reason == "" {
		writeErr(w, http.StatusBadRequest, "a reason, for the author")
		return
	}
	if err := s.st.HidePleinMessage(r.Context(), s.actor(r), p.ID, msg, hide, reason, req.PublishReason); err != nil {
		storeErr(w, err)
		return
	}
	if m, err := s.st.Message(r.Context(), member(r), msg); err == nil {
		if c, err := s.st.Conv(r.Context(), member(r), m.Conv); err == nil {
			s.pingConv(r, c)
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---------- prefs and the digest ----------

func (s *server) getPleinPrefs(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.st.PleinPrefsOf(r.Context(), member(r).Account))
}

func (s *server) putPleinPrefs(w http.ResponseWriter, r *http.Request) {
	var p store.PleinPrefs
	if !readJSON(w, r, &p) {
		return
	}
	if err := s.st.PutPleinPrefs(r.Context(), member(r).Account, p); err != nil {
		writeErr(w, http.StatusBadRequest, "hours 0–23, tz in minutes")
		return
	}
	writeJSON(w, http.StatusOK, s.st.PleinPrefsOf(r.Context(), member(r).Account))
}

// pleinDigest: "deze week in je pleinen" for Scene → Pleinen, read on
// request (also while the weekly tick is off). weekly says where the person's
// weekly overview carries it (Ik → Instellingen): "app" (the week in Ik with
// these lines), "mail" (a count-free line on Monday), or "" (not ticked).
func (s *server) pleinDigest(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	d, err := s.st.Digest(r.Context(), m, s.now())
	if err != nil {
		serverErr(w, err)
		return
	}
	p, err := s.st.NotificationPrefs(r.Context(), m.Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	weekly := ""
	if p.Digest {
		weekly = "app"
		if p.Email && !p.Legacy {
			weekly = "mail"
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"weekly": weekly, "pleinen": d})
}

// ---------- takes in the hub ----------

// setHubTake: {on}. A published take goes "in de hub": from then on the
// band may post it as a card in a plein. Its uploader or a lid.
func (s *server) setHubTake(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.recording(w, r)
	if !ok {
		return
	}
	var req struct {
		On *bool `json:"on"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if req.On == nil || !rec.Take || rec.Visibility != "band" || rec.Parent != 0 {
		writeErr(w, http.StatusBadRequest, "only a published take of the band")
		return
	}
	if rec.Uploader != m.ID && !tierMay(m.Tier, ruleBeheer) {
		writeErr(w, http.StatusForbidden, "the uploader or a lid")
		return
	}
	if err := s.st.SetHubTake(r.Context(), m.Workspace.ID, rec.ID, m.ID, *req.On); err != nil {
		serverErr(w, err)
		return
	}
	liveAudience(w, nil)
	writeJSON(w, http.StatusOK, map[string]any{"hub": *req.On})
}

// hubTakes: my band's takes in the hub, for the card picker.
// promoGigs: the gigs the card picker offers. Only an Openbaar one can be
// posted (band leader's decision of 20 Dec 2026); the others are listed so
// the picker can say why and where to make one Openbaar.
func (s *server) promoGigs(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !store.Full(m.Tier) {
		writeJSON(w, http.StatusOK, []store.PromoGigOption{})
		return
	}
	gs, err := s.st.PromoGigOptions(r.Context(), m.Workspace.ID, time.Now().Format(time.DateOnly))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, gs)
}

func (s *server) hubTakes(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	out := []map[string]any{}
	if !store.Full(m.Tier) {
		writeJSON(w, http.StatusOK, out)
		return
	}
	for _, id := range s.st.HubTakes(r.Context(), m.Workspace.ID) {
		rec, err := s.st.Recording(r.Context(), m.Workspace.ID, id)
		if err != nil || !hubShareable(rec) {
			continue
		}
		out = append(out, map[string]any{"id": rec.ID, "title": rec.Name, "subtitle": rec.Subtitle, "day": rec.Day, "duration": rec.Duration})
	}
	writeJSON(w, http.StatusOK, out)
}

func hubShareable(rec store.Recording) bool {
	return rec.Take && rec.Visibility == "band" && rec.Parent == 0 && rec.State != "uploading"
}

// ---------- posting in a plein (called from talk.go) ----------

// everyoneRe: no @iedereen (or its siblings) in a plein (04 §1 rule 5).
var everyoneRe = regexp.MustCompile(`(?i)(^|[^\p{L}\p{N}])@(iedereen|everyone|allen|alle|here|hier|channel|kanaal|plein)([^\p{L}\p{N}]|$)`)

// pleinText checks text a member writes in a plein (post or edit): no
// @iedereen, and links only for accounts past probation (mayReach "link").
func (s *server) pleinText(w http.ResponseWriter, r *http.Request, text string) bool {
	m := member(r)
	if everyoneRe.MatchString(text) {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "Iedereen tegelijk noemen kan niet in een plein.", "everyone": true})
		return false
	}
	if hasLink(text) {
		if err := s.mayReach(r.Context(), m.Account, 0, "link"); err != nil {
			trustErr(w, err)
			return false
		}
	}
	return true
}

// postPlein: a new message in a plein. The rules: tier (the audience already
// decided who can read it, wacht never gets here), the trust layer, as band
// (lid only), slow mode (moderators exempt), cards (scat songs, takes in the
// hub, the band's gigs as promo, one promo per band per week per plein).
func (s *server) postPlein(w http.ResponseWriter, r *http.Request, c store.Conv, msg store.Message, card *cardIn, asBand bool) {
	ctx, m := r.Context(), member(r)
	p, err := s.st.Plein(ctx, m, c.Plein)
	if err != nil {
		storeErr(w, err)
		return
	}
	if err := s.mayReach(ctx, m.Account, 0, "post"); err != nil {
		trustErr(w, err)
		return
	}
	if !s.pleinText(w, r, msg.Body) {
		return
	}
	if asBand && !tierMay(m.Tier, ruleBeheer) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "Alleen leden posten als band.", "as_band": true})
		return
	}
	if slow := p.Slow; slow > 0 && !p.Moderator {
		if last := s.st.LastPleinPost(ctx, c.ID, m.Account); last > 0 {
			wait := time.Duration(slow)*time.Second - s.now().Sub(time.UnixMilli(last))
			if wait > 0 {
				secs := int(wait.Seconds() + 0.999)
				w.Header().Set("Retry-After", strconv.Itoa(secs))
				writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "Langzame modus: even wachten.", "slow": slow, "wait": secs})
				return
			}
		}
	}
	if card != nil {
		raw, promo, code, err := s.pleinCardRef(r, *card)
		if err != nil {
			writeJSON(w, code, map[string]any{"error": err.Error()})
			return
		}
		if promo && s.st.PromoSince(ctx, c.ID, m.Workspace.ID, s.now().Add(-promoWeek).UnixMilli()) {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "Eén promo per band per week in dit plein.", "promo": true})
			return
		}
		msg.Card = raw
	}
	if !s.allowPost(w, m) {
		return
	}
	msg.AsBand = asBand
	out, err := s.st.AddMessage(ctx, m, msg)
	if errors.Is(err, store.ErrConflict) {
		writeErr(w, http.StatusConflict, "archived")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	people, _ := s.st.People(ctx, m, c)
	s.pingTold(r, s.st.NotifyPlein(ctx, m, c, out, people, s.now()))
	s.pingConv(r, c)
	ms := []store.Message{out}
	s.cards(r, c, ms)
	writeJSON(w, http.StatusCreated, ms[0])
}

// pleinCard is what a plein message stores for a card: the band's own row,
// a random scat seed for a song (never sent), and whether it is promo.
type pleinCard struct {
	Kind  string `json:"kind"`
	ID    int64  `json:"id"`
	Band  int64  `json:"band"`
	Seed  string `json:"seed,omitempty"`
	Promo bool   `json:"promo,omitempty"`
}

var errPleinCard = errors.New("Die kaart kan niet in een plein.")

// pleinCardRef checks a card for a plein: a song of the band (shown as scat),
// a take the band put in the hub, or one of the band's gigs (promo). Aanhang
// cards nothing. A take may be posted as promo too.
func (s *server) pleinCardRef(r *http.Request, in cardIn) (json.RawMessage, bool, int, error) {
	ctx, m := r.Context(), member(r)
	if !store.Full(m.Tier) || in.ID <= 0 || in.Chapter != "" {
		return nil, false, http.StatusBadRequest, errPleinCard
	}
	ws := m.Workspace.ID
	pc := pleinCard{Kind: in.Kind, ID: in.ID, Band: ws}
	switch in.Kind {
	case "song":
		if _, err := s.st.Song(ctx, ws, in.ID); err != nil {
			return nil, false, http.StatusBadRequest, errPleinCard
		}
		pc.Seed = newSeed()
	case "recording":
		rec, err := s.st.Recording(ctx, ws, in.ID)
		if err != nil || !hubShareable(rec) || !s.st.IsHubTake(ctx, ws, rec.ID) {
			return nil, false, http.StatusBadRequest, errors.New("Alleen takes die je band in de hub zette.")
		}
		if ok, err := s.st.RecordingVisible(ctx, rec.ID, m); err != nil || !ok {
			return nil, false, http.StatusBadRequest, errPleinCard
		}
		pc.Promo = in.Promo
	case "event":
		// The public agenda's rule (store.PromoGig): an Openbaar, bevestigd gig of the band.
		ev, err := s.st.PromoGig(ctx, ws, in.ID)
		if err != nil || ev.Cancelled {
			return nil, false, http.StatusBadRequest, errors.New("Alleen openbare, bevestigde optredens van je band. Kies Laten weten in de agenda.")
		}
		pc.Promo = true
	default:
		return nil, false, http.StatusBadRequest, errPleinCard
	}
	return jsonRaw(pc), pc.Promo, 0, nil
}

func newSeed() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// pleinCardOut: a card in a plein, for any viewer of it. A song: title,
// artist, key, capo and a scat view; never its text. A take: title, day,
// length and a plein-scoped audio stream, while it stays in the hub. A gig:
// what the public agenda shows of it (store.PromoGig): date, part, time and
// the band's region, "cancelled" once geschrapt, gone once it is no longer
// bevestigd; never the planner place, the band's notes or an RSVP.
func (s *server) pleinCardOut(r *http.Request, c store.Conv, msgID int64, raw json.RawMessage) map[string]any {
	ctx, m := r.Context(), member(r)
	var pc pleinCard
	if json.Unmarshal(raw, &pc) != nil || pc.Band == 0 {
		return gone("song")
	}
	base := "/api/pleinen/" + strconv.FormatInt(c.Plein, 10) + "/messages/" + strconv.FormatInt(msgID, 10)
	var band string
	s.st.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, pc.Band).Scan(&band)
	mine := pc.Band == m.Workspace.ID && store.Full(m.Tier)
	out := map[string]any{"kind": pc.Kind, "band": band, "promo": pc.Promo}
	switch pc.Kind {
	case "song":
		d, err := s.st.Song(ctx, pc.Band, pc.ID)
		if err != nil {
			return gone(pc.Kind)
		}
		out["title"], out["artist"], out["key"], out["capo"], out["view"] = d.Title, d.Artist, d.Key, d.Capo, base+"/scat"
		if mine {
			out["href"] = "/liedjes/" + strconv.FormatInt(d.ID, 10)
		}
	case "recording":
		rec, ok := s.hubRecording(ctx, pc)
		if !ok {
			return gone(pc.Kind)
		}
		out["title"], out["day"], out["duration"], out["take"], out["audio"] = rec.Name, rec.Day, rec.Duration, true, base+"/audio"
		if rec.Subtitle != "" {
			out["subtitle"] = rec.Subtitle
		}
		out["wave"] = miniWave(rec, 0, rec.Duration)
	case "event":
		ev, err := s.st.PromoGig(ctx, pc.Band, pc.ID)
		if err != nil {
			return gone(pc.Kind)
		}
		out["event_kind"], out["day"], out["part"], out["start"] = "optreden", ev.Day, partLabel[ev.Part], ev.Start
		if _, name := shownRegion(ev.Region); name != "" {
			out["region"] = name
		}
		if ev.Cancelled {
			out["cancelled"] = true
		}
	default:
		return gone(pc.Kind)
	}
	return out
}

// hubRecording: the take of a card, while it is still in the hub.
func (s *server) hubRecording(ctx context.Context, pc pleinCard) (store.Recording, bool) {
	rec, err := s.st.Recording(ctx, pc.Band, pc.ID)
	if err != nil || !hubShareable(rec) || !s.st.IsHubTake(ctx, pc.Band, rec.ID) {
		return store.Recording{}, false
	}
	return rec, true
}

// pleinMsgCard loads the card of message {msg} in plein {id} for the viewer.
func (s *server) pleinMsgCard(w http.ResponseWriter, r *http.Request) (pleinCard, bool) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return pleinCard{}, false
	}
	msgID, err := strconv.ParseInt(r.PathValue("msg"), 10, 64)
	if err != nil || msgID <= 0 {
		writeErr(w, http.StatusNotFound, "not found")
		return pleinCard{}, false
	}
	msg, err := s.st.Message(r.Context(), member(r), msgID)
	var pc pleinCard
	if err != nil || s.st.PleinOfConv(r.Context(), msg.Conv) != p.ID || msg.Deleted || len(msg.Card) == 0 || json.Unmarshal(msg.Card, &pc) != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return pc, false
	}
	return pc, true
}

// pleinScat: a song card's view: scat (seeded per card, the seed never
// leaves the server), chords and structure. Never the text (AGENTS rule 1).
func (s *server) pleinScat(w http.ResponseWriter, r *http.Request) {
	pc, ok := s.pleinMsgCard(w, r)
	if !ok {
		return
	}
	if pc.Kind != "song" || pc.Seed == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	d, err := s.st.Song(r.Context(), pc.Band, pc.ID)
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
	var band string
	s.st.DB.QueryRowContext(r.Context(), `SELECT name FROM workspaces WHERE id = ?`, pc.Band).Scan(&band)
	writeJSON(w, http.StatusOK, map[string]any{"kind": "scat", "title": d.Title, "artist": d.Artist, "key": d.Key, "capo": d.Capo,
		"body": scat.Render(d.Body, scatSeed("plein\x00"+pc.Seed)), "chords": chords, "band": band})
}

// pleinAudio streams a take card while the take stays in the hub.
func (s *server) pleinAudio(w http.ResponseWriter, r *http.Request) {
	pc, ok := s.pleinMsgCard(w, r)
	if !ok {
		return
	}
	if pc.Kind != "recording" || s.recDir == "" {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	rec, ok := s.hubRecording(r.Context(), pc)
	if !ok {
		writeErr(w, http.StatusNotFound, "not in the hub anymore")
		return
	}
	s.serveTakeFile(w, r, rec)
}

// ---------- pictures ----------

// pleinPics gives each shown message of a plein its picture URL: the
// author's band-member avatar (the hat they post as), or the band's logo
// for a post als band. Scoped to the message, so no member or account id
// travels; none for a deleted, hidden or blocked message.
func (s *server) pleinPics(r *http.Request, c store.Conv, ms []store.Message) {
	ctx := r.Context()
	base := "/api/pleinen/" + strconv.FormatInt(c.Plein, 10) + "/messages/"
	for i := range ms {
		m := &ms[i]
		if m.Deleted || m.Hidden || m.Blocked {
			continue
		}
		if v := s.pleinPicVersion(ctx, *m); v > 0 {
			m.Pic = base + strconv.FormatInt(m.ID, 10) + "/avatar?v=" + strconv.FormatInt(v, 10)
		}
	}
}

// pleinPicVersion: the version of a message's picture (0: none).
func (s *server) pleinPicVersion(ctx context.Context, m store.Message) int64 {
	if m.AsBand {
		return s.st.LogoVersion(ctx, m.BandID)
	}
	return s.st.AvatarVersion(ctx, m.BandID, m.Author)
}

// pleinAvatar serves the picture of message {msg}'s author in plein {id}:
// only to a viewer of the plein (the conversation's audience), never for a
// message by someone the viewer blocked, or one deleted or hidden.
func (s *server) pleinAvatar(w http.ResponseWriter, r *http.Request) {
	ctx, me := r.Context(), member(r)
	id, err1 := strconv.ParseInt(r.PathValue("id"), 10, 64)
	msgID, err2 := strconv.ParseInt(r.PathValue("msg"), 10, 64)
	if err1 != nil || err2 != nil {
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	p, err := s.st.Plein(ctx, me, id)
	if err != nil {
		writeErr(w, http.StatusForbidden, "not for you")
		return
	}
	msg, err := s.st.Message(ctx, me, msgID)
	if err != nil || s.st.PleinOfConv(r.Context(), msg.Conv) != p.ID || msg.Deleted || msg.Hidden || msg.Blocked {
		writeErr(w, http.StatusForbidden, "not for you")
		return
	}
	var mime string
	var b []byte
	var v int64
	if msg.AsBand {
		mime, b, v, err = s.st.BandLogo(ctx, msg.BandID)
	} else {
		mime, b, v, err = s.st.Avatar(ctx, msg.BandID, msg.Author)
	}
	if err != nil {
		writeErr(w, http.StatusNotFound, "no picture")
		return
	}
	serveSocialImage(w, r, mime, b, v)
}

// ---------- live ----------

// pingPlein tells everyone who may read the plein's conversation that it
// changed. Only the topic and path travel (never who is in the audience). The
// pleinen are the person's, so it goes to their accounts (W39): every page of
// a musician, in any band tab or in no band (R10's home), once.
func (s *server) pingPlein(r *http.Request, c store.Conv) {
	if _, err := s.st.PleinByID(r.Context(), c.Plein); err != nil {
		return
	}
	m := member(r)
	ev := liveEvent{Type: "changed", Topic: "talk", Path: "/api/convs/" + strconv.FormatInt(c.ID, 10), Member: m.ID, Client: clientID(r)}
	s.hub.publishAccounts(s.st.MusicianAccounts(r.Context()), ev, sceneTier)
	if c.Kind == store.KindTopic {
		s.pingPleinList(r, store.Plein{})
	}
}

// pingPleinList: a plein's settings changed (or a new one opened).
func (s *server) pingPleinList(r *http.Request, p store.Plein) {
	s.hub.publishAccounts(s.st.MusicianAccounts(r.Context()), liveEvent{Type: "changed", Topic: "talk", Path: "/api/pleinen", Client: clientID(r)}, sceneTier)
}

// releaseHeld delivers held plein notices whose quiet hours are over.
func (s *server) releaseHeld(r *http.Request) {
	s.pingTold(r, s.st.ReleaseHeld(r.Context(), s.now()))
}

// ---------- admin ----------

func (s *server) adminPleinen(w http.ResponseWriter, r *http.Request) {
	ps, err := s.st.AllPleinen(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	people, err := s.st.AdminForumPeople(r.Context())
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"pleinen": pleinRegionIDs(ps), "regions": regionList(), "people": people})
}

// adminCreatePlein accepts a person or a legacy band seed.
func (s *server) adminCreatePlein(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	var req pleinReq
	if !readJSON(w, r, &req) {
		return
	}
	in, ok := pleinIn(w, req)
	if !ok {
		return
	}
	owner := req.Owner
	if req.Moderator != 0 {
		in.First = req.Moderator
	}
	if owner == 0 {
		owner = m.Workspace.ID
	}
	if owner == 0 && in.First == 0 {
		writeErr(w, http.StatusBadRequest, "moderator required")
		return
	}
	p, err := s.st.CreatePlein(r.Context(), s.actor(r), in, owner, m, store.PleinOpen)
	if err != nil {
		adminErr(w, err)
		return
	}
	s.adminChanged()
	s.pingPleinList(r, p)
	writeJSON(w, http.StatusCreated, p)
}

func (s *server) adminDecidePlein(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Approve *bool  `json:"approve"`
		Note    string `json:"note"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Approve == nil {
		writeErr(w, http.StatusBadRequest, "approve required")
		return
	}
	p, err := s.st.DecidePlein(r.Context(), s.actor(r), id, *req.Approve, cleanName(req.Note, 280))
	if err != nil {
		adminErr(w, err)
		return
	}
	s.adminChanged()
	s.pingPleinList(r, p)
	writeJSON(w, http.StatusOK, p)
}

// pleinEditReq: the fields of a plein edit; nil keeps the current value.
type pleinEditReq struct {
	Title    *string `json:"title"`
	About    *string `json:"about"`
	Kind     *string `json:"kind"`
	Region   *string `json:"region"`
	Audience *string `json:"audience"`
	State    *string `json:"state"`
}

// merge: the current plein with the given fields (only title and about
// unless all), as a pleinReq for pleinIn's checks (the same as creating).
func (q pleinEditReq) merge(p store.Plein, all bool) pleinReq {
	out := pleinReq{Title: p.Title, Kind: p.Kind, Region: p.Region, About: p.About, Audience: p.Audience}
	set := func(dst *string, v *string) {
		if v != nil {
			*dst = *v
		}
	}
	set(&out.Title, q.Title)
	set(&out.About, q.About)
	if all {
		set(&out.Kind, q.Kind)
		set(&out.Region, q.Region)
		set(&out.Audience, q.Audience)
	}
	return out
}

// editPlein lets moderators change the title and description. Only the proposer edits a pending proposal.
func (s *server) editPlein(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req pleinEditReq
	if !readJSON(w, r, &req) {
		return
	}
	ctx, m := r.Context(), member(r)
	cur, err := s.st.PleinByID(ctx, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	proposal := cur.State == store.PleinProposed
	switch {
	case proposal:
		if cur.Proposer != m.Account || !s.st.PleinReader(ctx, m, m.Tier) {
			writeErr(w, http.StatusNotFound, "not found")
			return
		}
	case cur.State == store.PleinOpen || cur.State == store.PleinClosed:
		p, err := s.st.Plein(ctx, m, id)
		if err != nil {
			storeErr(w, err)
			return
		}
		if !p.Manager {
			writeErr(w, http.StatusForbidden, "a moderator")
			return
		}
	default:
		writeErr(w, http.StatusNotFound, "not found")
		return
	}
	in, ok := pleinIn(w, req.merge(cur, proposal))
	if !ok {
		return
	}
	who := store.Actor{Account: m.Account, Name: store.PairLabel(m)}
	p, err := s.st.EditPlein(ctx, who, id, in, "", false)
	if errors.Is(err, store.ErrPlein) {
		writeErr(w, http.StatusBadRequest, "title, kind and audience required")
		return
	}
	if err != nil {
		storeErr(w, err)
		return
	}
	s.adminChanged()
	if proposal {
		s.pingPleinList(r, p)
		writeJSON(w, http.StatusOK, p)
		return
	}
	s.pingPleinList(r, p)
	out, err := s.st.Plein(ctx, m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// adminUpdatePlein: {title?, about?, kind?, region?, audience?, state?}.
func (s *server) adminUpdatePlein(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req pleinEditReq
	if !readJSON(w, r, &req) {
		return
	}
	cur, err := s.st.PleinByID(r.Context(), id)
	if err != nil {
		adminErr(w, err)
		return
	}
	in, ok := pleinIn(w, req.merge(cur, true))
	if !ok {
		return
	}
	state := ""
	if req.State != nil {
		state = *req.State
	}
	p, err := s.st.EditPlein(r.Context(), s.actor(r), id, in, state, true)
	if errors.Is(err, store.ErrPlein) {
		writeErr(w, http.StatusBadRequest, "state open or gesloten")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	s.adminChanged()
	s.pingPleinList(r, p)
	writeJSON(w, http.StatusOK, p)
}

func (s *server) adminPleinLog(w http.ResponseWriter, r *http.Request) {
	l, err := s.st.PleinLog(r.Context(), 0, 300)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, l)
}

// ---------- without a moderator, and handing over (store/pleinhandover.go) ----------

// sweepPleinen prompts about pleinen that just lost their moderator and
// tells their audience the state changed. client: the tab that caused it.
func (s *server) sweepPleinen(client string) {
	ctx := contextBG()
	// The existing one-minute sweep also delivers first-topic prompts
	// and quiet-hour notices when no one has the bell open.
	s.pingAccounts(s.st.ReleaseHeld(ctx, s.now()).Accounts, 0)
	told, changed, err := s.st.SweepPleinOrphans(ctx)
	if err != nil {
		slog.Error("plein sweep", "err", err)
	}
	if len(told) > 0 {
		s.pingAccounts(told, 0)
		s.adminChanged()
	}
	if len(changed) > 0 {
		s.hub.publishAccounts(s.st.MusicianAccounts(ctx), liveEvent{Type: "changed", Topic: "talk", Path: "/api/pleinen", Client: client}, sceneTier)
	}
}

// sweepPleinOrphans: at start, then every minute (an account deleted or a
// band changed elsewhere; the lineup routes sweep at once).
func (s *server) sweepPleinOrphans() {
	s.publishScheduled(contextBG())
	s.sweepPleinen("")
	premiere := time.NewTicker(time.Second)
	defer premiere.Stop()
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-s.streams.closing:
			return
		case <-premiere.C:
			if s.st.PremiereDue(contextBG(), s.now().UnixMilli()) {
				s.publishScheduled(contextBG())
			}
		case <-t.C:
			s.publishScheduled(contextBG())
			s.sweepPleinen("")
		}
	}
}

// mayHandOver: the Café stays under site administration.
func mayHandOver(p store.Plein) bool { return p.Kind != "cafe" && (p.Moderator || p.Manager) }

// pleinCandidates: who the plein can be handed to.
func (s *server) pleinCandidates(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	if r.URL.Query().Get("for") == "moderators" && p.Manager {
		choices, err := s.st.ModeratorChoices(r.Context(), p, member(r))
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, 200, map[string]any{"people": choices})
		return
	}
	if !mayHandOver(p) {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	cs, err := s.st.PleinCandidates(r.Context(), p, member(r).Account)
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"people": cs, "offer_to": p.OfferTo})
}

// offerPlein: {member}. Offer the plein to a musician who wrote
// in it; member 0 withdraws the offer. They get a notice and accept or not.
func (s *server) offerPlein(w http.ResponseWriter, r *http.Request) {
	p, ok := s.pleinFor(w, r)
	if !ok {
		return
	}
	var req struct {
		Member int64 `json:"member"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !mayHandOver(p) {
		writeErr(w, http.StatusForbidden, "moderators only")
		return
	}
	m := member(r)
	who := store.PairLabel(m)
	if err := s.st.OfferPlein(r.Context(), store.Actor{Account: m.Account, Name: who}, p, req.Member, who); err != nil {
		if errors.Is(err, store.ErrPlein) {
			writeErr(w, http.StatusBadRequest, "a musician who wrote here")
			return
		}
		storeErr(w, err)
		return
	}
	if acct := s.st.ForumAccount(r.Context(), req.Member); acct != 0 {
		s.pingAccounts([]int64{acct}, 0)
	}
	s.pingPleinList(r, p)
	out, err := s.st.Plein(r.Context(), m, p.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// answerPleinOffer lets only the recipient accept or decline.
func (s *server) answerPleinOffer(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Accept bool `json:"accept"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	m := member(r)
	if _, err := s.st.AnswerPleinOffer(r.Context(), m, id, req.Accept); err != nil {
		switch {
		case errors.Is(err, store.ErrPleinOffer):
			writeErr(w, http.StatusNotFound, "no hand-over for you")
		case errors.Is(err, store.ErrPlein):
			writeErr(w, http.StatusConflict, "this handover is no longer available")
		default:
			storeErr(w, err)
		}
		return
	}
	s.sweepPleinen(clientID(r))
	out, err := s.st.Plein(r.Context(), m, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.pingPleinList(r, out)
	writeJSON(w, http.StatusOK, out)
}

// adminAssignPlein names one musician, including a musician without a band.
func (s *server) adminAssignPlein(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var req struct {
		Moderator int64 `json:"moderator"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	p, told, err := s.st.AssignPlein(r.Context(), s.actor(r), id, req.Moderator)
	if errors.Is(err, store.ErrPlein) {
		writeErr(w, http.StatusBadRequest, "an open plein and an active musician")
		return
	}
	if err != nil {
		adminErr(w, err)
		return
	}
	s.pingAccounts(told, 0)
	s.sweepPleinen(clientID(r))
	s.adminChanged()
	s.pingPleinList(r, p)
	writeJSON(w, http.StatusOK, p)
}

func (s *server) archiveRegion(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	p, err := s.st.PleinByID(r.Context(), id)
	region := regionKey(p.Region)
	if err != nil || p.Kind != "regio" || region == "" {
		writeErr(w, 400, "regional plein required")
		return
	}
	if err = s.st.ArchiveRegion(r.Context(), s.actor(r), id, p.Region, region, regionName(region)); err != nil {
		adminErr(w, err)
		return
	}
	s.adminChanged()
	s.pingPleinList(r, p)
	writeJSON(w, 200, map[string]bool{"ok": true})
}
