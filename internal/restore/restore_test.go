package restore

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

func fresh(t *testing.T, p Place) {
	t.Helper()
	os.MkdirAll(p.Data(), 0o700)
	conn, err := dbtest.Open(context.Background(), p.DB)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
}

// A restore goes only into an empty place or a first start's; a place in
// use (a band, an account, files, keys without a database) is refused and
// says why.
func TestCheck(t *testing.T) {
	ctx := context.Background()
	place := func(t *testing.T) Place {
		p, err := NewPlace(filepath.Join(t.TempDir(), "data", "akkoord.db"), "", "")
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	t.Run("empty", func(t *testing.T) {
		p := place(t)
		if aside, err := p.Check(ctx); err != nil || len(aside) != 0 {
			t.Fatal(aside, err)
		}
	})
	t.Run("first start", func(t *testing.T) {
		p := place(t)
		fresh(t, p)
		os.WriteFile(filepath.Join(p.Data(), "provider.key"), []byte("fresh"), 0o600)
		os.MkdirAll(p.Media, 0o700)
		os.WriteFile(filepath.Join(p.Media, ".urlkey"), []byte("fresh"), 0o600)
		aside, err := p.Check(ctx)
		if err != nil {
			t.Fatal(err)
		}
		want := map[string]bool{p.DB: true, filepath.Join(p.Data(), "provider.key"): true, filepath.Join(p.Media, ".urlkey"): true}
		for _, f := range aside {
			delete(want, f)
		}
		if len(want) != 0 {
			t.Fatalf("not moved aside: %v (aside %v)", want, aside)
		}
	})
	t.Run("a band", func(t *testing.T) {
		p := place(t)
		fresh(t, p)
		conn, _ := dbtest.Open(ctx, p.DB)
		conn.ExecContext(ctx, `INSERT INTO workspaces(name) VALUES ('Wolven')`)
		conn.Close()
		_, err := p.Check(ctx)
		var use *InUse
		if !errors.As(err, &use) || use.Bands != 1 || !errors.Is(err, ErrInUse) {
			t.Fatal(err)
		}
	})
	t.Run("recordings without a database", func(t *testing.T) {
		p := place(t)
		os.MkdirAll(p.Recordings, 0o700)
		os.WriteFile(filepath.Join(p.Recordings, "12.webm"), []byte("take"), 0o600)
		_, err := p.Check(ctx)
		var use *InUse
		if !errors.As(err, &use) || len(use.Files) != 1 || use.Files[0] != filepath.Join("recordings", "12.webm") {
			t.Fatal(err)
		}
	})
	t.Run("keys without a database", func(t *testing.T) {
		p := place(t)
		os.MkdirAll(p.Data(), 0o700)
		os.WriteFile(filepath.Join(p.Data(), "backup.key"), []byte("k"), 0o600)
		if _, err := p.Check(ctx); !errors.Is(err, ErrInUse) {
			t.Fatal(err)
		}
	})
	t.Run("nothing staged", func(t *testing.T) {
		p := place(t)
		if _, err := (Staged{Place: p}).Install(ctx, time.Now()); err == nil {
			t.Fatal("installed nothing")
		}
	})
}
