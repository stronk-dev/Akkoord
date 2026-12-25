package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A full venue on one wifi (W92, A2 PUB-4): three hundred fans scan the
// poster's QR behind one NAT address, each page polls its chat every 3 s and
// its status every 10 s. The watch limits count per viewer (the page's
// signed viewer cookie) and per stream, so the room keeps working; one
// viewer who polls far too fast, a forged cookie and a client without a
// cookie are held to their own budgets; a stream and the server have caps.
func TestWatchLimitsAVenueOnOneAddress(t *testing.T) {
	at := time.Unix(1_800_000_020, 0) // 20 s into a minute
	l := newWatchLimit(netip.Addr{}, func() []byte { return []byte("0123456789abcdef0123456789abcdef") })
	l.now = func() time.Time { return at }
	ok := func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }
	page, poll := l.page(ok), l.poll(ok)
	do := func(h http.HandlerFunc, path, cookie string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", path, nil)
		r.RemoteAddr = "198.51.100.9:5000" // the venue's one address
		r.SetPathValue("key", "abc")
		if cookie != "" {
			r.Header.Set("Cookie", cookie)
		}
		w := httptest.NewRecorder()
		h(w, r)
		return w
	}
	const room = 300
	cookies := make([]string, room)
	for i := range cookies {
		w := do(page, "/kijken/abc", "")
		if w.Code != 200 {
			t.Fatalf("fan %d's page = %d", i, w.Code)
		}
		c := w.Result().Cookies()
		if len(c) != 1 || c[0].Name != watchViewerCookie || !c[0].HttpOnly || c[0].SameSite != http.SameSiteLaxMode {
			t.Fatalf("fan %d's cookie = %+v", i, c)
		}
		cookies[i] = c[0].Name + "=" + c[0].Value
	}
	// A minute of the room: 20 chat polls and 6 status polls each.
	for i, c := range cookies {
		for n := 0; n < 26; n++ {
			if w := do(poll, "/api/kijken/abc/chat", c); w.Code != 200 {
				t.Fatalf("fan %d poll %d = %d: the room shares one budget", i, n, w.Code)
			}
		}
	}
	// One viewer far too fast is held to their own budget; the others go on.
	var w *httptest.ResponseRecorder
	for n := 26; n <= watchPollPerViewer; n++ {
		w = do(poll, "/api/kijken/abc/chat", cookies[0])
	}
	if w.Code != 429 {
		t.Fatalf("poll %d of one viewer = %d", watchPollPerViewer+1, w.Code)
	}
	if ra, _ := strconv.Atoi(w.Header().Get("Retry-After")); ra != 40 {
		t.Fatalf("Retry-After = %q, want the 40 s left in the minute", w.Header().Get("Retry-After"))
	}
	var j struct {
		Error string
		Retry int
	}
	if json.Unmarshal(w.Body.Bytes(), &j) != nil || j.Retry != 40 || j.Error == "" {
		t.Fatalf("/api 429 body = %s", w.Body)
	}
	if w := do(poll, "/api/kijken/abc/chat", cookies[1]); w.Code != 200 {
		t.Fatalf("another fan after one ran out = %d", w.Code)
	}
	// A forged cookie is no viewer: it counts against the address, as no cookie.
	forged := watchViewerCookie + "=" + strings.Repeat("a", 32) + ".0000000000000000"
	for n := 0; n < watchPollPerIP; n++ {
		if w := do(poll, "/api/kijken/abc/status", forged); w.Code != 200 {
			t.Fatalf("cookieless poll %d = %d", n, w.Code)
		}
	}
	if w := do(poll, "/api/kijken/abc/status", ""); w.Code != 429 {
		t.Fatalf("cookieless poll over the address budget = %d", w.Code)
	}
	if w := do(poll, "/api/kijken/abc/chat", cookies[2]); w.Code != 200 {
		t.Fatalf("a real viewer after the cookieless ran out = %d", w.Code)
	}
	// The stream's and the server's caps.
	l.mu.Lock()
	l.key["abc"] = watchPollPerKey
	l.mu.Unlock()
	if w := do(poll, "/api/kijken/abc/chat", cookies[3]); w.Code != 429 {
		t.Fatalf("over the stream's cap = %d", w.Code)
	}
	l.mu.Lock()
	l.key["abc"], l.polls = 0, watchPollGlobal
	l.mu.Unlock()
	if w := do(poll, "/api/kijken/abc/chat", cookies[3]); w.Code != 429 {
		t.Fatalf("over the server's cap = %d", w.Code)
	}
	// The next minute starts afresh.
	at = at.Add(time.Minute)
	if w := do(poll, "/api/kijken/abc/chat", cookies[0]); w.Code != 200 {
		t.Fatalf("next minute = %d", w.Code)
	}
	// Pages: a room scanning at once fits; past the address budget a page.
	for n := 0; n < watchPagePerIP; n++ {
		if w := do(page, "/kijken/abc", cookies[0]); w.Code != 200 {
			t.Fatalf("page %d = %d", n, w.Code)
		}
	}
	w = do(page, "/kijken/abc", cookies[0])
	if w.Code != 429 || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/html") || !strings.Contains(w.Body.String(), "Even rustig aan") {
		t.Fatalf("page over the budget = %d %q\n%s", w.Code, w.Header().Get("Content-Type"), w.Body)
	}
}

