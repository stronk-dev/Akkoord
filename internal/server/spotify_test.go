package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// spotifyEnv: a server whose member-link client talks to the fake Spotify,
// with Anna as admin and the app's credentials set.
type spotifyEnv struct {
	f    *fakeSpotify
	ts   string
	anna *client
	ws   int64
}

func withFake(f *fakeSpotify, lc *lookupClient) Option {
	return func(s *server) {
		s.spotify.fake, s.spotify.http, s.spotify.authorize = f, lc, "/fake-spotify/authorize"
	}
}

// consent runs the browser's part: the authorize page, then the callback.
// It returns where the member ends up (or the callback's status).
func consent(t *testing.T, c *client, authorize string) (int, string) {
	t.Helper()
	nc := &http.Client{Jar: c.c.Jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	next := c.url + authorize
	for i := 0; i < 3; i++ {
		res, err := nc.Get(next)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		loc := res.Header.Get("Location")
		if res.StatusCode != http.StatusSeeOther || loc == "" {
			return res.StatusCode, next
		}
		if strings.HasPrefix(loc, "/ik/") || strings.HasPrefix(loc, "/liedjes/") {
			if res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Referrer-Policy") != "no-referrer" {
				t.Fatal("callback headers", res.Header)
			}
			return res.StatusCode, loc
		}
		next = loc
		if strings.HasPrefix(loc, "/") {
			next = c.url + loc
		}
	}
	t.Fatal("redirect loop")
	return 0, ""
}

func linkURL(t *testing.T, c *client) string {
	t.Helper()
	var out struct{ URL string }
	want(t, c.do("POST", "/api/spotify/link", nil, &out), 200)
	return out.URL
}

