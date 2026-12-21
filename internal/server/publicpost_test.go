package server

import (
	"context"
	"encoding/xml"
	"net/url"
	"strings"
	"testing"
	"time"
)

// A public post (U47): a lid writes for "Iedereen, ook zonder account"; the
// post gets a page without script under the band's public page, a line
// under Berichten and an item in the feed. Never replies, song text or a
// count; the page switch, the band's removal, a hide by beheer and a
// release that is no longer public take it down at once; Melden works on it.
func TestPublicPost(t *testing.T) {
	f := newPublicFixture(t)
	base, a := f.ts.URL, f.a

	// No line of the band's songs in a public post (lyrics are never public),
	// also not of a song the post does not announce.
	var refused map[string]any
	if code := a.do("POST", "/api/band/posts", map[string]any{"body": "Meezingen: " + lyricLine, "audience": "public"}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("a public post with a lyric line = %d %v", code, refused)
	}
	// Nor one for everyone signed in (other bands, PERSONAS §1); a post for
	// the band's aanhang alone may (it stays within the band's circle).
	if code := a.do("POST", "/api/band/posts", map[string]any{"body": "Binnen: " + lyricLine, "audience": "scene"}, &refused); code != 400 || refused["lyrics"] != true {
		t.Fatalf("a scene post with a lyric line = %d %v", code, refused)
	}
	f.post(t, map[string]any{"body": "Binnen: " + lyricLine, "audience": "aanhang"})

	p := f.post(t, map[string]any{"body": "Zaterdag spelen we in de Kade.\nKom langs!", "audience": "public", "replies": "on", "as_band": false})
	path := "/p/" + f.slug + "/bericht/" + itoa(p.ID)
	if p.Audience != "public" || p.Public != path {
		t.Fatalf("public post = %+v, want public %s", p, path)
	}
	// Someone replies in the app: never on the public page.
	want(t, f.other.do("POST", "/api/convs/"+itoa(p.ID)+"/messages", map[string]any{"text": "Ik kom zeker kijken"}, nil), 201)

	code, page, h := pubGet(t, base+path, nil)
	if code != 200 || !strings.Contains(page, "Zaterdag spelen we in de Kade.") || !strings.Contains(page, `id="melden"`) || !strings.Contains(page, "/feed.rss") {
		t.Fatalf("post page = %d %.300s", code, page)
	}
	if strings.Contains(page, "<script") || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") || h.Get("X-Robots-Tag") == "" {
		t.Fatalf("post page has a script or a loose policy: %s / %s", h.Get("Content-Security-Policy"), h.Get("X-Robots-Tag"))
	}
	for _, bad := range []string{"Ik kom zeker kijken", "Olga", "Anna", lyricLine, "reactie", "http://", "https://"} {
		if strings.Contains(page, bad) && !(bad == "reactie" && strings.Contains(page, "Reageren kan in Akkoord")) {
			if bad == "http://" || bad == "https://" {
				// Only the page's own address in its meta tags.
				for _, m := range strings.Split(page, `"`) {
					if (strings.HasPrefix(m, "http://") || strings.HasPrefix(m, "https://")) && !strings.HasPrefix(m, base) {
						t.Errorf("external address on the post page: %s", m)
					}
				}
				continue
			}
			t.Errorf("post page shows %q", bad)
		}
	}
	// The writer's name only once they show it on the band page.
	if !strings.Contains(page, `id="author">One<`) {
		t.Fatalf("author before the name is shown: %.400s", page)
	}

	// On the band page and in the feed.
	_, band, _ := pubGet(t, base+"/p/"+f.slug, nil)
	if !strings.Contains(band, `id="berichten"`) || !strings.Contains(band, path) || strings.Contains(band, "Binnen:") {
		t.Fatalf("band page Berichten: %.200s", band)
	}
	_, feed, _ := pubGet(t, base+"/p/"+f.slug+"/feed.rss", nil)
	var doc struct {
		Items []struct {
			Title       string `xml:"title"`
			Link        string `xml:"link"`
			Description string `xml:"description"`
			GUID        string `xml:"guid"`
		} `xml:"channel>item"`
	}
	if err := xml.Unmarshal([]byte(feed), &doc); err != nil {
		t.Fatal(err)
	}
	var post, rel bool
	for _, it := range doc.Items {
		if strings.HasPrefix(it.GUID, "post-") {
			post = it.Title == "Zaterdag spelen we in de Kade." && strings.HasSuffix(it.Link, path) && strings.Contains(it.Description, "Kom langs!")
		}
		rel = rel || strings.HasPrefix(it.GUID, "release-")
		if strings.Contains(it.Description, "Ik kom zeker kijken") || strings.Contains(it.Description, lyricLine) {
			t.Fatalf("feed item %+v", it)
		}
	}
	if !post || !rel || doc.Items[0].Title != "Zaterdag spelen we in de Kade." {
		t.Fatalf("feed items = %+v", doc.Items)
	}

	// Aanhang and scene posts stay off the public side.
	fans := f.post(t, map[string]any{"body": "Alleen voor de aanhang.", "audience": "aanhang"})
	if fans.Public != "" {
		t.Fatalf("aanhang post has a public page: %s", fans.Public)
	}
	if c, _, _ := pubGet(t, base+"/p/"+f.slug+"/bericht/"+itoa(fans.ID), nil); c != 404 {
		t.Fatalf("aanhang post publicly = %d", c)
	}
	if c, _, _ := pubGet(t, base+"/p/"+f.slug+"/bericht/abc", nil); c != 404 {
		t.Fatalf("a bad id = %d", c)
	}

	// Anna shows her name: the post names her.
	if code := a.do("PUT", "/api/band/page/name", map[string]any{"on": true}, nil); code != 200 && code != 204 {
		t.Fatalf("show my name = %d", code)
	}
	byName := f.post(t, map[string]any{"body": "Nieuwe nummers klaar.", "audience": "public"})
	if _, pg, _ := pubGet(t, base+byName.Public, nil); !strings.Contains(pg, "Anna · One") {
		t.Fatalf("a member who shows her name: %.400s", pg)
	}

	// Melden on a public post lands in Beheer; hiding it takes the page down.
	secret := f.st.RequestSecret(context.Background())
	form := url.Values{"token": {noticeFormToken(secret, time.Now().Add(-20*time.Second).Unix())}, "u": {base + path}, "category": {"anders"},
		"explanation": {"Dit klopt niet."}, "name": {"Mila Voorbeeld"}, "contact": {"mila@example.org"}, "good_faith": {"1"}}
	if c, loc, body := postNotice(t, base, form); c != 303 || !strings.HasPrefix(loc, "/melden/") {
		t.Fatalf("notice on a post = %d %s %.300s", c, loc, body)
	}
	var kind string
	var target int64
	f.st.DB.QueryRow(`SELECT n.target_kind, r.target_id FROM public_notices n JOIN reports r ON r.id = n.report_id`).Scan(&kind, &target)
	if kind != "post" || target != p.Message {
		t.Fatalf("notice = %s %d, want post %d", kind, target, p.Message)
	}
	adm := joined(t, f.ts, f.st, func() int64 { ws, _ := f.st.CreateWorkspace(context.Background(), "Beheer"); return ws }(), "Admin")
	makeAdmin(t, f.st, adm)
	var queue []struct{ ID int64 }
	want(t, adm.do("GET", "/api/admin/reports", nil, &queue), 200)
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(queue[0].ID), map[string]any{"action": "hide", "reason": "klopt niet"}, nil), 204)
	if c, _, _ := pubGet(t, base+path, nil); c != 404 {
		t.Fatalf("hidden post = %d", c)
	}
	if _, feed, _ := pubGet(t, base+"/p/"+f.slug+"/feed.rss", nil); strings.Contains(feed, "Zaterdag spelen") {
		t.Fatal("a hidden post stays in the feed")
	}

	// A public post that announces a release follows the release.
	want(t, a.do("PUT", "/api/band/releases/"+f.id, map[string]any{"state": "withdrawn"}, nil), 200)
	code, rel2 := f.release(map[string]any{"recording": f.take, "title": "Tweede", "audience": "public", "rights": true, "own_work": true, "post": ""})
	if code != 201 {
		t.Fatalf("second release = %d %v", code, rel2)
	}
	{
		pp, _ := rel2["post"].(string)
		pid := pp[strings.LastIndex(pp, "/")+1:]
		var pg postPage
		want(t, a.do("GET", "/api/posts/"+pid, nil, &pg), 200)
		if pg.Post.Audience != "public" || pg.Post.Public == "" {
			t.Fatalf("announcing post of a public release = %+v", pg.Post)
		}
		want(t, a.do("PUT", "/api/band/releases/"+relID(rel2), map[string]any{"state": "withdrawn"}, nil), 200)
		if c, _, _ := pubGet(t, base+pg.Post.Public, nil); c != 404 {
			t.Fatalf("post of a withdrawn release = %d", c)
		}
	}

	// The band's removal by beheer, and the page switch, take it all down.
	ok := byName.Public
	if _, err := f.st.DB.Exec(`INSERT INTO mod_hidden(kind, target_id, reason, at) VALUES ('band', ?, 'x', 1)`, f.ws); err != nil {
		t.Fatal(err)
	}
	if c, _, _ := pubGet(t, base+ok, nil); c != 404 {
		t.Fatalf("post of a band hidden by beheer = %d", c)
	}
	f.st.DB.Exec(`DELETE FROM mod_hidden WHERE kind = 'band'`)
	if c, _, _ := pubGet(t, base+ok, nil); c != 200 {
		t.Fatalf("post after the hide is lifted = %d", c)
	}
	want(t, a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": false}}, nil), 200)
	if c, _, _ := pubGet(t, base+ok, nil); c != 404 {
		t.Fatalf("post with the page off = %d", c)
	}
	var again postPage
	want(t, a.do("GET", "/api/posts/"+itoa(byName.ID), nil, &again), 200)
	if again.Post.Public != "" {
		t.Fatalf("a post shows a public link while the page is off: %s", again.Post.Public)
	}
	if code := f.other.do("GET", "/api/posts/"+itoa(byName.ID), nil, nil); code != 200 {
		t.Fatalf("signed in, a public post while the page is off = %d", code)
	}
}
