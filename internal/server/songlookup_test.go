package server

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/sealed"
)

// All providers use offline fixtures. No client credentials, recorded user
// input, third-party media or network access are required by the suite.
type lookupFixture func(*http.Request) (int, string, http.Header)

func (f lookupFixture) RoundTrip(req *http.Request) (*http.Response, error) {
	code, body, h := f(req)
	return &http.Response{StatusCode: code, Header: h, Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
}

func TestSongLookupAdmin(t *testing.T) {
	// The client secret is sealed under the key file next to the database.
	dataPath := filepath.Join(t.TempDir(), "t.db")
	ts, st := setupWith(t, WithProviderKey(dataPath))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Test")
	anon := newClient(t, ts.URL)
	a := joined(t, ts, st, ws, "Anna")
	const admin = "/api/admin/song-lookup"
	const search = "/api/song-lookup"
	want(t, anon.do("POST", search, map[string]string{"title": "Zand"}, nil), 401)
	want(t, a.do("GET", admin, nil, nil), 404)
	want(t, a.do("PUT", admin, map[string]any{"rev": 0, "deezer": true}, nil), 404)
	for _, q := range []map[string]any{
		{"url": "https://not-youtube.example/watch?v=abcdefghijk"},
		{"url": "https://user@open.spotify.com/track/0123456789012345678901"},
		{"url": "http://youtu.be/abcdefghijk"},
		{"title": "Zand", "lyrics": "sample"},
		{"title": "Zand\nPrivate"},
		{"title": "Zand", "isrc": "../path", "selected": true},
	} {
		want(t, a.do("POST", search, q, nil), 400)
	}
	makeAdmin(t, st, a)
	var status songLookupStatus
	want(t, a.do("GET", admin, nil, &status), 200)
	// Deezer needs no key: on for a server that never saved a choice.
	if status.Rev != 0 || status.Spotify || status.YouTube || !status.Deezer || status.YouTubeRemaining != 100 {
		t.Fatal(status)
	}
	want(t, a.do("PUT", admin, map[string]any{"rev": 0, "spotify_id": "testkey12345"}, nil), 400)
	cfg := map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234", "youtube_key": "testyoutube01234", "deezer": true}
	var resp json.RawMessage
	want(t, a.do("PUT", admin, cfg, &resp), 200)
	if strings.Contains(string(resp), "01234") {
		t.Fatal("secret in response")
	}
	want(t, a.do("PUT", admin, cfg, nil), 409)
	want(t, a.do("GET", admin, nil, &status), 200)
	if status.Rev != 1 || !status.Spotify || !status.YouTube || !status.Deezer {
		t.Fatal(status)
	}
	s := &server{st: st, box: sealed.File(filepath.Join(filepath.Dir(dataPath), "provider.key"))}
	if _, err := st.DB.Exec(`INSERT INTO server_settings VALUES('song_lookup_youtube',json_object('day',?,'used',99))`, youtubeDay(time.Now())); err != nil {
		t.Fatal(err)
	}
	if !s.spendYouTube(ctx) || s.spendYouTube(ctx) {
		t.Fatal("budget guard")
	}
	want(t, a.do("GET", admin, nil, &status), 200)
	if status.YouTubeRemaining != 0 {
		t.Fatal(status)
	}
	if _, err := st.DB.Exec(`UPDATE server_settings SET value='{"day":"2000-01-01","used":100}' WHERE key='song_lookup_youtube'`); err != nil {
		t.Fatal(err)
	}
	if !s.spendYouTube(ctx) {
		t.Fatal("day rollover")
	}
	if youtubeDay(time.Date(2026, 1, 1, 7, 30, 0, 0, time.UTC)) != "2025-12-31" || youtubeDay(time.Date(2026, 7, 1, 7, 30, 0, 0, time.UTC)) != "2026-07-01" {
		t.Fatal("Pacific quota day")
	}
	// Song lookup is free in every plan: configured Deezer and Spotify are
	// consulted without any server declaration.
	var hosts sync.Map
	c := lookupClient{transport: lookupFixture(func(req *http.Request) (int, string, http.Header) {
		hosts.Store(req.URL.Host, true)
		switch req.URL.Host {
		case "itunes.apple.com":
			return 200, `{"results":[{"trackName":"Zand","artistName":"Zout","trackTimeMillis":101530,"releaseDate":"2013-01-01"}]}`, nil
		case "api.deezer.com":
			return 200, `{"data":[]}`, nil
		default:
			return 503, "", nil
		}
	})}
	items := s.findSong(ctx, &c, lookupQuery{Title: "Zand", Artist: "Zout"})
	if len(items.Results) != 1 || items.Results[0].Duration != 102 || items.Results[0].Year != 2013 {
		t.Fatal(items)
	}
	for _, host := range []string{"api.deezer.com", "accounts.spotify.com"} {
		if _, ok := hosts.Load(host); !ok {
			t.Fatal("provider not consulted", host)
		}
	}
	want(t, a.do("PUT", admin, map[string]any{"rev": 1, "spotify_id": "", "spotify_secret": "", "youtube_key": "", "deezer": false}, &status), 200)
	if status.Spotify || status.YouTube || status.Deezer || status.YouTubeRemaining != 99 {
		t.Fatal(status)
	}
	// An explicit choice to switch Deezer off survives a reload.
	want(t, a.do("GET", admin, nil, &status), 200)
	if status.Deezer {
		t.Fatal("explicit Deezer choice lost", status)
	}
	want(t, a.do("GET", "/api/admin/log", nil, &resp), 200)
	if strings.Contains(string(resp), "01234") || !strings.Contains(string(resp), "song_lookup") {
		t.Fatal("missing or unsafe audit entry")
	}
	staleAll(t, st)
	want(t, a.do("GET", admin, nil, nil), 403)
}

func TestSongLookupProviders(t *testing.T) {
	ctx := context.Background()
	q := lookupQuery{Artist: "Zout", Title: "Zand"}
	keys := songLookupKeys{SpotifyID: "testclient", SpotifySecret: "testsecret", YouTubeKey: "testyoutube", Deezer: true}
	const track = "1234567890123456789012"
	c := lookupClient{transport: lookupFixture(func(req *http.Request) (int, string, http.Header) {
		if req.UserAgent() != lookupAgent || req.Header.Get("Cookie") != "" || req.Header.Get("Referer") != "" || req.Header.Get("X-Akkoord-Owner") != "" || strings.Contains(req.URL.String(), "testsecret") {
			t.Error("private input sent")
		}
		switch req.URL.Host {
		case "itunes.apple.com":
			return 200, `{"results":[{"trackName":"Zand","artistName":"Cover","trackTimeMillis":114500}]}`, nil
		case "musicbrainz.org":
			return 200, `{"recordings":[{"title":"Zand","length":120050,"artist-credit":[{"name":"Zout"}],"isrcs":["NLXYZ1234556"]}]}`, nil
		case "api.deezer.com":
			if req.URL.Query().Get("q") != "Zout Zand" {
				t.Error("unexpected query")
			}
			return 200, `{"data":[{"id":123,"title":"Zand","artist":{"name":"Zout"},"duration":120,"isrc":"NLXYZ1234556"},{"id":124,"title":"Zand live","artist":{"name":"Zout"},"duration":200}]}`, nil
		case "accounts.spotify.com":
			id, secret, ok := req.BasicAuth()
			if !ok || id != keys.SpotifyID || secret != keys.SpotifySecret || req.Method != "POST" {
				t.Error("client credentials")
			}
			return 200, `{"access_token":"fake"}`, nil
		case "api.spotify.com":
			if req.Header.Get("Authorization") != "Bearer fake" {
				t.Error("token")
			}
			return 200, `{"tracks":{"items":[{"name":"Zand","artists":[{"name":"Zout"}],"id":"1234567890123456789012","external_ids":{"isrc":"NLXYZ1234556"},"duration_ms":119970}]}}`, nil
		default:
			t.Error("unexpected provider")
			return 400, "", nil
		}
	})}
	data := c.search(ctx, q, keys)
	if len(data.Results) != 3 || data.Results[0].Spotify != trackLink(track) || len(data.Warnings) > 0 {
		t.Fatal(data)
	}
}

func TestSongLookupSelection(t *testing.T) {
	const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	const isrc = "NLXYZ1234556"
	const doc = `{"id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","title":"Zand","length":120000,"artist-credit":[{"name":"Zout"}],"releases":[{"id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","title":"Het Strand","status":"Official"}],"relations":[{"url":{"resource":"https://music.youtube.com/watch?v=abcdefghijk&si=ignore"}},{"url":{"resource":"https://open.spotify.com/track/1234567890123456789012?utm=ignore"}}]}`
	archive := "/mbid-" + id + "/mbid-" + id + "-999_thumb250.jpg"
	c := lookupClient{transport: lookupFixture(func(req *http.Request) (int, string, http.Header) {
		if req.Header.Get("Referer") != "" {
			t.Error("referrer leaked")
		}
		switch req.URL.Host + req.URL.Path {
		case "musicbrainz.org/ws/2/isrc/" + isrc:
			return 200, `{"recordings":[` + doc + `]}`, nil
		case "musicbrainz.org/ws/2/recording/" + id:
			return 200, doc, nil
		case "coverartarchive.org/release/" + id + "/front-250":
			return 307, "", http.Header{"Location": {"https://archive.org/download" + archive}}
		case "archive.org/download" + archive:
			return 302, "", http.Header{"Location": {"https://dn710601.ca.archive.org/0/items" + archive}}
		case "dn710601.ca.archive.org/0/items" + archive:
			var b bytes.Buffer
			jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 1, 1)), nil)
			return 200, b.String(), nil
		default:
			t.Error("unexpected host or path")
			return 404, "", nil
		}
	})}
	q := lookupQuery{Artist: "Zout", Title: "Zand", ISRC: isrc, Selected: true, Duration: 120}
	out := c.selected(context.Background(), q, songLookupKeys{YouTubeKey: "test"})
	if len(out.Results) != 1 {
		t.Fatal(out)
	}
	r := out.Results[0]
	if r.ISRC != isrc || r.Spotify != trackLink("1234567890123456789012") || r.YouTube != videoLink("abcdefghijk") || r.Cover != "https://coverartarchive.org/release/"+id+"/front" || !strings.HasPrefix(r.Art, "data:image/jpeg;base64,") {
		t.Fatal(r)
	}
	for _, bad := range []string{"https://example.org/download" + archive, "https://archive.org/download" + archive + "?event=1", "https://archive.org/download" + archive + ".html", "https://archive.org/download/other.jpg"} {
		u, _ := url.Parse(bad)
		if coverRedirect(u, id, 1) {
			t.Fatal("accepted unrelated redirect")
		}
	}
}

