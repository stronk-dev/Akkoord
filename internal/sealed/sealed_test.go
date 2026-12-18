package sealed

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestSealRoundTripAndContext(t *testing.T) {
	path := filepath.Join(t.TempDir(), "provider.key")
	b := File(path)
	ct, err := b.Seal([]byte("refresh-abc"), "spotify:1")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(ct, []byte("refresh-abc")) {
		t.Fatal("plaintext in ciphertext")
	}
	if got, err := b.Open(ct, "spotify:1"); err != nil || string(got) != "refresh-abc" {
		t.Fatal(string(got), err)
	}
	// Another account's context does not open it: a row cannot be moved.
	if _, err := b.Open(ct, "spotify:2"); !errors.Is(err, ErrOpen) {
		t.Fatal("opened under another context")
	}
	fi, err := os.Stat(path)
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatal(fi, err)
	}
	// The same file gives the same key after a restart.
	if got, err := File(path).Open(ct, "spotify:1"); err != nil || string(got) != "refresh-abc" {
		t.Fatal(err)
	}
	id1, _ := b.KeyID()
	// A lost key file: a new key, old ciphertext no longer opens, no panic.
	os.Remove(path)
	fresh := File(path)
	if _, err := fresh.Open(ct, "spotify:1"); !errors.Is(err, ErrOpen) {
		t.Fatal("opened with a new key")
	}
	if id2, _ := fresh.KeyID(); id2 == id1 {
		t.Fatal("same key id")
	}
	if _, err := fresh.Open([]byte("short"), "x"); !errors.Is(err, ErrOpen) {
		t.Fatal("short ciphertext")
	}
}

func TestBadKeyFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "provider.key")
	os.WriteFile(path, []byte("not a key"), 0o600)
	if _, err := File(path).Seal([]byte("x"), "c"); err == nil {
		t.Fatal("sealed with a broken key file")
	}
}
