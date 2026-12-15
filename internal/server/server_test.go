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

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/web"
)

func TestServesIndexUnchanged(t *testing.T) {
	conn, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()

	ts := httptest.NewServer(New(conn))
	defer ts.Close()

	want, _ := fs.ReadFile(web.Files, web.Index)
	res, err := http.Get(ts.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !bytes.Equal(got, want) {
		t.Fatalf("GET / = %d, %d bytes; want 200, %d bytes", res.StatusCode, len(got), len(want))
	}

	// Songs page references a content-hashed bundle that is served immutable.
	res, err = http.Get(ts.URL + "/songs/12")
	if err != nil {
		t.Fatal(err)
	}
	page, _ := io.ReadAll(res.Body)
	res.Body.Close()
	m := regexp.MustCompile(`/assets/songs\.[0-9a-f]{12}\.js`).Find(page)
	if m == nil {
		t.Fatalf("songs page has no hashed bundle reference")
	}
	res, err = http.Get(ts.URL + string(m))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("bundle: %d %q", res.StatusCode, res.Header.Get("Cache-Control"))
	}

	for path, code := range map[string]int{"/healthz": 200, "/nope": 404, "/assets/songs.js": 404} {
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
