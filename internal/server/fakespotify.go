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
	n         int
	reqs      []fakeSpotifyReq

	// failure switches for tests
	notRegistered bool // 403 on the Web API (account not on the app's user list)
	revoked       bool // refresh_token → invalid_grant
	rotate        bool // every refresh hands out a new refresh token
	expire        int  // the next n Web API calls answer 401
	limited       int  // the next n Web API calls answer 429 with Retry-After: 1
	quota         bool // 429 QUOTA_EXCEEDED
}

type fakeGrant struct{ challenge, redirect, scope string }

type fakeSpotifyReq struct {
	Method, Host, Path, Query, Body, Auth string
}

func newFakeSpotify() *fakeSpotify {
	return &fakeSpotify{codes: map[string]fakeGrant{}, refreshes: map[string]string{}, tokens: map[string]bool{},
		lists: map[string][]string{}, names: map[string]string{}}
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
	if f.notRegistered {
		fakeJSON(w, 403, map[string]any{"error": map[string]any{"status": 403, "message": "Check settings on developer.spotify.com/dashboard, the user may not be registered."}})
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	switch {
	case r.Method == "GET" && r.URL.Path == "/v1/markets":
		fakeJSON(w, 200, map[string]any{"markets": []string{"NL"}})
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
		f.lists[id], f.names[id] = []string{}, p.Name
		fakeJSON(w, 201, map[string]any{"id": id, "name": p.Name, "public": false})
	case len(parts) == 3 && parts[0] == "v1" && parts[1] == "playlists" && r.Method == "GET":
		if _, ok := f.lists[parts[2]]; !ok {
			fakeJSON(w, 404, map[string]any{"error": map[string]any{"status": 404, "message": "Not found."}})
			return
		}
		fakeJSON(w, 200, map[string]any{"id": parts[2]})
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
		issue(g.scope, f.next("AQ"))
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
