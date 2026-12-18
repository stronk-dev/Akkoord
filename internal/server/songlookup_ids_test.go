package server

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"
)

// The song in these fixtures is fictional; its ids are made up.
const (
	fxTrack = "1234567890123456789012"
	fxVideo = "abcdefghijk"
	fxISRC  = "NLXYZ2600001"
	fxMBID  = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	fxDoc   = `{"id":"` + fxMBID + `","title":"Valse Wals","length":218000,"artist-credit":[{"name":"De Testband"}],"isrcs":["` + fxISRC + `"],"releases":[{"id":"` + fxMBID + `","title":"Album X","status":"Official"}],"relations":[{"url":{"resource":"https://www.youtube.com/watch?v=` + fxVideo + `"}},{"url":{"resource":"https://open.spotify.com/track/` + fxTrack + `"}}]}`
)

// providerLog records every outbound request and fails on private input.
type providerLog struct {
	mu   sync.Mutex
	urls []string
}

func (p *providerLog) seen(sub string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, u := range p.urls {
		if strings.Contains(u, sub) {
			return true
		}
	}
	return false
}

func lookupProviders(t *testing.T, log *providerLog) *lookupClient {
	return &lookupClient{transport: lookupFixture(func(req *http.Request) (int, string, http.Header) {
		log.mu.Lock()
		log.urls = append(log.urls, req.URL.String())
		log.mu.Unlock()
		if req.UserAgent() != lookupAgent || req.Header.Get("Cookie") != "" || req.Header.Get("Referer") != "" || strings.Contains(req.URL.String(), "Anna") {
			t.Error("private input sent", req.URL)
		}
		switch req.URL.Host + req.URL.Path {
		case "api.deezer.com/search/track":
			return 200, `{"data":[{"id":77,"title":"Valse Wals","artist":{"name":"De Testband"},"duration":218,"isrc":"` + fxISRC + `"}]}`, nil
		case "api.deezer.com/track/isrc:" + fxISRC:
			return 200, `{"id":77,"title":"Valse Wals","artist":{"name":"De Testband"},"album":{"title":"Album X"},"duration":218,"isrc":"` + fxISRC + `"}`, nil
		case "api.deezer.com/track/77":
			return 200, `{"id":77,"title":"Valse Wals","artist":{"name":"De Testband"},"duration":218,"isrc":"` + fxISRC + `"}`, nil
		case "accounts.spotify.com/api/token":
			return 200, `{"access_token":"fake"}`, nil
		case "api.spotify.com/v1/tracks/" + fxTrack:
			return 200, `{"id":"` + fxTrack + `","name":"Valse Wals","artists":[{"name":"De Testband"}],"external_ids":{"isrc":"` + fxISRC + `"},"duration_ms":218000}`, nil
		case "api.spotify.com/v1/search":
			if q := req.URL.Query().Get("q"); q != "isrc:"+fxISRC && q != "De Testband Valse Wals" {
				t.Error("unexpected Spotify search", q)
			}
			return 200, `{"tracks":{"items":[{"id":"` + fxTrack + `","name":"Valse Wals","artists":[{"name":"De Testband"}],"external_ids":{"isrc":"` + fxISRC + `"},"duration_ms":218000}]}}`, nil
		case "musicbrainz.org/ws/2/isrc/" + fxISRC:
			return 200, `{"recordings":[` + fxDoc + `]}`, nil
		case "musicbrainz.org/ws/2/recording/" + fxMBID:
			return 200, fxDoc, nil
		case "musicbrainz.org/ws/2/recording":
			return 200, `{"recordings":[` + fxDoc + `]}`, nil
		case "musicbrainz.org/ws/2/url":
			return 200, `{"relations":[{"recording":{"id":"` + fxMBID + `"}}]}`, nil
		case "www.googleapis.com/youtube/v3/search":
			return 200, `{"items":[{"id":{"videoId":"` + fxVideo + `"},"snippet":{"title":"Valse Wals (Official Video)","channelTitle":"De Testband"}}]}`, nil
		case "coverartarchive.org/release/" + fxMBID + "/front-250":
			return 404, "", nil
		default:
			t.Error("unexpected provider request", req.URL)
			return 404, "", nil
		}
	})}
}

