package server

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"strconv"
	"strings"
	"testing"
)

func TestSpotifySlotPrivacy(t *testing.T) {
	var logs bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	t.Cleanup(func() { slog.SetDefault(before) })
	f := newFakeSpotify()
	ts, st := setupWith(t, withFake(f, &lookupClient{transport: f}))
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	a, b, c := joined(t, ts, st, ws, "Anna"), joined(t, ts, st, ws, "Bert"), joined(t, ts, st, ws, "Cato")
	makeAdmin(t, st, a)
	const email = "music-only@example.test"
	const ask = "/api/spotify/slot"
	const admin = "/api/admin/spotify/slots"
	payload := map[string]string{"email": email}
	want(t, b.do("POST", ask, payload, nil), 404)
	want(t, a.do("PUT", "/api/admin/song-lookup", map[string]any{"rev": 0, "spotify_id": "testclient01234", "spotify_secret": "testsecret01234"}, nil), 200)
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 0, "on": true}, nil), 200)
	want(t, b.do("POST", ask, map[string]string{"email": "invalid"}, nil), 400)
	var me struct{ Account int64 }
	want(t, b.do("GET", "/api/me", nil, &me), 200)
	request := func() string {
		t.Helper()
		var body json.RawMessage
		want(t, b.do("POST", ask, payload, &body), 201)
		var out struct{ Slot int64 }
		if json.Unmarshal(body, &out) != nil || out.Slot <= 0 || strings.Contains(string(body), email) {
			t.Fatal("expected only a request identifier")
		}
		if st.SpotifySlotID(context.Background(), me.Account) != out.Slot {
			t.Fatal("wrong owner")
		}
		return "/" + strconv.FormatInt(out.Slot, 10)
	}
	gone := func() {
		t.Helper()
		var pending int
		if err := st.DB.QueryRow(`SELECT count(*) FROM spotify_slots`).Scan(&pending); err != nil || pending != 0 {
			t.Fatal("pending address left", err)
		}
		if unreadOps(opsNotices(t, a), "spotify") != 0 {
			t.Fatal("outdated admin notice")
		}
	}
	id := request()
	want(t, b.do("POST", ask, payload, nil), 409)
	want(t, c.do("DELETE", ask+id, nil, nil), 404)
	want(t, b.do("GET", admin, nil, nil), 404)
	want(t, c.do("POST", admin+id+"/ready", nil, nil), 404)
	want(t, newClient(t, ts.URL).do("GET", admin, nil, nil), 404)
	for _, p := range []*client{a, b, c} {
		for _, path := range []string{"/api/me", "/api/notices", "/api/spotify"} {
			code, body, _ := p.raw("GET", path, nil, nil)
			if code != 200 || bytes.Contains(body, []byte(email)) {
				t.Fatal("private address leaked", path, code)
			}
		}
	}
	for _, path := range []string{"/api/admin/log", "/api/admin/spotify"} {
		code, body, _ := a.raw("GET", path, nil, nil)
		if code != 200 || bytes.Contains(body, []byte(email)) {
			t.Fatal("address in operator configuration or audit log", path, code)
		}
	}
	code, archive, _ := b.raw("GET", "/api/account/export", nil, nil)
	want(t, code, 200)
	for name, file := range unzip(t, archive) {
		if bytes.Contains(file, []byte(email)) || bytes.Contains(file, []byte("address_ct")) {
			t.Fatal("address in export", name)
		}
	}
	rows, err := st.SpotifySlots(context.Background())
	if err != nil || len(rows) != 1 || bytes.Contains(rows[0].Address, []byte(email)) {
		t.Fatal("pending address must be sealed")
	}
	ns := opsNotices(t, a)
	found := false
	for _, n := range ns {
		if n.What == "spotify" && n.Band == "Bert" {
			found = true
		}
	}
	if !found || unreadOps(ns, "spotify") != 1 || unreadOps(opsNotices(t, c), "spotify") != 0 {
		t.Fatal("expected one named operator notice")
	}
	code, body, h := a.raw("GET", admin, nil, nil)
	if code != 200 || !strings.Contains(string(body), email) || !strings.Contains(string(body), "Bert") || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatal("fresh admin cannot view pending request")
	}
	staleAll(t, st)
	want(t, a.do("GET", admin, nil, nil), 403)
	want(t, a.do("POST", admin+id+"/ready", nil, nil), 403)
	st.DB.Exec(`UPDATE sessions SET auth_at=unixepoch()`)
	want(t, b.do("DELETE", ask+id, nil, nil), 204)
	gone()
	next := request()
	if next == id {
		t.Fatal("request id reused")
	}
	want(t, a.do("POST", admin+id+"/ready", nil, nil), 404)
	want(t, a.do("POST", admin+next+"/ready", nil, nil), 204)
	want(t, a.do("POST", admin+next+"/ready", nil, nil), 404)
	gone()
	_, body, _ = b.raw("GET", "/api/notices", nil, nil)
	if !strings.Contains(string(body), "scene-spotify") || strings.Contains(string(body), email) {
		t.Fatal("missing or unsafe completion notice")
	}
	request()
	if _, loc := consent(t, b, linkURL(t, b)); !strings.Contains(loc, "spotify=gekoppeld") {
		t.Fatal("did not link")
	}
	gone()
	want(t, b.do("POST", ask, payload, nil), 409)
	want(t, b.do("DELETE", "/api/spotify/link", nil, nil), 204)
	request()
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 1, "on": false}, nil), 200)
	gone()
	want(t, a.do("PUT", "/api/admin/spotify", map[string]any{"rev": 2, "on": true}, nil), 200)
	request()
	want(t, b.do("POST", "/api/account/delete", map[string]string{"confirm": "verwijderen"}, nil), 200)
	gone()
	if strings.Contains(logs.String(), email) {
		t.Fatal("address in application logs")
	}
}
