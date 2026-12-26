// Package dbtest gives tests a migrated database without replaying every
// migration for each test. The first Open in a test process migrates one
// template database for real; every later fresh path starts as a copy of
// it. Migration tests keep using db.Open or db.MigrateTo directly.
package dbtest

import (
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"

	"github.com/stronk-dev/akkoord/internal/db"
)

var (
	once    sync.Once
	tmpl    []byte
	tmplErr error
)

// template migrates a database once per process and keeps its bytes.
func template() ([]byte, error) {
	once.Do(func() {
		dir, err := os.MkdirTemp("", "akkoord-dbtemplate-")
		if err != nil {
			tmplErr = err
			return
		}
		defer os.RemoveAll(dir)
		p := filepath.Join(dir, "template.db")
		conn, err := db.Open(context.Background(), p)
		if err != nil {
			tmplErr = err
			return
		}
		// Fold the WAL into the main file so the bytes are the whole database.
		if _, err := conn.Exec("PRAGMA wal_checkpoint(TRUNCATE)"); err != nil {
			conn.Close()
			tmplErr = err
			return
		}
		if err := conn.Close(); err != nil {
			tmplErr = err
			return
		}
		tmpl, tmplErr = os.ReadFile(p)
	})
	return tmpl, tmplErr
}

// Open behaves like db.Open. A path that does not exist yet starts as a copy
// of the template, so db.Open finds it at the latest version; an existing
// file (a reopen after a restart, a restored copy) is opened as it is.
func Open(ctx context.Context, path string) (*sql.DB, error) {
	if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
		b, err := template()
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(path, b, 0o644); err != nil {
			return nil, err
		}
	}
	return db.Open(ctx, path)
}
