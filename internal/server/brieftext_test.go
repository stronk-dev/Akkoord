package server

import (
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// previewUAs: the agents chat apps and social sites fetch a link with to
// build its preview card (W91), plus plain fetch tools.
var previewUAs = map[string]string{
	"Telegram":  "TelegramBot (like TwitterBot)",
	"Slack":     "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
	"Discord":   "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
	"Messenger": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
	"Meta":      "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
	"iMessage":  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
	"WhatsApp":  "WhatsApp/2.23.20.0 A",
	"Signal":    "WhatsApp/2",
	"X":         "Twitterbot/1.0",
	"LinkedIn":  "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
	"Teams":     "Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5 skype-url-preview@microsoft.com",
	"Mastodon":  "http.rb/5.1.1 (Mastodon/4.2.0; +https://mastodon.example/)",
	"Google":    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
	"Snapchat":  "Mozilla/5.0 (compatible; Snap URL Preview Service; bot; snapchat; https://developers.snap.com/robots)",
	"Viber":     "Viber/20.6.0",
	"Iframely":  "Iframely/1.3.1 (+https://iframely.com/docs/about)",
	"curl":      "curl/8.4.0",
	"none":      "",
}

// A personal brief with *Met echte tekst* (W85) never puts the song text in
// a link preview (W91, AGENTS.md rule 1): a preview or crawler agent, a HEAD
// request, a prefetch or preview fetch, and a plain GET from a browser that
// has not opened the text all get the page with scat. The text shows only
// after the person taps *Songtekst tonen* (a POST, which no preview fetcher
// makes) and then on that device until the link ends; a preview agent never
// gets it, cookie or not, and the cookie opens only its own link.
func TestBriefLyricsNeverInPreviews(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Band")
	a := joined(t, ts, st, ws, "Anneloes")
	body := "Title: Nachtbus\nKey: G\n\n[Couplet]\nG              D\nvlinderkoorts in de stille straat\nC        G\nmaanzaadbrood en kaneel\n"
	song, _ := mkSong(t, a, body)
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Winterset", "items": []any{map[string]any{"song": song}}}, &sl), 201)
	day := time.Now().AddDate(0, 0, 9).Format("2006-01-02")
	var ev store.Event
	want(t, a.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "start": "20:30", "place": "De Zaal", "setlist": sl.ID}, &ev), 201)
	base := "/api/planner/events/" + itoa(ev.ID) + "/briefs"
	type link struct{ Ref, Path string }
	var ruben, tess link
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": "Ruben", "role": "gitaar", "lyrics": true}}, &ruben), 201)
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": "Tess", "role": "gitaar", "lyrics": true}}, &tess), 201)
	lyric := regexp.MustCompile(`vlinderkoorts|stille straat|maanzaadbrood|kaneel`)

	noRedirect := func(c *http.Client) *http.Client {
		c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		return c
	}
	fetch := func(c *http.Client, method, path, ua string, hdr map[string]string) (*http.Response, string) {
		t.Helper()
		var rd io.Reader
		if method == "POST" {
			rd = strings.NewReader("")
		}
		req, _ := http.NewRequest(method, ts.URL+path, rd)
		req.Header.Set("User-Agent", ua)
		if method == "POST" {
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		}
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res, string(b)
	}
	plain := noRedirect(&http.Client{})
	closed := func(what string, res *http.Response, page string) {
		t.Helper()
		if res.StatusCode != 200 {
			t.Fatalf("%s = %d", what, res.StatusCode)
		}
		if m := lyric.FindString(page); m != "" {
			t.Fatalf("%s leaks %q:\n%s", what, m, page)
		}
		if res.Header.Get("Cache-Control") != "no-store" || !strings.Contains(res.Header.Get("X-Robots-Tag"), "noindex") {
			t.Fatalf("%s headers = %v", what, res.Header)
		}
	}

	// Every preview and crawler agent: the page, without the song text.
	for app, ua := range previewUAs {
		res, page := fetch(plain, "GET", ruben.Path, ua, nil)
		closed(app, res, page)
		if !strings.Contains(page, `name="robots" content="noindex"`) {
			t.Fatalf("%s: no robots meta:\n%s", app, page)
		}
	}
	// A HEAD request and the browsers' own prefetch and preview fetches.
	res, page := fetch(plain, "HEAD", ruben.Path, browserUA, nil)
	closed("HEAD", res, page)
	for _, h := range []map[string]string{{"Purpose": "prefetch"}, {"Sec-Purpose": "prefetch;prerender"}, {"Sec-Purpose": "prefetch"}, {"X-Purpose": "preview"}, {"X-Moz": "prefetch"}} {
		res, page := fetch(plain, "GET", ruben.Path, browserUA, h)
		closed("prefetch "+strings.Join(mapKeys(h), ","), res, page)
	}
	// A browser that has not opened the text: scat, with the one button.
	res, page = fetch(plain, "GET", ruben.Path, browserUA, nil)
	closed("first open in a browser", res, page)
	for _, w := range []string{`action="` + ruben.Path + `/tekst"`, "Songtekst tonen", "klanken"} {
		if !strings.Contains(page, w) {
			t.Fatalf("first open lacks %q:\n%s", w, page)
		}
	}

	// A preview agent's POST sets nothing.
	res, _ = fetch(plain, "POST", ruben.Path+"/tekst", previewUAs["Telegram"], nil)
	if len(res.Cookies()) != 0 {
		t.Fatalf("a preview agent got a cookie: %v", res.Cookies())
	}
	// A forged cookie opens nothing.
	res, page = fetch(plain, "GET", ruben.Path, browserUA, map[string]string{"Cookie": "ak_tekst=" + strings.Repeat("0", 32)})
	closed("forged cookie", res, page)

	// The person taps Songtekst tonen: then the text, on this device.
	jar, _ := cookiejar.New(nil)
	person := noRedirect(&http.Client{Jar: jar})
	res, _ = fetch(person, "POST", ruben.Path+"/tekst", browserUA, nil)
	if res.StatusCode != http.StatusSeeOther || res.Header.Get("Location") != ruben.Path+"#s1" {
		t.Fatalf("tap = %d %q", res.StatusCode, res.Header.Get("Location"))
	}
	ck := res.Cookies()
	if len(ck) != 1 || !ck[0].HttpOnly || ck[0].Path != ruben.Path || ck[0].SameSite != http.SameSiteLaxMode {
		t.Fatalf("cookie = %+v", ck)
	}
	res, page = fetch(person, "GET", ruben.Path, browserUA, nil)
	if res.StatusCode != 200 || !strings.Contains(page, "vlinderkoorts in de stille straat") || strings.Contains(page, "Songtekst tonen") {
		t.Fatalf("after the tap = %d\n%s", res.StatusCode, page)
	}
	if res.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("opened page headers = %v", res.Header)
	}
	// Even with that cookie: a preview agent, a HEAD or a prefetch gets no text.
	res, page = fetch(person, "GET", ruben.Path, previewUAs["Slack"], nil)
	closed("Slack with the cookie", res, page)
	res, page = fetch(person, "HEAD", ruben.Path, browserUA, nil)
	closed("HEAD with the cookie", res, page)
	res, page = fetch(person, "GET", ruben.Path, browserUA, map[string]string{"Sec-Purpose": "prefetch"})
	closed("prefetch with the cookie", res, page)
	// Ruben's cookie does not open Tess's link.
	u, _ := url.Parse(ts.URL + ruben.Path)
	c := jar.Cookies(u)[0]
	res, page = fetch(plain, "GET", tess.Path, browserUA, map[string]string{"Cookie": "ak_tekst=" + c.Value})
	closed("another link's cookie", res, page)

	// An unticked link has no button, and a tap on its /tekst opens nothing.
	var vera link
	want(t, a.do("POST", base, map[string]any{"person": map[string]any{"name": "Vera", "role": "bas"}}, &vera), 201)
	jar2, _ := cookiejar.New(nil)
	other := noRedirect(&http.Client{Jar: jar2})
	fetch(other, "POST", vera.Path+"/tekst", browserUA, nil)
	res, page = fetch(other, "GET", vera.Path, browserUA, nil)
	closed("unticked link after a tap", res, page)
	if strings.Contains(page, "Songtekst tonen") {
		t.Fatalf("unticked link offers the button:\n%s", page)
	}
	// A revoked link: the tap and the page are gone.
	want(t, a.do("DELETE", base+"/"+ruben.Ref, nil, nil), 204)
	if res, page := fetch(person, "GET", ruben.Path, browserUA, nil); res.StatusCode != 404 || lyric.MatchString(page) {
		t.Fatalf("revoked = %d\n%s", res.StatusCode, page)
	}
	if res, _ := fetch(person, "POST", ruben.Path+"/tekst", browserUA, nil); res.StatusCode != 404 {
		t.Fatalf("revoked tap = %d", res.StatusCode)
	}
}

func mapKeys(m map[string]string) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}
