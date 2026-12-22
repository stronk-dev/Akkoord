package server

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// fakeSpotify stands in for accounts.spotify.com and api.spotify.com: the
// Go tests reach it through the member-link client's transport, and a test
// instance (-fake-spotify) also serves its consent page on the app's own
// origin, so the browser's authorize redirect stays local. It checks PKCE,
// the redirect URI and the app's credentials like Spotify does, records every
// request, and can be told to fail. Nothing here reaches the network.
type fakeSpotify struct {
	mu        sync.Mutex
	codes     map[string]fakeGrant // code → what was asked
	refreshes map[string]string    // refresh token → scopes
	tokens    map[string]bool      // valid access tokens
	lists     map[string][]string  // playlist id → uris
	names     map[string]string
	public    map[string]bool // playlist id → the profile flag (`public`)
	n         int
	reqs      []fakeSpotifyReq

	// failure switches for tests
	notRegistered bool // 403 on the Web API (account not on the app's user list)
	// refuse answers every Web API call 403 with one of Spotify's bodies
	// (fakeRefusals); "" = off. dropScope grants one scope less than asked.
	refuse    string
	dropScope bool
	revoked   bool // refresh_token → invalid_grant
	rotate    bool // every refresh hands out a new refresh token
	expire    int  // the next n Web API calls answer 401
	limited   int  // the next n Web API calls answer 429 with Retry-After: 1
	quota     bool // 429 QUOTA_EXCEEDED
	noPremium bool // player commands answer 403 PREMIUM_REQUIRED
	broken    int  // the next n Web API calls answer 500 (e2e: ?cmd=broken&n=); a 503 would hold the host a minute
	// The profile flag, as Spotify has been seen to handle it: a new
	// playlist comes out `public: true` despite `public: false`
	// (forcePublic), Change Playlist Details answers 200 but leaves it on
	// (stickyPublic), or answers 403 for want of a scope (detailsDenied).
	forcePublic, stickyPublic, detailsDenied bool

	// The member's Spotify player (whole songs, spotify_play.go): the
	// active device and what it plays. No active device until the test
	// wakes one (wake) or a command names one (the SDK's browser device).
	player fakePlayer
}

type fakePlayer struct {
	device, name string // the active device; "" = none
	// The member's other open Spotify apps (Get Available Devices); the
	// active one is listed too. Set by a test or ?devices= on the e2e page.
	devices []fakeSpDevice
	track   string
	playing bool
	pos     int64 // ms at `at`
	at      time.Time
	length  int64 // every track's length in ms; 0 = 215000 (e2e: ?cmd=length&ms=)
}

func (p *fakePlayer) dur() int64 {
	if p.length > 0 {
		return p.length
	}
	return 215000
}

// now is the position; a track that played to its end stops there and
// Spotify reports it paused at 0, as it does at the end of a single track.
func (p *fakePlayer) now() int64 {
	if p.playing {
		if t := p.pos + time.Since(p.at).Milliseconds(); t < p.dur() {
			return t
		}
		p.playing, p.pos = false, 0
	}
	return p.pos
}

// fakeSpDevice: a Spotify app that is open but not necessarily playing.
type fakeSpDevice struct {
	id, name, kind string
	restricted     bool
}

// devices sets the member's open Spotify apps, none of them active.
func (f *fakeSpotify) devices(d []fakeSpDevice) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.player.devices = d
}

// find looks up an open Spotify app by id (the active one included).
func (p *fakePlayer) find(id string) (fakeSpDevice, bool) {
	for _, d := range p.devices {
		if d.id == id {
			return d, true
		}
	}
	if id != "" && id == p.device {
		return fakeSpDevice{id: p.device, name: p.name, kind: "Smartphone"}, true
	}
	return fakeSpDevice{}, false
}

// wake makes a Connect device active, like opening the Spotify app.
func (f *fakeSpotify) wake(id, name string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.player.device, f.player.name = id, name
}

