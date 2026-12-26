package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// serverGoroutines lists the goroutines running code of this package,
// leaving out the test goroutines themselves.
func serverGoroutines() []string {
	buf := make([]byte, 8<<20)
	buf = buf[:runtime.Stack(buf, true)]
	var out []string
	for _, g := range strings.Split(string(buf), "\n\n") {
		if !strings.Contains(g, "akkoord/internal/server.") || strings.Contains(g, "testing.tRunner") {
			continue
		}
		for _, l := range strings.Split(g, "\n") {
			if strings.Contains(l, "akkoord/internal/server.") {
				out = append(out, strings.TrimSpace(l))
				break
			}
		}
	}
	return out
}

// Closing the handler stops and waits for every background loop New and the route
// registrations start (sweeps, watchers, mail and push dispatchers, job
// lanes), so none keeps reading a database that is about to close.
func TestCloseStopsEveryLoop(t *testing.T) {
	before := len(serverGoroutines())
	conn, err := dbtest.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	h := New(conn, WithRecordings(t.TempDir(), 1<<20), WithMedia(t.TempDir(), 1<<20, 0, "")).(Handler)
	ts := httptest.NewServer(h)
	if res, err := http.Get(ts.URL + "/api/about"); err == nil {
		res.Body.Close()
	}
	if running := len(serverGoroutines()); running <= before {
		t.Fatalf("no background loops seen while the server runs (%d before, %d now)", before, running)
	}
	ts.Close()
	start := time.Now()
	h.Close()
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("Close took %v", d)
	}
	// Close returns only once they stopped: none is left to read the
	// database the caller closes next.
	if left := serverGoroutines(); len(left) > before {
		t.Fatalf("%d goroutines of this package still run after Close (%d before):\n%s", len(left), before, strings.Join(left, "\n"))
	}
	h.Close() // a second Close is harmless
}
