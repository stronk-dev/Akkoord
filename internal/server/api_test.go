package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

type client struct {
	t   *testing.T
	url string
	c   *http.Client
}

func (c *client) do(method, path string, body any, out any) int {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.url+path, rd)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Akkoord", "1")
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

func setup(t *testing.T) (*httptest.Server, *store.Store) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	h := New(conn).(Handler)
	t.Cleanup(h.Close)
	ts := httptest.NewServer(h)
	t.Cleanup(ts.Close)
	return ts, &store.Store{DB: conn}
}

func newClient(t *testing.T, url string) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t, url, &http.Client{Jar: jar}}
}

func joined(t *testing.T, ts *httptest.Server, st *store.Store, wsID int64, name string) *client {
	t.Helper()
	tok, err := st.CreateSetup(context.Background(), wsID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	c := newClient(t, ts.URL)
	if code := c.do("POST", "/api/join", map[string]any{"token": tok, "name": name, "age16": true}, nil); code != 200 {
		t.Fatalf("join = %d", code)
	}
	return c
}

func grip(n string) map[string]any {
	return map[string]any{"n": n, "b": 1, "f": []int{-1, 3, 2, 0, 1, 0}, "g": []int{0, 3, 2, 0, 1, 0}}
}

func TestAuthAndInvites(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")

	anon := newClient(t, ts.URL)
	if code := anon.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("anon /api/me = %d", code)
	}
	if code := anon.do("POST", "/api/join", map[string]any{"token": "bogus", "name": "x", "age16": true}, nil); code != 404 {
		t.Fatalf("bogus join = %d", code)
	}

	tok, _ := st.CreateSetup(ctx, ws, time.Hour)
	var inv struct{ Workspace store.Workspace }
	if code := anon.do("GET", "/api/invites/"+tok, nil, &inv); code != 200 || inv.Workspace.Name != "Band" {
		t.Fatalf("invite lookup = %d %+v", code, inv)
	}

	a := joined(t, ts, st, ws, "  Anna\x07 ")
	var me store.Member
	a.do("GET", "/api/me", nil, &me)
	if me.DisplayName != "Anna" || me.Workspace.ID != ws {
		t.Fatalf("me = %+v", me)
	}

	// Member creates an invite in-app; a second person joins with it.
	var ci struct{ Token string }
	if code := a.do("POST", "/api/invites", nil, &ci); code != 200 || ci.Token == "" {
		t.Fatalf("create invite = %d", code)
	}
	b := newClient(t, ts.URL)
	approveJoin(t, a, b, ci.Token, "Bas")
	var ms []store.Member
	b.do("GET", "/api/members", nil, &ms)
	if len(ms) != 2 {
		t.Fatalf("members = %+v", ms)
	}

	// Expired invites are refused.
	exp, _ := st.CreateSetup(ctx, ws, time.Hour)
	st.DB.Exec(`UPDATE invites SET expires_at = 1 WHERE token_hash = ?`, store.HashToken(exp))
	if code := anon.do("POST", "/api/join", map[string]any{"token": exp, "name": "x", "age16": true}, nil); code != 404 {
		t.Fatalf("expired join = %d", code)
	}

	// Logout kills the session.
	a.do("POST", "/api/logout", nil, nil)
	if code := a.do("GET", "/api/me", nil, nil); code != 401 {
		t.Fatalf("after logout = %d", code)
	}
}

func TestCSRFHeaderRequired(t *testing.T) {
	ts, _ := setup(t)
	res, err := http.Post(ts.URL+"/api/join", "application/json", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("POST without header = %d", res.StatusCode)
	}
}

