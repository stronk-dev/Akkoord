// Package vaultcodec presents authenticated, seekable recordings over an
// immutable object store. See FORMAT.md for the on-disk contract.
package vaultcodec

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/stronk-dev/akkoord/internal/recstore"
)

type Config struct {
	Target, CacheDir, KeyDir, ActiveKey string
	CacheBytes, ReserveBytes            int64
	// AllowPlain reads an object without the AKVLT001 header as it is: an
	// original a store held before the codec wrapped it (the S3 bucket).
	// Such an object has no codec authentication; the caller checks it
	// against its recorded size and digest as before.
	AllowPlain bool
	// ExtraReserve returns pending upload bytes on this filesystem. Called
	// during cache admission under the cache mutex, so it must not block.
	ExtraReserve func() int64
}

type Storage struct {
	raw       recstore.Storage
	cfg       Config
	integrity []byte
	cache     *cache
	mu        sync.Mutex
	streams   map[*reader]struct{}
	active    string // the key id new objects are sealed with; "" writes plaintext
}

var _ recstore.Storage = (*Storage)(nil)

var (
	ErrKey       = errors.New("vault key missing or invalid")
	ErrIntegrity = errors.New("vault object integrity failure")
	idPattern    = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,48}$`)
)

const (
	version    = "AKVLT001"
	chunkSize  = 256 << 10
	headerSize = 160
	maxSize    = 8 << 40
)

func readKey(dir, id string) ([]byte, error) {
	if !idPattern.MatchString(id) {
		return nil, ErrKey
	}
	path := filepath.Join(dir, id+".key")
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 || st.Size() != 32 {
		return nil, ErrKey
	}
	k, err := os.ReadFile(path)
	if err != nil || len(k) != 32 {
		return nil, ErrKey
	}
	return k, nil
}

func (s *Storage) encryptionKey(id string) ([]byte, error) {
	if id == "integrity" {
		return nil, ErrKey
	}
	key, err := readKey(s.cfg.KeyDir, id)
	if err != nil || hmac.Equal(key, s.integrity) {
		return nil, ErrKey
	}
	return key, nil
}

func New(raw recstore.Storage, c Config) (*Storage, error) {
	if raw == nil || c.Target == "" || c.KeyDir == "" || c.CacheBytes < 0 || c.ReserveBytes < 0 || (c.CacheBytes > 0 && c.CacheDir == "") {
		return nil, os.ErrInvalid
	}
	integrity, err := readKey(c.KeyDir, "integrity")
	if err != nil {
		return nil, err
	}
	s := &Storage{raw: raw, cfg: c, integrity: integrity, streams: make(map[*reader]struct{})}
	if err = s.SetActiveKey(c.ActiveKey); err != nil {
		return nil, err
	}
	if c.CacheDir != "" {
		s.cache, err = newCache(c)
		if err != nil {
			return nil, err
		}
	}
	return s, nil
}

// SetActiveKey selects the key new objects are sealed with; "" writes
// plaintext. Objects already stored keep their own header and stay
// readable either way. The key file must exist.
func (s *Storage) SetActiveKey(id string) error {
	if id != "" {
		if _, err := s.encryptionKey(id); err != nil {
			return err
		}
	}
	s.mu.Lock()
	s.active = id
	s.mu.Unlock()
	return nil
}

// ActiveKey is the key id new objects are sealed with ("" for plaintext).
func (s *Storage) ActiveKey() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.active
}

func mac(key []byte, parts ...[]byte) []byte {
	h := hmac.New(sha256.New, key)
	for _, p := range parts {
		h.Write(p)
	}
	return h.Sum(nil)
}

func (s *Storage) identity(k string) []byte {
	var n [8]byte
	binary.BigEndian.PutUint64(n[:], uint64(len(s.cfg.Target)))
	return mac(s.integrity, []byte("identity/1"), n[:], []byte(s.cfg.Target), []byte(k))
}

type Info struct {
	Format, KeyID, Digest string
	Size                  int64
}

type format struct {
	Info
	header [headerSize]byte
	prefix string
	auth   []byte
	aead   cipher.AEAD
	extra  int64
}

func (s *Storage) writeFormat(k string, size int64, sum []byte) (*format, error) {
	f := new(format)
	copy(f.header[:8], version)
	binary.BigEndian.PutUint64(f.header[8:16], uint64(size))
	copy(f.header[16:64], s.ActiveKey())
	copy(f.header[64:96], sum)
	return f, s.bind(f, k, true)
}

// Check the object name and target before using any metadata, including the
// key identifier. A different key with the same name must fail even at Stat.
func (s *Storage) bind(f *format, k string, writing bool) error {
	h := f.header[:]
	identity := s.identity(k)
	tag := mac(s.integrity, []byte("header/1"), identity, h[:96])
	if writing {
		copy(h[96:128], tag)
	}
	if !hmac.Equal(tag, h[96:128]) || string(h[:8]) != version {
		return ErrIntegrity
	}
	f.Info = Info{Format: version, Size: int64(binary.BigEndian.Uint64(h[8:16])), KeyID: strings.TrimRight(string(h[16:64]), "\x00"), Digest: hex.EncodeToString(h[64:96])}
	if f.Size <= 0 || f.Size > maxSize {
		return ErrIntegrity
	}
	f.prefix = hex.EncodeToString(identity) + "-" + hex.EncodeToString(tag) + "-"
	f.extra = sha256.Size
	if f.KeyID == "" {
		if !hmac.Equal(h[128:], make([]byte, 32)) {
			return ErrIntegrity
		}
		f.auth = mac(s.integrity, []byte("plain/1"), tag)
		return nil
	}
	key, err := s.encryptionKey(f.KeyID)
	if err != nil {
		return err
	}
	verifier := mac(key, []byte("check/1"), tag)
	if writing {
		copy(h[128:], verifier)
	}
	if !hmac.Equal(verifier, h[128:]) {
		return ErrKey
	}
	block, err := aes.NewCipher(mac(key, []byte("aes/1"), tag))
	if err != nil {
		return err
	}
	f.aead, err = cipher.NewGCM(block)
	if err != nil {
		return err
	}
	f.extra = int64(f.aead.Overhead())
	return nil
}

func (f *format) total() int64         { return headerSize + f.Size + (1+(f.Size-1)/chunkSize)*f.extra }
func (f *format) offset(i int64) int64 { return headerSize + i*(chunkSize+f.extra) }
func (f *format) length(i int64) int64 { return min(chunkSize, f.Size-i*chunkSize) }

func nonce(i int64) []byte {
	var b [12]byte
	binary.BigEndian.PutUint64(b[4:], uint64(i))
	return b[:]
}

// In-place encryption is safe only after the caller has checked this chunk
// against the initial verified pass. The AES key is unique to that digest,
// object name, target, key ID and format version.
func (f *format) seal(i int64, p []byte) []byte {
	if f.aead != nil {
		return f.aead.Seal(p[:0], nonce(i), p, f.header[96:128])
	}
	return append(p, mac(f.auth, nonce(i), p)...)
}
func (f *format) open(i int64, p []byte) ([]byte, error) {
	n := f.length(i)
	if int64(len(p)) != n+f.extra {
		return nil, ErrIntegrity
	}
	if f.aead != nil {
		out, err := f.aead.Open(nil, nonce(i), p, f.header[96:128])
		if err != nil {
			return nil, ErrIntegrity
		}
		return out, nil
	}
	if !hmac.Equal(p[n:], mac(f.auth, nonce(i), p[:n])) {
		return nil, ErrIntegrity
	}
	return p[:n], nil
}

func (s *Storage) List(ctx context.Context) ([]string, error) { return s.raw.List(ctx) }
func (s *Storage) Delete(ctx context.Context, k string) error {
	if err := s.raw.Delete(ctx, k); err != nil {
		return err
	}
	// Invalidate outstanding headers, reads and cached data before purging.
	s.mu.Lock()
	for r := range s.streams {
		if r.key == k {
			r.cancel(os.ErrNotExist)
		}
	}
	s.mu.Unlock()
	if s.cache != nil {
		s.cache.purge(hex.EncodeToString(s.identity(k)) + "-")
	}
	return nil
}

func readExact(r io.Reader, b []byte) error {
	_, err := io.ReadFull(r, b)
	if errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		return ErrIntegrity
	}
	return err
}
