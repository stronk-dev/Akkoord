package dbbackup

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func fixture(t *testing.T) (Key, string, []File) {
	t.Helper()
	dir := t.TempDir()
	k, err := LoadKey(filepath.Join(dir, KeyFile), true)
	if err != nil {
		t.Fatal(err)
	}
	if fi, err := os.Stat(filepath.Join(dir, KeyFile)); err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatal("key file mode", err)
	}
	again, err := LoadKey(filepath.Join(dir, KeyFile), true)
	if err != nil || !bytes.Equal(again, k) || len(k.ID()) != 16 || len(k.PoolID()) != 32 {
		t.Fatal("key not stable", err)
	}
	live := filepath.Join(dir, "live.db")
	conn, err := sql.Open("sqlite", "file:"+live+"?_pragma=journal_mode(WAL)")
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	for _, q := range []string{`CREATE TABLE songs(id INTEGER PRIMARY KEY, title TEXT)`, `INSERT INTO songs(title) VALUES('Lied een'),('Lied twee')`, `PRAGMA user_version=7`} {
		if _, err := conn.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	snap := filepath.Join(dir, "snap.db")
	if err := Snapshot(context.Background(), conn, snap); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(filepath.Join(dir, "provider.key"), []byte("provider-secret\n"), 0o600)
	os.MkdirAll(filepath.Join(dir, "storage", "keys"), 0o700)
	os.WriteFile(filepath.Join(dir, "storage", "config.json"), []byte(`{"id":"x"}`), 0o600)
	os.WriteFile(filepath.Join(dir, "storage", "keys", "integrity.key"), bytes.Repeat([]byte{7}, 32), 0o600)
	files := []File{{"provider.key", filepath.Join(dir, "provider.key")}, {"storage/config.json", filepath.Join(dir, "storage", "config.json")},
		{"storage/keys/integrity.key", filepath.Join(dir, "storage", "keys", "integrity.key")}, {"storage/keys/absent.key", filepath.Join(dir, "nope")}}
	return k, snap, files
}

func seal(t *testing.T, k Key, snap string, schema int, files []File) ([]byte, Manifest) {
	t.Helper()
	var buf bytes.Buffer
	m, err := Seal(&buf, k, snap, schema, "v-test", time.Now().Unix(), files)
	if err != nil {
		t.Fatal(err)
	}
	return buf.Bytes(), m
}

func TestSealRestoreVerify(t *testing.T) {
	k, snap, files := fixture(t)
	b, m := seal(t, k, snap, 7, files)
	if len(m.Files) != 3 || m.Schema != 7 || m.DBBytes == 0 {
		t.Fatalf("manifest %+v", m)
	}
	for _, secret := range []string{"provider-secret", "Lied een", "SQLite format"} {
		if bytes.Contains(b, []byte(secret)) {
			t.Fatalf("%q readable in the sealed file", secret)
		}
	}
	dir := filepath.Join(t.TempDir(), "restore")
	got, err := Restore(bytes.NewReader(b), k, dir)
	if err != nil {
		t.Fatal(err)
	}
	if got.DBSHA256 != m.DBSHA256 {
		t.Fatal("manifest differs")
	}
	if err := Verify(context.Background(), dir, got, 7); err != nil {
		t.Fatal(err)
	}
	if err := Verify(context.Background(), dir, got, 6); !errors.Is(err, ErrNewer) {
		t.Fatal("newer schema accepted", err)
	}
	if p, _ := os.ReadFile(filepath.Join(dir, "provider.key")); string(p) != "provider-secret\n" {
		t.Fatal("provider.key not restored")
	}
	if _, err := os.Stat(filepath.Join(dir, "storage", "keys", "integrity.key")); err != nil {
		t.Fatal(err)
	}
	// Not into a folder that holds something.
	if _, err := Restore(bytes.NewReader(b), k, dir); err == nil {
		t.Fatal("restored over existing files")
	}
	// A file copied straight from the machine's store opens too.
	h := sha256.Sum256(b)
	wrapped := binary.BigEndian.AppendUint64([]byte(vaultMagic), uint64(len(b)))
	wrapped = append(append(wrapped, h[:]...), b...)
	if _, err := Restore(bytes.NewReader(wrapped), k, t.TempDir()); err != nil {
		t.Fatal("machine object file:", err)
	}
	// Unknown key file names are never packed.
	if _, err := Seal(&bytes.Buffer{}, k, snap, 7, "v", 0, []File{{"../etc/passwd", snap}}); err == nil {
		t.Fatal("packed an unknown name")
	}
}

