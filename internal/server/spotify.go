package server

// A member's own Spotify link (DESIGN §7.0c, AGENTS rule 5): off until an
// administrator switches it on in Beheer → Zoekdiensten. A member links in
// Ik → Instellingen → Diensten (Authorization Code with PKCE), and can then
// save a setlist or their werklijst as a private playlist in their own
// account (spotify_playlist.go).
//
// Stored: the refresh token, sealed under the provider key file and bound to
// the account (internal/sealed), the granted scopes, dates, and the ids of the
// playlists Akkoord made. Access tokens stay in memory. Tokens, codes,
// verifiers and states never appear in a response, an export, a log line or
// the admin view; unlinking deletes them at once.
//
//	GET    /api/spotify                    this account's link: enabled, state, dates, seats
//	POST   /api/spotify/link {feature?,back?}  fresh session; → {url} to Spotify's consent screen
//	DELETE /api/spotify/link               unlink: the row and playlist ids go at once
//	GET    /api/oauth/spotify/callback     Spotify sends the member back here
//	GET    /api/admin/spotify              admin: switch, seats, who is linked (names, dates)
//	PUT    /api/admin/spotify {rev,on,seats,tier}  off deletes every link; tier "business" lifts the seat cap
//	POST   /api/admin/spotify/unlink-all   admin: every link goes

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/sealed"
	"github.com/stronk-dev/akkoord/internal/store"
)

const (
	spotifyAccounts = "https://accounts.spotify.com"
	spotifyAPI      = "https://api.spotify.com"
	// The only scope the playlist feature needs (DESIGN §7.0c). Other
	// features ask for theirs when first used.
	scopePlaylists = "playlist-modify-private"
	// Whole songs through the member's own Spotify (spotify_play.go, band
	// leader's decision, 19 Dec 2026): asked only when the member first
	// plays a whole song. The Web Playback SDK requires the first three;
	// Akkoord never asks Spotify for what user-read-email or
	// user-read-private would show, and never stores it. The last two let
	// Akkoord start, pause and seek on the member's own Spotify device.
	scopeStreaming = "streaming"
	// Spotify's refresh tokens last 180 days from the consent, whatever
	// the refreshes in between.
	spotifyLinkDays = 180
	spotifySeats    = 5 // Spotify's Personal tier: five users besides the owner
)

// WithProviderKey keeps provider secrets sealed under provider.key next to
// the database (created on first use).
func WithProviderKey(dataPath string) Option {
	return func(s *server) { s.box = sealed.File(filepath.Join(filepath.Dir(dataPath), "provider.key")) }
}

type spotifyPending struct {
	account  int64
	session  []byte
	verifier string
	redirect string
	scopes   string
	feature  string // "play": whole songs; "": playlists
	back     string // the page to return to ("" = Instellingen)
	until    time.Time
}

type spotifyAccess struct {
	token string
	until time.Time
}

type spotifyLink struct {
	mu      sync.Mutex
	pending map[string]spotifyPending // by state: single use, ten minutes
	access  map[int64]spotifyAccess   // by account: memory only
	http    *lookupClient
	// authorize is where the browser goes for consent: Spotify's page, or
	// the stand-in on this origin (-fake-spotify, test instances only).
	authorize string
	fake      *fakeSpotify
	// ownerLapsed spares a settings read on every successful call: set
	// while an owner lapse is recorded, so a working call can clear it.
	ownerLapsed atomic.Int32
}

func (s *server) initSpotify() {
	if s.box == nil {
		s.box = sealed.File("") // tests and tools: a key in memory
	}
	l := &s.spotify
	l.pending, l.access = map[string]spotifyPending{}, map[int64]spotifyAccess{}
	if l.http == nil {
		l.http = &lookupClient{}
	}
	l.http.intervals = map[string]time.Duration{"accounts.spotify.com": 200 * time.Millisecond, "api.spotify.com": 200 * time.Millisecond}
	if l.authorize == "" {
		l.authorize = spotifyAccounts + "/authorize"
	}
	s.sealLookupSecret(context.Background())
	s.sealMailPassword(context.Background())
	s.checkProviderKey(context.Background())
	s.loadSpotifyOwnerFlag(context.Background())
}

// ---------- the administrator's switch ----------

type spotifyConfig struct {
	Rev   int64 `json:"rev"`
	On    bool  `json:"on"`
	Seats int   `json:"seats"`
	// Tier is the Spotify app's access level, as the administrator says
	// Spotify approved it: "" (Persoonlijk, development mode: the owner
	// plus the accounts on the app's user list, Seats of them) or
	// "business" (any Spotify user may link: no seat cap, no requests).
	Tier string `json:"tier,omitempty"`
	// TierAt: when the tier last changed. A user-list refusal after it
	// says the Business choice is not (or no longer) true at Spotify.
	TierAt int64 `json:"tier_at,omitempty"`
}

