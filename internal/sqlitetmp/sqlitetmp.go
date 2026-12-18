// Package sqlitetmp keeps SQLite temp files on the data disk.
package sqlitetmp

import (
	"errors"
	"os"
	"path/filepath"
)

// UseTempDir sends SQLite's temporary files (large sorts, as when the
// catalogue builds its index) for the whole process to dir, on the data
// disk, instead of the system temp folder, which may be a RAM-backed tmpfs.
// The directory is created private, and files left by an earlier process
// are removed: SQLite unlinks its temp files as soon as it opens them, so a
// leftover belongs to nobody. Call it before the first database opens.
// modernc's SQLite reads SQLITE_TMPDIR when it creates a temp file.
func UseTempDir(dir string) error {
	if dir == "" || !filepath.IsAbs(dir) {
		return errors.New("temp directory must be absolute")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if err := os.RemoveAll(filepath.Join(dir, e.Name())); err != nil {
			return err
		}
	}
	return os.Setenv("SQLITE_TMPDIR", dir)
}

// DataTempDir is the temp folder next to a database file: <data dir>/tmp.
func DataTempDir(dataPath string) (string, error) {
	p, err := filepath.Abs(dataPath)
	if err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(p), "tmp"), nil
}
