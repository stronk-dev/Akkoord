//go:build linux || darwin

package vaultdisk

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"testing"
)

const (
	key = "testKey-abcdefghijklmnop"
	id  = "0123456789abcdef0123456789abcdef"
)

func sum(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func want(t *testing.T, err, expected error) {
	t.Helper()
	if !errors.Is(err, expected) {
		t.Fatalf("got %v, want %v", err, expected)
	}
}

func opened(t *testing.T, c Config) *Disk {
	t.Helper()
	d, err := Open(c)
	check(t, err)
	return d
}

func fixture(t *testing.T, budget int64) (Config, *Disk) {
	t.Helper()
	c := Config{Root: t.TempDir(), ID: id, Budget: budget}
	check(t, Init(c))
	return c, opened(t, c)
}

func TestResumeAfterRestartAndLostReceipt(t *testing.T) {
	c, d := fixture(t, 0)
	data := []byte("synthetic recording")
	size, hash := int64(len(data)), sum(data)
	begin := func(wantOffset int64) {
		t.Helper()
		n, err := d.Begin(key, size, hash)
		check(t, err)
		if n != wantOffset {
			t.Fatalf("offset %d, want %d", n, wantOffset)
		}
	}
	begin(0)
	check(t, d.Write(key, 0, data[:7]))
	d = opened(t, c)
	begin(7)
	check(t, d.Write(key, 0, data[:7]))
	want(t, d.Write(key, 0, []byte("other")), ErrConflict)
	want(t, d.Write(key, 8, data[8:]), ErrConflict)
	want(t, d.Commit(key, size, hash), ErrConflict)
	check(t, d.Write(key, 3, data[3:]))
	d = opened(t, c)
	begin(size)
	_, _, err := d.Stat(key)
	want(t, err, os.ErrNotExist)
	if got, err := d.List(t.Context()); err != nil || len(got) != 0 {
		t.Fatalf("staging visible: %v %v", got, err)
	}
	if got, err := d.Inventory(t.Context(), true); err != nil || !slices.Equal(got, []string{"~" + key}) {
		t.Fatalf("missing resumable stage %v %v", got, err)
	}
	want(t, d.Commit(key, size, sum(nil)), ErrConflict)
	check(t, d.Commit(key, size, hash))
	f := filepath.Join(c.Root, key+ready)
	before, err := os.Stat(f)
	check(t, err)
	d = opened(t, c)
	begin(size)
	check(t, d.Commit(key, size, hash))
	after, err := os.Stat(f)
	check(t, err)
	if !os.SameFile(before, after) || after.Mode().Perm() != 0600 {
		t.Fatal("installed file replaced or exposed")
	}
	if n, digest, err := d.Stat(key); err != nil || n != size || digest != hash {
		t.Fatalf("stat %d %q %v", n, digest, err)
	}
	if got, err := d.Read(key, 7, size-7); err != nil || !bytes.Equal(got, data[7:]) {
		t.Fatalf("wrong bytes %q %v", got, err)
	}
	_, err = d.Begin(key, size, sum(nil))
	want(t, err, ErrConflict)
	check(t, d.Delete(key))
	check(t, d.Delete(key))
	want(t, d.Commit(key, size, hash), os.ErrNotExist)
	_, err = d.Read(key, 0, 1)
	want(t, err, os.ErrNotExist)
}

func TestPressureAndDigestConflict(t *testing.T) {
	c, d := fixture(t, 10)
	data := []byte("0123456789")
	hash := sum(data)
	status := func(available, written int64) {
		t.Helper()
		free, used, err := d.Status()
		if err != nil || free != available || used != written {
			t.Fatalf("status %d/%d %v, want %d/%d", free, used, err, available, written)
		}
	}
	status(10, 0)
	_, err := d.Begin(key, 11, hash)
	want(t, err, ErrUnavailable)
	_, err = d.Begin(key, 10, hash)
	check(t, err)
	check(t, d.Write(key, 0, data[:5]))
	status(0, 5)
	_, err = d.Begin(key+"a", 1, hash)
	want(t, err, ErrUnavailable)
	check(t, d.Write(key, 5, data[:5]))
	want(t, d.Commit(key, 10, hash), ErrConflict)
	status(10, 0)
	_, err = d.Begin(key, 10, hash)
	check(t, err)
	check(t, d.Write(key, 0, data))
	check(t, d.Commit(key, 10, hash))
	status(0, 10)
	f := filepath.Join(c.Root, key+ready)
	damaged := append(object{size: 10, sum: sha256.Sum256(data)}.header(), bytes.Repeat([]byte{0}, 10)...)
	check(t, os.WriteFile(f, damaged, 0600))
	want(t, d.Commit(key, 10, hash), ErrConflict)
	_, err = d.Begin(key, 10, hash)
	want(t, err, ErrConflict)
	check(t, os.Truncate(f, headerSize+1))
	check(t, d.CheapStatus()) // heartbeats only inspect marker and mounts
	_, err = d.List(t.Context())
	want(t, err, ErrConflict)
	check(t, d.Delete(key))
	status(10, 0)
}

func TestIdentityAndMissingMount(t *testing.T) {
	c, d := fixture(t, 10)
	check(t, Init(c))
	save := c.Root + ".detached"
	check(t, os.Rename(c.Root, save))
	_, err := d.Begin(key, 4, sum(nil))
	want(t, err, ErrUnavailable)
	if _, err := os.Stat(c.Root); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("created substitute root")
	}
	check(t, os.Mkdir(c.Root, 0700))
	want(t, d.CheapStatus(), ErrUnavailable)
	_, _, err = d.Status()
	want(t, err, ErrUnavailable)
	check(t, os.WriteFile(filepath.Join(c.Root, "unrelated"), nil, 0600))
	want(t, Init(c), ErrUnavailable)
	check(t, os.Remove(filepath.Join(c.Root, "unrelated")))
	// A machine's writability probe in the empty folder at that moment
	// (its heartbeat offers) is no content: Init still marks it.
	probe := filepath.Join(c.Root, CheckPrefix+"12345")
	check(t, os.WriteFile(probe, nil, 0600))
	check(t, Init(c))
	check(t, os.Remove(probe))
	check(t, os.Remove(filepath.Join(c.Root, marker)))
	check(t, os.Remove(c.Root))
	check(t, os.Rename(save, c.Root))
	_, _, err = d.Status()
	check(t, err)
	other := c
	other.ID = strings.Repeat("a", 32)
	want(t, Init(other), ErrUnavailable)
	_, _, err = opened(t, other).Status()
	want(t, err, ErrUnavailable)
	other = c
	other.Mount = filepath.Dir(c.Root)
	other.Backing = []string{t.TempDir()}
	_, _, err = opened(t, other).Status()
	want(t, err, ErrUnavailable)
	// A covered mount, missing disk or merely matching prefix cannot count.
	info := []string{`1 7 0:11 / /pool rw - fuse.mergerfs pool rw`, `2 7 8:16 / /b\0401 rw shared:2 - ext4 /dev/sdb rw`}
	if fs, err := findMount(info, "2", "/b 1"); err != nil || fs != "ext4" {
		t.Fatal(fs, err)
	}
	for _, path := range []string{"/pool", "/b", "/missing", "/b 1/sub"} {
		_, err := findMount(info, "2", path)
		want(t, err, ErrUnavailable)
	}
}

