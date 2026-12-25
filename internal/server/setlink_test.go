package server

import (
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A set's group link (M21, band leader 25 Dec 2026: "Groepslink zoals
// datum"). The passive member opens the set from the group chat without
// signing in: the order with keys and lengths, the breaks, and each song's
// scat sheet with singers numbered (M31). Never lyrics, member names or the
// set's notes; a preview fetcher gets only the generic card; a signed-in
// member of the band lands on the set in the app. One link per set, the
// same for every member, revocable in Band → Leden → Links.
func TestSetGroupLink(t *testing.T) {
	ts, st, _ := setupRec(t, 1<<20)
	ws, _ := st.CreateWorkspace(t.Context(), "De Golven")
	a := joined(t, ts, st, ws, "Anneloes")
	b := joined(t, ts, st, ws, "Bram")
	other, _ := st.CreateWorkspace(t.Context(), "Andere Band")
	o := joined(t, ts, st, other, "Olga")
	one, _ := mkSong(t, a, "Title: Havenlicht\nArtist: De Voorbeelden\nKey: G\nDuration: 3:45\n\n[Couplet]\n> Zang: Noor\nG              D\nmeeuwengeschreeuw over de dijk\n> Zang: Merel + 2e stem\nC        G\nzilverzand onder de voet\n> zachter\n")
	two, _ := mkSong(t, a, "Title: Kustweg\nKey: Am\nDuration: 4:20\n\n[Refrein: zoutkorrels]\nAm  F\nzoutkorrels op de lippen\n")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Zomeravond", "date": "2027-06-12", "place": "Strandpaviljoen",
		"items": []any{map[string]any{"song": one, "note": "Mila zingt het refrein"}, map[string]any{"break": true}, map[string]any{"song": two, "transpose": 2}}}, &sl), 201)

	var l1, l2 struct{ Link string }
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/link", nil, &l1), 200)
	want(t, b.do("POST", "/api/setlists/"+itoa(sl.ID)+"/link", nil, &l2), 200)
	if !regexp.MustCompile(`^/setlijst/l[A-Za-z0-9_-]{24}$`).MatchString(l1.Link) || l1.Link != l2.Link {
		t.Fatalf("links = %q, %q: want one link per set", l1.Link, l2.Link)
	}
	want(t, o.do("POST", "/api/setlists/"+itoa(sl.ID)+"/link", nil, nil), 404) // another band's set

	get := func(c *http.Client, ua, method string) (int, string, http.Header) {
		t.Helper()
		req, _ := http.NewRequest(method, ts.URL+l1.Link, nil)
		req.Header.Set("User-Agent", ua)
		if c == nil {
			c = &http.Client{}
		}
		c2 := *c
		c2.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		res, err := c2.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(body), res.Header
	}

	// Signed out, in a browser.
	code, page, h := get(nil, browserUA, "GET")
	if code != 200 || h.Get("X-Robots-Tag") != "noindex" || h.Get("Cache-Control") != "no-store" || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatalf("page = %d %v", code, h)
	}
	for _, w := range []string{"Zomeravond", "De Golven", "Strandpaviljoen", "2 nummers · 8 min", ">1. Havenlicht</a>", ">2. Kustweg</a>",
		`<span class="k">G</span>`, `<span class="d">3:45</span>`, `<span class="k">Bm</span>`, `<span class="d">4:20</span>`, `<li class="brk">Pauze</li>`,
		`<div class="cue">Zang: zanger 1</div>`, `<div class="cue">Zang: zanger 2 + 2e stem</div>`, "<h4>Refrein</h4>", `href="/privacy"`,
		`href="/b/`} {
		if !strings.Contains(page, w) {
			t.Fatalf("page lacks %q:\n%s", w, page)
		}
	}
	never := regexp.MustCompile(`meeuwen|dijk|zilverzand|voet|zachter|zoutkorrels|lippen|Noor|Merel|Mila|Anneloes|Bram|<script`)
	if m := never.FindString(page); m != "" {
		t.Fatalf("page leaks %q:\n%s", m, page)
	}

	// A preview fetcher, a HEAD: the generic card only.
	for _, c := range []struct{ ua, method string }{{"TelegramBot (like TwitterBot)", "GET"}, {"WhatsApp/2.23.20.0", "GET"}, {"", "GET"}, {browserUA, "HEAD"}} {
		code, p, _ := get(nil, c.ua, c.method)
		if code != 200 || regexp.MustCompile(`Zomeravond|Golven|Havenlicht|Kustweg|zanger|Strand`).MatchString(p) {
			t.Fatalf("%q %s = %d, shows the set:\n%s", c.ua, c.method, code, p)
		}
		if c.method == "GET" && !strings.Contains(p, `content="Een setlijst van je band · Akkoord"`) {
			t.Fatalf("%q: no generic card:\n%s", c.ua, p)
		}
	}

	// A signed-in member of the band: the set in the app. Someone else's
	// session reads the page like anyone.
	_, slug := st.SetLinkBand(t.Context(), ws)
	if code, _, h := get(b.c, browserUA, "GET"); code != http.StatusSeeOther || h.Get("Location") != "/b/"+slug+"/setlijsten/"+itoa(sl.ID) {
		t.Fatalf("member = %d %q", code, h.Get("Location"))
	}
	if code, p, _ := get(o.c, browserUA, "GET"); code != 200 || !strings.Contains(p, "Havenlicht") {
		t.Fatalf("another band's member = %d", code)
	}

	// Band → Leden → Links lists it with the set's name; revoked, it ends,
	// and the next Delen makes a new link.
	var links []store.Link
	want(t, a.do("GET", "/api/links", nil, &links), 200)
	ref := ""
	for _, x := range links {
		if x.Kind == "set" && x.Name == "Zomeravond" && x.Creator == "Anneloes" {
			ref = x.Ref
		}
	}
	if ref == "" {
		t.Fatalf("links = %+v", links)
	}
	want(t, a.do("DELETE", "/api/links/"+ref, nil, nil), 204)
	if code, p, _ := get(nil, browserUA, "GET"); code != 404 || strings.Contains(p, "Havenlicht") {
		t.Fatalf("revoked = %d\n%s", code, p)
	}
	var l3 struct{ Link string }
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/link", nil, &l3), 200)
	if l3.Link == l1.Link || l3.Link == "" {
		t.Fatalf("new link = %q", l3.Link)
	}
	// A deleted set ends its link.
	want(t, a.do("DELETE", "/api/setlists/"+itoa(sl.ID), nil, nil), 204)
	l1 = l3
	if code, _, _ := get(nil, browserUA, "GET"); code != 404 {
		t.Fatalf("deleted set = %d", code)
	}
}
