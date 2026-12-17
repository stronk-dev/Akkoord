package vaultcodec

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/recstore"
)

const object = "0123456789abcdef0123456789abcdef"

type backend struct {
	recstore.Local
	reads     int
	read      int
	puts      int
	mutate    func()
	pauseRead func()
	down      bool
}

type stream struct {
	io.ReadSeekCloser
	raw *backend
}

func (s stream) Read(p []byte) (int, error) {
	if s.raw.pauseRead != nil {
		s.raw.pauseRead()
	}
	if s.raw.down {
		return 0, recstore.ErrUnavailable
	}
	n, err := s.ReadSeekCloser.Read(p)
	s.raw.reads++
	s.raw.read += n
	return n, err
}

func (b *backend) Get(ctx context.Context, k string) (io.ReadSeekCloser, error) {
	if b.down {
		return nil, recstore.ErrUnavailable
	}
	r, err := b.Local.Get(ctx, k)
	if err != nil {
		return nil, err
	}
	return stream{r, b}, nil
}

func digest(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func (b *backend) Put(ctx context.Context, k string, r io.Reader, n int64, sum string) error {
	b.puts++
	if b.mutate != nil {
		b.mutate()
	}
	f := r.(io.ReadSeeker)
	data, err := io.ReadAll(f)
	if err != nil {
		return err
	}
	if int64(len(data)) != n || digest(data) != sum {
		return ErrIntegrity
	}
	// Resume inside the header, payload, last tag and across a chunk boundary.
	for _, off := range []int64{n - 1, headerSize - 3, headerSize + chunkSize - 1, 0} {
		if off >= n {
			continue
		}
		if _, err = f.Seek(off, io.SeekStart); err != nil {
			return err
		}
		p := make([]byte, min(70, n-off))
		if _, err := io.ReadFull(f, p); err != nil || !bytes.Equal(p, data[off:off+int64(len(p))]) {
			return ErrIntegrity
		}
	}
	return b.Local.Put(ctx, k, bytes.NewReader(data), n, sum)
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func writeKey(t *testing.T, dir, id string, b byte) {
	t.Helper()
	check(t, os.WriteFile(filepath.Join(dir, id+".key"), bytes.Repeat([]byte{b}, 32), 0600))
}

func setup(t *testing.T, active string) (*backend, Config, []byte) {
	t.Helper()
	cfg := Config{Target: "test-target", KeyDir: t.TempDir(), ActiveKey: active, CacheDir: t.TempDir()}
	writeKey(t, cfg.KeyDir, "integrity", 1)
	writeKey(t, cfg.KeyDir, "a", 2)
	data := make([]byte, 2*chunkSize+17)
	for i := range data {
		data[i] = byte(i*7 + i/chunkSize)
	}
	return &backend{Local: recstore.Local(t.TempDir())}, cfg, data
}

func openStore(t *testing.T, b *backend, c Config) *Storage {
	t.Helper()
	s, err := New(b, c)
	check(t, err)
	return s
}

func put(t *testing.T, s *Storage, key string, p []byte) {
	t.Helper()
	check(t, s.Put(t.Context(), key, bytes.NewReader(p), int64(len(p)), digest(p)))
}

func readAll(t *testing.T, s *Storage, key string, want []byte) {
	t.Helper()
	r, err := s.Get(t.Context(), key)
	check(t, err)
	defer r.Close()
	p, err := io.ReadAll(r)
	check(t, err)
	if !bytes.Equal(p, want) {
		t.Fatal("read changed bytes")
	}
}

func TestRoundTripAndAuthenticatedRanges(t *testing.T) {
	for _, key := range []string{"", "a"} {
		t.Run("key-"+key, func(t *testing.T) {
			b, cfg, p := setup(t, key)
			s := openStore(t, b, cfg)
			put(t, s, object, p)
			info, err := s.Inspect(t.Context(), object)
			check(t, err)
			if info.KeyID != key || info.Digest != digest(p) || info.Size != int64(len(p)) || info.Format != version {
				t.Fatal(info)
			}
			path := filepath.Join(string(b.Local), object)
			encoded, err := os.ReadFile(path)
			check(t, err)
			if bytes.Contains(encoded, p[:64]) != (key == "") {
				t.Fatal("unexpected visibility")
			}
			// Restart and encode the same immutable object from a nonseekable stream.
			s = openStore(t, b, cfg)
			check(t, s.Put(t.Context(), object, bytes.NewBuffer(p), int64(len(p)), digest(p)))
			again, err := os.ReadFile(path)
			check(t, err)
			if !bytes.Equal(encoded, again) {
				t.Fatal("retry changed encoded object")
			}
			readAll(t, s, object, p)
			b.read = 0
			r, err := s.Get(t.Context(), object)
			check(t, err)
			defer r.Close()
			_, err = r.Seek(12+chunkSize, io.SeekStart)
			check(t, err)
			sample := make([]byte, 9)
			_, err = io.ReadFull(r, sample)
			check(t, err)
			tag := 32
			if key != "" {
				tag = 16
			}
			if !bytes.Equal(sample, p[12+chunkSize:21+chunkSize]) || b.read != headerSize+chunkSize+tag {
				t.Fatal("unbounded seek", b.read)
			}
			_, err = r.Seek(-4, io.SeekEnd)
			check(t, err)
			tail, err := io.ReadAll(r)
			check(t, err)
			if !bytes.Equal(tail, p[len(p)-4:]) {
				t.Fatal(tail)
			}
			_, err = r.Seek(chunkSize-4, io.SeekStart)
			check(t, err)
			_, err = io.ReadFull(r, sample)
			check(t, err)
			if !bytes.Equal(sample, p[chunkSize-4:chunkSize+5]) {
				t.Fatal("boundary")
			}
			if _, err = r.Seek(-1, io.SeekStart); !errors.Is(err, os.ErrInvalid) {
				t.Fatal(err)
			}

			check(t, os.WriteFile(filepath.Join(string(b.Local), "wrong-object"), encoded, 0600))
			if _, err := s.Get(t.Context(), "wrong-object"); !errors.Is(err, ErrIntegrity) {
				t.Fatal("renamed object", err)
			}
			cfg.Target = "other"
			if _, err := openStore(t, b, cfg).Get(t.Context(), object); !errors.Is(err, ErrIntegrity) {
				t.Fatal("wrong target", err)
			}
			for _, off := range []int{1, 15, 16, 64, 96, 128} {
				bad := bytes.Clone(encoded)
				bad[off] ^= 1
				check(t, os.WriteFile(path, bad, 0600))
				if _, err := s.Stat(t.Context(), object); !errors.Is(err, ErrIntegrity) && !errors.Is(err, ErrKey) {
					t.Fatal("changed header", off, err)
				}
			}
			check(t, os.WriteFile(path, encoded[:len(encoded)-1], 0600))
			if _, err := s.Stat(t.Context(), object); !errors.Is(err, ErrIntegrity) {
				t.Fatal("truncation", err)
			}
			second := headerSize + chunkSize + tag
			bad := bytes.Clone(encoded)
			copy(bad[second:], encoded[headerSize:second])
			check(t, os.WriteFile(path, bad, 0600))
			damaged, err := s.Get(t.Context(), object)
			check(t, err)
			defer damaged.Close()
			verified, err := io.ReadAll(damaged)
			if !errors.Is(err, ErrIntegrity) || !bytes.Equal(verified, p[:chunkSize]) {
				t.Fatal("released bytes from substituted chunk", len(verified), err)
			}
		})
	}
}

func TestRotationRecoveryAndFailClosed(t *testing.T) {
	b, cfg, p := setup(t, "a")
	s := openStore(t, b, cfg)
	put(t, s, object, p)
	// Recover the files independently on a new installation with a new
	// active key. Old keys are read by ID, including with writes set to plain.
	cfg.KeyDir = t.TempDir()
	cfg.CacheDir = t.TempDir()
	cfg.ActiveKey = "b"
	writeKey(t, cfg.KeyDir, "b", 3)
	if _, err := New(b, cfg); !errors.Is(err, ErrKey) {
		t.Fatal(err)
	}
	writeKey(t, cfg.KeyDir, "integrity", 1)
	recovered := openStore(t, b, cfg)
	if _, err := recovered.Get(t.Context(), object); !errors.Is(err, ErrKey) {
		t.Fatal("missing old key", err)
	}
	writeKey(t, cfg.KeyDir, "a", 3)
	if _, err := recovered.Get(t.Context(), object); !errors.Is(err, ErrKey) {
		t.Fatal("wrong old key", err)
	}
	writeKey(t, cfg.KeyDir, "a", 2)
	readAll(t, recovered, object, p)
	put(t, recovered, "second", p)
	cfg.ActiveKey = ""
	plain := openStore(t, b, cfg)
	put(t, plain, "third", p)
	for _, key := range []string{object, "second", "third"} {
		readAll(t, plain, key, p)
	}
	check(t, os.Remove(filepath.Join(cfg.KeyDir, "b.key")))
	if err := recovered.Put(t.Context(), "missing", bytes.NewReader(p), int64(len(p)), digest(p)); !errors.Is(err, ErrKey) {
		t.Fatal(err)
	}
	for _, id := range []string{"integrity", "../../escape", "invalid.dot", "missing"} {
		cfg.ActiveKey = id
		if _, err := New(b, cfg); !errors.Is(err, ErrKey) {
			t.Fatal(id, err)
		}
	}
}

func TestSourceVerificationBeforeEncryption(t *testing.T) {
	b, cfg, p := setup(t, "a")
	s := openStore(t, b, cfg)
	if err := s.Put(t.Context(), object, bytes.NewReader(p), int64(len(p)), digest([]byte("false"))); !errors.Is(err, ErrIntegrity) || b.puts != 0 {
		t.Fatal(err, b.puts)
	}
	b.mutate = func() { p[3] ^= 123 }
	if err := s.Put(t.Context(), object, bytes.NewReader(p), int64(len(p)), digest(p)); !errors.Is(err, ErrIntegrity) {
		t.Fatal("mutation between passes", err)
	}
	if _, err := b.Stat(t.Context(), object); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}

// These file digests fence on-disk compatibility across upgrades.
func TestVersionOneFixtures(t *testing.T) {
	for key, want := range map[string]string{
		"":  "58bc17a87e5232d48b4fc7076071233482d4faa02642cf15cb58d7b189d7e7b5",
		"a": "de5afb9a519d1324f17bf52f557d299d8be4f08eb855fef16acf3d893ada1a1d",
	} {
		b, cfg, p := setup(t, key)
		put(t, openStore(t, b, cfg), object, p)
		f, err := os.ReadFile(filepath.Join(string(b.Local), object))
		check(t, err)
		if got := digest(f); got != want {
			t.Errorf("%q %s", key, got)
		}
	}
}

func TestVerificationBatchesReadsAndSupportsSeek(t *testing.T) {
	b, c, data := setup(t, "a")
	s := openStore(t, b, c)
	data = bytes.Repeat(data, 5)
	put(t, s, object, data)
	f, err := s.GetUncached(t.Context(), object)
	check(t, err)
	defer f.Close()
	got, err := io.ReadAll(f)
	check(t, err)
	if !bytes.Equal(got, data) || b.reads != 4 {
		t.Fatalf("expected header plus three wire blocks, got %d reads", b.reads)
	}
	_, err = f.Seek(chunkSize-2, io.SeekStart)
	check(t, err)
	buf := make([]byte, 16)
	_, err = io.ReadFull(f, buf)
	check(t, err)
	if !bytes.Equal(buf, data[chunkSize-2:chunkSize+14]) {
		t.Fatal("buffer survived non-sequential seek")
	}
}
