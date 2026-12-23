package server

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The owner's own numbers (DESIGN §7.0.5): lids read the follower total,
// and on the release the people who listened (E83). A file request counts
// nothing: a start of the file, a seek, a crawler and the band's own
// players (E17's cases) leave release_listens at zero. Only the player's
// report after a real listen counts, once per account, ever; the band's own
// lids and invallers never; a crawler never.
func TestReleaseListens(t *testing.T) {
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
	listened := func() int {
		t.Helper()
		var v struct{ Listened *int }
		want(t, f.a.do("GET", "/api/releases/"+id, nil, &v), 200)
		if v.Listened == nil {
			t.Fatal("the lid gets no listen count")
		}
		return *v.Listened
	}
	report := func(c *client, ua string) int {
		t.Helper()
		code, _, _ := c.raw("POST", "/api/releases/"+id+"/listen", nil, map[string]string{"User-Agent": ua})
		return code
	}

	// File requests: a start, a restart, a seek, the aanhang, the band's
	// own lid, a crawler, a download.
	play(f.other, nil)
	play(f.other, map[string]string{"Range": "bytes=0-15"})
	play(f.other, map[string]string{"Range": "bytes=10-"})
	play(f.fan, map[string]string{"Range": "bytes=0-"})
	play(f.a, nil)
	bot := joined(t, f.ts, f.st, mustWorkspace(t, f.st, "Five"), "Robot")
	play(bot, map[string]string{"User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)"})
	if n := listened(); n != 0 {
		t.Fatalf("file requests counted %d listens", n)
	}

	// The player's report: a listener of another band counts once, ever.
	for i := 0; i < 3; i++ {
		if code := report(f.other, browserUA); code != 204 {
			t.Fatalf("listen = %d", code)
		}
	}
	if n := listened(); n != 1 {
		t.Fatalf("one listener reporting three times = %d, want 1", n)
	}
	// The aanhang counts; the band's own lids, an invaller and a crawler never.
	want(t, f.a.do("PUT", "/api/members/"+itoa(memberID(t, f.c))+"/tier", map[string]string{"tier": "invaller"}, nil), 200)
	for _, c := range []*client{f.fan, f.a, f.b, f.c} {
		if code := report(c, browserUA); code != 204 {
			t.Fatalf("listen = %d", code)
		}
	}
	report(bot, "Mozilla/5.0 (compatible; Googlebot/2.1)")
	if n := listened(); n != 2 {
		t.Fatalf("after the aanhang, two lids, an invaller and a crawler = %d, want 2", n)
	}
	// Someone who may not hear it is not counted (and learns nothing).
	if code := report(f.banned, browserUA); code != 404 {
		t.Fatalf("a blocked band's listen = %d, want 404", code)
	}
	if code := report(f.out, browserUA); code != 401 {
		t.Fatalf("signed out on the app route = %d, want 401", code)
	}
	if n := listened(); n != 2 {
		t.Fatalf("after refused reports = %d", n)
	}

	// Never who: the numbers carry the follower total only; release_listeners
	// is read for nothing but the second report.
	code, body, _ := f.a.raw("GET", "/api/band/numbers", nil, nil)
	var o map[string]any
	if code != 200 || json.Unmarshal(body, &o) != nil || len(o) != 1 || o["followers"] != float64(1) {
		t.Fatalf("numbers = %d %s, want only {followers:1}", code, body)
	}
	want(t, f.other.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]any{"on": true}, nil), 200)
	if want(t, f.b.do("GET", "/api/band/numbers", nil, &o), 200); o["followers"] != float64(2) {
		t.Fatalf("followers for the second lid = %v, want 2", o)
	}
	for _, path := range []string{"/api/band/overzicht", "/api/band/releases", "/api/releases/" + id} {
		code, body, _ := f.a.raw("GET", path, nil, nil)
		if s := string(body); code != 200 || strings.Contains(s, "Olga") || strings.Contains(s, "Fan") && path != "/api/band/overzicht" || strings.Contains(s, "plays") {
			t.Errorf("%s = %d names a listener or a play count: %s", path, code, body)
		}
	}
	// The count is the owner's: lids only, on the release and the band's list.
	var list struct {
		Releases []struct {
			ID       int64
			Listened *int
		}
	}
	want(t, f.a.do("GET", "/api/band/releases", nil, &list), 200)
	if len(list.Releases) != 1 || list.Releases[0].Listened == nil || *list.Releases[0].Listened != 2 {
		t.Fatalf("the band's list = %+v", list)
	}
	for name, c := range map[string]*client{"invaller": f.c, "aanhang": f.fan, "other band": f.other} {
		code, body, _ := c.raw("GET", "/api/releases/"+id, nil, nil)
		if code != 200 || strings.Contains(string(body), "listened") {
			t.Errorf("%s reads the count: %d %s", name, code, body)
		}
	}
	for name, c := range map[string]*client{"invaller": f.c, "aanhang": f.fan} {
		if code := c.do("GET", "/api/band/numbers", nil, nil); code != 403 {
			t.Errorf("%s = %d, want 403", name, code)
		}
	}

	// Deleting the account forgets that it listened; the count stays.
	want(t, f.fan.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen"}, nil), 200)
	var marks int
	f.st.DB.QueryRow(`SELECT count(*) FROM release_listeners WHERE release_id = ?`, mustInt(t, id)).Scan(&marks)
	if marks != 1 || listened() != 2 {
		t.Fatalf("after deleting the aanhang: marks %d, count %d; want 1 and 2", marks, listened())
	}
}

