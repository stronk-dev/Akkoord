package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func postAsk(t *testing.T, base, slug string, form url.Values) (int, string, string) {
	t.Helper()
	res, err := noticeClient().PostForm(base+"/p/"+slug+"/vraag", form)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(b)
}

// Vraag het de band: the public page carries a form without script (a
// timed, signed token, a honeypot, checked fields, caps per client); a
// question lands in the band's channel Algemeen as a card only the band's
// lids and invallers can read, with a notice; a lid removes it; switching
// the block off takes the form and the route away.
func TestBandQuestion(t *testing.T) {
	f := newPublicFixture(t)
	base, a := f.ts.URL, f.a
	ctx := context.Background()
	var doc struct {
		Page store.BandPage `json:"page"`
	}
	want(t, a.do("GET", "/api/band/page", nil, &doc), 200)
	if !doc.Page.Public.Ask {
		t.Fatal("Vraag het de band is on by default")
	}
	_, page, h := pubGet(t, base+"/p/"+f.slug, nil)
	if !strings.Contains(page, `id="askForm"`) || !strings.Contains(h.Get("Content-Security-Policy"), "form-action 'self'") {
		t.Fatalf("the page has no question form, or its CSP refuses it: %s", h.Get("Content-Security-Policy"))
	}
	if regexp.MustCompile(`[\w.+-]+@[\w-]+\.[\w.]+`).MatchString(page) {
		t.Error("an e-mail address on the public page")
	}
	secret := f.st.RequestSecret(ctx)
	tok := func(age time.Duration) string { return askFormToken(secret, time.Now().Add(-age).Unix()) }
	form := func(extra map[string]string) url.Values {
		v := url.Values{"t": {tok(10 * time.Second)}, "name": {"Mila Voorbeeld"}, "contact": {"06 1234 5678"}, "period": {"zaterdag 14 maart"},
			"body": {"Spelen jullie op ons buurtfeest?"}}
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
		"too fast":   {"t": tok(time.Second)},
		"forged":     {"t": "123.abc"},
		"expired":    {"t": tok(3 * time.Hour)},
		"no name":    {"name": ""},
		"no contact": {"contact": "bel me"},
		"no body":    {"body": ""},
		"too long":   {"body": strings.Repeat("a", 1001)},
	} {
		if code, _, body := postAsk(t, base, f.slug, form(c)); code != 400 || !strings.Contains(body, `id="askErr"`) {
			t.Errorf("%s = %d", name, code)
		}
	}
	// A failed form keeps what was typed.
	if _, _, body := postAsk(t, base, f.slug, form(map[string]string{"contact": "x"})); !strings.Contains(body, "Spelen jullie op ons buurtfeest?") {
		t.Error("the typed question is gone after an error")
	}
	// The honeypot: looks fine, stores nothing.
	if code, loc, _ := postAsk(t, base, f.slug, form(map[string]string{"website": "spam"})); code != 303 || !strings.Contains(loc, "vraag=verstuurd") {
		t.Fatalf("honeypot = %d %s", code, loc)
	}
	var n int
	f.st.DB.QueryRow(`SELECT count(*) FROM band_questions`).Scan(&n)
	if n != 0 {
		t.Fatal("the honeypot stored a question")
	}
	ok := form(map[string]string{"t": tok(20 * time.Second), "contact": "mila@example.org"})
	code, loc, _ := postAsk(t, base, f.slug, ok)
	if code != 303 || loc != "/p/"+f.slug+"?vraag=verstuurd#vraag" {
		t.Fatalf("question = %d %q", code, loc)
	}
	if code, _, _ := postAsk(t, base, f.slug, ok); code != 400 {
		t.Fatalf("the same form twice = %d", code)
	}
	if _, page, _ := pubGet(t, base+loc, nil); !strings.Contains(page, `id="askSent"`) || strings.Contains(page, "mila@") {
		t.Fatal("the page does not say Verstuurd, or shows the visitor's address")
	}
	f.st.DB.QueryRow(`SELECT count(*) FROM band_questions`).Scan(&n)
	if n != 1 {
		t.Fatalf("questions = %d", n)
	}

	// It lands in Algemeen as a card from Bandpagina, with a notice.
	findCard := func(c *client) (int64, map[string]any) {
		t.Helper()
		var convs []struct {
			ID    int64
			Title string
			Kind  string
		}
		c.do("GET", "/api/convs", nil, &convs)
		for _, cv := range convs {
			if cv.Title != "Algemeen" {
				continue
			}
			var pg struct {
				Messages []struct {
					AuthorName string          `json:"author_name"`
					Body       string          `json:"body"`
					Card       json.RawMessage `json:"card"`
				} `json:"messages"`
			}
			c.do("GET", "/api/convs/"+itoa(cv.ID)+"/messages", nil, &pg)
			for _, m := range pg.Messages {
				var out map[string]any
				if json.Unmarshal(m.Card, &out) == nil && out["kind"] == "vraag" {
					if m.AuthorName != "Bandpagina" || strings.Contains(m.Body, "Mila") {
						t.Errorf("message = %q by %q", m.Body, m.AuthorName)
					}
					return cv.ID, out
				}
			}
		}
		return 0, nil
	}
	conv, got := findCard(a)
	if conv == 0 || got["title"] != "Mila Voorbeeld" || got["contact"] != "mila@example.org" || got["period"] != "zaterdag 14 maart" || got["may_delete"] != true {
		t.Fatalf("card = %v", got)
	}
	var notices []store.Notice
	a.do("GET", "/api/notices", nil, &notices)
	told := false
	for _, x := range notices {
		if x.Kind == "vraag" && x.Conv == conv && !strings.Contains(x.Excerpt, "Mila") {
			told = true
		}
	}
	if !told {
		t.Fatalf("no vraag notice: %+v", notices)
	}
	// Aanhang never sees it.
	if _, fanCard := findCard(f.fan); fanCard != nil && fanCard["gone"] != true {
		t.Fatalf("aanhang sees the question: %v", fanCard)
	}
	// A lid removes it: the card says it is gone.
	qid := int64(got["id"].(float64))
	want(t, a.do("DELETE", "/api/band/vragen/"+itoa(qid), nil, nil), 204)
	if _, again := findCard(a); again["gone"] != true {
		t.Fatalf("removed card = %v", again)
	}

	// Switched off: no form, the route is gone.
	doc.Page.Public.Ask = false
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	if _, page, _ := pubGet(t, base+"/p/"+f.slug, nil); strings.Contains(page, `id="askForm"`) {
		t.Fatal("the form shows while switched off")
	}
	if code, _, _ := postAsk(t, base, f.slug, form(nil)); code != 404 {
		t.Fatalf("switched off = %d", code)
	}
}

