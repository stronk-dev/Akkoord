package recovery

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

// fixture writes every kind of key file under a data folder.
func fixture(t *testing.T) (string, []Source, map[string][]byte) {
	t.Helper()
	dir := t.TempDir()
	if _, err := dbbackup.LoadKey(filepath.Join(dir, KeyName), true); err != nil {
		t.Fatal(err)
	}
	files := map[string][]byte{
		"provider.key":               []byte("provider-fixture-secret\n"),
		"storage/config.json":        []byte(`{"active_key":"k1"}`),
		"storage/keys/k1.key":        bytes.Repeat([]byte{7}, 32),
		"storage/keys/integrity.key": bytes.Repeat([]byte{9}, 32),
		"media/.urlkey":              bytes.Repeat([]byte{3}, 32),
	}
	for n, b := range files {
		p := filepath.Join(dir, filepath.FromSlash(n))
		os.MkdirAll(filepath.Dir(p), 0o700)
		os.WriteFile(p, b, 0o600)
	}
	key, _ := os.ReadFile(filepath.Join(dir, KeyName))
	files[KeyName] = key
	src := []Source{{KeyName, filepath.Join(dir, KeyName)}}
	for n := range files {
		if n != KeyName {
			src = append(src, Source{n, filepath.Join(dir, filepath.FromSlash(n))})
		}
	}
	return dir, src, files
}

// The file restores every key byte for byte into an empty data folder.
func TestBundleRestoresEveryKey(t *testing.T) {
	_, src, files := fixture(t)
	src = append(src, Source{"storage/keys/gone.key", "/nonexistent/gone.key"}) // optional, missing: left out
	b, err := Collect(src, 1)
	if err != nil {
		t.Fatal(err)
	}
	if b.Files[0].Name != KeyName || len(b.Files) != len(files) {
		t.Fatalf("bundle: %v", b.Names())
	}
	text := "Akkoord herstelbestand\nwhatever the language says\n\n" + b.Armor() + "\nfooter\n"
	got, err := Parse([]byte(text))
	if err != nil {
		t.Fatal(err)
	}
	to := filepath.Join(t.TempDir(), "new")
	wrote, err := Install(got, to)
	if err != nil || len(wrote) != len(files) {
		t.Fatal(wrote, err)
	}
	for n, want := range files {
		p := filepath.Join(to, filepath.FromSlash(n))
		have, err := os.ReadFile(p)
		if err != nil || !bytes.Equal(have, want) {
			t.Fatalf("%s not restored", n)
		}
		if fi, _ := os.Stat(p); fi.Mode().Perm() != 0o600 {
			t.Fatalf("%s mode %v", n, fi.Mode())
		}
	}
	// Again: nothing to do. A different file already there: refused, untouched.
	if w, err := Install(got, to); err != nil || len(w) != 0 {
		t.Fatal("second install", w, err)
	}
	os.WriteFile(filepath.Join(to, "provider.key"), []byte("other"), 0o600)
	os.Remove(filepath.Join(to, "media", ".urlkey"))
	if _, err := Install(got, to); err == nil {
		t.Fatal("overwrote another provider.key")
	}
	if _, err := os.Stat(filepath.Join(to, "media", ".urlkey")); err == nil {
		t.Fatal("a refused install wrote files")
	}
	// The key file itself and the recovery file both give backup.key.
	k0, _ := dbbackup.LoadKey(filepath.Join(to, KeyName), false)
	rf := filepath.Join(t.TempDir(), "herstel.txt")
	os.WriteFile(rf, []byte(text), 0o600)
	for _, p := range []string{filepath.Join(to, KeyName), rf} {
		k, _, err := KeyFrom(p)
		if err != nil || !bytes.Equal(k, k0) {
			t.Fatal("KeyFrom", p, err)
		}
	}
}

func TestBundleRefusesDamage(t *testing.T) {
	_, src, _ := fixture(t)
	b, _ := Collect(src, 1)
	a := b.Armor()
	if _, err := Parse([]byte("nothing here")); err != ErrNoBundle {
		t.Fatal(err)
	}
	if _, err := Parse([]byte(strings.Replace(a, end, "", 1))); err != ErrBundle {
		t.Fatal("cut", err)
	}
	lines := strings.Split(a, "\n")
	l := []byte(lines[2])
	l[10] ^= 1
	if l[10] == '+' || l[10] == '/' {
		l[10] = 'A'
	}
	lines[2] = string(l)
	if _, err := Parse([]byte(strings.Join(lines, "\n"))); err == nil {
		t.Fatal("a changed line was accepted")
	}
	bad := b
	bad.Files = append([]File{}, b.Files...)
	bad.Files[1].Name = "../etc/passwd"
	if _, err := Parse([]byte(bad.Armor())); err != ErrBundle {
		t.Fatal("a path outside the data folder was accepted", err)
	}
	if _, err := Collect([]Source{{"provider.key", "/nonexistent"}}, 1); err == nil {
		t.Fatal("a bundle without backup.key")
	}
}

func TestCodes(t *testing.T) {
	for i := 0; i < 200; i++ {
		k, _ := dbbackup.LoadKey(filepath.Join(t.TempDir(), "k"), true)
		c := Code(k)
		if len(c) != 56+13 || strings.Count(c, "-") != 13 {
			t.Fatalf("code %q", c)
		}
		for _, typed := range []string{c, strings.ToLower(c), strings.ReplaceAll(c, "-", " "), strings.ReplaceAll(strings.ReplaceAll(c, "-", ""), "0", "o")} {
			got, err := ParseCode(typed)
			if err != nil || !bytes.Equal(got, k) {
				t.Fatalf("%q: %v", typed, err)
			}
		}
		// One mistyped character is caught.
		raw := []byte(c)
		p := (i * 7) % len(raw)
		if raw[p] == '-' {
			p++
		}
		raw[p] = crockford[(strings.IndexByte(crockford, raw[p])+1)%32]
		if _, err := ParseCode(string(raw)); err == nil { // the 20-bit check misses about 1 in a million
			t.Fatalf("typo in %q accepted", raw)
		}
		ch := Check(k)
		if len(ch) != 7 || !CheckMatches(k, strings.ToLower(strings.ReplaceAll(ch, "-", ""))) || CheckMatches(k, "AAA-AAA") && ch != "AAA-AAA" {
			t.Fatalf("check %q", ch)
		}
	}
}
