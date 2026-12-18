// Package sealed encrypts small secrets at rest (provider tokens, a
// provider's client secret) with AES-256-GCM under a key that lives in a file
// next to the database, never in it: a copy of the database or its replica
// alone yields no usable secret (DESIGN §9).
package sealed

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// ErrOpen: the ciphertext does not open under this key and context (another
// key, another account, or damaged). Callers treat the secret as gone.
var ErrOpen = errors.New("sealed: cannot open")

// Box seals and opens. The key file is read, or created with 32 random bytes
// (0600), on first use; a Box without a path keeps a random key in memory.
type Box struct {
	path string
	once sync.Once
	aead cipher.AEAD
	id   string
	err  error
}

// File is a Box backed by the key file at path ("" keeps the key in memory).
func File(path string) *Box { return &Box{path: path} }

func (b *Box) load() {
	b.once.Do(func() {
		key, err := b.readOrCreate()
		if err != nil {
			b.err = err
			return
		}
		block, err := aes.NewCipher(key)
		if err == nil {
			b.aead, err = cipher.NewGCM(block)
		}
		sum := sha256.Sum256(key)
		b.id, b.err = hex.EncodeToString(sum[:8]), err
	})
}

func (b *Box) readOrCreate() ([]byte, error) {
	if b.path == "" {
		return random(32)
	}
	if raw, err := os.ReadFile(b.path); err == nil {
		key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
		if err != nil || len(key) != 32 {
			return nil, errors.New("sealed: key file is not a 32-byte base64 key")
		}
		return key, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	key, err := random(32)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(b.path), 0o700); err != nil {
		return nil, err
	}
	// O_EXCL: two processes starting at once must not each write a key.
	f, err := os.OpenFile(b.path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, os.ErrExist) {
		return b.readOrCreate() // the other writer's key
	}
	if err != nil {
		return nil, err
	}
	_, err = f.WriteString(base64.StdEncoding.EncodeToString(key) + "\n")
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		os.Remove(b.path)
		return nil, err
	}
	return key, nil
}

func random(n int) ([]byte, error) {
	k := make([]byte, n)
	_, err := rand.Read(k)
	return k, err
}

// KeyID names the key (the first 8 bytes of its SHA-256), for rotation.
func (b *Box) KeyID() (string, error) {
	b.load()
	return b.id, b.err
}

// Seal encrypts plain, bound to context (AAD): the nonce comes first.
func (b *Box) Seal(plain []byte, context string) ([]byte, error) {
	b.load()
	if b.err != nil {
		return nil, b.err
	}
	nonce, err := random(b.aead.NonceSize())
	if err != nil {
		return nil, err
	}
	return b.aead.Seal(nonce, nonce, plain, []byte(context)), nil
}

// Open decrypts what Seal made under the same key and context.
func (b *Box) Open(ct []byte, context string) ([]byte, error) {
	b.load()
	if b.err != nil {
		return nil, b.err
	}
	n := b.aead.NonceSize()
	if len(ct) < n+b.aead.Overhead() {
		return nil, ErrOpen
	}
	plain, err := b.aead.Open(nil, ct[:n], ct[n:], []byte(context))
	if err != nil {
		return nil, ErrOpen
	}
	return plain, nil
}