func lookupServer(t *testing.T, keys string) (*server, *client) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Test")
	a := joined(t, ts, st, ws, "Anna")
	if keys != "" {
		if _, err := st.DB.Exec(`INSERT INTO server_settings(key,value) VALUES('song_lookup',?)`, keys); err != nil {
			t.Fatal(err)
		}
	}
	return &server{st: st}, a
}

const allKeys = `{"Rev":1,"SpotifyID":"testclient01","SpotifySecret":"testsecret01","YouTubeKey":"testyoutube01","Deezer":true}`

func TestSongLookupContract(t *testing.T) {
	_, a := lookupServer(t, "")
	const search = "/api/song-lookup"
	for _, q := range []map[string]any{
		{"service": "soundcloud", "title": "Valse Wals"},
		{"service": "deezer"},
		{"service": "deezer", "title": "Valse Wals", "isrc": fxISRC},
		{"service": "youtube", "url": "https://youtu.be/" + fxVideo},
		{"service": "spotify", "title": "Valse Wals", "selected": true},
		{"ids": map[string]any{}},
		{"ids": map[string]any{"isrc": "nlxyz2600001"}},
		{"ids": map[string]any{"spotify": "short"}},
		{"ids": map[string]any{"mbid": "not-an-id"}},
		{"ids": map[string]any{"youtube": "https://youtu.be/" + fxVideo}},
		{"ids": map[string]any{"deezer": -1}},
		{"ids": map[string]any{"isrc": fxISRC}, "title": "Valse Wals"},
		{"ids": map[string]any{"isrc": fxISRC}, "service": "deezer"},
		{"ids": map[string]any{"isrc": fxISRC, "title": "Valse Wals"}},
	} {
		if code := a.do("POST", search, q, nil); code != 400 {
			t.Fatal(q, code)
		}
	}
	var status songLookupStatus
	want(t, a.do("GET", search, nil, &status), 200)
	if !status.Deezer || status.Spotify || status.YouTube || status.YouTubeLimit != 100 {
		t.Fatal(status)
	}
}

func TestSongLookupOneService(t *testing.T) {
	s, _ := lookupServer(t, allKeys)
	ctx := context.Background()
	budget := func() int { return s.lookupStatus(ctx, songLookupKeys{}).YouTubeRemaining }
	q := lookupQuery{Artist: "De Testband", Title: "Valse Wals"}
	for _, svc := range []struct{ name, host string }{{"deezer", "api.deezer.com"}, {"musicbrainz", "musicbrainz.org"}, {"spotify", "api.spotify.com"}} {
		var log providerLog
		q.Service = svc.name
		out := s.findSong(ctx, lookupProviders(t, &log), q)
		if len(out.Results) != 1 || out.Results[0].Title != "Valse Wals" || len(out.Warnings) > 0 {
			t.Fatal(svc.name, out)
		}
		for _, other := range []string{"api.deezer.com", "musicbrainz.org", "api.spotify.com", "itunes.apple.com", "googleapis.com"} {
			if other != svc.host && log.seen(other) {
				t.Fatal(svc.name, "also asked", other)
			}
		}
	}
	if budget() != 100 {
		t.Fatal("a search other than YouTube spent the YouTube budget")
	}
	// The pick path enriches through MusicBrainz and never searches YouTube,
	// also when MusicBrainz knows no video.
	var log providerLog
	c := lookupProviders(t, &log)
	c.transport = lookupFixture(func(req *http.Request) (int, string, http.Header) {
		log.mu.Lock()
		log.urls = append(log.urls, req.URL.String())
		log.mu.Unlock()
		return 200, `{"recordings":[]}`, nil
	})
	s.findSong(ctx, c, lookupQuery{Artist: "De Testband", Title: "Valse Wals", Selected: true, Duration: 218})
	s.findSong(ctx, c, lookupQuery{Artist: "De Testband", Title: "Valse Wals"})
	if log.seen("googleapis.com") || budget() != 100 {
		t.Fatal("YouTube searched without an explicit request")
	}
	// Only service "youtube" searches YouTube, and each search spends one.
	log = providerLog{}
	q.Service = "youtube"
	out := s.findSong(ctx, lookupProviders(t, &log), q)
	if len(out.Results) != 1 || out.Results[0].YouTube != videoLink(fxVideo) || out.YouTubeRemaining == nil || *out.YouTubeRemaining != 99 || budget() != 99 {
		t.Fatal(out)
	}
	// Without a key: a clear message, no request and no budget spent.
	s2, _ := lookupServer(t, `{"Rev":1,"Deezer":false}`)
	log = providerLog{}
	for _, svc := range []string{"youtube", "spotify", "deezer"} {
		q.Service = svc
		out = s2.findSong(ctx, lookupProviders(t, &log), q)
		if len(out.Results) != 0 || len(out.Warnings) != 1 {
			t.Fatal(svc, out)
		}
	}
	if len(log.urls) != 0 || s2.lookupStatus(ctx, songLookupKeys{}).YouTubeRemaining != 100 {
		t.Fatal("a switched-off service was asked", log.urls)
	}
}

