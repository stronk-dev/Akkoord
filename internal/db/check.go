package db

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
)

// CheckUpgrade runs the same migrations as startup without modifying the
// source. SQLite takes a consistent snapshot including committed WAL pages.
func CheckUpgrade(ctx context.Context, source string) error {
	path, err := filepath.Abs(source)
	if err != nil {
		return err
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&_pragma=busy_timeout(5000)"}
	src, err := sql.Open("sqlite", u.String())
	if err != nil {
		return err
	}
	defer src.Close()
	dir, err := os.MkdirTemp("", "akkoord-check-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	snapshot := filepath.Join(dir, "check.db")
	if _, err = src.ExecContext(ctx, "VACUUM INTO ?", snapshot); err != nil {
		return fmt.Errorf("snapshot database: %w", err)
	}
	conn, err := Open(ctx, snapshot)
	if err != nil {
		return err
	}
	defer conn.Close()
	var ok string
	if err := conn.QueryRowContext(ctx, "PRAGMA quick_check").Scan(&ok); err != nil {
		return err
	}
	if ok != "ok" {
		return fmt.Errorf("database integrity check failed after migration")
	}
	var invalid bool
	if err := conn.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&invalid); err != nil {
		return err
	}
	if invalid {
		return fmt.Errorf("foreign key violation after migration")
	}
	return nil
}