const spotifyBusiness = "business"

func (c spotifyConfig) business() bool { return c.Tier == spotifyBusiness }

// full: no seat left for a new link. Business has no cap.
func (c spotifyConfig) full(used int) bool { return !c.business() && used >= c.Seats }

func (s *server) spotifyConfig(ctx context.Context) (spotifyConfig, string) {
	c := spotifyConfig{Seats: spotifySeats}
	raw := s.st.Setting(ctx, "spotify_link")
	if raw != "" {
		json.Unmarshal([]byte(raw), &c)
	}
	if c.Seats < 1 || c.Seats > 100 {
		c.Seats = spotifySeats
	}
	if c.Tier != spotifyBusiness {
		c.Tier = ""
	}
	return c, raw
}

// spotifyApp: the app's credentials, when the feature is on and set up.
func (s *server) spotifyApp(ctx context.Context) (songLookupKeys, bool) {
	k, _, err := s.lookupKeys(ctx)
	return k, err == nil && k.SpotifyID != "" && k.SpotifySecret != ""
}

func (s *server) spotifySeatsUsed(ctx context.Context) int {
	var n int
	s.st.DB.QueryRowContext(ctx, `SELECT count(*) FROM provider_links WHERE provider='spotify' AND refresh_ct IS NOT NULL`).Scan(&n)
	return n
}

// spotifyForget deletes an account's link and playlist ids (acct 0: all).
func (s *server) spotifyForget(ctx context.Context, acct int64) error {
	where, args := "", []any{}
	if acct != 0 {
		where, args = " AND account_id=?", []any{acct}
	}
	tx, err := s.st.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, t := range []string{"provider_links", "provider_playlists"} {
		if _, err := tx.ExecContext(ctx, `DELETE FROM `+t+` WHERE provider='spotify'`+where, args...); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if acct == 0 {
		s.spotifyForgetRefusals(ctx)
	}
	s.spotify.mu.Lock()
	if acct == 0 {
		s.spotify.access = map[int64]spotifyAccess{}
	} else {
		delete(s.spotify.access, acct)
	}
	s.spotify.mu.Unlock()
	return nil
}

// spotifyEnded: the service no longer accepts the link (revoked, 180 days,
// app changed). The tokens and playlist ids go; the row says when.
func (s *server) spotifyEnded(ctx context.Context, acct int64) {
	s.st.DB.ExecContext(ctx, `UPDATE provider_links SET refresh_ct=NULL, key_id='', ended_at=? WHERE account_id=? AND provider='spotify'`, time.Now().Unix(), acct)
	s.st.DB.ExecContext(ctx, `DELETE FROM provider_playlists WHERE account_id=? AND provider='spotify'`, acct)
	s.spotify.mu.Lock()
	delete(s.spotify.access, acct)
	s.spotify.mu.Unlock()
	slog.Info("spotify link ended", "account", acct)
}

type spotifyRow struct {
	linked              bool // a usable refresh token is stored
	scopes              string
	linkedAt, expiresAt int64
	endedAt             int64
	exists              bool
}

func (s *server) spotifyRow(ctx context.Context, acct int64) spotifyRow {
	var r spotifyRow
	var ended sql.NullInt64
	err := s.st.DB.QueryRowContext(ctx, `SELECT refresh_ct IS NOT NULL, scopes, linked_at, expires_at, ended_at FROM provider_links WHERE account_id=? AND provider='spotify'`, acct).
		Scan(&r.linked, &r.scopes, &r.linkedAt, &r.expiresAt, &ended)
	r.exists, r.endedAt = err == nil, ended.Int64
	if r.linked && r.expiresAt <= time.Now().Unix() {
		r.linked, r.endedAt = false, r.expiresAt
	}
	return r
}

func hasScope(scopes, want string) bool {
	for _, s := range strings.Fields(scopes) {
		if s == want {
			return true
		}
	}
	return false
}

// spotifyState is what /api/me says: "" when the feature is off.
func (s *server) spotifyState(ctx context.Context, acct int64) string {
	if c, _ := s.spotifyConfig(ctx); !c.On {
		return ""
	}
	switch r := s.spotifyRow(ctx, acct); {
	case r.linked:
		return "linked"
	case r.exists:
		return "expired"
	}
	return "none"
}

func (s *server) spotifyRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/spotify/slot", s.auth(s.requestSpotifySlot))
	mux.Handle("DELETE /api/spotify/slot/{id}", s.auth(s.withdrawSpotifySlot))
	mux.Handle("GET /api/admin/spotify/slots", s.adminOnly(s.adminSpotifySlots))
	mux.Handle("POST /api/admin/spotify/slots/{id}/ready", s.adminOnly(s.adminSpotifySlotReady))
	mux.Handle("GET /api/spotify", s.auth(s.spotifyStatus))
	mux.Handle("POST /api/spotify/link", s.auth(s.spotifyStart))
	mux.Handle("DELETE /api/spotify/link", s.auth(s.spotifyUnlink))
	mux.HandleFunc("GET /api/oauth/spotify/callback", s.spotifyCallback)
	mux.Handle("GET /api/spotify/playlist", s.auth(s.spotifyPlaylistPreview))
	mux.Handle("POST /api/spotify/playlist", s.auth(s.spotifyPlaylistSave))
	mux.Handle("POST /api/spotify/playlist/share", s.auth(s.spotifyPlaylistShare))
	mux.Handle("GET /api/spotify/playlist/shared", s.auth(s.spotifyPlaylistShared))
	s.spotifyPlayRoutes(mux)
	mux.Handle("GET /api/admin/spotify", s.adminOnly(s.adminSpotify))
	mux.Handle("PUT /api/admin/spotify", s.adminOnly(s.adminSpotify))
	mux.Handle("POST /api/admin/spotify/unlink-all", s.adminOnly(s.adminSpotifyUnlinkAll))
	if s.spotify.fake != nil {
		mux.HandleFunc("GET /fake-spotify/authorize", s.spotify.fake.authorizePage)
		mux.HandleFunc("GET /fake-spotify/player", s.spotify.fake.playerPage)
		mux.HandleFunc("POST /fake-spotify/player", s.spotify.fake.playerPage)
	}
}

