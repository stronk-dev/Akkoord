package server

import (
	"context"
	"strings"
	"testing"
)

// The administrator says which access Spotify gave the app. Persoonlijk
// (development mode) caps links at the seats of the app's user list and
// lets members ask for a place; Business lifts the cap, needs no place and
// completes open requests. Beheer lists whom Spotify refused and since when
// the app's owner lacks Premium; a user-list refusal under Business is told
// to the member as one to ask the administrator about.
func TestSpotifyTier(t *testing.T) {
	f := newFakeSpotify()
	ts, st := setupWith(t, withFake(f, &lookupClient{transport: f}))
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	c := joined(t, ts, st, ws, "Cato")
	d := joined(t, ts, st, ws, "Dirk")
	makeAdmin(t, st, a)
	want(t, a.do("PUT", "/api/admin/song-lookup", map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234"}, nil), 200)
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true, "seats": 1}, nil), 200)

	type status struct {
		State string
		Tier  string
		Slot  int64
		Seats *struct{ Used, Total int }
	}
	type admin struct {
		Rev     int64
		Tier    string
		TierAt  int64 `json:"tier_at"`
		Seats   int
		Used    int
		Refused []struct {
			Name, Reason string
			At           int64
		}
		Owner int64 `json:"owner_lapsed_at"`
	}
	cfg := func() (v admin) {
		t.Helper()
		want(t, a.do("GET", "/api/admin/spotify", nil, &v), 200)
		return v
	}
	stat := func(p *client) (s status) {
		t.Helper()
		want(t, p.do("GET", "/api/spotify", nil, &s), 200)
		return s
	}
	link := func(p *client) string {
		t.Helper()
		_, to := consent(t, p, linkURL(t, p))
		return to
	}

	// Persoonlijk: one seat, then full; the next member asks for a place.
	if v := cfg(); v.Tier != "personal" || v.Seats != 1 {
		t.Fatal("default tier", v)
	}
	if to := link(b); !strings.Contains(to, "spotify=gekoppeld") {
		t.Fatal(to)
	}
	var full map[string]any
	want(t, c.do("POST", "/api/spotify/link", nil, &full), 409)
	if full["seats_full"] != true {
		t.Fatal(full)
	}
	want(t, c.do("POST", "/api/spotify/slot", map[string]string{"email": "cato@example.test"}, nil), 201)
	if s := stat(c); s.Seats == nil || s.Seats.Total != 1 || s.Slot == 0 || s.Tier != "" {
		t.Fatal("personal status", s)
	}
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": cfg().Rev, "tier": "enterprise"}, nil), 400)

	// Business: the open request is done and its asker told; no seats.
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": cfg().Rev, "tier": "business"}, nil), 200)
	v := cfg()
	if v.Tier != "business" || v.TierAt == 0 {
		t.Fatal("business not stored", v)
	}
	var pending int
	st.DB.QueryRow(`SELECT count(*) FROM spotify_slots`).Scan(&pending)
	if pending != 0 {
		t.Fatal("open request left under Business")
	}
	if _, body, _ := c.raw("GET", "/api/notices", nil, nil); !strings.Contains(string(body), "scene-spotify") {
		t.Fatal("asker not told they can link")
	}
	if s := stat(c); s.Tier != "business" || s.Seats != nil || s.Slot != 0 {
		t.Fatal("business status", s)
	}
	want(t, c.do("POST", "/api/spotify/slot", map[string]string{"email": "cato@example.test"}, nil), 409)
	if to := link(c); !strings.Contains(to, "spotify=gekoppeld") {
		t.Fatal("business: the seat cap still holds", to)
	}
	if v := cfg(); v.Used != 2 {
		t.Fatal("used", v.Used)
	}

	// Spotify still refuses for the user list: the member is told to ask
	// the administrator (no place to ask for), Beheer names who and why.
	f.refuse = "plain"
	if to := link(d); !strings.Contains(to, "spotify=weigert") {
		t.Fatal("business user-list refusal:", to)
	}
	f.refuse = "owner"
	if to := link(d); !strings.Contains(to, "spotify=eigenaar") {
		t.Fatal(to)
	}
	f.refuse = ""
	v = cfg()
	if len(v.Refused) != 1 || v.Refused[0].Name != "Dirk" || v.Refused[0].Reason != "plek" || v.Refused[0].At < v.TierAt {
		t.Fatal("refusals", v.Refused)
	}
	if v.Owner == 0 {
		t.Fatal("owner lapse not shown")
	}
	// Later calls: a linked member taken off the list reads "ask the admin".
	var start struct{ URL string }
	want(t, c.do("POST", "/api/spotify/link", map[string]string{"feature": "play"}, &start), 200)
	if _, to := consent(t, c, start.URL); !strings.Contains(to, "spotify=spelen") {
		t.Fatal(to)
	}
	f.refuse = "plain"
	var e map[string]any
	want(t, c.do("GET", "/api/spotify/player", nil, &e), 403)
	if e["refused"] != true || e["plek"] == true {
		t.Fatal("business call refusal", e)
	}
	f.refuse = ""
	if v := cfg(); len(v.Refused) != 2 {
		t.Fatal("call refusal not listed", v.Refused)
	}

	// A link that works clears that member's line and the owner lapse.
	if to := link(d); !strings.Contains(to, "spotify=gekoppeld") {
		t.Fatal(to)
	}
	v = cfg()
	if v.Owner != 0 || len(v.Refused) != 1 || v.Refused[0].Name != "Cato" {
		t.Fatal("after a working link", v.Owner, v.Refused)
	}

	// Back to Persoonlijk: the cap holds again for a new link.
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": v.Rev, "tier": ""}, nil), 200)
	if s := stat(c); s.Seats == nil || s.Seats.Used != 2 || s.Seats.Total != 1 {
		t.Fatal("personal again", s)
	}
	want(t, c.do("POST", "/api/spotify/link", nil, &full), 409)

	// Account deletion and switching off leave no refusal behind.
	want(t, c.do("POST", "/api/account/delete", map[string]string{"confirm": "verwijderen"}, nil), 200)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM server_settings WHERE key GLOB 'spotify_refused:*'`).Scan(&n)
	if n != 0 {
		t.Fatal("refusal kept after account deletion")
	}
	f.refuse = "bare"
	link(b)
	f.refuse = ""
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": cfg().Rev, "on": false}, nil), 200)
	st.DB.QueryRow(`SELECT count(*) FROM server_settings WHERE key GLOB 'spotify_refused:*' OR key='spotify_owner_lapsed'`).Scan(&n)
	if n != 0 {
		t.Fatal("refusals kept after switching off")
	}
}
