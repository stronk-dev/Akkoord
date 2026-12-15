package server

import (
	"bytes"
	"context"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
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

	for path, code := range map[string]int{"/healthz": 200, "/nope": 404} {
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