func (s *server) spotifyStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, _ := s.spotifyConfig(ctx)
	if !c.On {
		writeJSON(w, 200, map[string]any{"enabled": false})
		return
	}
	_, ready := s.spotifyApp(ctx)
	row := s.spotifyRow(ctx, member(r).Account)
	out := map[string]any{"enabled": true, "ready": ready, "state": "none"}
	if c.business() {
		// Any Spotify user may link: no seats to count, nothing to ask for.
		out["tier"] = spotifyBusiness
	} else {
		out["seats"] = map[string]int{"used": s.spotifySeatsUsed(ctx), "total": c.Seats}
		if slot := s.st.SpotifySlotID(ctx, member(r).Account); slot != 0 {
			out["slot"] = slot
		}
	}
	if row.exists {
		out["state"] = "expired"
		out["linked_at"] = row.linkedAt
		if row.linked {
			out["state"], out["expires_at"] = "linked", row.expiresAt
		} else {
			out["ended_at"] = row.endedAt
		}
		features := []string{}
		if hasScope(row.scopes, scopePlaylists) {
			features = append(features, "playlists")
		}
		if hasPlayScopes(row.scopes) {
			features = append(features, "play")
		}
		out["features"] = features
	}
	writeJSON(w, 200, out)
}

func randomURL(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// spotifyRedirect: the exact redirect URI registered with Spotify.
func (s *server) spotifyRedirect(r *http.Request) string {
	origin := ""
	if s.rp != nil {
		origin = s.rp.Origin
	} else {
		scheme := "http"
		if secure(r) {
			scheme = "https"
		}
		origin = scheme + "://" + r.Host
	}
	return origin + "/api/oauth/spotify/callback"
}

func (s *server) spotifyStart(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, _ := s.spotifyConfig(ctx)
	if !c.On {
		writeErr(w, 404, "not found")
		return
	}
	if !s.fresh(w, r) {
		return
	}
	keys, ready := s.spotifyApp(ctx)
	if !ready {
		writeJSON(w, 409, map[string]any{"error": "spotify not set up", "unavailable": true})
		return
	}
	var body struct {
		Feature string `json:"feature"`
		Back    string `json:"back"`
	}
	if r.ContentLength != 0 {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body); err != nil && err != io.EOF {
			writeErr(w, 400, "invalid request")
			return
		}
	}
	if body.Feature != "" && body.Feature != "play" && body.Feature != "playlists" || body.Back != "" && !backPath.MatchString(body.Back) {
		writeErr(w, 400, "invalid request")
		return
	}
	acct := member(r).Account
	row := s.spotifyRow(ctx, acct)
	if !row.linked && c.full(s.spotifySeatsUsed(ctx)) {
		writeJSON(w, 409, map[string]any{"error": "no free seat", "seats_full": true})
		return
	}
	// Incremental consent: what was granted, plus what the feature needs.
	feature := body.Feature
	if feature == "playlists" {
		feature = ""
	}
	scopes := []string{scopePlaylists}
	if feature == "play" {
		scopes = append([]string{}, scopesPlay...)
	}
	if row.linked {
		for _, sc := range strings.Fields(row.scopes) {
			if validScope(sc) && !hasScope(strings.Join(scopes, " "), sc) {
				scopes = append(scopes, sc)
			}
		}
	}
	verifier := randomURL(48)
	sum := sha256.Sum256([]byte(verifier))
	state := randomURL(24)
	p := spotifyPending{account: acct, session: store.HashToken(sessionToken(r)), verifier: verifier,
		redirect: s.spotifyRedirect(r), scopes: strings.Join(scopes, " "), feature: feature, back: body.Back, until: time.Now().Add(10 * time.Minute)}
	l := &s.spotify
	l.mu.Lock()
	for k, v := range l.pending {
		if time.Now().After(v.until) || v.account == acct {
			delete(l.pending, k) // one pending consent per account
		}
	}
	if len(l.pending) >= 256 {
		l.mu.Unlock()
		writeErr(w, 429, "busy")
		return
	}
	l.pending[state] = p
	l.mu.Unlock()
	q := url.Values{"client_id": {keys.SpotifyID}, "response_type": {"code"}, "redirect_uri": {p.redirect},
		"scope": {p.scopes}, "state": {state}, "code_challenge_method": {"S256"},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(sum[:])}}
	writeJSON(w, 200, map[string]string{"url": l.authorize + "?" + q.Encode()})
}

