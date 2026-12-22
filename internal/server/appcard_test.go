package server

import (
	"bytes"
	"context"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
)

// TestAppCard: a band-only page pasted in a group chat (E11) previews as a
// full card for the crawler, naming the app and the kind of page only.
func TestAppCard(t *testing.T) {
	conn, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ts := httptest.NewServer(New(conn))
	defer ts.Close()
	get := func(p, lang string) (*http.Response, []byte) {
		t.Helper()
		req, _ := http.NewRequest("GET", ts.URL+p, nil)
		req.Header.Set("User-Agent", "WhatsApp/2.23.20.0 A")
		if lang != "" {
			req.Header.Set("Accept-Language", lang)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return res, b
	}
	meta := func(page, prop string) string {
		m := regexp.MustCompile(`<meta (?:property|name)="` + regexp.QuoteMeta(prop) + `" content="([^"]*)"`).FindStringSubmatch(page)
		if m == nil {
			return ""
		}
		return m[1]
	}
	for _, c := range []struct{ path, lang, title string }{
		{"/afspraak/12", "", "Een afspraak van je band · Akkoord"},
		{"/b/wolvenband/afspraak/12", "nl", "Een afspraak van je band · Akkoord"},
		{"/b/wolvenband/setlijsten/3", "en-GB,en;q=0.9", "A setlist from your band · Akkoord"},
		{"/b/wolvenband/oefenen", "de", "Deine Übungsliste · Akkoord"},
		{"/b/wolvenband/opnames/40", "fr", "Un enregistrement de ton groupe · Akkoord"},
		{"/liedjes", "", "Akkoord"},
	} {
		res, b := get(c.path, c.lang)
		page := string(b)
		if res.StatusCode != 200 || !strings.Contains(page, `name="akkoord-build"`) {
			t.Fatalf("%s: not the app (%d)", c.path, res.StatusCode)
		}
		head, _, _ := strings.Cut(page, "</head>")
		if got := meta(head, "og:title"); got != c.title {
			t.Errorf("%s: og:title %q, want %q", c.path, got, c.title)
		}
		if meta(head, "og:description") == "" || meta(head, "twitter:card") != "summary_large_image" {
			t.Errorf("%s: no description or large card", c.path)
		}
		if strings.Contains(head, "wolvenband") {
			t.Errorf("%s: the card names the band", c.path)
		}
		if img := meta(head, "og:image"); img != ts.URL+"/og/akkoord.jpg" {
			t.Errorf("%s: og:image %q", c.path, img)
		}
	}
	res, b := get("/og/akkoord.jpg", "")
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(b))
	if res.StatusCode != 200 || err != nil || cfg.Width != 1200 || cfg.Height != 630 || len(b) >= 600<<10 {
		t.Fatalf("card image: %d %v %dx%d %d bytes", res.StatusCode, err, cfg.Width, cfg.Height, len(b))
	}
}