// The watch routes are behind those limits (they had none, PUB-4).
func TestWatchRoutesAreLimited(t *testing.T) {
	ts, _ := setup(t)
	get := func(path, cookie string) (*http.Response, string) {
		t.Helper()
		req, _ := http.NewRequest("GET", ts.URL+path, nil)
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res, string(b)
	}
	for try := 0; ; try++ {
		minute := time.Now().Unix() / 60
		res, _ := get("/kijken/"+strings.Repeat("0", 32), "")
		var viewer string
		for _, c := range res.Cookies() {
			if c.Name == watchViewerCookie {
				viewer = c.Name + "=" + c.Value
			}
		}
		if viewer == "" {
			t.Fatalf("the watch page sets no viewer cookie: %v", res.Header)
		}
		codes := map[string]int{}
		for _, p := range []string{"/api/kijken/k1/chat", "/api/kijken/k1/status", "/api/kijken/agenda/7/status"} {
			for n := 0; n < watchPollPerViewer/3; n++ {
				r, _ := get(p, viewer)
				codes[p] = r.StatusCode
			}
		}
		over, body := get("/api/kijken/k1/chat", viewer)
		if time.Now().Unix()/60 != minute && try == 0 {
			continue
		}
		for p, c := range codes {
			if c == 429 {
				t.Fatalf("%s within the viewer budget = 429", p)
			}
		}
		if over.StatusCode != 429 || over.Header.Get("Retry-After") == "" || !strings.HasPrefix(over.Header.Get("Content-Type"), "application/json") {
			t.Fatalf("chat over the viewer budget = %d %v\n%s", over.StatusCode, over.Header, body)
		}
		break
	}
}

// Audio a public page plays has its own budget (W92), as images do (W89):
// a player's range and seek requests never use up a visitor's page views.
func TestPublicAudioHasItsOwnBudget(t *testing.T) {
	ok := func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(206) }
	get := func(h http.HandlerFunc) int {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/p/x/r/1/audio", nil)
		r.Header.Set("Range", "bytes=0-")
		r.RemoteAddr = "192.0.2.8:4000"
		h(w, r)
		return w.Code
	}
	for try := 0; ; try++ {
		minute := time.Now().Unix() / 60
		lim := &rateLimit{perIP: publicPerIP, global: publicGlobal}
		page, audio := lim.wrap(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }), lim.media(ok)
		var bad []int
		for i := 0; i < publicMediaPerIP; i++ {
			if c := get(audio); c != 206 {
				bad = append(bad, i)
			}
		}
		pages := 0
		for i := 0; i < publicPerIP; i++ {
			if get(page) == 200 {
				pages++
			}
		}
		overAudio := get(audio)
		if time.Now().Unix()/60 != minute && try == 0 {
			continue
		}
		if len(bad) > 0 || pages != publicPerIP || overAudio != 429 {
			t.Fatalf("audio refused at %v, pages %d of %d after the audio, audio over its budget = %d", bad, pages, publicPerIP, overAudio)
		}
		break
	}

	// Through the real routes: a visitor who used up the page views still
	// reaches a release's audio, download and a public take (404 here: none
	// exists, but no 429).
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Drie")
	joined(t, ts, st, ws, "Anna")
	m, _ := st.Members(ctx, ws)
	mem := m[0]
	mem.Workspace.ID, mem.Workspace.Slug = ws, slugOf(t, st, ws)
	p, err := st.SaveBandPage(ctx, mem, store.BandPage{Genres: []string{}, Public: store.PublicPage{On: true, Bio: true}})
	if err != nil || p.Public.Slug == "" {
		t.Fatal(err)
	}
	base := ts.URL + "/p/" + p.Public.Slug
	for try := 0; ; try++ {
		minute := time.Now().Unix() / 60
		last := 0
		for i := 0; i <= publicPerIP; i++ {
			last, _, _ = pubGet(t, base, nil)
		}
		var codes []int
		for _, s := range []string{"/r/1/audio", "/r/1/download", "/take/1?e=1&t=x"} {
			c, _, _ := pubGet(t, base+s, nil)
			codes = append(codes, c)
		}
		if time.Now().Unix()/60 != minute && try == 0 {
			time.Sleep(time.Until(time.Unix((minute+1)*60, 0)))
			continue
		}
		if last != 429 {
			t.Fatalf("page views not used up: %d", last)
		}
		for _, c := range codes {
			if c == 429 {
				t.Fatalf("audio after the page views = %v: audio shares the page budget", codes)
			}
		}
		break
	}
}

