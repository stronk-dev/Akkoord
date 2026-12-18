package vaultcodec

import (
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/recstore"
)

func sample(t *testing.T, s *Storage, i int64, p []byte) io.ReadSeekCloser {
	t.Helper()
	r, err := s.Get(t.Context(), object)
	check(t, err)
	_, err = r.Seek(i*chunkSize, io.SeekStart)
	check(t, err)
	b := make([]byte, 16)
	_, err = io.ReadFull(r, b)
	check(t, err)
	if !bytes.Equal(b, p[i*chunkSize:i*chunkSize+16]) {
		t.Fatal("cached bytes changed")
	}
	return r
}

func cacheFile(t *testing.T, c Config) string {
	t.Helper()
	files, err := os.ReadDir(c.CacheDir)
	check(t, err)
	if len(files) != 1 {
		t.Fatalf("expected one cache entry, got %d", len(files))
	}
	return filepath.Join(c.CacheDir, files[0].Name())
}

func TestCachePinsBoundsAndUploadReserve(t *testing.T) {
	b, cfg, p := setup(t, "a")
	cfg.CacheBytes = chunkSize + 16
	var pending int64
	cfg.ExtraReserve = func() int64 { return pending }
	s := openStore(t, b, cfg)
	put(t, s, object, p)
	first := sample(t, s, 0, p)
	defer first.Close()
	if s.CacheUsed() != cfg.CacheBytes {
		t.Fatal(s.CacheUsed())
	}
	path := cacheFile(t, cfg)
	counts, err := CountCachedChunks(cfg.CacheDir, cfg.KeyDir)
	check(t, err)
	if counts(cfg.Target, object) != 1 || counts("unrelated", object) != 0 || counts(cfg.Target, "other") != 0 {
		t.Fatal("cache identity mismatch")
	}
	if _, err = CountCachedChunks(cfg.CacheDir, t.TempDir()); err != ErrKey {
		t.Fatal("accepted missing integrity key")
	}
	encoded, err := os.ReadFile(path)
	check(t, err)
	for _, secret := range [][]byte{p[:64], bytes.Repeat([]byte{1}, 32), bytes.Repeat([]byte{2}, 32)} {
		if bytes.Contains(encoded, secret) {
			t.Fatal("cached plaintext or key material")
		}
	}
	// Opening a different stripe with no space bypasses admission.
	sample(t, s, 1, p).Close()
	if cacheFile(t, cfg) != path || s.CacheUsed() != cfg.CacheBytes {
		t.Fatal("evicted pinned read")
	}
	check(t, first.Close())
	sample(t, s, 1, p).Close()
	if cacheFile(t, cfg) == path || s.CacheUsed() != cfg.CacheBytes {
		t.Fatal("failed to evict after close")
	}
	// An almost full disk leaves room for pending uploads.
	pending = math.MaxInt64
	sample(t, s, 0, p).Close()
	if s.CacheUsed() != 0 {
		t.Fatal("spent the upload reserve")
	}
	pending = 0
	sample(t, s, 0, p).Close()
	if s.CacheUsed() == 0 {
		t.Fatal("cache admission did not recover")
	}
	cfg.CacheBytes = 0
	s = openStore(t, b, cfg)
	if s.CacheUsed() != 0 {
		t.Fatal("cache disable ignored")
	}
}

