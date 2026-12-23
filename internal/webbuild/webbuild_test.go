package webbuild

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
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

// The tour's example songs reach the bundle without the metadata of their test files.
func TestSectionsKeepsOnlyTheSong(t *testing.T) {
	src := "Nachtbus naar huis\nCredits: Someone\nLink: https://example.invalid\nEm    022000\n\n[Couplet]\nEm    C\nDe chauffeur knikt\n\n[Refrein]\nC D\n"
	got := Sections(src)
	if want := "[Couplet]\nEm    C\nDe chauffeur knikt\n\n[Refrein]\nC D\n"; got != want {
		t.Fatalf("Sections = %q, want %q", got, want)
	}
	if Sections("Title: x\nno sections\n") != "" {
		t.Fatal("a text without sections must give nothing")
	}
}

func TestBundleHasNoSongMetadata(t *testing.T) {
	out, err := Build("../..")
	if err != nil {
		t.Fatal(err)
	}
	app := string(out["app.js"])
	if !strings.Contains(app, "De chauffeur knikt") {
		t.Fatal("the example song Nachtbus is missing from the bundle")
	}
	for _, leak := range []string{"Credits: Joris", "ISRC: NLXYZ", "example.invalid/oefenopname"} {
		if strings.Contains(app, leak) {
			t.Errorf("bundle carries test-file metadata %q", leak)
		}
	}
}
