//go:build linux

package catalogue

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// An unlinked file in the SQLite temp folder is counted while it is open,
// whatever name /proc gives it; one elsewhere is not.
func TestOpenTempBytes(t *testing.T) {
	tmp, other := t.TempDir(), t.TempDir()
	t.Setenv("SQLITE_TMPDIR", tmp)
	base := openTempBytes()
	hold := func(dir string, n int) *os.File {
		f, err := os.CreateTemp(dir, "x")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.Remove(f.Name()); err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write(make([]byte, n)); err != nil {
			t.Fatal(err)
		}
		return f
	}
	a := hold(tmp, 70000)
	b := hold(other, 50000)
	defer b.Close()
	if got := openTempBytes() - base; got != 70000 {
		t.Fatalf("open temp bytes %d, want 70000", got)
	}
	a.Close()
	if got := openTempBytes() - base; got != 0 {
		t.Fatalf("closed temp file still counted: %d", got)
	}
}

// A real sort spills to SQLite temp files that no folder lists; the
// watchdog still sees them.
func TestOpenTempBytesSort(t *testing.T) {
	t.Setenv("SQLITE_TMPDIR", t.TempDir())
	db, err := open(filepath.Join(t.TempDir(), "x.db"), "mode=rwc")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, q := range []string{"PRAGMA temp_store=FILE", "PRAGMA cache_size=-512", "CREATE TABLE a(x TEXT)",
		"WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i<400000) INSERT INTO a SELECT hex(randomblob(40)) FROM c"} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	base := openTempBytes()
	done := make(chan error, 1)
	go func() { _, err := db.Exec("CREATE INDEX ix ON a(x)"); done <- err }()
	var most int64
	for {
		select {
		case err := <-done:
			if err != nil || most == 0 {
				t.Fatalf("temp files during the sort: %d bytes (%v)", most, err)
			}
			return
		case <-time.After(time.Millisecond):
			most = max(most, openTempBytes()-base)
		}
	}
}
