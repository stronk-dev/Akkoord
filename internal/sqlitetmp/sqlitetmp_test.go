package sqlitetmp

import (
	"os"
	"path/filepath"
	"testing"
)

func TestUseTempDir(t *testing.T) {
	prior, had := os.LookupEnv("SQLITE_TMPDIR")
	t.Cleanup(func() {
		if had {
			os.Setenv("SQLITE_TMPDIR", prior)
		} else {
			os.Unsetenv("SQLITE_TMPDIR")
		}
	})
	data := filepath.Join(t.TempDir(), "akkoord.db")
	dir, err := DataTempDir(data)
	if err != nil || dir != filepath.Join(filepath.Dir(data), "tmp") {
		t.Fatal(dir, err)
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "etilqs_stale"), []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := UseTempDir(dir); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(dir)
	if err != nil || info.Mode().Perm() != 0700 || os.Getenv("SQLITE_TMPDIR") != dir {
		t.Fatal(info.Mode(), err, os.Getenv("SQLITE_TMPDIR"))
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Fatal("stale temp files kept", left)
	}
	if UseTempDir("relative") == nil {
		t.Fatal("relative temp directory accepted")
	}
}
