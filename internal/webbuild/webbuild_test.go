package webbuild

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

// web/dist is committed so `go build` alone works; it must match web/src.
func TestDistUpToDate(t *testing.T) {
	root := filepath.Join("..", "..")
	files, err := Build(root)
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range files {
		got, err := os.ReadFile(filepath.Join(root, "web", "dist", name))
		if err != nil || !bytes.Equal(got, want) {
			t.Errorf("web/dist/%s is stale: run `make web`", name)
		}
	}
}
