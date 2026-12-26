package dbtest

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db"
)

// A fresh path opens at the latest schema with the move fence installed, the
// same as a database migrated for real; an existing file is kept.
func TestOpenMatchesMigrated(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	real, err := db.Open(ctx, filepath.Join(dir, "real.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer real.Close()
	copied, err := Open(ctx, filepath.Join(dir, "copy.db"))
	if err != nil {
		t.Fatal(err)
	}
	q := `SELECT group_concat(type || ' ' || name || ' ' || coalesce(sql, ''), char(10)) FROM (SELECT * FROM sqlite_schema ORDER BY type, name)`
	var a, b string
	var va, vb int
	if err := real.QueryRow(q).Scan(&a); err != nil {
		t.Fatal(err)
	}
	if err := copied.QueryRow(q).Scan(&b); err != nil {
		t.Fatal(err)
	}
	real.QueryRow("PRAGMA user_version").Scan(&va)
	copied.QueryRow("PRAGMA user_version").Scan(&vb)
	if a != b || va != vb || va != db.Latest() {
		t.Fatalf("copy differs from a migrated database: versions %d/%d (latest %d), schema equal %v", va, vb, db.Latest(), a == b)
	}
	if _, err := copied.Exec("CREATE TABLE kept(x)"); err != nil {
		t.Fatal(err)
	}
	copied.Close()
	again, err := Open(ctx, filepath.Join(dir, "copy.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	var n int
	if err := again.QueryRow("SELECT count(*) FROM sqlite_schema WHERE name = 'kept'").Scan(&n); err != nil || n != 1 {
		t.Fatalf("reopen replaced an existing database: %d %v", n, err)
	}
}
