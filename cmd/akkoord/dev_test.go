package main

import (
	"bytes"
	"context"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

// make dev in one terminal: an empty database gets Testband and its first
// invite; once someone joined, a later run prints a sign-in link for them.
func TestDevPreparesDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "dev.db")
	var out bytes.Buffer
	if err := devCmd([]string{"-data", path, "-base-url", "http://127.0.0.1:8080/"}, &out); err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`http://127\.0\.0\.1:8080/i/(testband/\S+)`).FindStringSubmatch(out.String())
	if m == nil || !strings.Contains(out.String(), "Testband") {
		t.Fatalf("first run: %q", out.String())
	}
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: conn}
	if _, _, _, err := st.Join(ctx, m[1], "Ada", 0, true); err != nil {
		t.Fatal(err)
	}
	conn.Close()
	out.Reset()
	if err := devCmd([]string{"-data", path}, &out); err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`Sign in as Ada \(Testband\).*\n\s+http://127\.0\.0\.1:8080/d/\S+`).MatchString(out.String()) {
		t.Fatalf("second run: %q", out.String())
	}
	conn, _ = dbtest.Open(ctx, path)
	defer conn.Close()
	var n int
	conn.QueryRow(`SELECT count(*) FROM workspaces`).Scan(&n)
	if n != 1 {
		t.Fatalf("%d bands after two runs", n)
	}
}