type fakeGrant struct{ challenge, redirect, scope string }

type fakeSpotifyReq struct {
	Method, Host, Path, Query, Body, Auth string
}

func newFakeSpotify() *fakeSpotify {
	return &fakeSpotify{codes: map[string]fakeGrant{}, refreshes: map[string]string{}, tokens: map[string]bool{},
		lists: map[string][]string{}, names: map[string]string{}, public: map[string]bool{}}
}

// WithFakeSpotify is for TEST INSTANCES ONLY: Spotify's consent page,
// token endpoint and Web API are an in-process stand-in.
func WithFakeSpotify() Option {
	return func(s *server) {
		f := newFakeSpotify()
		s.spotify.fake = f
		s.spotify.http = &lookupClient{transport: f}
		s.spotify.authorize = "/fake-spotify/authorize"
	}
}

func (f *fakeSpotify) RoundTrip(r *http.Request) (*http.Response, error) {
	rec := httptest.NewRecorder()
	f.ServeHTTP(rec, r)
	res := rec.Result()
	res.Request = r
	return res, nil
}

func (f *fakeSpotify) next(prefix string) string {
	f.n++
	return prefix + strconv.Itoa(1000000000+f.n) + "AKfake"
}

// authorizePage is Spotify's consent screen, agreed at once.
func (f *fakeSpotify) authorizePage(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	redirect := q.Get("redirect_uri")
	u, err := url.Parse(redirect)
	if err != nil || q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" || q.Get("client_id") == "" || u.Path != "/api/oauth/spotify/callback" {
		http.Error(w, "INVALID_CLIENT", 400)
		return
	}
	f.mu.Lock()
	code := f.next("code")
	f.codes[code] = fakeGrant{challenge: q.Get("code_challenge"), redirect: redirect, scope: q.Get("scope")}
	f.mu.Unlock()
	http.Redirect(w, r, redirect+"?"+url.Values{"code": {code}, "state": {q.Get("state")}}.Encode(), http.StatusSeeOther)
}

func fakeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func (f *fakeSpotify) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	r.ParseForm()
	body := ""
	if r.Header.Get("Content-Type") == "application/json" {
		var b strings.Builder
		buf := make([]byte, 4096)
		for {
			n, err := r.Body.Read(buf)
			b.Write(buf[:n])
			if err != nil {
				break
			}
		}
		body = b.String()
	} else if r.Method == "POST" {
		body = r.PostForm.Encode()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reqs = append(f.reqs, fakeSpotifyReq{Method: r.Method, Host: r.URL.Host, Path: r.URL.Path, Query: r.URL.RawQuery, Body: body, Auth: r.Header.Get("Authorization")})
	if r.URL.Host == "accounts.spotify.com" && r.URL.Path == "/api/token" {
		f.token(w, r)
		return
	}
	if r.URL.Host != "api.spotify.com" {
		fakeJSON(w, 404, map[string]string{"error": "not found"})
		return
	}
	if !f.tokens[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")] {
		fakeJSON(w, 401, map[string]any{"error": map[string]any{"status": 401, "message": "Invalid access token"}})
		return
	}
	if f.expire > 0 {
		f.expire--
		f.tokens = map[string]bool{}
		fakeJSON(w, 401, map[string]any{"error": map[string]any{"status": 401, "message": "The access token expired"}})
		return
	}
	if f.broken > 0 {
		f.broken--
		fakeJSON(w, 500, map[string]any{"error": map[string]any{"status": 500, "message": "Server error"}})
		return
	}
	if f.quota {
		fakeJSON(w, 429, map[string]any{"error": map[string]any{"status": 429, "message": "QUOTA_EXCEEDED"}})
		return
	}
	if f.limited > 0 {
		f.limited--
		w.Header().Set("Retry-After", "1")
		fakeJSON(w, 429, map[string]any{"error": map[string]any{"status": 429, "message": "API rate limit exceeded"}})
		return
	}
	// Spotify's February 2026 change removed these for development-mode
	// apps: they answer as unknown before any user-list check.
	if fakeSpotifyRemoved(r.URL.Path) {
		fakeJSON(w, 404, map[string]any{"error": map[string]any{"status": 404, "message": "Service not found"}})
		return
	}
	if f.notRegistered {
		f.refusal(w, "plain")
		return
	}
	if f.refuse != "" {
		f.refusal(w, f.refuse)
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	switch {
	case r.Method == "GET" && len(parts) == 3 && parts[0] == "v1" && parts[1] == "tracks":
		fakeJSON(w, 200, map[string]any{"id": parts[2], "type": "track", "uri": "spotify:track:" + parts[2]})
	case strings.HasPrefix(r.URL.Path, "/v1/me/player"):
		f.playerAPI(w, r, body)
	case r.Method == "GET" && r.URL.Path == "/v1/me/playlists":
		fakeJSON(w, 200, map[string]any{"items": []any{}, "total": 0})
	case r.Method == "POST" && r.URL.Path == "/v1/me/playlists":
		var p struct {
			Name   string `json:"name"`
			Public *bool  `json:"public"`
		}
		if json.Unmarshal([]byte(body), &p) != nil || p.Name == "" || p.Public == nil || *p.Public {
			fakeJSON(w, 400, map[string]any{"error": map[string]any{"status": 400, "message": "bad playlist"}})
			return
		}
		id := f.next("pl")
		f.lists[id], f.names[id], f.public[id] = []string{}, p.Name, f.forcePublic
		fakeJSON(w, 201, map[string]any{"id": id, "name": p.Name, "public": f.forcePublic})
	case len(parts) == 3 && parts[0] == "v1" && parts[1] == "playlists" && r.Method == "GET":
		if _, ok := f.lists[parts[2]]; !ok {
			fakeJSON(w, 404, map[string]any{"error": map[string]any{"status": 404, "message": "Not found."}})
			return
		}
		// Only the fields asked for, like Spotify's fields filter.
		out := map[string]any{}
		for _, k := range strings.Split(r.URL.Query().Get("fields"), ",") {
			switch k {
			case "id":
				out["id"] = parts[2]
			case "public":
				out["public"] = f.public[parts[2]]
			}
		}
		fakeJSON(w, 200, out)
	case len(parts) == 3 && parts[0] == "v1" && parts[1] == "playlists" && r.Method == "PUT":
		// Change Playlist Details: only the profile flag, and only off
		// (Akkoord holds playlist-modify-private, never the public scope).
		if _, ok := f.lists[parts[2]]; !ok {
			fakeJSON(w, 404, map[string]any{"error": map[string]any{"status": 404, "message": "Not found."}})
			return
		}
		var p map[string]any
		if json.Unmarshal([]byte(body), &p) != nil || len(p) != 1 || p["public"] != false {
			fakeJSON(w, 400, map[string]any{"error": map[string]any{"status": 400, "message": "bad details"}})
			return
		}
		if f.detailsDenied {
			fakeJSON(w, 403, map[string]any{"error": map[string]any{"status": 403, "message": "Insufficient client scope"}})
			return
		}
		if !f.stickyPublic {
			f.public[parts[2]] = false
		}
		w.WriteHeader(200)
	case len(parts) == 4 && parts[0] == "v1" && parts[1] == "playlists" && parts[3] == "items":
		items, ok := f.lists[parts[2]]
		if !ok {
			fakeJSON(w, 404, map[string]any{"error": map[string]any{"status": 404, "message": "Not found."}})
			return
		}
		var p struct{ URIs []string }
		if json.Unmarshal([]byte(body), &p) != nil || len(p.URIs) > 100 {
			fakeJSON(w, 400, map[string]any{"error": map[string]any{"status": 400, "message": "bad items"}})
			return
		}
		for _, u := range p.URIs {
			if !strings.HasPrefix(u, "spotify:track:") {
				fakeJSON(w, 400, map[string]any{"error": map[string]any{"status": 400, "message": "bad uri"}})
				return
			}
		}
		switch r.Method {
		case "PUT":
			f.lists[parts[2]] = append([]string{}, p.URIs...)
			fakeJSON(w, 200, map[string]string{"snapshot_id": "s"})
		case "POST":
			f.lists[parts[2]] = append(items, p.URIs...)
			fakeJSON(w, 201, map[string]string{"snapshot_id": "s"})
		default:
			fakeJSON(w, 405, nil)
		}
	default:
		fakeJSON(w, 404, map[string]any{"error": map[string]any{"status": 404, "message": "Service not found"}})
	}
}

// fakeRefusals are the 403 bodies Spotify has been seen to send: the
// user-list refusal as plain text (its documented form, and an older
// wording) or as JSON, a bare 403, the app owner's lapsed Premium, a
// member without Premium and a missing scope.
var fakeRefusals = map[string]string{
	"plain":   "Check settings on https://developer.spotify.com/dashboard, the user may not be registered.",
	"legacy":  "User not registered in the Developer Dashboard",
	"json":    `{"error":{"status":403,"message":"Check settings on developer.spotify.com/dashboard, the user may not be registered."}}`,
	"bare":    "",
	"empty":   `{"error":{"status":403,"message":"Forbidden"}}`,
	"owner":   `{"error":{"status":403,"message":"Active premium subscription required for the owner of the app."}}`,
	"premium": `{"error":{"status":403,"message":"Player command failed: Premium required","reason":"PREMIUM_REQUIRED"}}`,
	"scope":   `{"error":{"status":403,"message":"Insufficient client scope"}}`,
}

func (f *fakeSpotify) refusal(w http.ResponseWriter, kind string) {
	body := fakeRefusals[kind]
	if strings.HasPrefix(body, "{") {
		w.Header().Set("Content-Type", "application/json")
	} else {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	}
	w.WriteHeader(403)
	w.Write([]byte(body))
}

// fakeSpotifyRemoved lists Web API calls Spotify removed in February 2026
// that Akkoord once used or might reach for: the market list, multi-id
// catalogue reads, other users' profiles and playlists, and the old
// playlist track routes (now /items, and POST /v1/me/playlists).
func fakeSpotifyRemoved(path string) bool {
	switch {
	case path == "/v1/markets", path == "/v1/tracks", path == "/v1/albums", path == "/v1/artists",
		strings.HasPrefix(path, "/v1/users/"), strings.HasPrefix(path, "/v1/browse/"):
		return true
	case strings.HasPrefix(path, "/v1/playlists/") && strings.HasSuffix(path, "/tracks"):
		return true
	}
	return false
}

func (f *fakeSpotify) token(w http.ResponseWriter, r *http.Request) {
	id, secret, ok := r.BasicAuth()
	if !ok || id == "" || secret == "" {
		fakeJSON(w, 400, map[string]string{"error": "invalid_client"})
		return
	}
	issue := func(scope, refresh string) {
		access := f.next("BQ")
		f.tokens[access] = true
		out := map[string]any{"access_token": access, "token_type": "Bearer", "expires_in": 3600, "scope": scope}
		if refresh != "" {
			f.refreshes[refresh] = scope
			out["refresh_token"] = refresh
		}
		fakeJSON(w, 200, out)
	}
	switch r.PostForm.Get("grant_type") {
	case "authorization_code":
		g, ok := f.codes[r.PostForm.Get("code")]
		delete(f.codes, r.PostForm.Get("code"))
		sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
		if !ok || g.redirect != r.PostForm.Get("redirect_uri") || base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge {
			fakeJSON(w, 400, map[string]string{"error": "invalid_grant"})
			return
		}
		scope := g.scope
		if f.dropScope {
			if i := strings.LastIndex(scope, " "); i > 0 {
				scope = scope[:i]
			} else {
				scope = "user-read-private"
			}
		}
		issue(scope, f.next("AQ"))
	case "refresh_token":
		old := r.PostForm.Get("refresh_token")
		scope, ok := f.refreshes[old]
		if !ok || f.revoked {
			fakeJSON(w, 400, map[string]string{"error": "invalid_grant", "error_description": "Refresh token revoked"})
			return
		}
		next := ""
		if f.rotate {
			delete(f.refreshes, old)
			next = f.next("AQ")
		}
		issue(scope, next)
	default:
		fakeJSON(w, 400, map[string]string{"error": "unsupported_grant_type"})
	}
}

// calls returns the recorded requests (tests).
func (f *fakeSpotify) calls() []fakeSpotifyReq {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]fakeSpotifyReq{}, f.reqs...)
}

