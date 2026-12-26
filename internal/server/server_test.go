package server

import (
	"bytes"
	"context"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/web"
)

var appCardTags = regexp.MustCompile(`<meta (property="og:[a-z:_]+"|name="twitter:card"|name="description") content="[^"]*">`)

func TestServesApp(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()

	// Every app route serves the same shell, referencing a content-hashed bundle.
	var first []byte
	for _, p := range []string{"/", "/liedjes", "/liedjes/12", "/grepen", "/band", "/planner", "/planner/2026-12", "/opnames", "/opnames/3", "/opnames/3/bewerken", "/opnames/sessie/2", "/i/abc", "/i/band/bas-01-sok-20", "/d/sok-42-bas", "/s/abc"} {
		res, err := http.Get(ts.URL + p)
		if err != nil {
			t.Fatal(err)
		}
		got, _ := io.ReadAll(res.Body)
		res.Body.Close()
		// The link preview card names the kind of page (a date, a set, a take),
		// so only the shell outside those tags must be the same everywhere.
		got = appCardTags.ReplaceAll(got, nil)
		if res.StatusCode != 200 || !bytes.Contains(got, []byte("<title>Akkoord</title>")) {
			t.Fatalf("GET %s = %d", p, res.StatusCode)
		}
		if first == nil {
			first = got
		} else if !bytes.Equal(got, first) {
			t.Fatalf("GET %s served a different page", p)
		}
	}
	m := regexp.MustCompile(`/assets/app\.[0-9a-f]{12}\.js`).Find(first)
	if m == nil {
		t.Fatalf("app has no hashed bundle reference")
	}
	src, _ := fs.ReadFile(web.Files, web.App)
	if !bytes.Contains(src, []byte(`src="/assets/app.js"`)) {
		t.Fatal("app.html should reference the plain bundle name")
	}
	res, err := http.Get(ts.URL + string(m))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("bundle: %d %q", res.StatusCode, res.Header.Get("Cache-Control"))
	}

	for path, code := range map[string]int{"/healthz": 200, "/nope": 404, "/assets/app.js": 404,
		"/favicon.ico": 200, "/brand/favicon.svg": 200, "/brand/icon-192.png": 200, "/manifest.webmanifest": 200,
		"/brand/README.md": 404, "/brand/akkoord-mascot.js": 404} {
		res, err := http.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != code {
			t.Errorf("GET %s = %d, want %d", path, res.StatusCode, code)
		}
	}
}

func TestOldSongURLsRedirect(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for from, to := range map[string]string{"/songs": "/liedjes", "/songs/7": "/liedjes/7"} {
		res, err := c.Get(ts.URL + from)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != 301 || res.Header.Get("Location") != to {
			t.Errorf("GET %s = %d %q", from, res.StatusCode, res.Header.Get("Location"))
		}
	}
}

func TestServiceWorker(t *testing.T) {
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	srv := New(conn).(Handler)
	t.Cleanup(srv.Close)
	ts := httptest.NewServer(srv)
	defer ts.Close()

	res, err := http.Get(ts.URL + "/sw.js")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(res.Header.Get("Cache-Control"), "no-cache") || res.Header.Get("Service-Worker-Allowed") != "/" {
		t.Fatalf("sw.js: %d %q", res.StatusCode, res.Header.Get("Cache-Control"))
	}
	s := string(body)
	if strings.Contains(s, "__VERSION__") || strings.Contains(s, "__ASSETS__") {
		t.Fatal("sw.js template not filled in")
	}
	// It precaches exactly the bundle the app page references.
	page, _ := http.Get(ts.URL + "/liedjes")
	pb, _ := io.ReadAll(page.Body)
	page.Body.Close()
	m := regexp.MustCompile(`/assets/app\.[0-9a-f]{12}\.js`).Find(pb)
	if m == nil || !strings.Contains(s, `"`+string(m)+`"`) {
		t.Fatalf("sw.js does not precache %s", m)
	}
}
