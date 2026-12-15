package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

type settingsDoc struct {
	Rev      int64          `json:"rev"`
	Settings map[string]any `json:"settings"`
}

func TestMemberSettings(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")

	// Nothing saved yet: rev 0, empty object.
	var doc settingsDoc
	if code := a.do("GET", "/api/me/settings", nil, &doc); code != 200 || doc.Rev != 0 || len(doc.Settings) != 0 {
		t.Fatalf("empty settings = %d %+v", code, doc)
	}
	// First save names rev 0 (seeding from a device's old local settings).
	if code := a.do("PUT", "/api/me/settings", map[string]any{"rev": 0, "settings": map[string]any{"lefty": true, "theme": "dark"}}, &doc); code != 200 || doc.Rev != 1 {
		t.Fatalf("seed = %d %+v", code, doc)
	}
	// A second device of the same member sees it; another member does not.
	a2 := newClient(t, ts.URL)
	a2.c.Jar = a.c.Jar
	doc = settingsDoc{}
	a2.do("GET", "/api/me/settings", nil, &doc)
	if doc.Rev != 1 || doc.Settings["lefty"] != true || doc.Settings["theme"] != "dark" {
		t.Fatalf("read back = %+v", doc)
	}
	doc = settingsDoc{}
	b.do("GET", "/api/me/settings", nil, &doc)
	if doc.Rev != 0 || len(doc.Settings) != 0 {
		t.Fatalf("other member sees settings: %+v", doc)
	}
	// A stale save is refused with the current document, so the client can merge.
	var cur settingsDoc
	if code := a.do("PUT", "/api/me/settings", map[string]any{"rev": 0, "settings": map[string]any{"lefty": false}}, &cur); code != 409 || cur.Rev != 1 || cur.Settings["theme"] != "dark" {
		t.Fatalf("stale save = %d %+v", code, cur)
	}
	if code := a.do("PUT", "/api/me/settings", map[string]any{"rev": 1, "settings": map[string]any{"lefty": false, "theme": "dark"}}, &doc); code != 200 || doc.Rev != 2 {
		t.Fatalf("save on current rev = %d %+v", code, doc)
	}
	// Only JSON objects, bounded in size; the CSRF header is required.
	for _, bad := range []any{[]int{1}, "x", nil, map[string]any{"big": strings.Repeat("x", maxSettings)}} {
		if code := a.do("PUT", "/api/me/settings", map[string]any{"rev": 2, "settings": bad}, nil); code != 400 {
			t.Fatalf("bad settings %T = %d", bad, code)
		}
	}
	if res := a.rawT("PUT", "/api/me/settings", "application/json", []byte(`{"rev":2,"settings":{}}`), map[string]string{"X-Akkoord": ""}); res.StatusCode != 403 {
		t.Fatalf("without CSRF header = %d", res.StatusCode)
	}
	if code := newClient(t, ts.URL).do("GET", "/api/me/settings", nil, nil); code != 401 {
		t.Fatalf("anonymous = %d", code)
	}
}

func TestBandProfile(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	ws2, _ := st.CreateWorkspace(ctx, "Two")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bas")
	x := joined(t, ts, st, ws2, "X")

	var band store.Band
	if code := a.do("GET", "/api/band", nil, &band); code != 200 || band.Name != "One" || band.Bio != "" || band.Logo != 0 {
		t.Fatalf("band = %d %+v", code, band)
	}
	// Any member edits the profile; name and bio are cleaned.
	bio := "Wij spelen\r\n\r\n\r\n\r\nvan alles.\x07"
	if code := b.do("PATCH", "/api/band", map[string]any{"name": "  De Nieuwe  ", "bio": bio}, &band); code != 200 {
		t.Fatalf("patch = %d", code)
	}
	if band.Name != "De Nieuwe" || band.Bio != "Wij spelen\n\nvan alles." {
		t.Fatalf("cleaned = %+v", band)
	}
	if code := a.do("PATCH", "/api/band", map[string]any{"name": "   "}, nil); code != 400 {
		t.Fatalf("empty name = %d", code)
	}
	// Bio only leaves the name alone; the new name shows in /api/me.
	a.do("PATCH", "/api/band", map[string]any{"bio": strings.Repeat("é", 700)}, &band)
	if band.Name != "De Nieuwe" || len([]rune(band.Bio)) != 600 {
		t.Fatalf("bio only = %q, %d runes", band.Name, len([]rune(band.Bio)))
	}
	var me store.Member
	a.do("GET", "/api/me", nil, &me)
	if me.Workspace.Name != "De Nieuwe" {
		t.Fatalf("me workspace = %+v", me.Workspace)
	}
	// Another band is untouched.
	var other store.Band
	x.do("GET", "/api/band", nil, &other)
	if other.Name != "Two" || other.Bio != "" {
		t.Fatalf("other band = %+v", other)
	}

	// Logo: same limits as avatars, versioned, band members only.
	img := pngBytes(t)
	if res := a.rawT("PUT", "/api/band/logo", "image/png", []byte("<svg/>"), nil); res.StatusCode != 415 {
		t.Fatalf("non-image logo = %d", res.StatusCode)
	}
	big := append(append([]byte{}, img...), make([]byte, maxAvatar)...)
	if res := a.rawT("PUT", "/api/band/logo", "image/png", big, nil); res.StatusCode != 413 {
		t.Fatalf("big logo = %d", res.StatusCode)
	}
	var up struct{ Logo int64 }
	readBody(t, a.rawT("PUT", "/api/band/logo", "image/png", img, nil), &up)
	if up.Logo == 0 {
		t.Fatal("no logo version")
	}
	b.do("GET", "/api/band", nil, &band)
	if band.Logo != up.Logo {
		t.Fatalf("band logo version = %d, want %d", band.Logo, up.Logo)
	}
	res := b.rawT("GET", "/api/band/logo?v="+itoa(up.Logo), "", nil, nil)
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !bytes.Equal(got, img) || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("get logo = %d %q", res.StatusCode, res.Header.Get("Cache-Control"))
	}
	if res := x.rawT("GET", "/api/band/logo", "", nil, nil); res.StatusCode != 404 {
		t.Fatalf("other band's logo = %d", res.StatusCode)
	}
	if res := newClient(t, ts.URL).rawT("GET", "/api/band/logo", "", nil, nil); res.StatusCode != 401 {
		t.Fatalf("anonymous logo = %d", res.StatusCode)
	}
	if res := b.rawT("DELETE", "/api/band/logo", "", nil, nil); res.StatusCode != 204 {
		t.Fatalf("delete logo = %d", res.StatusCode)
	}
	if res := a.rawT("GET", "/api/band/logo", "", nil, nil); res.StatusCode != 404 {
		t.Fatalf("deleted logo = %d", res.StatusCode)
	}

	// Members carry their join time (the gallery marks new members).
	var ms []store.Member
	a.do("GET", "/api/members", nil, &ms)
	if len(ms) != 2 || ms[0].Joined == 0 {
		t.Fatalf("members = %+v", ms)
	}
	raw, _ := json.Marshal(ms[0])
	if !strings.Contains(string(raw), `"joined":`) {
		t.Fatalf("members JSON lacks joined: %s", raw)
	}
}

func TestLiveTopics(t *testing.T) {
	for p, want := range map[string]string{"/api/band": "band", "/api/band/logo": "band", "/api/me/settings": "settings", "/api/me": ""} {
		if got := topicOf(p); got != want {
			t.Errorf("topicOf(%q) = %q, want %q", p, got, want)
		}
	}
}