func TestInvalidRequestsAndLinks(t *testing.T) {
	c, d := fixture(t, 100)
	for _, bad := range []string{"../" + key, key + "/../" + key, "", strings.Repeat("x", 97), key + ".part", key + "\x00"} {
		_, err := d.Begin(bad, 5, sum(nil))
		want(t, err, ErrConflict)
		_, _, err = d.Stat(bad)
		want(t, err, ErrConflict)
		want(t, d.Write(bad, 0, []byte("x")), ErrConflict)
		want(t, d.Commit(bad, 5, sum(nil)), ErrConflict)
		want(t, d.Delete(bad), ErrConflict)
		_, err = d.Read(bad, 0, 1)
		want(t, err, ErrConflict)
	}
	_, err := d.Begin(key, 2, "bad")
	want(t, err, ErrConflict)
	data := []byte("data")
	_, err = d.Begin(key, 4, sum(data))
	check(t, err)
	want(t, d.Write(key, math.MaxInt64, data), ErrConflict)
	want(t, d.Write(key, -1, data), ErrConflict)
	want(t, d.Write(key, 0, make([]byte, maxWrite+1)), ErrConflict)
	check(t, d.Write(key, 0, data))
	check(t, d.Commit(key, 4, sum(data)))
	for _, v := range [][2]int64{{-1, 1}, {0, 0}, {0, maxChunk + 1}, {0, 5}, {math.MaxInt64, 1}} {
		_, err = d.Read(key, v[0], v[1])
		want(t, err, ErrConflict)
	}
	other := filepath.Join(c.Root, key+"x"+pending)
	file := filepath.Join(c.Root, key+ready)
	for _, link := range []func(string, string) error{os.Symlink, os.Link} {
		check(t, link(file, other))
		want(t, d.Write(key+"x", 0, data), ErrConflict)
		want(t, d.Delete(key+"x"), ErrConflict)
		check(t, os.Remove(other))
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err = d.List(ctx)
	want(t, err, context.Canceled)
}

func TestConcurrentReadAndDelete(t *testing.T) {
	_, d := fixture(t, 0)
	data := bytes.Repeat([]byte("d"), 1024)
	_, err := d.Begin(key, 1024, sum(data))
	check(t, err)
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if err := d.Write(key, 0, data); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	check(t, d.Commit(key, 1024, sum(data)))
	if names, err := d.List(t.Context()); err != nil || !slices.Equal(names, []string{key}) {
		t.Fatal(names, err)
	}
	for range 12 {
		wg.Go(func() {
			b, err := d.Read(key, 0, 1024)
			if err != nil && !errors.Is(err, os.ErrNotExist) || err == nil && !bytes.Equal(b, data) {
				t.Errorf("partial read %d %v", len(b), err)
			}
		})
	}
	check(t, d.Delete(key))
	wg.Wait()
}

func TestInterruptedHeaderAndPublish(t *testing.T) {
	c, d := fixture(t, 12)
	// First boot after a crash between creating a staging file and writing
	// the entire header. Incomplete metadata cannot poison inventory.
	check(t, os.WriteFile(filepath.Join(c.Root, key+creating), []byte("AK"), 0600))
	data := []byte("recording")
	n, hash := int64(len(data)), sum(data)
	_, err := d.Begin(key, n, hash)
	check(t, err)
	check(t, d.Write(key, 0, data))
	d.rename = func(*os.Root, string, string) error { return syscall.EXDEV }
	want(t, d.Commit(key, n, hash), ErrUnavailable)
	_, _, err = d.Stat(key)
	want(t, err, os.ErrNotExist)
	d = opened(t, c)
	if off, err := d.Begin(key, n, hash); err != nil || off != n {
		t.Fatal("rename lost complete staging", off, err)
	}
	d.flush = func(*os.Root) error { return ErrUnavailable }
	want(t, d.Commit(key, n, hash), ErrUnavailable)
	d = opened(t, c)
	check(t, d.Commit(key, n, hash))
	if got, err := d.Read(key, 0, n); err != nil || !bytes.Equal(got, data) {
		t.Fatal("failed to retry directory sync", err)
	}
}

func TestBackingMountIdentity(t *testing.T) {
	c := Config{Mount: "/pool", Backing: []string{"/drive1", "/drive2"}}
	disks := map[string]mountInfo{
		"/pool":   {1, "fuse.mergerfs", "transient"},
		"/drive1": {2, "ext4", "disk1"},
		"/drive2": {3, "xfs", "disk2"},
	}
	probe := func(path string) (mountInfo, error) {
		if m, ok := disks[path]; ok {
			return m, nil
		}
		return mountInfo{}, os.ErrNotExist
	}
	original, err := poolIdentity(c, 1, probe)
	check(t, err)
	disks["/pool"] = mountInfo{4, "fuse.mergerfs", "new"}
	if now, err := poolIdentity(c, 4, probe); err != nil || now != original {
		t.Fatal("remount changed persistent identity", err)
	}
	_, err = poolIdentity(c, 99, probe)
	want(t, err, ErrUnavailable)
	disks["/drive2"] = mountInfo{3, "xfs", "different disk"}
	if changed, err := poolIdentity(c, 4, probe); err != nil || changed == original {
		t.Fatal("replacement disk was not detected", err)
	}
	disks["/drive2"] = disks["/drive1"]
	_, err = poolIdentity(c, 4, probe)
	want(t, err, ErrUnavailable)
	delete(disks, "/drive2")
	_, err = poolIdentity(c, 4, probe)
	want(t, err, ErrUnavailable)
}
