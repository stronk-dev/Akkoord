package backupdir

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

func key(t *testing.T) dbbackup.Key {
	t.Helper()
	k, err := dbbackup.LoadKey(filepath.Join(t.TempDir(), "backup.key"), true)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

// The marker decides: a folder without it is an unmounted disk, one with
// another key's pool id belongs to another server, a missing one is never
// made.
func TestFolderMarker(t *testing.T) {
	k := key(t)
	dir := t.TempDir()
	if err := Check(dir, k); !errors.Is(err, ErrNotMounted) {
		t.Fatal("empty folder:", err)
	}
	if err := Check(filepath.Join(dir, "gone"), k); !errors.Is(err, ErrMissing) {
		t.Fatal("missing:", err)
	}
	if err := Init(filepath.Join(dir, "gone"), k, 1); !errors.Is(err, ErrMissing) {
		t.Fatal("init missing:", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "gone")); err == nil {
		t.Fatal("made a missing folder")
	}
	if err := Init(dir, k, 1); err != nil {
		t.Fatal(err)
	}
	if err := Check(dir, k); err != nil {
		t.Fatal(err)
	}
	if err := Init(dir, k, 2); err != nil {
		t.Fatal("init again:", err)
	}
	if err := Check(dir, key(t)); !errors.Is(err, ErrOtherKey) {
		t.Fatal("other key:", err)
	}
	if err := Init(dir, key(t), 3); !errors.Is(err, ErrOtherKey) {
		t.Fatal("init with other key:", err)
	}
}

// An object opens only with its key and only whole; an existing object is
// reused, a damaged one replaced.
func TestObjects(t *testing.T) {
	k := key(t)
	dir := t.TempDir()
	Init(dir, k, 1)
	src := filepath.Join(t.TempDir(), "take.wav")
	body := bytes.Repeat([]byte("riff-fixture "), 300_000) // several chunks
	os.WriteFile(src, body, 0o600)
	n, sum, id, written, err := PutObject(dir, k, src)
	if err != nil || !written || n != int64(len(body)) {
		t.Fatal(n, written, err)
	}
	if _, _, id2, again, err := PutObject(dir, k, src); err != nil || again || id2 != id {
		t.Fatal("same contents written twice", again, err)
	}
	if err := VerifyObject(dir, k, id, n, sum); err != nil {
		t.Fatal(err)
	}
	if err := VerifyObject(dir, key(t), id, n, sum); !errors.Is(err, dbbackup.ErrKey) {
		t.Fatal("other key:", err)
	}
	p := ObjectPath(dir, id)
	raw, _ := os.ReadFile(p)
	if bytes.Contains(raw, []byte("riff-fixture")) {
		t.Fatal("plaintext in the object")
	}
	for _, cut := range [][]byte{raw[:len(raw)-10], append(append([]byte{}, raw[:2000]...), raw[2001:]...)} {
		os.WriteFile(p, cut, 0o600)
		if err := VerifyObject(dir, k, id, n, sum); err == nil {
			t.Fatal("a damaged object verified")
		}
	}
	if _, _, _, written, err := PutObject(dir, k, src); err != nil || !written {
		t.Fatal("damaged object not replaced", written, err)
	}
	if err := VerifyObject(dir, k, id, n, sum); err != nil {
		t.Fatal(err)
	}
}

func TestSafeName(t *testing.T) {
	for name, ok := range map[string]bool{"12.webm": true, "card/3.o.jpg": true, "": false, "../x": false, "/etc/passwd": false,
		"a/../../b": false, ".hidden": false, "a/.b": false, "a//b": false, `a\b`: false} {
		if SafeName(name) != ok {
			t.Fatalf("SafeName(%q) != %v", name, ok)
		}
	}
}
