package server

import (
	"image/jpeg"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

var ogImage = regexp.MustCompile(`property="og:image" content="([^"]+)"`)

// cardOf: the og:image of a public page, fetched as a crawler would; it must
// be a 1200×630 JPEG on this server with a large-card twitter tag.
func cardOf(t *testing.T, base, path string) (string, string) {
	t.Helper()
	code, page, _ := pubGet(t, base+path, map[string]string{"User-Agent": "WhatsApp/2.23.20.0 A"})
	m := ogImage.FindStringSubmatch(page)
	if code != 200 || len(m) != 2 || !strings.HasPrefix(m[1], base+"/") || !strings.Contains(page, `name="twitter:card" content="summary_large_image"`) {
		t.Fatalf("%s: %d %v", path, code, m)
	}
	code, data, h := pubGet(t, m[1], map[string]string{"User-Agent": "WhatsApp/2.23.20.0 A"})
	cfg, err := jpeg.DecodeConfig(strings.NewReader(data))
	if code != 200 || h.Get("Content-Type") != "image/jpeg" || err != nil || cfg.Width != 1200 || cfg.Height != 630 || len(data) >= 600*1024 {
		t.Fatalf("%s card: %d %v %v %d bytes", path, code, cfg, err, len(data))
	}
	return m[1], data
}

// The band page's card: drawn without a picture, the group photo once there
// is one (a new URL), drawn again when the logo switch hides it; the
// Uitagenda's card is fixed and goes with the agenda.
func TestBandAndAgendaCards(t *testing.T) {
	f := newPublicFixture(t)
	base, a := f.ts.URL, f.a
	var doc struct {
		Page store.BandPage `json:"page"`
	}
	a.do("GET", "/api/band/page", nil, &doc)
	doc.Page.Public.Logo = true
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	art, drawn := cardOf(t, base, "/p/"+f.slug)
	if !strings.HasSuffix(art, "/og.jpg?v=art") {
		t.Fatal(art)
	}
	var up struct{ Photo int64 }
	readBody(t, a.rawT("PUT", "/api/band/photo", "image/jpeg", photoJPEG(t, 640, 480, 1), nil), &up)
	photo, fromPhoto := cardOf(t, base, "/p/"+f.slug)
	if !strings.HasSuffix(photo, "/og.jpg?v=photo-"+itoa(up.Photo)) || fromPhoto == drawn {
		t.Fatal("the card does not follow the photo", photo)
	}
	doc.Page.Public.Logo = false
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	if again, data := cardOf(t, base, "/p/"+f.slug); again != art || data != drawn {
		t.Fatal("the photo stays on the card with the switch off", again)
	}
	doc.Page.Public.On = false
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	if code, _, _ := pubGet(t, base+"/p/"+f.slug+"/og.jpg", nil); code != http.StatusNotFound {
		t.Fatalf("card of a page that is off = %d", code)
	}

	if card, _ := cardOf(t, base, "/uitagenda"); card != base+"/uitagenda/og.jpg" {
		t.Fatal(card)
	}
}
