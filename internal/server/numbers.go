package server

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The owner's own numbers (DESIGN §7.0.5, U29, E17, E83): the follower
// total for the band's lids (and a musician for their own channel), and per
// release the people who listened, never who.
//
//	GET  /api/band/numbers              → {followers}
//	GET  /api/me/numbers                → {followers}
//	POST /api/releases/{id}/listen      a signed-in listen (204)
//	POST /p/{slug}/r/{rid}/listen       a listen on the public page or embed (204)
//	POST /muzikant/{slug}/r/{rid}/listen  the same on a musician's public page
//
// A listen is reported by Akkoord's own player (the release page, Luisteren,
// the public release page, the embed) after 30 seconds of playback, or the
// whole release when it is shorter; seeking ahead adds nothing. A file
// request never counts: no feed enclosure, podcast app, download, offline
// save, preload, link preview or crawler reaches this. Signed in: once per
// account per release, ever. Signed out: the browser sends it once and
// remembers that only on its own side; the server sends no cookie or id and
// keeps, in memory only, an hourly keyed set of (address, release) so that
// one address adds at most one signed-out listen per release per hour. The
// band's own lids and invallers, and the musician on their own channel,
// never count. The count is shown to the owner on the release
// (releaseView.Listened) as people since the release (or since counting
// began, for a release that was already out).

func (s *server) numbersRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/numbers", s.auth(s.bandNumbers))
	mux.Handle("POST /api/releases/{id}/listen", s.auth(s.releaseListen))
}

type ownerNumbers struct {
	Followers int `json:"followers"`
}

func (s *server) bandNumbers(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) { // invallers and aanhang never see counts
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	}
	writeJSON(w, http.StatusOK, ownerNumbers{Followers: s.st.FollowerTotal(r.Context(), m.Workspace.ID)})
}
func (s *server) cardNumbers(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	writeJSON(w, http.StatusOK, ownerNumbers{Followers: len(s.st.Followers(ctx, store.FollowOwner{Card: acct}))})
}

// releaseListen: the signed-in player reports a listen of a release the
// person may hear. The answer is the same whether it counted or not.
func (s *server) releaseListen(w http.ResponseWriter, r *http.Request) {
	c, ok := s.visibleRelease(w, r)
	if !ok {
		return
	}
	s.countListen(r, c, member(r).Account, c.tier)
	w.WriteHeader(http.StatusNoContent)
}

// pubListen: a listen on a public release page or its embed. It must come
// from the page itself (same origin, the X-Akkoord header); a signed-in
// visitor counts as their account.
func (s *server) pubListen(w http.ResponseWriter, r *http.Request, c releaseCtx) {
	if r.Header.Get("X-Akkoord") != "1" || r.Header.Get("Sec-Fetch-Site") == "cross-site" || r.Header.Get("Sec-Fetch-Site") == "same-site" {
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	}
	acct, _ := s.publicViewer(r)
	tier := ""
	if acct != 0 && c.x.Band != 0 {
		if tiers, err := s.st.AccountTiers(r.Context(), acct); err == nil {
			tier = tiers[c.x.Band]
		}
	}
	s.countListen(r, c, acct, tier)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) pubReleaseListen(w http.ResponseWriter, r *http.Request) {
	if _, c, ok := s.pubRelease(w, r); ok {
		s.pubListen(w, r, c)
	}
}

func (s *server) pubMusicianListen(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	owner, _, _, ok := s.publicMusician(ctx, r.PathValue("slug"))
	id, err := strconv.ParseInt(r.PathValue("rid"), 10, 64)
	if !ok || err != nil {
		notFoundPage(w, r)
		return
	}
	c, ok := s.musicianRelease(ctx, owner, id)
	if !ok {
		notFoundPage(w, r)
		return
	}
	s.pubListen(w, r, c)
}

// countListen counts one person for release c unless the rule says no.
// acct: the listener's account (0 signed out); tier: their tier in the
// release's band.
func (s *server) countListen(r *http.Request, c releaseCtx, acct int64, tier string) {
	if !c.live() || c.x.ReleaseAt != 0 || notListener.MatchString(r.UserAgent()) {
		return
	}
	if acct != 0 && (acct == c.x.Account || c.x.Band != 0 && (tier == store.TierLid || tier == store.TierInvaller)) {
		return // the band's own people and the musician on their own channel
	}
	if acct == 0 {
		if ok, _ := s.listenMemo.fresh(s.limits.client(r).String(), c.x.ID, time.Now()); !ok {
			return
		}
	}
	if _, err := s.st.CountListen(context.WithoutCancel(r.Context()), c.x.ID, acct); err != nil {
		slog.Warn("could not count a listen", "err", err)
	}
}

// maxListenMemo bounds the in-memory set: past it, a flood counts nothing
// more until the hour turns.
const maxListenMemo = 100_000

// listenMemo is the hourly set of signed-out (address, release) pairs, as
// HMACs under a key replaced every hour. Memory only: nothing about a
// listener is written.
type listenMemo struct {
	mu   sync.Mutex
	hour int64
	key  [32]byte
	seen map[[32]byte]struct{}
}

// fresh reports whether client was not yet counted for release id this
// hour, and remembers it.
func (p *listenMemo) fresh(client string, id int64, now time.Time) (ok, turned bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if h := now.Unix() / 3600; h != p.hour || p.seen == nil {
		turned = p.seen != nil
		p.hour, p.seen = h, map[[32]byte]struct{}{}
		rand.Read(p.key[:])
	}
	mac := hmac.New(sha256.New, p.key[:])
	mac.Write([]byte(client + "\x00" + strconv.FormatInt(id, 10)))
	var k [32]byte
	copy(k[:], mac.Sum(nil))
	if _, dup := p.seen[k]; dup || len(p.seen) >= maxListenMemo {
		return false, turned
	}
	p.seen[k] = struct{}{}
	return true, turned
}

// notListener: crawlers, link previews and fetch tools, by their own User-Agent.
var notListener = regexp.MustCompile(`(?i)bot\b|bot/|crawl|spider|slurp|preview|facebookexternalhit|embedly|curl/|wget/|python|go-http-client|libwww|httpclient|okhttp|scrapy`)

// servePlay serves release c's audio. acct: the signed-in listener's
// account (0 on the public routes). A file request counts nothing: only the
// player's report after a real listen does (see above).
func (s *server) servePlay(w http.ResponseWriter, r *http.Request, c releaseCtx, acct int64) {
	if c.video.ID != 0 {
		s.serveReleaseSound(w, r, c, false)
		return
	}
	if acct != 0 && r.URL.Query().Get("v") == "rlow" && s.releaseCopy(w, r, c, true) {
		return
	}
	if c.x.Account != 0 {
		s.serveCardRec(w, r, personalSample{CardRecording: c.take}, false)
		return
	}
	s.serveTakeFile(w, r, c.rec)
}
