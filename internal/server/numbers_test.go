package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The owner's own numbers after E17 (DESIGN §7.0.5): lids read the
// follower total and nothing about plays. A start of the file by a
// listener of another band, the aanhang, a seek, a crawler and the band's
// own players count nothing, and no response (numbers, overview, release)
// carries a play count until the rule for a real listen is built.
func TestReleasePlaysHidden(t *testing.T) {
	f := newReleaseFixture(t)
	code, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "audience": "scene"})
	if code != 201 {
		t.Fatalf("release = %d %v", code, rel)
	}
	id := relID(rel)
	audio := "/api/releases/" + id + "/audio"
	play := func(c *client, hdr map[string]string) {
		t.Helper()
		h := map[string]string{"User-Agent": browserUA}
		for k, v := range hdr {
			h[k] = v
		}
		if code, _, _ := c.raw("GET", audio, nil, h); code != 200 && code != 206 {
			t.Fatalf("play = %d", code)
		}
	}
	play(f.other, nil)
	play(f.other, map[string]string{"Range": "bytes=0-15"})
	play(f.other, map[string]string{"Range": "bytes=10-"})
	play(f.fan, map[string]string{"Range": "bytes=0-"})
	play(f.a, nil)
	bot := joined(t, f.ts, f.st, mustWorkspace(t, f.st, "Five"), "Robot")
	play(bot, map[string]string{"User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)"})

	var n int
	if err := f.st.DB.QueryRow(`SELECT count(*) FROM release_plays`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("release_plays rows = %d %v, want none", n, err)
	}

	// The numbers: the follower total only. The aanhang follows from joining.
	code, body, _ := f.a.raw("GET", "/api/band/numbers", nil, nil)
	var o map[string]any
	if code != 200 || json.Unmarshal(body, &o) != nil || len(o) != 1 || o["followers"] != float64(1) {
		t.Fatalf("numbers = %d %s, want only {followers:1}", code, body)
	}
	want(t, f.other.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]any{"on": true}, nil), 200)
	if want(t, f.b.do("GET", "/api/band/numbers", nil, &o), 200); o["followers"] != float64(2) {
		t.Fatalf("followers for the second lid = %v, want 2", o)
	}
	if s := string(body); strings.Contains(s, "Olga") || strings.Contains(s, "Two") || strings.Contains(s, "127.0.0.1") {
		t.Fatalf("the numbers name a listener or follower: %s", s)
	}

	// No play count rides along on the overview or the release itself.
	for _, path := range []string{"/api/band/overzicht", "/api/band/releases", "/api/releases/" + id} {
		code, body, _ := f.a.raw("GET", path, nil, nil)
		if code != 200 || strings.Contains(string(body), "plays") {
			t.Errorf("%s = %d carries plays: %s", path, code, body)
		}
	}

	// Only lids.
	want(t, f.a.do("PUT", "/api/members/"+itoa(memberID(t, f.c))+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	for name, c := range map[string]*client{"invaller": f.c, "aanhang": f.fan} {
		if code := c.do("GET", "/api/band/numbers", nil, nil); code != 403 {
			t.Errorf("%s = %d, want 403", name, code)
		}
	}
	var other map[string]any
	if want(t, f.other.do("GET", "/api/band/numbers", nil, &other), 200); other["followers"] != float64(0) {
		t.Errorf("another band reads band One's numbers: %v", other)
	}
}

// browserUA: a listener's browser (Go's own client reads as a fetch tool).
const browserUA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

func mustWorkspace(t *testing.T, st *store.Store, name string) int64 {
	t.Helper()
	ws, err := st.CreateWorkspace(context.Background(), name)
	if err != nil {
		t.Fatal(err)
	}
	return ws
}

func mustInt(t *testing.T, s string) int64 {
	t.Helper()
	var n int64
	if err := json.Unmarshal([]byte(s), &n); err != nil {
		t.Fatal(err)
	}
	return n
}

// A visitor without an account on the public page plays the file and the
// feed: nothing is counted.
func TestReleasePlaysPublic(t *testing.T) {
	f := newPublicFixture(t)
	_, page, _ := pubGet(t, f.ts.URL+f.pub, nil)
	var audio string
	for _, l := range srcRe.FindAllStringSubmatch(page, -1) {
		if strings.Contains(l[1], "/audio?") {
			audio = strings.ReplaceAll(l[1], "&amp;", "&")
		}
	}
	if audio == "" {
		t.Fatalf("no audio link on %s", page)
	}
	for _, ua := range []string{browserUA, browserUA, "facebookexternalhit/1.1"} {
		if code, _, _ := pubGet(t, f.ts.URL+audio, map[string]string{"User-Agent": ua}); code != 200 {
			t.Fatalf("public audio = %d", code)
		}
	}
	var n int
	if err := f.st.DB.QueryRow(`SELECT count(*) FROM release_plays`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("public plays rows = %d %v, want none", n, err)
	}
}
