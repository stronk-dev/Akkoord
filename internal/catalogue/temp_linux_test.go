//go:build linux

package catalogue

import (
	"path/filepath"
	"testing"
	"time"
)

// A real sort spills to SQLite temp files that no folder lists; the
// watchdog still sees them grow.
func TestOpenTempBytes(t *testing.T) {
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
		case <-time.After(2 * time.Millisecond):
			most = max(most, openTempBytes())
		}
	}
}
