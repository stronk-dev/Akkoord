package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recovery"
)

// `akkoord admin backup recovery` writes a recovery file from the host's
// key files; `restore-keys` puts every one of them back, byte for byte,
// into an empty data folder (E20).
func TestRecoveryFileRoundTrip(t *testing.T) {
	data := t.TempDir()
	if _, err := dbbackup.LoadKey(filepath.Join(data, dbbackup.KeyFile), true); err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{
		"provider.key":               []byte("provider-fixture\n"),
		"storage/config.json":        []byte(`{"active_key":"a1"}`),
		"storage/keys/a1.key":        bytes.Repeat([]byte{1}, 32),
		"storage/keys/integrity.key": bytes.Repeat([]byte{2}, 32),
		"media/.urlkey":              bytes.Repeat([]byte{4}, 32),
	}
	for n, b := range files {
		p := filepath.Join(data, filepath.FromSlash(n))
		os.MkdirAll(filepath.Dir(p), 0o700)
		os.WriteFile(p, b, 0o600)
	}
	files["backup.key"], _ = os.ReadFile(filepath.Join(data, dbbackup.KeyFile))
	out := filepath.Join(t.TempDir(), "herstel.txt")
	if err := adminBackup([]string{"recovery", "-data", filepath.Join(data, "akkoord.db"), "-o", out}); err != nil {
		t.Fatal(err)
	}
	if fi, _ := os.Stat(out); fi.Mode().Perm() != 0o600 {
		t.Fatal("recovery file mode", fi.Mode())
	}
	text, _ := os.ReadFile(out)
	k, _ := dbbackup.LoadKey(filepath.Join(data, dbbackup.KeyFile), false)
	if !strings.Contains(string(text), recovery.Code(k)) {
		t.Fatal("the file lacks the recovery code")
	}
	if err := adminBackup([]string{"recovery", "-data", filepath.Join(data, "akkoord.db"), "-o", out}); err == nil {
		t.Fatal("overwrote an existing recovery file")
	}
	to := filepath.Join(t.TempDir(), "new")
	if err := adminBackup([]string{"restore-keys", "-key", out, "-to", to}); err != nil {
		t.Fatal(err)
	}
	for n, want := range files {
		if got, _ := os.ReadFile(filepath.Join(to, filepath.FromSlash(n))); !bytes.Equal(got, want) {
			t.Fatalf("%s not restored", n)
		}
	}
	if err := adminBackup([]string{"restore-keys", "-key", filepath.Join(data, dbbackup.KeyFile), "-to", t.TempDir()}); err == nil {
		t.Fatal("restore-keys took backup.key alone")
	}
}
