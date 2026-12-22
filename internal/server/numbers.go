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
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The band's own numbers (DESIGN §7.0.5, U29): plays per release per week
// and the follower total, for the band's lids only, never who.
//
//	GET /api/band/numbers → {followers, week, releases: [{id, total, weeks: [{week, plays}]}]}
//
// A play is counted on the release's audio routes (/api/releases/{id}/audio
// and the signed /p/{slug}/r/{rid}/audio) when a GET serves the start of the
// file (no Range, or one from byte 0) with 200 or 206, the client is not a
// known crawler or link previewer, it is not one of the band's own players,
// and the same client was not counted for that release in this hour. The
// "same client" check keeps an HMAC of (account or address, release) under a
// random key that is replaced every hour, in memory only: the key and the
// set are dropped together, nothing about a listener is ever written, and
// release_plays holds only (release, week, plays).

func (s *server) numbersRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/band/numbers", s.auth(s.bandNumbers))
}

type releaseNumbers struct {
	ID    int64             `json:"id"`
	Total int               `json:"total"`
	Weeks []store.WeekPlays `json:"weeks"`
}

func (s *server) bandNumbers(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if !tierMay(m.Tier, ruleBeheer) { // invallers and aanhang never see counts
		writeErr(w, http.StatusForbidden, "forbidden")
		return
	}
	ctx := r.Context()
	plays, err := s.st.BandPlays(ctx, m.Workspace.ID)
	writeNumbers(w, plays, err, s.st.FollowerTotal(ctx, m.Workspace.ID))
}
func (s *server) cardNumbers(w http.ResponseWriter, r *http.Request) {
	ctx, acct := r.Context(), member(r).Account
	plays, err := s.st.CardPlays(ctx, acct)
	writeNumbers(w, plays, err, len(s.st.Followers(ctx, store.FollowOwner{Card: acct})))
}
func writeNumbers(w http.ResponseWriter, plays map[int64][]store.WeekPlays, err error, followers int) {
	if err != nil {
		serverErr(w, err)
		return
	}
	out := struct {
		Followers int              `json:"followers"`
		Week      string           `json:"week"`
		Releases  []releaseNumbers `json:"releases"`
	}{Followers: followers, Week: store.ISOWeek(time.Now()), Releases: []releaseNumbers{}}
	for id, weeks := range plays {
		n := releaseNumbers{ID: id, Weeks: weeks}
		for _, w := range weeks {
			n.Total += w.Plays
		}
		out.Releases = append(out.Releases, n)
	}
	writeJSON(w, http.StatusOK, out)
}

// playMemo is the in-memory "counted this hour" set. maxPlayMemo bounds it:
// past that, a flood counts nothing more until the hour turns.
const maxPlayMemo = 100_000

type playMemo struct {
	mu   sync.Mutex
	hour int64
	key  [32]byte
	seen map[[32]byte]struct{}
}

// fresh reports whether client was not yet counted for release id this
// hour, and remembers it. turned: a new hour began (the old set is gone).
func (p *playMemo) fresh(client string, id int64, now time.Time) (ok, turned bool) {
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
	if _, dup := p.seen[k]; dup || len(p.seen) >= maxPlayMemo {
		return false, turned
	}
	p.seen[k] = struct{}{}
	return true, turned
}

// notListener: crawlers, link previews and fetch tools, by their own User-Agent.
var notListener = regexp.MustCompile(`(?i)bot\b|bot/|crawl|spider|slurp|preview|facebookexternalhit|embedly|curl/|wget/|python|go-http-client|libwww|httpclient|okhttp|scrapy`)

// startOfFile: a GET that asks for the file from its first byte.
func startOfFile(r *http.Request) bool {
	if r.Method != http.MethodGet {
		return false
	}
	rg := strings.TrimSpace(r.Header.Get("Range"))
	return rg == "" || strings.HasPrefix(rg, "bytes=0-")
}

// statusWriter remembers the status a handler wrote.
type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.code == 0 {
		w.code = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.code == 0 {
		w.code = http.StatusOK
	}
	return w.ResponseWriter.Write(b)
}

// servePlay serves release c's audio and counts the play when it is one.
// acct: the signed-in listener's account (0 on the public route).
func (s *server) servePlay(w http.ResponseWriter, r *http.Request, c releaseCtx, acct int64) {
	serve := func(w http.ResponseWriter) {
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
	if !startOfFile(r) || store.Full(c.tier) || notListener.MatchString(r.UserAgent()) {
		serve(w)
		return
	}
	sw := &statusWriter{ResponseWriter: w}
	serve(sw)
	if sw.code != http.StatusOK && sw.code != http.StatusPartialContent {
		return
	}
	client := "a" + strconv.FormatInt(acct, 10)
	if acct == 0 {
		client = "i" + s.limits.client(r).String()
	}
	now := time.Now()
	ok, turned := s.plays.fresh(client, c.x.ID, now)
	ctx := context.WithoutCancel(r.Context())
	if turned {
		if err := s.st.PrunePlays(ctx, now); err != nil {
			slog.Warn("could not prune old plays", "err", err)
		}
	}
	if ok {
		if err := s.st.CountPlay(ctx, c.x.ID, now); err != nil {
			slog.Warn("could not count a play", "err", err)
		}
	}
}