// Only the scopes the design allows (DESIGN §7.0c); never follow, library
// or public-playlist scopes. The two profile scopes come only with whole
// songs, because the Web Playback SDK requires them.
func validScope(s string) bool {
	switch s {
	case scopePlaylists, "playlist-read-private":
		return true
	}
	for _, p := range scopesPlay {
		if s == p {
			return true
		}
	}
	return false
}

// backPath: a page of this app to return to after consent (no host, no
// query): the song the member was playing.
var backPath = regexp.MustCompile(`^/[A-Za-z0-9_~-][A-Za-z0-9/_.~-]{0,200}$`)

func (s *server) spotifyUnlink(w http.ResponseWriter, r *http.Request) {
	acct := member(r).Account
	if err := s.spotifyForget(r.Context(), acct); err != nil {
		serverErr(w, err)
		return
	}
	slog.Info("spotify unlinked", "account", acct)
	w.WriteHeader(204)
}

type spotifyToken struct {
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	Scope   string `json:"scope"`
	Expires int    `json:"expires_in"`
	Error   string `json:"error"`
}

// spotifyTokenCall posts a grant to Spotify's token endpoint as the app
// (a confidential client: PKCE plus the secret).
func (s *server) spotifyTokenCall(ctx context.Context, keys songLookupKeys, form url.Values) (spotifyToken, int, error) {
	var t spotifyToken
	req, err := http.NewRequestWithContext(ctx, "POST", spotifyAccounts+"/api/token", strings.NewReader(form.Encode()))
	if err != nil {
		return t, 0, errProvider
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	req.SetBasicAuth(keys.SpotifyID, keys.SpotifySecret)
	code, body, err := s.spotify.http.send(req)
	if err != nil {
		return t, code, err
	}
	if json.Unmarshal(body, &t) != nil {
		return t, code, errProvider
	}
	s.spotifyAppAnswer(code, t.Error)
	if code != 200 || t.Access == "" {
		return t, code, errProvider
	}
	return t, code, nil
}

// spotifyAppAnswer records what Spotify's token endpoint said about the
// app's own keys (OPR-5): invalid_client means the client id or secret in
// Beheer is wrong or was rotated at Spotify, which only an admin can fix;
// any 200 means the keys work.
func (s *server) spotifyAppAnswer(code int, why string) {
	switch {
	case code == 200:
		s.faultClear("spotify_app")
	case (code == 400 || code == 401) && why == "invalid_client":
		s.faultSet("spotify_app", "spotify_app", "")
	}
}

func (s *server) spotifySeal(acct int64, refresh string) ([]byte, string, error) {
	ct, err := s.box.Seal([]byte(refresh), "spotify:"+strconv.FormatInt(acct, 10))
	if err != nil {
		return nil, "", err
	}
	id, err := s.box.KeyID()
	return ct, id, err
}

// The page Spotify sends the member back to. It never shows the code: it
// redirects at once (303), and says no-store and no-referrer.
func (s *server) spotifyCallback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	ctx := r.Context()
	q := r.URL.Query()
	state := q.Get("state")
	l := &s.spotify
	l.mu.Lock()
	p, ok := l.pending[state]
	delete(l.pending, state) // single use, whatever happens next
	l.mu.Unlock()
	fail := func() {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(400)
		w.Write([]byte(`<!doctype html><meta charset="utf-8"><title>Spotify koppelen</title><p>Koppelen is niet gelukt of verlopen. <a href="/ik/instellingen#diensten">Terug naar Instellingen</a></p>`))
	}
	if !ok || state == "" || time.Now().After(p.until) {
		fail()
		return
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil || subtle.ConstantTimeCompare(store.HashToken(c.Value), p.session) != 1 {
		fail()
		return
	}
	m, err := s.st.SessionMember(ctx, c.Value)
	if err != nil || m.Account != p.account {
		fail()
		return
	}
	back := func(result string) {
		if p.feature == "play" {
			switch result {
			case "gekoppeld":
				result = "spelen"
			case "geweigerd":
				result = "spelen-geweigerd"
			}
		}
		if p.back != "" && !strings.Contains(p.back, "..") {
			http.Redirect(w, r, p.back+"?spotify="+result, http.StatusSeeOther)
			return
		}
		http.Redirect(w, r, "/ik/instellingen?spotify="+result+"#diensten", http.StatusSeeOther)
	}
	if q.Get("error") != "" || q.Get("code") == "" {
		back("geweigerd")
		return
	}
	cfg, _ := s.spotifyConfig(ctx)
	keys, ready := s.spotifyApp(ctx)
	if !cfg.On || !ready {
		back("fout")
		return
	}
	t, _, err := s.spotifyTokenCall(ctx, keys, url.Values{"grant_type": {"authorization_code"}, "code": {q.Get("code")},
		"redirect_uri": {p.redirect}, "code_verifier": {p.verifier}})
	if err != nil || t.Refresh == "" {
		slog.Info("spotify link failed", "account", p.account, "step", "token")
		back("fout")
		return
	}
	// Prove the account may use this server's app with one cheap call
	// that needs no scope and says nothing about the person: a single
	// catalogue track (Spotify's own example id, never a band's song). An
	// app in development mode answers 403 for anyone the operator did not
	// add. GET /v1/markets did this until Spotify removed it in February
	// 2026; single-item catalogue reads stayed for development-mode apps.
	// Only a 200 links: a refusal never says "gekoppeld" (the member gets
	// the reason instead), and a refused account holds no seat.
	req, _ := http.NewRequestWithContext(ctx, "GET", spotifyAPI+"/v1/tracks/"+spotifyProbeTrack, nil)
	req.Header.Set("Authorization", "Bearer "+t.Access)
	code, body, err := l.http.send(req)
	switch {
	case code == 403:
		why := spotifyRefusal(body)
		slog.Info("spotify link refused", "account", p.account, "reason", string(why), "spotify", spotifyErrorText(body))
		// A link Spotify refuses this account is no use: an earlier one
		// goes too and frees its seat. Missing scope or Premium leaves an
		// earlier link (and what it was granted) as it was.
		if why == spPlek || why == spRefused {
			s.spotifyForget(ctx, p.account)
		}
		s.spotifyRefusedNote(ctx, p.account, why)
		back(spotifyLinkResult(cfg.memberWhy(why)))
		return
	case code == 404:
		// The probe itself is gone (Spotify removed the call, as it did
		// /v1/markets): that says nothing about the account. Link, and
		// let the first real action report what Spotify says then.
		slog.Info("spotify link probe unavailable, linking", "account", p.account)
	case err != nil || code != 200:
		slog.Info("spotify link probe failed", "account", p.account, "status", code)
		back("fout")
		return
	}
	// Everything asked for must have been granted; Spotify's consent is
	// all or nothing, so anything less is a changed app or a stale grant.
	if t.Scope != "" {
		for _, want := range strings.Fields(p.scopes) {
			if !hasScope(t.Scope, want) {
				slog.Info("spotify link refused", "account", p.account, "reason", "scope")
				back(spotifyLinkResult(spConsent))
				return
			}
		}
	}
	if !s.spotifyRow(ctx, p.account).linked && cfg.full(s.spotifySeatsUsed(ctx)) {
		back("vol")
		return
	}
	ct, keyID, err := s.spotifySeal(p.account, t.Refresh)
	if err != nil {
		slog.Error("spotify link not stored: provider key unavailable")
		back("fout")
		return
	}
	scopes := t.Scope
	if scopes == "" {
		scopes = p.scopes
	}
	now := time.Now()
	if _, err := s.st.DB.ExecContext(ctx, `INSERT INTO provider_links(account_id,provider,refresh_ct,key_id,scopes,linked_at,expires_at,ended_at)
 VALUES(?,'spotify',?,?,?,?,?,NULL) ON CONFLICT(account_id,provider) DO UPDATE SET refresh_ct=excluded.refresh_ct,
 key_id=excluded.key_id, scopes=excluded.scopes, linked_at=excluded.linked_at, expires_at=excluded.expires_at, ended_at=NULL`,
		p.account, ct, keyID, scopes, now.Unix(), now.Add(spotifyLinkDays*24*time.Hour).Unix()); err != nil {
		serverErr(w, err)
		return
	}
	l.mu.Lock()
	l.access[p.account] = spotifyAccess{token: t.Access, until: now.Add(time.Duration(max(60, t.Expires)) * time.Second)}
	l.mu.Unlock()
	s.spotifyAccepted(ctx, p.account)
	slog.Info("spotify linked", "account", p.account, "scopes", scopes)
	back("gekoppeld")
}

// spotifyProbeTrack is the track the link check reads: the example id of
// Spotify's Get Track reference, a fixed public catalogue item.
const spotifyProbeTrack = "11dFghVXANMlKmJXsNCbNl"

// ---------- calls as the member ----------

// errSpotify says what the member sees; never an upstream body.
type errSpotify string

func (e errSpotify) Error() string { return string(e) }

const (
	spRelink  errSpotify = "relink"  // no usable link: link (again)
	spConsent errSpotify = "consent" // linked, but without this feature's scope
	spQuota   errSpotify = "quota"   // Spotify slows this server down
	spDown    errSpotify = "down"    // Spotify unreachable or the app is refused
	spGone    errSpotify = "gone"    // the playlist no longer exists
	spPlek    errSpotify = "plek"    // the account is not on the app's user list
	spDevice  errSpotify = "device"  // whole songs: no active Spotify device
	spPremium errSpotify = "premium" // whole songs: Spotify asks for Premium
	spOwner   errSpotify = "owner"   // the app's owner has no Premium: the whole app stops
	spRefused errSpotify = "refused" // a bare 403: Spotify refuses this account for this app
)

// spotifyRefusal says why Spotify answered 403. Its user-list refusal is
// plain text ("Check settings on developer.spotify.com/dashboard, the user
// may not be registered.", older apps: "User not registered in the
// Developer Dashboard"); other refusals are JSON with a message and maybe a
// reason. A 403 that names nothing is still a refusal of this account by
// this app, never "Spotify does not answer": the administrator can act.
func spotifyRefusal(body []byte) errSpotify {
	text := strings.ToLower(string(body))
	if m := spotifyErrorText(body); m != "" {
		text += " " + strings.ToLower(m)
	}
	switch {
	case strings.Contains(text, "regist"):
		return spPlek
	case strings.Contains(text, "premium") && strings.Contains(text, "owner"):
		return spOwner
	case strings.Contains(text, "premium"):
		return spPremium
	case strings.Contains(text, "scope"):
		return spConsent
	}
	return spRefused
}

// spotifyLinkResult is the callback's ?spotify= value for a refusal.
func spotifyLinkResult(e errSpotify) string {
	switch e {
	case spPlek:
		return "plek"
	case spPremium:
		return "premium"
	case spOwner:
		return "eigenaar"
	case spConsent:
		return "scope"
	}
	return "weigert"
}

// spotifyToken returns a fresh access token, refreshing with the sealed
// refresh token when needed. invalid_grant ends the link.
func (s *server) spotifyBearer(ctx context.Context, acct int64, renew bool) (string, error) {
	l := &s.spotify
	// The stored link decides, also for a token in memory: an unlink, an
	// account deletion or another admin's switch takes effect at once.
	var ct []byte
	err := s.st.DB.QueryRowContext(ctx, `SELECT refresh_ct FROM provider_links WHERE account_id=? AND provider='spotify' AND refresh_ct IS NOT NULL AND expires_at>?`, acct, time.Now().Unix()).Scan(&ct)
	l.mu.Lock()
	a, ok := l.access[acct]
	if err != nil {
		delete(l.access, acct)
	}
	l.mu.Unlock()
	if err != nil {
		return "", spRelink
	}
	if ok && !renew && time.Until(a.until) > time.Minute {
		return a.token, nil
	}
	refresh, err := s.box.Open(ct, "spotify:"+strconv.FormatInt(acct, 10))
	if err != nil {
		s.spotifyEnded(ctx, acct) // key file lost or replaced: link again
		return "", spRelink
	}
	keys, ready := s.spotifyApp(ctx)
	if !ready {
		return "", spDown
	}
	t, code, err := s.spotifyTokenCall(ctx, keys, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {string(refresh)}})
	if err != nil {
		if code == 400 && t.Error == "invalid_grant" {
			s.spotifyEnded(ctx, acct)
			return "", spRelink
		}
		slog.Info("spotify refresh failed", "account", acct, "status", code)
		return "", spDown
	}
	if t.Refresh != "" && t.Refresh != string(refresh) { // rotated: keep the new one
		if ct, keyID, err := s.spotifySeal(acct, t.Refresh); err == nil {
			s.st.DB.ExecContext(ctx, `UPDATE provider_links SET refresh_ct=?, key_id=? WHERE account_id=? AND provider='spotify'`, ct, keyID, acct)
		}
	}
	if t.Scope != "" {
		s.st.DB.ExecContext(ctx, `UPDATE provider_links SET scopes=? WHERE account_id=? AND provider='spotify'`, t.Scope, acct)
	}
	l.mu.Lock()
	l.access[acct] = spotifyAccess{token: t.Access, until: time.Now().Add(time.Duration(max(60, t.Expires)) * time.Second)}
	l.mu.Unlock()
	return t.Access, nil
}