// playerAPI: Get Playback State, Start/Resume, Pause and Seek, as Spotify
// answers them (204 without an active device, 404 NO_ACTIVE_DEVICE, 403
// PREMIUM_REQUIRED). Called with f.mu held.
func (f *fakeSpotify) playerAPI(w http.ResponseWriter, r *http.Request, body string) {
	p := &f.player
	fail := func(code int, msg, reason string) {
		fakeJSON(w, code, map[string]any{"error": map[string]any{"status": code, "message": msg, "reason": reason}})
	}
	if r.Method == "GET" && r.URL.Path == "/v1/me/player" {
		if p.device == "" {
			w.WriteHeader(204)
			return
		}
		pos := p.now() // first: a track at its end stops
		out := map[string]any{"is_playing": p.playing, "progress_ms": pos, "device": map[string]any{"id": p.device, "name": p.name, "type": "Smartphone", "volume_percent": 80}}
		if p.track != "" {
			out["item"] = map[string]any{"id": p.track, "duration_ms": p.dur(), "name": "Stand-in", "artists": []any{map[string]any{"name": "De Testers"}, map[string]any{"name": "Gast"}},
				"album": map[string]any{"name": "Proefopnamen", "images": []any{map[string]any{"url": "https://i.scdn.co/image/fakecover", "width": 640, "height": 640}}}}
		}
		fakeJSON(w, 200, out)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/v1/me/player/devices" {
		list := []map[string]any{}
		seen := false
		for _, d := range p.devices {
			seen = seen || d.id == p.device
			list = append(list, map[string]any{"id": d.id, "name": d.name, "type": d.kind, "is_active": d.id == p.device, "is_restricted": d.restricted, "is_private_session": false, "volume_percent": 60, "supports_volume": true})
		}
		if p.device != "" && !seen {
			list = append(list, map[string]any{"id": p.device, "name": p.name, "type": "Smartphone", "is_active": true, "is_restricted": false})
		}
		fakeJSON(w, 200, map[string]any{"devices": list})
		return
	}
	if r.Method != "PUT" {
		fail(405, "Method not allowed", "")
		return
	}
	if f.noPremium {
		fail(403, "Player command failed: Premium required", "PREMIUM_REQUIRED")
		return
	}
	if r.URL.Path == "/v1/me/player" { // Transfer Playback
		var b struct {
			IDs  []string `json:"device_ids"`
			Play *bool    `json:"play"`
		}
		if json.Unmarshal([]byte(body), &b) != nil || len(b.IDs) != 1 {
			fail(400, "bad transfer", "")
			return
		}
		d, ok := p.find(b.IDs[0])
		if !ok {
			fail(404, "Device not found", "")
			return
		}
		pos := p.now()
		p.device, p.name, p.pos, p.at = d.id, d.name, pos, time.Now()
		if b.Play != nil && *b.Play {
			p.playing = true
		}
		w.WriteHeader(204)
		return
	}
	if id := r.URL.Query().Get("device_id"); id != "" && id != p.device {
		if d, ok := p.find(id); ok {
			p.device, p.name = d.id, d.name
		} else if strings.HasPrefix(id, "gone") {
			fail(404, "Device not found", "")
			return
		} else {
			p.device, p.name = id, "Akkoord" // the browser's own device (the SDK names it)
		}
	}
	if p.device == "" {
		fail(404, "Player command failed: No active device found", "NO_ACTIVE_DEVICE")
		return
	}
	switch r.URL.Path {
	case "/v1/me/player/play":
		var b struct {
			URIs []string `json:"uris"`
			Pos  int64    `json:"position_ms"`
		}
		if body != "" {
			if json.Unmarshal([]byte(body), &b) != nil || len(b.URIs) != 1 || !strings.HasPrefix(b.URIs[0], "spotify:track:") {
				fail(400, "bad play", "")
				return
			}
			p.track, p.pos = strings.TrimPrefix(b.URIs[0], "spotify:track:"), b.Pos
		} else {
			p.pos = p.now()
		}
		p.playing, p.at = true, time.Now()
	case "/v1/me/player/pause":
		p.pos, p.playing = p.now(), false
	case "/v1/me/player/seek":
		ms, err := strconv.ParseInt(r.URL.Query().Get("position_ms"), 10, 64)
		if err != nil {
			fail(400, "bad position", "")
			return
		}
		p.pos, p.at = ms, time.Now()
	default:
		fail(404, "Service not found", "")
		return
	}
	w.WriteHeader(204)
}

