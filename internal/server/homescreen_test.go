package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// TestHomeScreenTopEdge pins what keeps the header solid under the status bar
// of the iOS/iPadOS 26+ Home Screen app. Without a full-width fixed or sticky
// box at the top, WebKit draws its Liquid Glass scroll-edge blur over the
// header; with one, it fills the status bar with that box's colour. Apple asks
// for no apple-mobile-web-app-status-bar-style key, so the bar follows the page.
func TestHomeScreenTopEdge(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()
	get := func(p string) string {
		t.Helper()
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return string(b)
	}

	page := get("/")
	head, _, _ := strings.Cut(page, "</head>")
	if !regexp.MustCompile(`<meta name="viewport" content="[^"]*viewport-fit=cover`).MatchString(head) {
		t.Error("viewport lost viewport-fit=cover: the header must reach under the status bar")
	}
	if strings.Contains(head, "apple-mobile-web-app-status-bar-style") {
		t.Error("apple-mobile-web-app-status-bar-style is set: leave it out so the status bar follows the header")
	}
	if !strings.Contains(head, `<meta name="theme-color" content="#2a1d16">`) {
		t.Error("theme-color is not the header colour #2a1d16")
	}
	if !strings.Contains(head, "--wood:#2a1d16") || !regexp.MustCompile(`\.top\{grid-column:1/-1;background:var\(--wood\)`).MatchString(head) {
		t.Error("the header is no longer full width in the solid --wood colour")
	}
	if !strings.Contains(head, "body>.top{position:sticky;top:0}") {
		t.Error("the header is not sticky at top:0, so iOS 26+ blurs it in the Home Screen app")
	}
	if strings.Contains(head, "backdrop-filter") {
		t.Error("a backdrop-filter in the shell makes WebKit treat the top edge as multiple colours")
	}

	var m struct {
		Display    string `json:"display"`
		ThemeColor string `json:"theme_color"`
	}
	if err := json.Unmarshal([]byte(get("/manifest.webmanifest")), &m); err != nil {
		t.Fatal(err)
	}
	if m.Display != "standalone" || m.ThemeColor != "#2a1d16" {
		t.Errorf("manifest display %q theme_color %q, want standalone and #2a1d16", m.Display, m.ThemeColor)
	}
}