// spotifyCall calls the Web API as the member: one refresh on 401, up to
// three tries after a 429 with Retry-After, none after QUOTA_EXCEEDED.
func (s *server) spotifyCall(ctx context.Context, acct int64, method, path string, body, out any) (int, error) {
	var payload []byte
	if body != nil {
		payload, _ = json.Marshal(body)
	}
	renewed, tries := false, 0
	for {
		tok, err := s.spotifyBearer(ctx, acct, false)
		if err != nil {
			return 0, err
		}
		var rd *strings.Reader
		if payload != nil {
			rd = strings.NewReader(string(payload))
		} else {
			rd = strings.NewReader("")
		}
		req, err := http.NewRequestWithContext(ctx, method, spotifyAPI+path, rd)
		if err != nil {
			return 0, spDown
		}
		req.Header.Set("Authorization", "Bearer "+tok)
		req.Header.Set("Accept", "application/json")
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		code, data, err := s.spotify.http.send(req)
		switch {
		case err != nil && code == 0:
			if tries > 0 { // still held by a long Retry-After
				return 0, spQuota
			}
			return 0, spDown
		case code == 401 && !renewed:
			renewed = true
			s.spotify.mu.Lock()
			delete(s.spotify.access, acct)
			s.spotify.mu.Unlock()
			continue
		case code == 429:
			if strings.Contains(string(data), "QUOTA_EXCEEDED") || tries >= 3 {
				return code, spQuota
			}
			tries++
			continue
		case code == 404 && (strings.Contains(string(data), "NO_ACTIVE_DEVICE") || strings.Contains(string(data), "Device not found")):
			// No active device, or the one the member picked went away
			// (Spotify closed): the page offers the device list again.
			return code, spDevice
		case code == 403:
			why := spotifyRefusal(data)
			if why == spPlek {
				// Off the app's user list (removed in Spotify's dashboard,
				// or linked before Akkoord checked): the link cannot work,
				// so it no longer says "gekoppeld" or holds a seat.
				slog.Info("spotify link removed: not on the app's user list", "account", acct)
				s.spotifyForget(ctx, acct)
			}
			if why != spConsent {
				s.spotifyRefusedNote(ctx, acct, why)
			}
			c, _ := s.spotifyConfig(ctx)
			return code, c.memberWhy(why)
		case code == 404:
			return code, spGone
		case code >= 200 && code < 300:
			s.spotifyWorks(ctx)
			if out != nil && len(data) > 0 && json.Unmarshal(data, out) != nil {
				return code, spDown
			}
			return code, nil
		}
		return code, spDown
	}
}