// A release planned for later and a withdrawn one count nothing; a
// musician never counts on their own channel, others do.
func TestReleaseListensOwnChannel(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"name": "Rood", "on": true, "instruments": []string{"gitaar"}, "region": "utrecht", "genres": []string{"Folk"}}, nil), 200)
	rec := cardUpload(t, f.a, "Eerste lied", fakeMP3(750))
	cardRecReady(t, f.a, rec.ID)
	var x releaseView
	want(t, f.a.do("POST", "/api/me/releases", obj{"recording": rec.ID, "own_work": true}, &x), 201)
	id := itoa(x.ID)
	for _, c := range []*client{f.a, f.a, f.other, f.other} {
		if code, _, _ := c.raw("POST", "/api/releases/"+id+"/listen", nil, map[string]string{"User-Agent": browserUA}); code != 204 {
			t.Fatalf("listen = %d", code)
		}
	}
	var mine struct {
		Releases []releaseView
	}
	want(t, f.a.do("GET", "/api/me/releases", nil, &mine), 200)
	if len(mine.Releases) != 1 || mine.Releases[0].Listened == nil || *mine.Releases[0].Listened != 1 || mine.Releases[0].ListenSince != 0 {
		t.Fatalf("Ik → Mijn opnames = %+v", mine.Releases)
	}

	// Planned for later: not out yet, nothing counts.
	code, rel := f.release(map[string]any{"recording": f.take, "title": "Later", "audience": "scene", "release_at": time.Now().Add(48 * time.Hour).UnixMilli()})
	if code != 201 {
		t.Fatalf("planned = %d %v", code, rel)
	}
	later := mustInt(t, relID(rel))
	f.other.raw("POST", "/api/releases/"+relID(rel)+"/listen", nil, map[string]string{"User-Agent": browserUA})
	if n, _ := f.st.Listens(context.Background(), later); n != 0 {
		t.Fatalf("a planned release counted %d", n)
	}
}