func TestSongLookupByIDs(t *testing.T) {
	s, _ := lookupServer(t, allKeys)
	ctx := context.Background()
	bySource := func(out lookupResponse) map[string]lookupResult {
		m := map[string]lookupResult{}
		for _, r := range out.Results {
			if _, dup := m[r.Source]; dup {
				t.Fatal("two suggestions for", r.Source, out)
			}
			m[r.Source] = r
		}
		return m
	}
	// A linked Spotify track suggests Deezer, MusicBrainz and the YouTube
	// video MusicBrainz relates to, through ids only.
	var log providerLog
	out := s.findSong(ctx, lookupProviders(t, &log), lookupQuery{IDs: &sourceIDs{Spotify: fxTrack}})
	got := bySource(out)
	if got["Deezer"].Deezer != 77 || got["Deezer"].Match != "zeker" || got["Deezer"].Via != "spotify" {
		t.Fatal("deezer", out)
	}
	if got["MusicBrainz"].MBID != fxMBID || got["MusicBrainz"].ISRC != fxISRC || got["MusicBrainz"].Match != "zeker" {
		t.Fatal("musicbrainz", out)
	}
	if got["YouTube"].YouTube != videoLink(fxVideo) || got["YouTube"].Via != "musicbrainz" {
		t.Fatal("youtube", out)
	}
	if _, ok := got["Spotify"]; ok {
		t.Fatal("suggested the link the song already has", out)
	}
	for _, banned := range []string{"googleapis.com", "search/track", "itunes.apple.com", "query=", "Valse"} {
		if log.seen(banned) {
			t.Fatal("an id lookup searched by title or YouTube:", banned, log.urls)
		}
	}
	// An ISRC alone, without Spotify keys: Deezer by ISRC, MusicBrainz by
	// ISRC, and Spotify and YouTube from the recording's relations.
	s2, _ := lookupServer(t, "")
	log = providerLog{}
	out = s2.findSong(ctx, lookupProviders(t, &log), lookupQuery{IDs: &sourceIDs{ISRC: fxISRC}})
	got = bySource(out)
	if got["Deezer"].Via != "isrc" || got["Spotify"].Spotify != trackLink(fxTrack) || got["MusicBrainz"].MBID != fxMBID || got["YouTube"].YouTube == "" {
		t.Fatal(out)
	}
	if log.seen("spotify.com") || log.seen("googleapis.com") || log.seen("query=") {
		t.Fatal(log.urls)
	}
	// A Deezer id finds its ISRC; a known recording only reports what is new.
	log = providerLog{}
	out = s2.findSong(ctx, lookupProviders(t, &log), lookupQuery{IDs: &sourceIDs{Deezer: 77, MBID: fxMBID, ISRC: fxISRC, YouTube: fxVideo}})
	got = bySource(out)
	if _, ok := got["MusicBrainz"]; ok || got["Spotify"].Spotify == "" || len(got) != 1 {
		t.Fatal(out)
	}
	// YouTube id: MusicBrainz by the exact video link.
	log = providerLog{}
	out = s2.findSong(ctx, lookupProviders(t, &log), lookupQuery{IDs: &sourceIDs{YouTube: fxVideo}})
	if got = bySource(out); got["MusicBrainz"].Via != "youtube" || got["Deezer"].Deezer != 77 || !log.seen("resource=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D"+fxVideo) {
		t.Fatal(out, log.urls)
	}
	if s.lookupStatus(ctx, songLookupKeys{}).YouTubeRemaining != 100 {
		t.Fatal("an id lookup spent the YouTube budget")
	}
}