func TestCorruptRefused(t *testing.T) {
	k, snap, files := fixture(t)
	b, _ := seal(t, k, snap, 7, files)
	other, _ := LoadKey(filepath.Join(t.TempDir(), KeyFile), true)
	if _, err := Restore(bytes.NewReader(b), other, t.TempDir()); !errors.Is(err, ErrKey) {
		t.Fatal("wrong key:", err)
	}
	for _, c := range []struct {
		name string
		mut  func([]byte) []byte
	}{
		{"flipped byte", func(x []byte) []byte { x[len(x)/2] ^= 1; return x }},
		{"cut", func(x []byte) []byte { return x[:len(x)-40] }},
		{"trailing", func(x []byte) []byte { return append(x, 0) }},
		{"salt", func(x []byte) []byte { x[HeaderSize-1] ^= 1; return x }},
	} {
		if _, err := Restore(bytes.NewReader(c.mut(bytes.Clone(b))), k, t.TempDir()); !errors.Is(err, ErrCorrupt) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
	// A sealed file whose database is damaged opens, but Verify refuses it.
	raw, _ := os.ReadFile(snap)
	bad := filepath.Join(t.TempDir(), "bad.db")
	copy(raw[4096:], bytes.Repeat([]byte{0xff}, 12)) // page 2: the table's b-tree header
	os.WriteFile(bad, raw, 0o600)
	b2, _ := seal(t, k, bad, 7, nil)
	dir := t.TempDir()
	m, err := Restore(bytes.NewReader(b2), k, dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := Verify(context.Background(), dir, m, 7); !errors.Is(err, ErrCorrupt) {
		t.Fatal("damaged database passed:", err)
	}
	// A schema that differs from the manifest is refused.
	b3, _ := seal(t, k, snap, 8, nil)
	dir = t.TempDir()
	m, _ = Restore(bytes.NewReader(b3), k, dir)
	if err := Verify(context.Background(), dir, m, 9); !errors.Is(err, ErrCorrupt) {
		t.Fatal("schema mismatch passed:", err)
	}
}

func TestPrune(t *testing.T) {
	loc := time.UTC
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, loc).Unix()
	var snaps []Snap
	// Every 6 hours for 40 days, 10 MiB each.
	for i := range 160 {
		snaps = append(snaps, Snap{Key: string(rune('a'+i%26)) + time.Unix(start+int64(i)*6*3600, 0).Format("0102150405"), At: start + int64(i)*6*3600, Bytes: 10 << 20})
	}
	p := Policy{IntervalMin: 15, Keep: 4, Daily: 7, Weekly: 4, BudgetMiB: 1 << 20}
	keep, drop := Prune(snaps, p, loc)
	if len(keep)+len(drop) != len(snaps) {
		t.Fatal("lost track")
	}
	newest := snaps[len(snaps)-1]
	if keep[0] != newest {
		t.Fatal("newest not kept first")
	}
	days, weeks := map[int]bool{}, map[int]bool{}
	for _, s := range keep {
		tm := time.Unix(s.At, 0).In(loc)
		days[tm.YearDay()] = true
		_, w := tm.ISOWeek()
		weeks[w] = true
	}
	// 4 newest (one day) + 6 more days + weeks beyond those days.
	if len(days) < 7 || len(weeks) < 4 || len(keep) > 4+7+4 {
		t.Fatalf("kept %d over %d days, %d weeks", len(keep), len(days), len(weeks))
	}
	// The budget wins, but never over the newest.
	p.BudgetMiB = 25
	keep, _ = Prune(snaps, p, loc)
	if len(keep) != 2 || keep[0] != newest {
		t.Fatalf("budget: kept %d", len(keep))
	}
	p.BudgetMiB = 1
	keep, _ = Prune(snaps, p, loc)
	if len(keep) != 1 || keep[0] != newest {
		t.Fatal("budget dropped the newest")
	}
	if !DefaultPolicy.Valid() || (Policy{}).Valid() {
		t.Fatal("policy bounds")
	}
}
