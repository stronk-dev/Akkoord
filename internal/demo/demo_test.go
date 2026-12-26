package demo

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
	"github.com/stronk-dev/akkoord/internal/store"
)

func open(t *testing.T) (string, func() Options) {
	t.Helper()
	dir := t.TempDir()
	return filepath.Join(dir, "demo.db"), func() Options {
		return Options{Songs: "../../testdata", Recordings: filepath.Join(dir, "recordings"), Media: filepath.Join(dir, "media"),
			Now: time.Date(2026, 6, 10, 12, 0, 0, 0, time.Local)}
	}
}

// The demo seeds a populated band once, keeps it on a second run with
// fresh sign-in links, and puts in only the repo's original and
// public-domain song texts.
func TestSeedDemoBand(t *testing.T) {
	ctx := context.Background()
	path, opts := open(t)
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	res, err := Seed(ctx, conn, opts())
	if err != nil {
		t.Fatal(err)
	}
	if !res.Seeded || len(res.People) != 4 {
		t.Fatalf("seeded %v, %d people", res.Seeded, len(res.People))
	}
	if res.People[0].Name != "Sanne" || !res.People[0].Admin || res.People[1].Admin {
		t.Fatalf("people: %+v", res.People)
	}
	count := func(q string) (n int) {
		t.Helper()
		if err := conn.QueryRowContext(ctx, q).Scan(&n); err != nil {
			t.Fatal(q, err)
		}
		return n
	}
	for q, min := range map[string]int{
		`SELECT count(*) FROM songs`:                                                           len(songs),
		`SELECT count(*) FROM setlists`:                                                        1,
		`SELECT count(*) FROM events`:                                                          9,
		`SELECT count(*) FROM recordings WHERE source_id IS NULL`:                              3,
		`SELECT count(*) FROM recordings WHERE source_id IS NOT NULL`:                          4,
		`SELECT count(*) FROM messages`:                                                        6,
		`SELECT count(*) FROM members WHERE account_id IS NOT NULL`:                            4,
		`SELECT count(*) FROM accounts WHERE admin_at IS NOT NULL`:                             1,
		`SELECT count(*) FROM account_alerts WHERE seen_at IS NULL AND kind = 'admin_granted'`: 0,
	} {
		if n := count(q); n < min || (min == 0 && n != 0) {
			t.Errorf("%s = %d, want at least %d", q, n, min)
		}
	}
	// Every line of every song text comes from the demo's testdata files
	// (originals written for this repo, or public domain): never anything else.
	var known strings.Builder
	for _, s := range songs {
		b, err := os.ReadFile(filepath.Join("../../testdata", s.file+".txt"))
		if err != nil {
			t.Fatal(err)
		}
		known.Write(b)
	}
	meta := regexp.MustCompile(`^(Title|Artist|Duration|Status|Key|Tempo|Capo|Time|Tuning): `)
	rows, err := conn.QueryContext(ctx, `SELECT body FROM revisions`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var body string
		rows.Scan(&body)
		for _, line := range strings.Split(body, "\n") {
			line = strings.TrimSpace(line)
			if line == "" || meta.MatchString(line) {
				continue
			}
			if !strings.Contains(known.String(), line) {
				t.Errorf("song line not from the demo's testdata: %q", line)
			}
		}
	}
	rows.Close()

	// A second run keeps the band and hands out new links.
	before := count(`SELECT count(*) FROM songs`)
	again, err := Seed(ctx, conn, opts())
	if err != nil {
		t.Fatal(err)
	}
	if again.Seeded || again.Workspace != res.Workspace || len(again.People) != 4 || again.People[0].Path == res.People[0].Path {
		t.Fatalf("second run: %+v", again)
	}
	if n := count(`SELECT count(*) FROM songs`); n != before {
		t.Fatalf("second run added songs: %d", n)
	}
}

// A database with anything but the demo in it is refused and left alone.
func TestSeedRefusesForeignDatabase(t *testing.T) {
	ctx := context.Background()
	path, opts := open(t)
	conn, err := dbtest.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	st := &store.Store{DB: conn}
	if _, err := st.CreateWorkspace(ctx, "De Echte Band"); err != nil {
		t.Fatal(err)
	}
	if _, err := Seed(ctx, conn, opts()); !errors.Is(err, ErrForeign) {
		t.Fatalf("err = %v, want ErrForeign", err)
	}
	var n int
	conn.QueryRowContext(ctx, `SELECT count(*) FROM workspaces`).Scan(&n)
	if n != 1 || st.Setting(ctx, marker) != "" {
		t.Fatalf("foreign database changed: %d bands, marker %q", n, st.Setting(ctx, marker))
	}
}