// A release that was out before counting began says since when it counts
// (the migration's row); one released after counts from its release.
func TestReleaseListensSince(t *testing.T) {
	f := newReleaseFixture(t)
	_, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "audience": "scene"})
	id := mustInt(t, relID(rel))
	var v releaseView
	want(t, f.a.do("GET", "/api/releases/"+relID(rel), nil, &v), 200)
	if v.Listened == nil || *v.Listened != 0 || v.ListenSince != 0 {
		t.Fatalf("a new release: %+v %d", v.Listened, v.ListenSince)
	}
	later := v.ReleasedAt + 86_400_000
	if _, err := f.st.DB.Exec(`INSERT INTO release_listens(release_id, people, since) VALUES (?, 4, ?)`, id, later); err != nil {
		t.Fatal(err)
	}
	want(t, f.a.do("GET", "/api/releases/"+relID(rel), nil, &v), 200)
	if *v.Listened != 4 || v.ListenSince != later {
		t.Fatalf("counted after the release: %d since %d, want 4 since %d", *v.Listened, v.ListenSince, later)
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

// A visitor without an account on the public page: the file, the feed and a
// link preview count nothing; the page's report counts once per address per
// hour (the browser itself remembers it sent one), only from the page
// (same origin, X-Akkoord), never from a crawler, and a signed-in visitor
// counts as their account. The page and the embed carry the report under
// a hash in their policy.
func TestReleaseListensPublic(t *testing.T) {
	f := newPublicFixture(t)
	_, page, h := pubGet(t, f.ts.URL+f.pub, nil)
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
	id := mustInt(t, f.id)
	count := func() int { n, _ := f.st.Listens(context.Background(), id); return n }
	if n := count(); n != 0 {
		t.Fatalf("file requests counted %d", n)
	}
	listen := f.pub + "/listen"
	if !strings.Contains(page, `data-listen="`+listen+`"`) || !strings.Contains(page, releaseListenJS[:40]) || !strings.Contains(h.Get("Content-Security-Policy"), scriptHash(releaseListenJS)) {
		t.Fatalf("the page lacks the listen report: %s\n%s", h.Get("Content-Security-Policy"), page)
	}
	_, embed, eh := pubGet(t, f.ts.URL+f.pub+"/embed", nil)
	if !strings.Contains(embed, `data-listen="`+listen+`"`) || !strings.Contains(eh.Get("Content-Security-Policy"), scriptHash(releaseListenJS)) || strings.Contains(eh.Get("Content-Security-Policy"), scriptHash(releasePlayerJS)) {
		t.Fatalf("the embed: %s\n%s", eh.Get("Content-Security-Policy"), embed)
	}
	post := func(hdr map[string]string) int {
		t.Helper()
		req, _ := http.NewRequest("POST", f.ts.URL+listen, nil)
		req.Header.Set("User-Agent", browserUA)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if code := post(nil); code != 403 {
		t.Fatalf("without the page's header = %d", code)
	}
	if code := post(map[string]string{"X-Akkoord": "1", "Sec-Fetch-Site": "cross-site"}); code != 403 {
		t.Fatalf("from another site = %d", code)
	}
	if code := post(map[string]string{"X-Akkoord": "1", "User-Agent": "facebookexternalhit/1.1"}); code != 204 || count() != 0 {
		t.Fatalf("a link preview = %d, count %d", code, count())
	}
	for i := 0; i < 2; i++ {
		if code := post(map[string]string{"X-Akkoord": "1", "Sec-Fetch-Site": "same-origin"}); code != 204 {
			t.Fatalf("listen = %d", code)
		}
	}
	if n := count(); n != 1 {
		t.Fatalf("one address twice in the hour = %d, want 1", n)
	}
	// Signed in on the public page: their account, once with the app.
	for i := 0; i < 2; i++ {
		if code, _, _ := f.other.raw("POST", listen, nil, map[string]string{"User-Agent": browserUA}); code != 204 {
			t.Fatalf("signed-in public listen = %d", code)
		}
	}
	f.other.raw("POST", "/api/releases/"+f.id+"/listen", nil, map[string]string{"User-Agent": browserUA})
	// The band's own lid on its own public page.
	f.a.raw("POST", listen, nil, map[string]string{"User-Agent": browserUA})
	if n := count(); n != 2 {
		t.Fatalf("after a signed-in visitor (page and app) and the band's lid = %d, want 2", n)
	}
	// Withdrawn: the same 404 as the page.
	want(t, f.a.do("PUT", "/api/band/releases/"+f.id, map[string]any{"state": "withdrawn"}, nil), 200)
	if code := post(map[string]string{"X-Akkoord": "1"}); code != 404 {
		t.Fatalf("withdrawn = %d", code)
	}
}