func TestSheetsAndShare(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws1, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws1, "A")
	b := joined(t, ts, st, ws1, "B")
	other := joined(t, ts, st, ws2, "X")

	var sh struct {
		ID     int64
		Rev    int64
		Name   string
		Chords []map[string]any
	}
	code := a.do("POST", "/api/sheets", map[string]any{"name": "Set", "chords": []any{grip("C")}}, &sh)
	if code != 201 || sh.Rev != 1 || len(sh.Chords) != 1 {
		t.Fatalf("create = %d %+v", code, sh)
	}
	id := "/api/sheets/" + itoa(sh.ID)

	// Other workspaces can't see it.
	if code := other.do("GET", id, nil, nil); code != 404 {
		t.Fatalf("cross-workspace get = %d", code)
	}
	var list []any
	other.do("GET", "/api/sheets", nil, &list)
	if len(list) != 0 {
		t.Fatalf("cross-workspace list = %v", list)
	}

	// B saves on rev 1; A's save on rev 1 is then stale and gets the current sheet back.
	if code := b.do("PUT", id, map[string]any{"name": "Set B", "chords": []any{grip("C"), grip("G")}, "rev": 1}, &sh); code != 200 || sh.Rev != 2 {
		t.Fatalf("put B = %d %+v", code, sh)
	}
	var conflict struct {
		Error   string
		Current struct {
			Name string
			Rev  int64
		}
	}
	if code := a.do("PUT", id, map[string]any{"name": "Set A", "chords": []any{}, "rev": 1}, &conflict); code != 409 ||
		conflict.Current.Name != "Set B" || conflict.Current.Rev != 2 {
		t.Fatalf("stale put = %d %+v", code, conflict)
	}

	// Validation.
	bad := grip("C")
	bad["b"] = 99
	if code := a.do("POST", "/api/sheets", map[string]any{"name": "x", "chords": []any{bad}}, nil); code != 400 {
		t.Fatalf("invalid grip = %d", code)
	}

	// Share link works without login, and dies with the sheet.
	var link struct{ Token, Path string }
	a.do("POST", id+"/share", nil, &link)
	anon := newClient(t, ts.URL)
	var shared struct {
		Kind  string
		Sheet struct {
			Name   string
			Chords []any
		}
	}
	if code := anon.do("GET", "/api/s/"+link.Token, nil, &shared); code != 200 || shared.Sheet.Name != "Set B" || len(shared.Sheet.Chords) != 2 {
		t.Fatalf("shared = %d %+v", code, shared)
	}
	if code := a.do("DELETE", id+"?rev=1", nil, nil); code != 409 {
		t.Fatalf("stale delete = %d", code)
	}
	if code := a.do("DELETE", id+"?rev=2", nil, nil); code != 204 {
		t.Fatalf("delete = %d", code)
	}
	if code := anon.do("GET", "/api/s/"+link.Token, nil, nil); code != 404 {
		t.Fatalf("shared after delete = %d", code)
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

func TestSessionCookieSlidesAndSecureBehindCloudflare(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	tok, _ := st.CreateSetup(ctx, ws, time.Hour)

	req, _ := http.NewRequest("POST", ts.URL+"/api/join", strings.NewReader(`{"token":"`+tok+`","name":"A","age16":true}`))
	req.Header.Set("X-Akkoord", "1")
	req.Header.Set("CF-Visitor", `{"scheme":"https"}`)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	var sess *http.Cookie
	for _, c := range res.Cookies() {
		if c.Name == sessionCookie {
			sess = c
		}
	}
	if sess == nil || !sess.Secure || !sess.HttpOnly {
		t.Fatalf("session cookie = %+v", sess)
	}

	get := func() *http.Response {
		req, _ := http.NewRequest("GET", ts.URL+"/api/me", nil)
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: sess.Value})
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res
	}
	if res := get(); len(res.Cookies()) != 0 || res.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("fresh session: cookies=%v cache=%q", res.Cookies(), res.Header.Get("Cache-Control"))
	}
	st.DB.Exec(`UPDATE sessions SET last_seen_at = last_seen_at - 2*86400`)
	if res := get(); len(res.Cookies()) != 1 || res.Cookies()[0].MaxAge < 300*86400 {
		t.Fatalf("stale session not renewed: %v", res.Cookies())
	}
}

func TestDeviceLinksAndRemoval(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Band")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")

	// Anna makes a device link; a second device joins as Anna, no name needed.
	var dl struct{ Token string }
	if code := a.do("POST", "/api/devices", nil, &dl); code != 200 {
		t.Fatalf("device link = %d", code)
	}
	phone := newClient(t, ts.URL)
	var info struct {
		Workspace store.Workspace
		Member    string
	}
	phone.do("GET", "/api/invites/"+dl.Token, nil, &info)
	if info.Member != "" {
		t.Fatalf("device link info = %+v", info)
	}
	var me store.Member
	deviceJoin(t, phone, dl.Token)
	if code := phone.do("GET", "/api/me", nil, &me); code != 200 || me.DisplayName != "Anna" {
		t.Fatalf("device join = %d %+v", code, me)
	}
	var ms []store.Member
	a.do("GET", "/api/members", nil, &ms)
	if len(ms) != 2 {
		t.Fatalf("device link created a member: %+v", ms)
	}
	// Single use.
	if code := newClient(t, ts.URL).do("POST", "/api/join", map[string]string{"token": dl.Token}, nil); code != 404 {
		t.Fatalf("reused device link = %d", code)
	}
	// A band invite still needs a name.
	inv, _ := st.CreateSetup(ctx, ws, time.Hour)
	if code := newClient(t, ts.URL).do("POST", "/api/join", map[string]string{"token": inv}, nil); code != 400 {
		t.Fatalf("nameless band join = %d", code)
	}

	// Bas removes Anna: both her devices are logged out, her history keeps her name.
	var d songDoc
	a.do("POST", "/api/songs", map[string]string{"body": "Title: X\n"}, &d)
	if code := b.do("DELETE", "/api/members/"+itoa(me.ID), nil, nil); code != 204 {
		t.Fatalf("remove = %d", code)
	}
	for _, c := range []*client{a, phone} {
		if code := c.do("GET", "/api/me", nil, nil); code != 401 {
			t.Fatalf("removed member still logged in: %d", code)
		}
	}
	b.do("GET", "/api/members", nil, &ms)
	if len(ms) != 1 {
		t.Fatalf("members after removal = %+v", ms)
	}
	var revs []store.Revision
	b.do("GET", "/api/songs/"+itoa(d.ID)+"/revisions", nil, &revs)
	if len(revs) != 1 || revs[0].Author != "Anna" {
		t.Fatalf("history lost author: %+v", revs)
	}
}
