package server

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"
)

// publicFixture: band One with its public page on and an eigen werk take
// released for everyone (with download), its song holding lyrics and chords.
type publicFixture struct {
	*releaseFixture
	slug, id, pub string
}

const chordLine = "Cmaj7/G    F#m7b5    Bbsus4"

func newPublicFixture(t *testing.T) *publicFixture {
	t.Helper()
	f := &publicFixture{releaseFixture: newReleaseFixture(t)}
	establishPublisher(t, f.releaseFixture)
	a := f.a
	var song struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(f.song), nil, &song)
	body := "Title: Een\n\n[Couplet]\n" + chordLine + "\n" + lyricLine + "\n"
	want(t, a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"body": body, "base": song.Rev}, nil), 200)
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "bio": true, "takes": true}}, &page), 200)
	f.slug = page.Public.Slug
	code, rel := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "note": "Opgenomen in december.",
		"audience": "public", "rights": true, "own_work": true, "download": true})
	if code != 201 || rel["audience"] != "public" {
		t.Fatalf("public release = %d %v", code, rel)
	}
	f.id = relID(rel)
	f.pub = "/p/" + f.slug + "/r/" + f.id
	if rel["public_url"] != f.pub {
		t.Fatalf("public_url = %v, want %s", rel["public_url"], f.pub)
	}
	return f
}

var srcRe = regexp.MustCompile(`(?:src|href|url)="(/p/[^"]+/(?:audio|download)\?[^"]+)"`)