// ---------- Beheer → Zoekdiensten → Spotify ----------

func (s *server) adminSpotify(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, raw := s.spotifyConfig(ctx)
	if r.Method == http.MethodPut {
		var p struct {
			Rev   *int64  `json:"rev"`
			On    *bool   `json:"on"`
			Seats *int    `json:"seats"`
			Tier  *string `json:"tier"`
		}
		if !decodeLookup(w, r, &p) {
			return
		}
		if p.Rev == nil || (p.On == nil && p.Seats == nil && p.Tier == nil) || p.Seats != nil && (*p.Seats < 1 || *p.Seats > 100) ||
			p.Tier != nil && *p.Tier != "" && *p.Tier != spotifyBusiness {
			writeErr(w, 400, "invalid settings")
			return
		}
		if *p.Rev != c.Rev {
			writeErr(w, 409, "configuration changed")
			return
		}
		off := p.On != nil && !*p.On && c.On
		if p.On != nil {
			c.On = *p.On
		}
		if p.Seats != nil {
			c.Seats = *p.Seats
		}
		toBusiness := p.Tier != nil && *p.Tier == spotifyBusiness && !c.business()
		if p.Tier != nil && *p.Tier != c.Tier {
			c.Tier, c.TierAt = *p.Tier, time.Now().Unix()
		}
		c.Rev++
		next, _ := json.Marshal(c)
		res, err := s.st.DB.ExecContext(ctx, `INSERT INTO server_settings(key,value) VALUES('spotify_link',?)
 ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value=?`, string(next), raw)
		if n, _ := res.RowsAffected(); err != nil || n != 1 {
			writeErr(w, 409, "configuration changed")
			return
		}
		// Off: nothing Spotify-shaped stays (Spotify's five-day rule).
		if off {
			if err := s.spotifyForget(ctx, 0); err != nil {
				serverErr(w, err)
				return
			}
		}
		// Business: nobody needs a place on the user list any more. Every
		// open request is done at once (the address erased) and its asker
		// told they can link.
		if toBusiness && c.On {
			accts, err := s.st.FinishAllSpotifySlots(ctx)
			if err != nil {
				serverErr(w, err)
				return
			}
			for _, acct := range accts {
				s.hub.publishAccount(acct, liveEvent{Type: "changed", Topic: "notices"})
			}
		}
		a := s.actor(r)
		target := "uit"
		if c.On && c.business() {
			target = "aan · Business"
		} else if c.On {
			target = "aan · " + strconv.Itoa(c.Seats) + " plekken"
		}
		s.st.DB.ExecContext(ctx, `INSERT INTO admin_log(at,actor,actor_name,action,target) VALUES(?,?,?,'spotify_link',?)`, time.Now().Unix(), a.Account, a.Name, target)
		s.adminChanged()
	}
	type linked struct {
		Name    string `json:"name"`
		Linked  int64  `json:"linked_at"`
		Expires int64  `json:"expires_at"`
		Ended   int64  `json:"ended_at,omitempty"`
	}
	rows, err := s.st.DB.QueryContext(ctx, `SELECT coalesce((SELECT m.display_name FROM members m WHERE m.account_id=p.account_id AND m.removed_at IS NULL ORDER BY m.id LIMIT 1),''),
 p.linked_at, p.expires_at, coalesce(p.ended_at, 0), p.refresh_ct IS NULL FROM provider_links p WHERE p.provider='spotify' ORDER BY p.refresh_ct IS NULL, p.linked_at`)
	if err != nil {
		serverErr(w, err)
		return
	}
	defer rows.Close()
	list := []linked{}
	for rows.Next() {
		var l linked
		var ended bool
		if rows.Scan(&l.Name, &l.Linked, &l.Expires, &l.Ended, &ended) == nil {
			if !ended {
				l.Ended = 0
			}
			list = append(list, l)
		}
	}
	_, ready := s.spotifyApp(ctx)
	refused, owner := s.spotifyRefusedList(ctx)
	tier := c.Tier
	if tier == "" {
		tier = "personal"
	}
	out := map[string]any{"rev": c.Rev, "on": c.On, "seats": c.Seats, "tier": tier, "ready": ready, "used": s.spotifySeatsUsed(ctx),
		"redirect": s.spotifyRedirect(r), "linked": list, "refused": refused}
	if c.TierAt != 0 {
		out["tier_at"] = c.TierAt
	}
	// provider.key no longer opens what was sealed (providerkey.go): the
	// card says why Spotify, Frameworks or the relay password need setting
	// up again, and how to put the old key back (OPR-6).
	if lost := s.providerKeyLoss(ctx); len(lost) > 0 {
		out["key_lost"] = lost
	}
	if s.faultHolds("spotify_app") {
		out["app_refused"] = true
	}
	if owner != 0 {
		out["owner_lapsed_at"] = owner
	}
	writeJSON(w, 200, out)
}

func (s *server) adminSpotifyUnlinkAll(w http.ResponseWriter, r *http.Request) {
	if err := s.spotifyForget(r.Context(), 0); err != nil {
		serverErr(w, err)
		return
	}
	a := s.actor(r)
	s.st.DB.ExecContext(r.Context(), `INSERT INTO admin_log(at,actor,actor_name,action,target) VALUES(?,?,?,'spotify_link','alle koppelingen verbroken')`, time.Now().Unix(), a.Account, a.Name)
	slog.Info("spotify links removed by an administrator")
	s.adminChanged()
	w.WriteHeader(204)
}

// spotifyErrorText is Spotify's own error message from a Web API answer,
// for the log only: short, printable, never a token (the answer to a
// refused call carries none).
func spotifyErrorText(body []byte) string {
	var e struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &e) != nil {
		return ""
	}
	m := []rune(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, e.Error.Message))
	if len(m) > 160 {
		m = m[:160]
	}
	return string(m)
}