func TestSpotifyLinkAndPlaylist(t *testing.T) {
	var logs bytes.Buffer
	prevLog := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prevLog) })

	f := newFakeSpotify()
	lc := &lookupClient{transport: f}
	ts, st := setupWith(t, withFake(f, lc))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	want(t, a.do("PUT", "/api/admin/song-lookup", map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234"}, nil), 200)

	// The client secret is sealed in the database.
	if raw := st.Setting(ctx, "song_lookup"); strings.Contains(raw, "testsecret01234") || !strings.Contains(raw, "SpotifySealed") {
		t.Fatal("client secret stored in plain text:", raw)
	}

	// Off by default: nothing Spotify-shaped for members.
	var status map[string]any
	want(t, a.do("GET", "/api/spotify", nil, &status), 200)
	if status["enabled"] != false {
		t.Fatal(status)
	}
	want(t, a.do("POST", "/api/spotify/link", nil, nil), 404)
	var me map[string]any
	a.do("GET", "/api/me", nil, &me)
	if _, ok := me["spotify"]; ok {
		t.Fatal("me shows spotify while off")
	}
	want(t, b.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true}, nil), 404)
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true, "seats": 2}, nil), 200)
	a.do("GET", "/api/me", nil, &me)
	if me["spotify"] != "none" {
		t.Fatal(me)
	}

	// A stale session confirms first (the account has a password).
	st.DB.Exec(`UPDATE accounts SET password_hash = x'00'`)
	staleAll(t, st)
	var re map[string]any
	want(t, a.do("POST", "/api/spotify/link", nil, &re), 403)
	if re["reauth"] != true {
		t.Fatal(re)
	}
	st.DB.Exec(`UPDATE accounts SET password_hash = NULL`)
	st.DB.Exec(`UPDATE sessions SET auth_at = unixepoch()`)

	// Link: PKCE S256, only the playlist scope, the exact redirect URI.
	auth := linkURL(t, a)
	u, _ := url.Parse(auth)
	q := u.Query()
	if u.Path != "/fake-spotify/authorize" || q.Get("code_challenge_method") != "S256" || len(q.Get("code_challenge")) != 43 ||
		q.Get("scope") != "playlist-modify-private" || q.Get("redirect_uri") != ts.URL+"/api/oauth/spotify/callback" || q.Get("client_id") != "testclient01234" {
		t.Fatal(auth)
	}
	// Another member's session cannot use Anna's state.
	if code, _ := consent(t, b, auth); code != 400 {
		t.Fatal("foreign session accepted", code)
	}
	auth = linkURL(t, a)
	if _, to := consent(t, a, auth); to != "/ik/instellingen?spotify=gekoppeld#diensten" {
		t.Fatal(to)
	}
	// The state is single use, and an unknown one is refused.
	if code, _ := consent(t, a, auth); code != 400 {
		t.Fatal("state reused", code)
	}
	if code, _ := consent(t, a, "/api/oauth/spotify/callback?code=x&state=nope"); code != 400 {
		t.Fatal("bad state", code)
	}
	tokenCalls := 0
	for _, r := range f.calls() {
		if r.Path == "/api/token" {
			tokenCalls++
			if !strings.Contains(r.Body, "code_verifier=") || !strings.Contains(r.Body, "grant_type=authorization_code") || !strings.HasPrefix(r.Auth, "Basic ") {
				t.Fatal("token call", r.Body)
			}
		}
	}
	if tokenCalls != 1 {
		t.Fatal("token calls", tokenCalls)
	}
	// The user-list check reads one catalogue track: a call Spotify kept for
	// development-mode apps after February 2026, no scope, nothing personal.
	probes := 0
	for _, r := range f.calls() {
		if r.Host != "api.spotify.com" {
			continue
		}
		if r.Path == "/v1/markets" || r.Path == "/v1/me" || strings.HasPrefix(r.Path, "/v1/users/") {
			t.Fatal("removed or profile endpoint called", r.Path)
		}
		if r.Path == "/v1/tracks/"+spotifyProbeTrack && r.Method == "GET" {
			probes++
		}
	}
	if probes != 1 {
		t.Fatal("link check calls", probes)
	}
	var refresh string
	for k := range f.refreshes {
		refresh = k
	}
	var ct []byte
	var scopes string
	if err := st.DB.QueryRow(`SELECT refresh_ct, scopes FROM provider_links WHERE provider='spotify'`).Scan(&ct, &scopes); err != nil || refresh == "" {
		t.Fatal(err)
	}
	if bytes.Contains(ct, []byte(refresh)) || scopes != "playlist-modify-private" {
		t.Fatal("refresh token stored in plain text or wrong scopes")
	}
	want(t, a.do("GET", "/api/spotify", nil, &status), 200)
	if status["state"] != "linked" || status["seats"].(map[string]any)["used"].(float64) != 1 {
		t.Fatal(status)
	}
	if s, _ := json.Marshal(status); bytes.Contains(s, []byte(refresh)) {
		t.Fatal("token in status")
	}

	// Not on the app's user list: no row, the member is told why.
	f.notRegistered = true
	if _, to := consent(t, b, linkURL(t, b)); to != "/ik/instellingen?spotify=plek#diensten" {
		t.Fatal(to)
	}
	f.notRegistered = false
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM provider_links`).Scan(&n)
	if n != 1 {
		t.Fatal("rows", n)
	}
	// Seats full: no redirect at all.
	var adm map[string]any
	a.do("GET", "/api/admin/spotify", nil, &adm)
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": adm["rev"], "seats": 1}, nil), 200)
	want(t, b.do("POST", "/api/spotify/link", nil, &re), 409)
	if re["seats_full"] != true {
		t.Fatal(re)
	}
	a.do("GET", "/api/admin/spotify", nil, &adm)
	if l := adm["linked"].([]any); len(l) != 1 || l[0].(map[string]any)["name"] != "Anna" {
		t.Fatal(adm)
	}
	if s, _ := json.Marshal(adm); bytes.Contains(s, []byte(refresh)) || bytes.Contains(s, []byte("AQ")) {
		t.Fatal("token in admin view")
	}

	// Songs: two with a track, one without, one with only an album link.
	song := func(body string) int64 {
		var s struct{ ID int64 }
		want(t, a.do("POST", "/api/songs", map[string]string{"body": body}, &s), 201)
		return s.ID
	}
	zon := song("Title: Zon\nLink: https://open.spotify.com/intl-nl/track/1111111111AAAAAAAAAAAA?si=x\n\n[Couplet]\nC\nGeheime regel een")
	maan := song("Title: Maan\nhttps://youtu.be/abcdefghijk\nhttps://open.spotify.com/track/2222222222BBBBBBBBBBBB\n\n[Couplet]\nAm\nGeheime regel twee")
	wind := song("Title: Wind\n\n[Couplet]\nG\nla")
	album := song("Title: Album\nLink: https://open.spotify.com/album/3333333333CCCCCCCCCCCC\n\n[Couplet]\nF\nla")
	var set struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Optreden De Kroon", "date": "2026-12-21",
		"items": []SetItem{{Song: maan}, {Break: true}, {Song: wind}, {Song: zon}, {Song: album}}}, &set), 201)
	var prev struct {
		Name  string
		Songs []playlistSong
	}
	want(t, a.do("GET", "/api/spotify/playlist?kind=setlist&id="+strconv.FormatInt(set.ID, 10), nil, &prev), 200)
	if prev.Name != "Akkoord · Optreden De Kroon · 21 dec" || len(prev.Songs) != 4 || prev.Songs[0].Track != "2222222222BBBBBBBBBBBB" ||
		prev.Songs[1].Track != "" || prev.Songs[2].Track != "1111111111AAAAAAAAAAAA" || prev.Songs[3].Track != "" {
		t.Fatalf("%+v", prev)
	}

	save := func(c *client, body map[string]any, code int) map[string]any {
		t.Helper()
		var out map[string]any
		want(t, c.do("POST", "/api/spotify/playlist", body, &out), code)
		return out
	}
	mark := len(f.calls())
	out := save(a, map[string]any{"kind": "setlist", "id": set.ID, "name": "Akkoord · De Kroon"}, 200)
	pid := out["id"].(string)
	if out["created"] != true || out["count"].(float64) != 2 || out["url"] != "https://open.spotify.com/playlist/"+pid {
		t.Fatal(out)
	}
	sent := f.calls()[mark:]
	var create, put fakeSpotifyReq
	for _, r := range sent {
		if strings.Contains(r.Body, "Geheime") || strings.Contains(r.Body, "Band") || strings.Contains(r.Body, "Anna") {
			t.Fatal("band data sent to Spotify:", r.Body)
		}
		if r.Method == "POST" && r.Path == "/v1/me/playlists" {
			create = r
		}
		if r.Method == "PUT" {
			put = r
		}
	}
	if create.Body == "" || !strings.Contains(create.Body, `"public":false`) || !strings.Contains(create.Body, `"name":"Akkoord · De Kroon"`) {
		t.Fatal("create", create.Body)
	}
	if !strings.Contains(put.Body, `{"uris":["spotify:track:2222222222BBBBBBBBBBBB","spotify:track:1111111111AAAAAAAAAAAA"]}`) {
		t.Fatal("items", put.Body)
	}

	// Again: the same playlist, its items replaced.
	mark = len(f.calls())
	out = save(a, map[string]any{"kind": "setlist", "id": set.ID}, 200)
	if out["id"] != pid || out["created"] != false {
		t.Fatal(out)
	}
	for _, r := range f.calls()[mark:] {
		if r.Method == "POST" && r.Path == "/v1/me/playlists" {
			t.Fatal("made a second playlist")
		}
	}
	want(t, a.do("GET", "/api/spotify/playlist?kind=setlist&id="+strconv.FormatInt(set.ID, 10), nil, &status), 200)
	if pl := status["playlist"].(map[string]any); pl["id"] != pid || len(pl["tracks"].([]any)) != 2 {
		t.Fatal(status)
	}

	// Removed in Spotify: ask, then make a new one.
	f.mu.Lock()
	delete(f.lists, pid)
	f.mu.Unlock()
	if out = save(a, map[string]any{"kind": "setlist", "id": set.ID}, 409); out["gone"] != true {
		t.Fatal(out)
	}
	out = save(a, map[string]any{"kind": "setlist", "id": set.ID, "new": true}, 200)
	if out["id"] == pid || out["created"] != true {
		t.Fatal(out)
	}
	pid = out["id"].(string)

	// More than a hundred tracks: replace the first hundred, add the rest.
	long := []SetItem{}
	for i := 0; i < 150; i++ {
		long = append(long, SetItem{Song: zon})
	}
	var big struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Lang", "items": long}, &big), 201)
	out = save(a, map[string]any{"kind": "setlist", "id": big.ID}, 200)
	if got := len(f.lists[out["id"].(string)]); got != 150 {
		t.Fatal("tracks", got)
	}

	// An expired access token: one refresh, then success; a rotated
	// refresh token is kept.
	f.rotate, f.expire = true, 1
	before := countPath(f, "/api/token")
	save(a, map[string]any{"kind": "setlist", "id": set.ID}, 200)
	if countPath(f, "/api/token") != before+1 {
		t.Fatal("refreshes", countPath(f, "/api/token")-before)
	}
	var ct2 []byte
	st.DB.QueryRow(`SELECT refresh_ct FROM provider_links`).Scan(&ct2)
	if bytes.Equal(ct, ct2) {
		t.Fatal("rotated refresh token not stored")
	}
	f.rotate, f.expire = false, 1
	save(a, map[string]any{"kind": "setlist", "id": set.ID}, 200)

	// 429 with Retry-After: tried again; QUOTA_EXCEEDED: not.
	f.limited = 1
	save(a, map[string]any{"kind": "setlist", "id": set.ID}, 200)
	f.quota = true
	mark = len(f.calls())
	if out = save(a, map[string]any{"kind": "setlist", "id": set.ID}, 429); out["quota"] != true {
		t.Fatal(out)
	}
	if n := len(f.calls()) - mark; n != 1 {
		t.Fatal("retried after QUOTA_EXCEEDED", n)
	}
	f.quota = false
	lc.mu.Lock()
	lc.next = nil // QUOTA's 429 held the host for a minute
	lc.mu.Unlock()

	// No access to the list: 404 and no Spotify call.
	other, _ := st.CreateWorkspace(ctx, "Ander")
	c := joined(t, ts, st, other, "Cas")
	mark = len(f.calls())
	save(c, map[string]any{"kind": "setlist", "id": set.ID}, 404)
	want(t, c.do("GET", "/api/spotify/playlist?kind=setlist&id="+strconv.FormatInt(set.ID, 10), nil, nil), 404)
	if len(f.calls()) != mark {
		t.Fatal("spotify called for a list without access")
	}

	// The werklijst: open items in order.
	want(t, a.do("POST", "/api/practice/work", map[string]any{"song": zon}, nil), 201)
	want(t, a.do("POST", "/api/practice/work", map[string]any{"song": wind}, nil), 201)
	want(t, a.do("GET", "/api/spotify/playlist?kind=werklijst", nil, &prev), 200)
	if prev.Name != "Akkoord · Werklijst" || len(prev.Songs) != 2 || prev.Songs[0].Track == "" {
		t.Fatalf("%+v", prev)
	}

	// Revoked at Spotify: invalid_grant ends the link and asks to relink.
	f.revoked, f.expire = true, 1
	if out = save(a, map[string]any{"kind": "setlist", "id": set.ID}, 409); out["relink"] != true {
		t.Fatal(out)
	}
	f.revoked = false
	a.do("GET", "/api/me", nil, &me)
	want(t, a.do("GET", "/api/spotify", nil, &status), 200)
	if me["spotify"] != "expired" || status["state"] != "expired" {
		t.Fatal(me, status)
	}
	var gone sql.NullString
	st.DB.QueryRow(`SELECT refresh_ct FROM provider_links`).Scan(&gone)
	if gone.Valid {
		t.Fatal("tokens kept after invalid_grant")
	}

	// Link again, then the export: dates and playlists, never a token.
	consent(t, a, linkURL(t, a))
	save(a, map[string]any{"kind": "setlist", "id": set.ID}, 200)
	_, zipped, _ := a.raw("GET", "/api/account/export", nil, nil)
	files := unzip(t, zipped)
	acc := string(files["account.json"])
	if !strings.Contains(acc, "playlist-modify-private") || !strings.Contains(acc, "spotify_playlists") {
		t.Fatal("export misses the link", acc)
	}
	for k := range f.refreshes {
		if strings.Contains(acc, k) {
			t.Fatal("export leaks a token")
		}
	}

	// Unlink: rows go at once, the seat frees.
	want(t, a.do("DELETE", "/api/spotify/link", nil, nil), 204)
	st.DB.QueryRow(`SELECT (SELECT count(*) FROM provider_links)+(SELECT count(*) FROM provider_playlists)`).Scan(&n)
	if n != 0 {
		t.Fatal("rows after unlink", n)
	}
	save(a, map[string]any{"kind": "setlist", "id": set.ID}, 409)

	// Switching the feature off deletes every link.
	consent(t, a, linkURL(t, a))
	a.do("GET", "/api/admin/spotify", nil, &adm)
	if adm["used"].(float64) != 1 {
		t.Fatal(adm)
	}
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": adm["rev"], "on": false}, nil), 200)
	st.DB.QueryRow(`SELECT count(*) FROM provider_links`).Scan(&n)
	if n != 0 {
		t.Fatal("links after off", n)
	}
	want(t, a.do("POST", "/api/spotify/playlist", map[string]any{"kind": "setlist", "id": set.ID}, nil), 404)

	// No token, code, state or verifier in any log line.
	text := logs.String()
	for _, r := range f.calls() {
		for _, secret := range []string{strings.TrimPrefix(r.Auth, "Bearer "), formValue(r.Body, "code"), formValue(r.Body, "code_verifier"), formValue(r.Body, "refresh_token")} {
			if len(secret) > 6 && strings.Contains(text, secret) {
				t.Fatal("log leaks a secret:", secret)
			}
		}
	}
	if strings.Contains(text, "BQ1") || strings.Contains(text, "AQ1") || strings.Contains(text, "code1") || strings.Contains(text, "testsecret") {
		t.Fatal("log leaks a token")
	}
	if !strings.Contains(text, "spotify linked") || !strings.Contains(text, "spotify unlinked") {
		t.Fatal("link events not logged")
	}
}

func countPath(f *fakeSpotify, path string) int {
	n := 0
	for _, r := range f.calls() {
		if r.Path == path {
			n++
		}
	}
	return n
}

func formValue(body, key string) string {
	v, _ := url.ParseQuery(body)
	return v.Get(key)
}

// A client secret saved before the key file existed is sealed at start;
// a lost key file leaves Spotify unconfigured and links expired, no crash.
func TestSpotifySecretMovesUnderKey(t *testing.T) {
	ts, st := setupWith(t)
	ctx := context.Background()
	st.DB.Exec(`INSERT INTO server_settings(key,value) VALUES('song_lookup','{"Rev":3,"SpotifyID":"legacyclient01","SpotifySecret":"legacysecret01","YouTubeKey":"","Deezer":true}')`)
	h := New(st.DB).(Handler) // a restart
	defer h.Close()
	raw := st.Setting(ctx, "song_lookup")
	if strings.Contains(raw, "legacysecret01") || !strings.Contains(raw, "SpotifySealed") || !strings.Contains(raw, `"Rev":3`) {
		t.Fatal(raw)
	}
	s := h.jobs.s
	k, _, err := s.lookupKeys(ctx)
	if err != nil || k.SpotifySecret != "legacysecret01" || k.SpotifyID != "legacyclient01" {
		t.Fatal(k, err)
	}
	// Another process (another key) cannot open it: Spotify is not set up.
	other := New(st.DB).(Handler)
	defer other.Close()
	if k, _, err := other.jobs.s.lookupKeys(ctx); err != nil || k.SpotifyID != "" || k.SpotifySecret != "" {
		t.Fatal(k, err)
	}
	_ = ts
}

func TestSpotifyTrackOf(t *testing.T) {
	for body, want := range map[string]string{
		"Title: A\nLink: https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC\n\n[V]\nC":    "4uLU6hMCjMI75M1A2tKUQC",
		"Title: A\nhttps://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC?si=1\n[V]":  "4uLU6hMCjMI75M1A2tKUQC",
		"Title: A\nSpotify: https://open.spotify.com/album/4uLU6hMCjMI75M1A2tKUQC\n[V]":      "",
		"Title: A\n\n[V]\nhttps://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC":             "",
		"Title: A\nLink: https://evil.example/open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC": "",
		"Title: A\nLink: https://user@open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC":         "",
	} {
		if got := spotifyTrackOf(body); got != want {
			t.Errorf("%q: %q", body, got)
		}
	}
}

// Naar Spotify takes the evening's Achter de hand too (M44, A2 BC-9): after
// the set's songs, the band's reserve with the set's own adds and minus its
// leave-outs and the songs on the set, marked as reserve.
func TestSpotifyListTakesTheReserve(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	a := joined(t, ts, st, ws, "Bram")
	song := func(title string) int64 {
		var s struct{ ID int64 }
		want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: " + title + "\nhttps://open.spotify.com/track/2222222222BBBBBBBBBBBB\n\n[Couplet]\nC\nla"}, &s), 201)
		return s.ID
	}
	zon, maan, wind, ster := song("Zon"), song("Maan"), song("Wind"), song("Ster")
	for _, id := range []int64{maan, wind, zon} {
		want(t, a.do("PUT", "/api/setlists/reserve/"+itoa(id), nil, nil), 204)
	}
	var set struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Kroon", "items": []SetItem{{Song: zon}}, "reserve": map[string]any{"add": []int64{ster}, "skip": []int64{wind}}}, &set), 201)
	var me store.Member
	want(t, a.do("GET", "/api/me", nil, &me), 200)
	h := New(st.DB).(Handler)
	defer h.Close()
	l, err := h.jobs.s.spotifyList(ctx, me, "setlist", set.ID)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, s := range l.songs {
		got = append(got, fmt.Sprint(s.Title, s.Reserve))
	}
	if strings.Join(got, ",") != "Zonfalse,Maantrue,Stertrue" {
		t.Fatalf("set then the evening's reserve by title: %v", got)
	}
}