func TestSongLookupBoundaries(t *testing.T) {
	ctx := context.Background()
	c := lookupClient{transport: lookupFixture(func(r *http.Request) (int, string, http.Header) {
		switch r.URL.Host {
		case "www.youtube.com":
			if r.URL.Query().Get("url") != videoLink("abcdefghijk") {
				t.Error("non-canonical URL")
			}
			return 200, `{"title":"Zand","author_name":"Zout","html":"<script>"}`, nil
		case "www.googleapis.com":
			if r.Header.Get("X-Goog-Api-Key") != "secret" || strings.Contains(r.URL.String(), "secret") {
				t.Error("API key handling")
			}
			return 200, `{"items":[{"snippet":{"title":"Other"},"id":{"videoId":"defghijk123"}},{"snippet":{"title":"Zand","channelTitle":"Zout"},"id":{"videoId":"abcdefghijk"}}]}`, nil
		case "musicbrainz.org":
			return 429, "", http.Header{"Retry-After": {"120"}}
		case "api.deezer.com":
			return 302, "", http.Header{"Location": {"https://example.org/"}}
		case "itunes.apple.com":
			return 200, strings.Repeat("x", 1<<20+1), nil
		default:
			t.Error("unexpected host")
			return 500, "", nil
		}
	})}
	_, video := lookupIDs("https://youtu.be/abcdefghijk?si=ignore")
	if item, ok := c.oEmbed(ctx, video); !ok || item.Title != "Zand" || item.YouTube != videoLink(video) {
		t.Fatal(item)
	}
	q := lookupQuery{Title: "Zand", Artist: "Zout"}
	if rows, err := c.youtube(ctx, q, "secret"); err != nil || len(rows) != 2 || rows[1].YouTube != videoLink(video) || rows[1].Artist != "Zout" {
		t.Fatal("youtube candidates", rows)
	}
	if _, err := c.mbSearch(ctx, q); err == nil || c.pace(ctx, "musicbrainz.org") == nil {
		t.Fatal("rate limit")
	}
	if _, err := c.deezer(ctx, q); err == nil {
		t.Fatal("redirect")
	}
	if _, err := c.itunes(ctx, q); err == nil {
		t.Fatal("oversized response")
	}
}