// Over a budget the visitor gets a short page in their language with
// Retry-After, not a plain-text line; JSON routes get JSON; HEAD no body.
func TestBusyPage(t *testing.T) {
	ask := func(method, path, lang, accept string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, nil)
		if lang != "" {
			r.Header.Set("Accept-Language", lang)
		}
		if accept != "" {
			r.Header.Set("Accept", accept)
		}
		w := httptest.NewRecorder()
		busyPage(w, r, 17)
		return w
	}
	w := ask("GET", "/p/band?x=1", "", "text/html")
	b := w.Body.String()
	if w.Code != 429 || w.Header().Get("Retry-After") != "17" || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/html") ||
		!strings.Contains(b, `lang="nl"`) || !strings.Contains(b, "Even rustig aan") || !strings.Contains(b, "17 seconden") ||
		!strings.Contains(b, `href="/p/band?x=1"`) || !strings.Contains(b, "Opnieuw proberen") || !strings.Contains(b, `http-equiv="refresh"`) ||
		w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Dutch page = %d %v\n%s", w.Code, w.Header(), b)
	}
	if w := ask("GET", "/p/band", "en", ""); !strings.Contains(w.Body.String(), "Easy does it") || !strings.Contains(w.Body.String(), `lang="en"`) {
		t.Fatalf("English page:\n%s", w.Body)
	}
	for _, c := range []struct{ path, accept string }{{"/api/uitagenda", ""}, {"/p/band/r/1/listen", "application/json"}} {
		w := ask("GET", c.path, "", c.accept)
		var j map[string]any
		if w.Code != 429 || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") || json.Unmarshal(w.Body.Bytes(), &j) != nil || j["retry"] != float64(17) {
			t.Fatalf("%s: JSON 429 = %d %q %s", c.path, w.Code, w.Header().Get("Content-Type"), w.Body)
		}
	}
	if w := ask("HEAD", "/p/band", "", ""); w.Code != 429 || w.Body.Len() != 0 || w.Header().Get("Retry-After") != "17" {
		t.Fatalf("HEAD = %d, %d bytes", w.Code, w.Body.Len())
	}
	if w := ask("POST", "/p/band/vraag", "", ""); strings.Contains(w.Body.String(), "refresh") {
		t.Fatalf("a POST's page must not resend by itself:\n%s", w.Body)
	}
	// The link-guessing limiter too, on a link page; its /api answer stays JSON.
	for _, c := range []struct{ path, want string }{{"/optreden/abc", "Even rustig aan"}, {"/api/invites/abc", `"try again later"`}} {
		a := &attempts{}
		h := a.limit(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(404) })
		var w *httptest.ResponseRecorder
		for i := 0; i <= perIP; i++ {
			r := httptest.NewRequest("GET", c.path, nil)
			r.RemoteAddr = "192.0.2.10:1"
			w = httptest.NewRecorder()
			h(w, r)
		}
		if w.Code != 429 || !strings.Contains(w.Body.String(), c.want) || w.Header().Get("Retry-After") == "" {
			t.Fatalf("%s over the guessing limit = %d\n%s", c.path, w.Code, w.Body)
		}
	}
	// The page limiter answers with it.
	lim := &rateLimit{perIP: 1, global: 10}
	h := lim.wrap(func(w http.ResponseWriter, r *http.Request) {})
	for i := 0; i < 2; i++ {
		r := httptest.NewRequest("GET", "/p/band", nil)
		r.RemoteAddr = "192.0.2.9:1"
		w := httptest.NewRecorder()
		h(w, r)
		if i == 1 && (w.Code != 429 || !strings.Contains(w.Body.String(), "Even rustig aan")) {
			t.Fatalf("page limiter's 429 = %d\n%s", w.Code, w.Body)
		}
	}
}