// playerPage serves the e2e stand-in of the Web Playback SDK (on this
// origin, -fake-spotify only): GET reads the player, POST changes it the way
// the SDK's own pause, resume and seek would, and POST ?wake=name makes a
// Connect device active like opening the Spotify app does.
func (f *fakeSpotify) playerPage(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p := &f.player
	if r.Method == "POST" {
		q := r.URL.Query()
		switch {
		case q.Get("wake") != "":
			p.device, p.name = "phone1", q.Get("wake")
		case q.Has("devices"): // e2e: "id:name:Type,..." open but not playing
			p.devices = nil
			for _, one := range strings.Split(q.Get("devices"), ",") {
				if f := strings.SplitN(one, ":", 3); len(f) == 3 {
					p.devices = append(p.devices, fakeSpDevice{id: f[0], name: f[1], kind: f[2]})
				}
			}
		case q.Get("cmd") == "pause":
			p.pos, p.playing = p.now(), false
		case q.Get("cmd") == "resume":
			p.pos, p.playing, p.at = p.now(), true, time.Now()
		case q.Get("cmd") == "seek":
			ms, _ := strconv.ParseInt(q.Get("position_ms"), 10, 64)
			p.pos, p.at = ms, time.Now()
		case q.Get("cmd") == "reset":
			*p = fakePlayer{}
			f.noPremium, f.refuse, f.dropScope, f.broken = false, "", false, 0
		case q.Get("cmd") == "refuse": // e2e: every Web API call answers 403 with this body ("" = off)
			if _, ok := fakeRefusals[q.Get("as")]; ok || q.Get("as") == "" {
				f.refuse = q.Get("as")
			}
			f.dropScope = q.Get("scope") == "drop"
		case q.Get("cmd") == "length": // e2e: tracks this long (ms) end by themselves
			p.pos = p.now()
			p.length, _ = strconv.ParseInt(q.Get("ms"), 10, 64)
		case q.Get("cmd") == "broken":
			f.broken, _ = strconv.Atoi(q.Get("n"))
		case q.Get("cmd") == "premium":
			f.noPremium = q.Get("on") == "0"
		case q.Get("cmd") == "profile": // e2e: new playlists come out listed; sticky: and stay so; all: list the existing ones
			f.forcePublic, f.stickyPublic = q.Get("on") != "0", q.Get("sticky") == "1"
			if q.Get("all") == "1" {
				for id := range f.lists {
					f.public[id] = true
				}
			}
		}
	}
	pos := p.now()
	fakeJSON(w, 200, map[string]any{"device": p.device, "name": p.name, "track": p.track, "playing": p.playing, "position_ms": pos, "duration_ms": p.dur()})
}
