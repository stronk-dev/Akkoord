package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

func TestCheckRecordings(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(t.TempDir(), "restore ?#.db")
	run := func() error { return admin([]string{"check-recordings", "-data", path, "-recordings", dir}) }
	if run() == nil {
		t.Fatal("accepted absent backup")
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("created database")
	}
	original := filepath.Join(t.TempDir(), "app.db")
	conn, err := dbtest.Open(t.Context(), original)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate a backup from before deletion receipts. Opening it via
	// the live service would migrate it before the check.
	if _, err = conn.Exec("DROP TRIGGER recording_deleted; DROP TABLE recording_cleanup"); err != nil {
		t.Fatal(err)
	}
	if err = conn.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.Rename(original, path); err != nil {
		t.Fatal(err)
	}
	if err = run(); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "unknown"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := admin([]string{"check-recordings", "-data", path, "-recordings", dir, "-details"}); err == nil || err.Error() != "recording inventory requires investigation" {
		t.Fatalf("pre-receipt trace: %v", err)
	}
	if run() == nil {
		t.Fatal("unknown files should require review")
	}
}
