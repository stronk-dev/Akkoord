package server

import (
	"context"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/web"
)

// TestNoGoogleFonts: no served HTML, CSS or JS mentions a Google font host
// (AGENTS.md rule 5); the fonts come from this server, hashed and immutable,
// and the service worker precaches them.
func TestNoGoogleFonts(t *testing.T) {
	google := regexp.MustCompile(`(?i)googleapis|gstatic`)
	// Everything embedded that the server could hand out.
	fs.WalkDir(web.Files, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		switch path.Ext(p) {
		case ".html", ".css", ".js", ".mjs", ".svg", ".webmanifest":
			b, _ := fs.ReadFile(web.Files, p)
			if google.Match(b) {
				t.Errorf("embedded %s references a Google host", p)
			}
		}
		return nil
	})

	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()
	get := func(p string) (*http.Response, string) {
		t.Helper()
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		return res, string(b)
	}

	// The page as served (share, aanvragen and signed-out pages are the same shell)
	// and every asset it references, plus the worker and the manifest.
	_, page := get("/s/abc")
	_, sw := get("/sw.js")
	_, mf := get("/manifest.webmanifest")
	served := map[string]string{"/s/abc": page, "/sw.js": sw, "/manifest.webmanifest": mf}
	for _, p := range []string{"/aanvragen", "/liedjes", "/"} {
		_, served[p] = get(p)
	}
	for _, ref := range regexp.MustCompile(`/assets/[A-Za-z0-9._-]+`).FindAllString(page+sw, -1) {
		if _, ok := served[ref]; !ok {
			_, served[ref] = get(ref)
		}
	}
	for p, b := range served {
		if strings.HasSuffix(p, ".woff2") {
			continue
		}
		if google.MatchString(b) {
			t.Errorf("served %s references a Google host", p)
		}
	}

	for _, f := range []string{"inter", "archivo"} {
		ref := regexp.MustCompile(`/assets/` + f + `\.[0-9a-f]{12}\.woff2`).FindString(page)
		if ref == "" {
			t.Fatalf("page has no hashed %s.woff2", f)
		}
		res, b := get(ref)
		if res.StatusCode != 200 || res.Header.Get("Content-Type") != "font/woff2" ||
			!strings.Contains(res.Header.Get("Cache-Control"), "immutable") || !strings.HasPrefix(b, "wOF2") {
			t.Errorf("%s: %d %q %q", ref, res.StatusCode, res.Header.Get("Content-Type"), res.Header.Get("Cache-Control"))
		}
		if !strings.Contains(sw, `"`+ref+`"`) {
			t.Errorf("service worker does not precache %s", ref)
		}
	}
	if !strings.Contains(page, "font-display:swap") {
		t.Error("@font-face without font-display:swap")
	}
}