// The group photo: stored without its location data, shown on the public
// page behind the logo's switch.
func TestBandPhoto(t *testing.T) {
	f := newPublicFixture(t)
	base, a := f.ts.URL, f.a
	var doc struct {
		Page store.BandPage `json:"page"`
	}
	a.do("GET", "/api/band/page", nil, &doc)
	doc.Page.Public.Logo = true
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	img := photoJPEG(t, 64, 48, 1)
	var up struct{ Photo int64 }
	readBody(t, a.rawT("PUT", "/api/band/photo", "image/jpeg", img, nil), &up)
	if up.Photo == 0 {
		t.Fatal("no photo version")
	}
	if res := f.fan.rawT("PUT", "/api/band/photo", "image/jpeg", img, nil); res.StatusCode != 403 {
		t.Fatalf("aanhang uploads = %d", res.StatusCode)
	}
	res := a.rawT("GET", "/api/band/photo?v="+itoa(up.Photo), "", nil, nil)
	stored, _ := io.ReadAll(res.Body)
	res.Body.Close()
	for _, leak := range []string{"GPS", "xmpmeta", "Utrecht", "owner", "MotionPhoto"} {
		if bytes.Contains(stored, []byte(leak)) {
			t.Errorf("stored photo still holds %q", leak)
		}
	}
	_, page, _ := pubGet(t, base+"/p/"+f.slug, nil)
	if !strings.Contains(page, `id="bandPhoto"`) {
		t.Fatal("the public page shows no band photo")
	}
	if code, _, _ := pubGet(t, base+"/p/"+f.slug+"/photo", nil); code != 200 {
		t.Fatalf("public photo = %d", code)
	}
	doc.Page.Public.Logo = false
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	if _, page, _ := pubGet(t, base+"/p/"+f.slug, nil); strings.Contains(page, `id="bandPhoto"`) {
		t.Fatal("the photo shows with the logo switched off")
	}
	if code, _, _ := pubGet(t, base+"/p/"+f.slug+"/photo", nil); code != http.StatusNotFound {
		t.Fatalf("public photo while off = %d", code)
	}
}
