package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"testing"
)

// Whole songs through the member's own Spotify: the play scopes are asked
// only for that feature, the access token goes only to the member's own
// session (no-store, never logged or exported, gone on unlink), and the
// player commands carry only a band song's track id, positions and a device.
func TestSpotifyPlay(t *testing.T) {
	var logs bytes.Buffer
	prevLog := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prevLog) })

	f := newFakeSpotify()
	ts, st := setupWith(t, withFake(f, &lookupClient{transport: f}))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	makeAdmin(t, st, a)
	want(t, a.do("PUT", "/api/admin/song-lookup", map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234"}, nil), 200)
	want(t, a.do("GET", "/api/spotify/play/token", nil, nil), 404) // feature off
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true}, nil), 200)

	// Linked for playlists only: whole songs need consent first.
	if _, to := consent(t, a, linkURL(t, a)); to != "/ik/instellingen?spotify=gekoppeld#diensten" {
		t.Fatal(to)
	}
	var e map[string]any
	want(t, a.do("GET", "/api/spotify/play/token", nil, &e), 409)
	if e["consent"] != true {
		t.Fatal(e)
	}

	// The play consent: the five play scopes plus what was granted, back to the song.
	want(t, a.do("POST", "/api/spotify/link", map[string]string{"feature": "play", "back": "//elders.example/x"}, nil), 400)
	want(t, a.do("POST", "/api/spotify/link", map[string]string{"feature": "everything"}, nil), 400)
	var start struct{ URL string }
	want(t, a.do("POST", "/api/spotify/link", map[string]string{"feature": "play", "back": "/liedjes/7"}, &start), 200)
	u, _ := url.Parse(start.URL)
	if got := u.Query().Get("scope"); got != "streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state playlist-modify-private" {
		t.Fatal("scopes", got)
	}
	if _, to := consent(t, a, start.URL); to != "/liedjes/7?spotify=spelen" {
		t.Fatal(to)
	}
	var status map[string]any
	a.do("GET", "/api/spotify", nil, &status)
	if fs, _ := json.Marshal(status["features"]); string(fs) != `["playlists","play"]` {
		t.Fatal(status)
	}

	// The token: own session only, no-store, the fake's live token.
	code, body, hdr := a.raw("GET", "/api/spotify/play/token", nil, nil)
	var tok struct {
		Access  string `json:"access_token"`
		Expires int    `json:"expires_in"`
	}
	json.Unmarshal(body, &tok)
	if code != 200 || hdr.Get("Cache-Control") != "no-store" || !f.tokens[tok.Access] || tok.Expires < 60 {
		t.Fatal(code, string(body), hdr)
	}
	want(t, b.do("GET", "/api/spotify/play/token", nil, &e), 409)
	if e["relink"] != true {
		t.Fatal("another member got a token", e)
	}
	if _, body, _ := b.raw("GET", "/api/spotify/play/token", nil, nil); bytes.Contains(body, []byte(tok.Access)) {
		t.Fatal("token leaked to another session")
	}

	// Player commands: only a track in one of this band's songs.
	var song struct{ ID int64 }
	want(t, a.do("POST", "/api/songs", map[string]string{"body": "Title: Zon\nLink: https://open.spotify.com/track/1111111111AAAAAAAAAAAA\n\n[Couplet]\nC\nGeheime regel"}, &song), 201)
	want(t, a.do("PUT", "/api/spotify/player/play", map[string]any{"track": "9999999999ZZZZZZZZZZZZ", "position_ms": 0}, nil), 404)
	want(t, a.do("PUT", "/api/spotify/player/play", map[string]any{"track": "1111111111AAAAAAAAAAAA", "device_id": "bad id!"}, nil), 400)
	// No active device: the member is told, nothing plays.
	want(t, a.do("PUT", "/api/spotify/player/play", map[string]any{"track": "1111111111AAAAAAAAAAAA", "position_ms": 12000}, &e), 409)
	if e["device"] != true {
		t.Fatal(e)
	}
	var ps map[string]any
	want(t, a.do("GET", "/api/spotify/player", nil, &ps), 200)
	if ps["active"] != false {
		t.Fatal(ps)
	}
	f.wake("phone1", "Testtelefoon")
	mark := len(f.calls())
	want(t, a.do("PUT", "/api/spotify/player/play", map[string]any{"track": "1111111111AAAAAAAAAAAA", "position_ms": 12000}, nil), 204)
	want(t, a.do("GET", "/api/spotify/player", nil, &ps), 200)
	if ps["active"] != true || ps["playing"] != true || ps["device"] != "Testtelefoon" || ps["track"] != "1111111111AAAAAAAAAAAA" || ps["position_ms"].(float64) < 12000 || ps["duration_ms"].(float64) != 215000 {
		t.Fatal(ps)
	}
	// Spotify's attribution: the track as Spotify names it, for the dock
	// only; no cover art (its image host is not one Akkoord may ask).
	if ps["name"] != "Stand-in" || fmt.Sprint(ps["artists"]) != "[De Testers Gast]" {
		t.Fatalf("player state names the track for the attribution: %v", ps)
	}
	if b, _ := json.Marshal(ps); strings.Contains(string(b), "scdn") || strings.Contains(string(b), "Proefopnamen") || strings.Contains(string(b), "image") {
		t.Fatalf("no cover art or album passed on: %s", b)
	}
	want(t, a.do("PUT", "/api/spotify/player/seek", map[string]any{"position_ms": 30000}, nil), 204)
	want(t, a.do("PUT", "/api/spotify/player/pause", map[string]any{}, nil), 204)
	want(t, a.do("PUT", "/api/spotify/player/resume", map[string]any{"device_id": "sdkdevice01"}, nil), 204)
	want(t, a.do("PUT", "/api/spotify/player/stop", map[string]any{}, nil), 404)
	for _, r := range f.calls()[mark:] {
		if r.Path == "/v1/me/player/play" && r.Body != "" && r.Body != `{"position_ms":12000,"uris":["spotify:track:1111111111AAAAAAAAAAAA"]}` {
			t.Fatal("play sent more than the track and position:", r.Body)
		}
		if strings.Contains(r.Body, "Geheime") || strings.Contains(r.Body, "Zon") || strings.Contains(r.Query, "Band") {
			t.Fatal("song or band data sent to Spotify", r)
		}
	}
	if countPath(f, "/v1/me") != 0 {
		t.Fatal("asked Spotify for the profile")
	}
	// Premium: said plainly.
	f.mu.Lock()
	f.noPremium = true
	f.mu.Unlock()
	want(t, a.do("PUT", "/api/spotify/player/play", map[string]any{"track": "1111111111AAAAAAAAAAAA"}, &e), 403)
	if e["premium"] != true {
		t.Fatal(e)
	}

	// Nothing of Spotify's player is stored: no device name in the database.
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM provider_links WHERE scopes LIKE '%Testtelefoon%' OR key_id LIKE '%Testtelefoon%'`).Scan(&n)
	if n != 0 {
		t.Fatal("device name stored")
	}

	// Not in the export, not in the logs.
	if _, exp, _ := a.raw("GET", "/api/account/export", nil, nil); bytes.Contains(exp, []byte(tok.Access)) || bytes.Contains(exp, []byte("Testtelefoon")) {
		t.Fatal("token or device in the export")
	}
	if strings.Contains(logs.String(), tok.Access) || strings.Contains(logs.String(), "Testtelefoon") {
		t.Fatal("token or device in the log")
	}

	// Unlink: no more tokens or commands.
	want(t, a.do("DELETE", "/api/spotify/link", nil, nil), 204)
	want(t, a.do("GET", "/api/spotify/play/token", nil, &e), 409)
	if e["relink"] != true {
		t.Fatal(e)
	}
	want(t, a.do("PUT", "/api/spotify/player/pause", map[string]any{}, nil), 409)
}

// A declined play consent keeps the playlist link and says so on the song.
func TestSpotifyPlayDeclined(t *testing.T) {
	f := newFakeSpotify()
	ts, st := setupWith(t, withFake(f, &lookupClient{transport: f}))
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a := joined(t, ts, st, ws, "Anna")
	makeAdmin(t, st, a)
	want(t, a.do("PUT", "/api/admin/song-lookup", map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234"}, nil), 200)
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true}, nil), 200)
	consent(t, a, linkURL(t, a))
	var start struct{ URL string }
	want(t, a.do("POST", "/api/spotify/link", map[string]string{"feature": "play", "back": "/liedjes/7"}, &start), 200)
	state := mustQuery(t, start.URL, "state")
	if _, to := consent(t, a, "/api/oauth/spotify/callback?error=access_denied&state="+url.QueryEscape(state)); to != "/liedjes/7?spotify=spelen-geweigerd" {
		t.Fatal(to)
	}
	var status map[string]any
	a.do("GET", "/api/spotify", nil, &status)
	if status["state"] != "linked" {
		t.Fatal(status)
	}
	if fs, _ := json.Marshal(status["features"]); string(fs) != `["playlists"]` {
		t.Fatal(status)
	}
}

func mustQuery(t *testing.T, raw, key string) string {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u.Query().Get(key)
}