func TestCacheVerificationAndBypass(t *testing.T) {
	for _, key := range []string{"", "a"} {
		t.Run("key-"+key, func(t *testing.T) {
			b, cfg, p := setup(t, key)
			cfg.CacheBytes = 2 * chunkSize
			s := openStore(t, b, cfg)
			put(t, s, object, p)
			sample(t, s, 0, p).Close()
			// Cache survives restart but never skips object authentication.
			s = openStore(t, b, cfg)
			b.read = 0
			sample(t, s, 0, p).Close()
			if b.read != headerSize {
				t.Fatal("miss after restart", b.read)
			}
			path := cacheFile(t, cfg)
			bad, err := os.ReadFile(path)
			check(t, err)
			bad[0] ^= 1
			check(t, os.WriteFile(path, bad, 0600))
			b.read = 0
			sample(t, s, 0, p).Close()
			if b.read < headerSize+chunkSize {
				t.Fatal("accepted altered cache")
			}
			// Verification reads must see a damaged remote copy even with a
			// perfectly good chunk resident in cache.
			remote := filepath.Join(string(b.Local), object)
			file, err := os.ReadFile(remote)
			check(t, err)
			file[headerSize] ^= 1
			check(t, os.WriteFile(remote, file, 0600))
			r, err := s.GetUncached(t.Context(), object)
			check(t, err)
			defer r.Close()
			if n, err := r.Read(make([]byte, 1)); n != 0 || !errors.Is(err, ErrIntegrity) {
				t.Fatal("uncached verification hid storage damage", n, err)
			}
			q := bytes.Clone(p)
			q[3] ^= 42
			put(t, s, object, q)
			sample(t, s, 0, q).Close()
			check(t, s.Delete(t.Context(), object))
			if s.CacheUsed() != 0 {
				t.Fatal("retained deleted generations")
			}
			if _, err := s.Get(t.Context(), object); !errors.Is(err, os.ErrNotExist) {
				t.Fatal(err)
			}
		})
	}
}

func TestInterruptedRead(t *testing.T) {
	b, cfg, p := setup(t, "a")
	cfg.CacheBytes = chunkSize + 16
	s := openStore(t, b, cfg)
	put(t, s, object, p)
	r, err := s.Get(t.Context(), object)
	check(t, err)
	defer r.Close()
	data := make([]byte, chunkSize)
	_, err = io.ReadFull(r, data)
	check(t, err)
	b.down = true
	if n, err := r.Read(data); n != 0 || !errors.Is(err, recstore.ErrUnavailable) {
		t.Fatal("lost transport error", n, err)
	}
	if _, err := s.Get(t.Context(), object); !errors.Is(err, recstore.ErrUnavailable) {
		t.Fatal(err)
	}
	b.down = false
	_, err = io.ReadFull(r, data)
	check(t, err)
	if !bytes.Equal(data, p[chunkSize:chunkSize*2]) {
		t.Fatal("lost position")
	}
	ctx, cancel := context.WithCancel(t.Context())
	stream, err := s.Get(ctx, object)
	check(t, err)
	defer stream.Close()
	cancel()
	if _, err := stream.Read(data); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	if _, err := stream.Seek(0, io.SeekStart); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestDeleteRevokesPinnedAndInflightReads(t *testing.T) {
	b, cfg, p := setup(t, "a")
	cfg.CacheBytes = 3 * chunkSize
	s := openStore(t, b, cfg)
	put(t, s, object, p)
	pinned := sample(t, s, 0, p)
	defer pinned.Close()
	remote, err := s.Get(t.Context(), object)
	check(t, err)
	defer remote.Close()
	_, err = remote.Seek(chunkSize, io.SeekStart)
	check(t, err)
	// A local file handle remains readable across unlink, simulating a
	// delayed range reply from a worker which has already acknowledged Delete.
	started, release := make(chan struct{}), make(chan struct{})
	b.pauseRead = func() { close(started); <-release }
	done := make(chan error, 1)
	go func() {
		n, err := remote.Read(make([]byte, 16))
		if n != 0 {
			err = errors.New("deleted bytes returned")
		}
		done <- err
	}()
	select {
	case <-started:
	case err := <-done:
		t.Fatalf("expected a pending read, got %v", err)
	}
	err = s.Delete(t.Context(), object)
	close(release)
	check(t, err)
	if err := <-done; !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if n, err := pinned.Read(make([]byte, 1)); n != 0 || !errors.Is(err, os.ErrNotExist) {
		t.Fatal(n, err)
	}
	if _, err := pinned.Seek(0, io.SeekStart); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	check(t, pinned.Close())
	check(t, remote.Close())
	if s.CacheUsed() != 0 || len(s.streams) != 0 {
		t.Fatal("retained revoked copy")
	}
}
