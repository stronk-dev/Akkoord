package server

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
)

// A link that Spotify refuses never says "gekoppeld": every 403 body
// Spotify sends at the link check becomes its own reason for the member,
// nothing is stored and no seat is taken. Later refusals say the same
// reason instead of "Spotify does not answer".
func TestSpotifyLinkRefusals(t *testing.T) {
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
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true, "seats": 1}, nil), 200)

	type status struct {
		State string
		Seats struct{ Used, Total int }
	}
	notLinked := func(step string) {
		t.Helper()
		var s status
		want(t, b.do("GET", "/api/spotify", nil, &s), 200)
		var n int
		st.DB.QueryRow(`SELECT count(*) FROM provider_links`).Scan(&n)
		if s.State != "none" || s.Seats.Used != 0 || n != 0 {
			t.Fatalf("%s: state %q, seats used %d, rows %d", step, s.State, s.Seats.Used, n)
		}
	}

	// Each refusal at the link check, as Spotify words it.
	for kind, result := range map[string]string{
		"plain":   "plek", // the documented plain-text body: the case that linked anyway
		"legacy":  "plek",
		"json":    "plek",
		"bare":    "weigert",
		"empty":   "weigert",
		"owner":   "eigenaar",
		"premium": "premium",
		"scope":   "scope",
	} {
		f.refuse = kind
		if _, to := consent(t, b, linkURL(t, b)); to != "/ik/instellingen?spotify="+result+"#diensten" {
			t.Fatalf("%s: %s", kind, to)
		}
		notLinked(kind)
	}
	f.refuse = ""

	// Less granted than asked: not linked, the member is told.
	f.dropScope = true
	if _, to := consent(t, b, linkURL(t, b)); to != "/ik/instellingen?spotify=scope#diensten" {
		t.Fatal("dropped scope:", to)
	}
	notLinked("dropped scope")
	f.dropScope = false

	// The refused seat was never taken: the next member can link it.
	if _, to := consent(t, b, linkURL(t, b)); to != "/ik/instellingen?spotify=gekoppeld#diensten" {
		t.Fatal("link:", to)
	}
	// A whole-songs consent refused for want of Premium keeps the link
	// that works for playlists.
	f.refuse = "premium"
	var start struct{ URL string }
	want(t, b.do("POST", "/api/spotify/link", map[string]string{"feature": "play", "back": "/liedjes/7"}, &start), 200)
	if _, to := consent(t, b, start.URL); to != "/liedjes/7?spotify=premium" {
		t.Fatal("premium:", to)
	}
	var s status
	b.do("GET", "/api/spotify", nil, &s)
	if s.State != "linked" || s.Seats.Used != 1 {
		t.Fatal("premium refusal dropped the link", s)
	}
	// A relink Spotify refuses this account frees the seat.
	f.refuse = "plain"
	if _, to := consent(t, b, linkURL(t, b)); to != "/ik/instellingen?spotify=plek#diensten" {
		t.Fatal("relink:", to)
	}
	notLinked("relink refused")
	f.refuse = ""

	// Linked with whole songs, then Spotify refuses later calls.
	want(t, b.do("POST", "/api/spotify/link", map[string]string{"feature": "play", "back": "/liedjes/7"}, &start), 200)
	if _, to := consent(t, b, start.URL); to != "/liedjes/7?spotify=spelen" {
		t.Fatal("play link:", to)
	}
	for kind, key := range map[string]string{"bare": "refused", "owner": "owner", "premium": "premium", "scope": "consent"} {
		f.refuse = kind
		var e map[string]any
		code := 403
		if key == "consent" {
			code = 409 // consent again, like an expired link
		}
		want(t, b.do("GET", "/api/spotify/player", nil, &e), code)
		if e[key] != true || e["error"] != key {
			t.Fatalf("%s: %v", kind, e)
		}
		b.do("GET", "/api/spotify", nil, &s)
		if s.State != "linked" {
			t.Fatalf("%s: link dropped", kind)
		}
	}
	// Taken off the app's user list: the link goes and frees its seat.
	f.refuse = "plain"
	var e map[string]any
	want(t, b.do("GET", "/api/spotify/player", nil, &e), 403)
	if e["plek"] != true {
		t.Fatal(e)
	}
	notLinked("removed from the user list")
	f.refuse = ""

	// Spotify slows down or fails at the check (it holds the host, so last): try again, nothing stored.
	f.quota = true
	if _, to := consent(t, b, linkURL(t, b)); to != "/ik/instellingen?spotify=fout#diensten" {
		t.Fatal("quota:", to)
	}
	notLinked("quota")

	// Tokens and codes never reach the log.
	if strings.Contains(logs.String(), "AKfake") {
		t.Fatal("token or code in the log")
	}
}

func TestSpotifyRefusalWords(t *testing.T) {
	for kind, want := range map[string]errSpotify{"plain": spPlek, "legacy": spPlek, "json": spPlek, "bare": spRefused,
		"empty": spRefused, "owner": spOwner, "premium": spPremium, "scope": spConsent} {
		if got := spotifyRefusal([]byte(fakeRefusals[kind])); got != want {
			t.Errorf("%s: %s, want %s", kind, got, want)
		}
	}
}