// A public release (DESIGN §7.0.5): its page, player, download, embed and
// feed reach people without an account; only eigen werk, rechecked on every
// request; withdrawn, unticked or a page switched off is a 404 at once; and
// no response ever carries song text, chords or a member's name.
func TestPublicRelease(t *testing.T) {
	f := newPublicFixture(t)
	base := f.ts.URL
	var bodies []string
	get := func(path string, wantCode int) (string, http.Header) {
		t.Helper()
		code, body, h := pubGet(t, base+path, nil)
		if code != wantCode {
			t.Fatalf("GET %s = %d, want %d: %.200s", path, code, wantCode, body)
		}
		bodies = append(bodies, body)
		return body, h
	}

	page, h := get(f.pub, 200)
	if !strings.Contains(page, "Nachtbus") || !strings.Contains(page, "Opgenomen in december.") || !strings.Contains(page, "/feed.rss") ||
		!strings.Contains(page, "/melden?u="+f.pub) || strings.Contains(page, "<textarea") {
		t.Fatalf("release page: %s", page)
	}
	if h.Get("Cache-Control") != "no-cache, no-transform" || !strings.Contains(h.Get("Content-Security-Policy"), "frame-ancestors 'none'") || h.Get("X-Robots-Tag") == "" {
		t.Fatalf("page headers: %v", h)
	}
	// The fixed player and the listen report (E83), both under a hash.
	if strings.Count(page, "<script") != 2 || !strings.Contains(h.Get("Content-Security-Policy"), "script-src "+scriptHash(releasePlayerJS)+" "+scriptHash(releaseListenJS)) || strings.Contains(page, "<script src") {
		t.Fatal("unexpected script on a public page")
	}
	links := srcRe.FindAllStringSubmatch(page, -1)
	if len(links) != 2 {
		t.Fatalf("audio and download links = %v", links)
	}
	for _, l := range links {
		u := strings.ReplaceAll(l[1], "&amp;", "&")
		code, _, h := pubGet(t, base+u, nil)
		if code != 200 || !strings.Contains(h.Get("Cache-Control"), "no-store") {
			t.Fatalf("%s = %d %v", u, code, h)
		}
		if strings.Contains(u, "/download") && !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") {
			t.Fatalf("download disposition = %q", h.Get("Content-Disposition"))
		}
		// A tampered or unsigned URL is a 404; so is the page's audio key on the download route.
		for _, bad := range []string{strings.Replace(u, "t=", "t=x", 1), strings.Split(u, "?")[0], strings.Replace(u, "/audio?", "/download?", 1)} {
			if bad == u {
				continue
			}
			if code, _, _ := pubGet(t, base+bad, nil); code != 404 {
				t.Errorf("%s = %d, want 404", bad, code)
			}
		}
	}

	embed, h := get(f.pub+"/embed", 200)
	if h.Get("X-Frame-Options") != "" || !strings.Contains(h.Get("Content-Security-Policy"), "frame-ancestors *") || !strings.Contains(embed, "<audio") {
		t.Fatalf("embed headers %v", h)
	}
	if _, h := get("/p/"+f.slug, 200); h.Get("X-Frame-Options") != "DENY" {
		t.Fatal("the band page may be framed")
	}

	feed, h := get("/p/"+f.slug+"/feed.rss", 200)
	if h.Get("Cache-Control") != "public, max-age=300, no-transform" || !strings.HasPrefix(h.Get("Content-Type"), "application/rss+xml") {
		t.Fatalf("feed headers: %v", h)
	}
	enc := regexp.MustCompile(`<enclosure url="([^"]+)" length="(\d+)" type="([^"]+)"`).FindStringSubmatch(feed)
	if !strings.Contains(feed, "<title>Nachtbus</title>") || enc == nil || enc[2] == "0" {
		t.Fatalf("feed: %s", feed)
	}
	eu, _ := url.Parse(strings.ReplaceAll(enc[1], "&amp;", "&"))
	if eu.Query().Get("k") != "f" {
		t.Fatalf("enclosure %s", enc[1])
	}
	if code, _, _ := pubGet(t, base+eu.RequestURI(), nil); code != 200 {
		t.Fatalf("enclosure = %d", code)
	}

	band, _ := get("/p/"+f.slug, 200)
	if !strings.Contains(band, `href="`+f.pub+`"`) || !strings.Contains(band, "feed.rss") || !strings.Contains(band, "/melden?u=/p/"+f.slug) {
		t.Fatalf("band page lacks the release, feed or Melden: %s", band)
	}
	form, _ := get("/melden?u="+url.QueryEscape(f.pub), 200)
	if !strings.Contains(form, "Nachtbus") {
		t.Fatalf("form does not name the item: %s", form)
	}

	// Never song text, chords or a member's name, anywhere public.
	for _, b := range bodies {
		low := strings.ToLower(b)
		for _, bad := range []string{strings.ToLower(lyricLine), "geheime regel", "cmaj7", "f#m7b5", "bbsus4", "anna", ">bas<", ">cor<"} {
			if strings.Contains(low, bad) {
				t.Fatalf("public response carries %q: %.300s", bad, b)
			}
		}
	}

	// Unticking eigen werk takes it off at once (page, feed, audio); the
	// signed-in page says scene. Ticking again brings it back.
	want(t, f.a.do("PUT", "/api/band/page/takes/"+itoa(f.take), map[string]any{"own_work": false}, nil), 204)
	get(f.pub, 404)
	get(f.pub+"/embed", 404)
	if feed, _ := get("/p/"+f.slug+"/feed.rss", 200); strings.Contains(feed, "Nachtbus") {
		t.Fatal("an unticked release in the feed")
	}
	var rv releaseView
	want(t, f.other.do("GET", "/api/releases/"+f.id, nil, &rv), 200)
	if rv.Audience != "scene" || rv.Public != "" || rv.Download != "" {
		t.Fatalf("unticked release seen signed in = %+v", rv)
	}
	want(t, f.a.do("PUT", "/api/band/page/takes/"+itoa(f.take), map[string]any{"own_work": true}, nil), 204)
	get(f.pub, 200)

	// A crafted save cannot make a cover public or downloadable.
	var refused map[string]any
	want(t, f.a.do("PUT", "/api/band/releases/"+f.id, map[string]any{"own_work": false, "audience": "public"}, &refused), 400)
	if refused["own_work"] != true {
		t.Fatalf("refusal = %v", refused)
	}
	get(f.pub, 200)

	// The band's public page off: everything public is gone.
	want(t, f.a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": false}}, nil), 200)
	for _, p := range []string{f.pub, f.pub + "/embed", "/p/" + f.slug + "/feed.rss"} {
		get(p, 404)
	}
	want(t, f.a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true}}, nil), 200)
	get(f.pub, 200)

	// Withdrawn: 404 and out of the feed.
	want(t, f.a.do("PUT", "/api/band/releases/"+f.id, map[string]any{"state": "withdrawn"}, nil), 200)
	get(f.pub, 404)
	if feed, _ := get("/p/"+f.slug+"/feed.rss", 200); strings.Contains(feed, "<item>") {
		t.Fatal("a withdrawn release in the feed")
	}
}

// noticeClient posts the form without following the redirect.
func noticeClient() *http.Client {
	return &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func postNotice(t *testing.T, base string, form url.Values) (int, string, string) {
	t.Helper()
	res, err := noticeClient().PostForm(base+"/melden", form)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(b)
}

// The signed-out notice form (DSA Art. 16): a timed, signed token, a
// honeypot, checked fields and a per-client cap; the notice lands in
// Beheer → Meldingen with the notifier's contact for the admin only; hiding
// it takes the release down, tells the band's lids why without naming the
// notifier, and /melden/{code} shows the decision.
func TestPublicNotice(t *testing.T) {
	f := newPublicFixture(t)
	base := f.ts.URL
	adm := joined(t, f.ts, f.st, func() int64 { ws, _ := f.st.CreateWorkspace(context.Background(), "Beheer"); return ws }(), "Admin")
	makeAdmin(t, f.st, adm)
	secret := f.st.RequestSecret(context.Background())
	tok := func(age time.Duration) string { return noticeFormToken(secret, time.Now().Add(-age).Unix()) }
	form := func(extra map[string]string) url.Values {
		v := url.Values{"token": {tok(10 * time.Second)}, "u": {base + f.pub}, "category": {"auteursrecht"}, "explanation": {"Dit is mijn nummer."},
			"work": {"Nachtbus, van Fictieve Maker"}, "role": {"rechthebbende"}, "name": {"Mila Voorbeeld"}, "contact": {"mila@example.org"}, "good_faith": {"1"}}
		for k, x := range extra {
			if x == "" {
				v.Del(k)
			} else {
				v.Set(k, x)
			}
		}
		return v
	}
	for name, c := range map[string]map[string]string{
		"too fast":      {"token": tok(time.Second)},
		"forged":        {"token": "123.abc"},
		"expired":       {"token": tok(3 * time.Hour)},
		"no work":       {"work": ""},
		"no good faith": {"good_faith": ""},
		"no contact":    {"contact": ""},
		"not public":    {"u": "/p/" + f.slug + "/r/999"},
		"bad category":  {"category": "jonger16"},
	} {
		if code, _, body := postNotice(t, base, form(c)); code != 400 || !strings.Contains(body, `id="noticeError"`) {
			t.Errorf("%s = %d", name, code)
		}
	}
	// The honeypot: looks fine, stores nothing.
	if code, loc, _ := postNotice(t, base, form(map[string]string{"website": "spam"})); code != 303 || !strings.HasSuffix(loc, "/melden/ONTV-ANGN") {
		t.Fatalf("honeypot = %d %s", code, loc)
	}
	var n int
	f.st.DB.QueryRow(`SELECT count(*) FROM public_notices`).Scan(&n)
	if n != 0 {
		t.Fatal("the honeypot stored a notice")
	}
	ok := form(map[string]string{"token": tok(20 * time.Second)})
	code, loc, _ := postNotice(t, base, ok)
	if code != 303 || !regexp.MustCompile(`^/melden/[A-Z2-9]{4}-[A-Z2-9]{4}$`).MatchString(loc) {
		t.Fatalf("notice = %d %q", code, loc)
	}
	if code, _, _ := postNotice(t, base, ok); code != 400 {
		t.Fatalf("the same form twice = %d", code)
	}
	codeStr := strings.TrimPrefix(loc, "/melden/")
	if c, page, _ := pubGet(t, base+loc, nil); c != 200 || !strings.Contains(page, "Ontvangen") || !strings.Contains(page, codeStr) || strings.Contains(page, "mila@") {
		t.Fatalf("status page = %d %s", c, page)
	}
	if c, _, _ := pubGet(t, base+"/melden/ZZZZ-ZZZZ", nil); c != 404 {
		t.Fatalf("unknown code = %d", c)
	}

	// Beheer → Meldingen: the admin sees the contact; the band never.
	var queue []struct {
		ID       int64
		Kind     string
		Reporter string
		Category string
		Notice   *struct{ Code, Name, Contact, Role string }
	}
	want(t, adm.do("GET", "/api/admin/reports", nil, &queue), 200)
	if len(queue) != 1 || queue[0].Kind != "release" || queue[0].Category != "auteursrecht" || queue[0].Notice == nil ||
		queue[0].Notice.Code != codeStr || queue[0].Notice.Contact != "mila@example.org" || strings.Contains(queue[0].Reporter, "Mila") {
		t.Fatalf("queue = %+v", queue)
	}
	want(t, adm.do("POST", "/api/admin/reports/"+itoa(queue[0].ID), map[string]any{"action": "hide", "reason": "geen eigen werk"}, nil), 204)
	if c, _, _ := pubGet(t, base+f.pub, nil); c != 404 {
		t.Fatalf("hidden release = %d", c)
	}
	_, page, _ := pubGet(t, base+loc, nil)
	if !strings.Contains(page, "Beslist") || !strings.Contains(page, "geen eigen werk") {
		t.Fatalf("decided status page: %s", page)
	}
	var alerts []string
	rows, _ := f.st.DB.Query(`SELECT detail FROM account_alerts WHERE kind = 'mod_action'`)
	for rows.Next() {
		var d string
		rows.Scan(&d)
		alerts = append(alerts, d)
	}
	rows.Close()
	if len(alerts) != 3 { // Anna, Bas and Cor, the band's lids
		t.Fatalf("statements to the lids = %v", alerts)
	}
	for _, a := range alerts {
		if strings.Contains(a, "Mila") || strings.Contains(a, "mila@") || !strings.Contains(a, "auteursrecht") {
			t.Fatalf("statement = %q", a)
		}
	}

	// Name and contact go 6 months after the decision.
	f.st.DB.Exec(`UPDATE public_notices SET decided_at = decided_at - 200*86400`)
	f.st.PurgePublicNotices(context.Background())
	var name, contact string
	f.st.DB.QueryRow(`SELECT name, contact FROM public_notices`).Scan(&name, &contact)
	if name != "" || contact != "" {
		t.Fatalf("after the purge: %q %q", name, contact)
	}

	// At most noticePerClient a day from one client (the page needs no
	// longer to be public for the cap to answer first).
	f.st.DB.Exec(`UPDATE releases SET mod_hidden = 0`)
	f.st.DB.Exec(`DELETE FROM mod_hidden`)
	got, start := 0, time.Now().Add(-time.Minute).Unix()
	for i := range noticePerClient + 1 {
		code, _, _ := postNotice(t, base, form(map[string]string{"token": noticeFormToken(secret, start-int64(i)), "category": "spam"}))
		if code == 429 {
			break
		}
		if code != 303 {
			t.Fatalf("notice %d = %d", i, code)
		}
		got++
	}
	if got != noticePerClient-2 { // one notice and the honeypot's were counted above
		t.Fatalf("notices before the cap = %d", got)
	}
}
