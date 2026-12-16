package fed

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"
)

// ServerKey is one Ed25519 key of this server (table fed_keys). Host is
// filled in by the Node that loads it: our public host, for the keyid.
type ServerKey struct {
	ID            string
	Public        ed25519.PublicKey
	Private       ed25519.PrivateKey `json:"-"`
	Created       time.Time
	Retired       time.Time // zero: current
	Succession    string    // JSON statement, signed by the previous key
	SuccessionSig string
	Host          string
}

// KeyGrace is how long a retired key stays published (and accepted).
const KeyGrace = 30 * 24 * time.Hour

// KeyID is base64url(sha-256(public))[:16]: stable, short, derived.
func KeyID(pub ed25519.PublicKey) string {
	sum := sha256.Sum256(pub)
	return base64.RawURLEncoding.EncodeToString(sum[:])[:16]
}

// Succession says "new replaces old", signed by old (docs/federation/02 §2.1).
type Succession struct {
	T      string `json:"t"` // "akkoord.key-succession"
	V      int    `json:"v"`
	Old    string `json:"old"`
	New    string `json:"new"`
	NewKey string `json:"new_key"` // base64 public key
	At     int64  `json:"at"`
}

// Keys keeps the server keys in the database.
type Keys struct {
	DB  *sql.DB
	Now func() time.Time
	mu  sync.Mutex
}

func (k *Keys) now() time.Time {
	if k.Now != nil {
		return k.Now()
	}
	return time.Now()
}

const activeKey = "SELECT id, public, private, created, 0, succession, succession_sig FROM fed_keys WHERE retired_at IS NULL"

func scanKey(sc interface{ Scan(...any) error }, private bool) (*ServerKey, error) {
	var key ServerKey
	var pub, seed []byte
	var created, retired int64
	if err := sc.Scan(&key.ID, &pub, &seed, &created, &retired, &key.Succession, &key.SuccessionSig); err != nil {
		return nil, err
	}
	if len(pub) != ed25519.PublicKeySize || KeyID(pub) != key.ID {
		return nil, fmt.Errorf("fed: key %s is damaged", key.ID)
	}
	if private {
		if len(seed) != ed25519.SeedSize {
			return nil, errors.New("fed: invalid seed")
		}
		key.Private = ed25519.NewKeyFromSeed(seed)
		if !bytes.Equal(key.Private.Public().(ed25519.PublicKey), pub) {
			return nil, errors.New("fed: key mismatch")
		}
	}
	key.Public = ed25519.PublicKey(pub)
	key.Created = time.Unix(created, 0)
	if retired > 0 {
		key.Retired = time.Unix(retired, 0)
	}
	return &key, nil
}

func newKey(now time.Time) (*ServerKey, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	return &ServerKey{ID: KeyID(pub), Public: pub, Private: priv, Created: time.Unix(now.Unix(), 0)}, nil
}

func (k *Keys) insert(ctx context.Context, q interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, key *ServerKey) error {
	_, err := q.ExecContext(ctx, `INSERT INTO fed_keys(id, public, private, created, succession, succession_sig) VALUES (?, ?, ?, ?, ?, ?)`,
		key.ID, []byte(key.Public), key.Private.Seed(), key.Created.Unix(), key.Succession, key.SuccessionSig)
	return err
}

// Current is the signing key, generated on first use (first start).
func (k *Keys) Current(ctx context.Context) (*ServerKey, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.current(ctx)
}

func (k *Keys) current(ctx context.Context) (*ServerKey, error) {
	key, err := scanKey(k.DB.QueryRowContext(ctx, activeKey), true)
	if err == nil || !errors.Is(err, sql.ErrNoRows) {
		return key, err
	}
	if key, err = newKey(k.now()); err != nil {
		return nil, err
	}
	if err := k.insert(ctx, k.DB, key); err != nil {
		// Another process may have initialized this database concurrently.
		if existing, e := scanKey(k.DB.QueryRowContext(ctx, activeKey), true); e == nil {
			return existing, nil
		}
		return nil, err
	}
	return key, nil
}

// Published is the current key and the keys retired less than KeyGrace ago,
// newest first: what /.well-known/akkoord lists and peers accept.
func (k *Keys) Published(ctx context.Context) ([]ServerKey, error) {
	rows, err := k.DB.QueryContext(ctx, `SELECT id, public, NULL, created, coalesce(retired_at, 0), succession, succession_sig FROM fed_keys WHERE retired_at IS NULL OR retired_at > ? ORDER BY retired_at IS NOT NULL, coalesce(retired_at, 0) DESC, created DESC`,
		k.now().Add(-KeyGrace).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ServerKey
	for rows.Next() {
		key, err := scanKey(rows, false)
		if err != nil {
			return nil, err
		}
		out = append(out, *key)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 || !out[0].Retired.IsZero() {
		return nil, errors.New("fed: missing active signing key")
	}
	return out, nil
}

// Rotate makes a new signing key with a succession statement signed by the
// current one, and retires the current one (still published for KeyGrace).
func (k *Keys) Rotate(ctx context.Context) (*ServerKey, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	old, err := k.current(ctx)
	if err != nil {
		return nil, err
	}
	now := k.now()
	key, err := newKey(now)
	if err != nil {
		return nil, err
	}
	st, _ := json.Marshal(Succession{T: "akkoord.key-succession", V: 1, Old: old.ID, New: key.ID,
		NewKey: base64.StdEncoding.EncodeToString(key.Public), At: now.Unix()})
	key.Succession = string(st)
	key.SuccessionSig = base64.StdEncoding.EncodeToString(ed25519.Sign(old.Private, st))
	tx, err := k.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, "UPDATE fed_keys SET retired_at = ?, private = NULL WHERE id = ? AND retired_at IS NULL", now.Unix(), old.ID)
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil || n != 1 {
		return nil, errors.New("fed: key changed during rotation")
	}
	if err := k.insert(ctx, tx, key); err != nil {
		return nil, err
	}
	return key, tx.Commit()
}

// VerifySuccession checks a succession statement against the old key and
// returns it. The caller still checks that Old is a key it pinned.
func VerifySuccession(oldPub ed25519.PublicKey, statement, sig string) (Succession, error) {
	var s Succession
	b, err := base64.StdEncoding.DecodeString(sig)
	if err != nil || len(oldPub) != ed25519.PublicKeySize || !ed25519.Verify(oldPub, []byte(statement), b) {
		return s, ErrSignature
	}
	if err := json.Unmarshal([]byte(statement), &s); err != nil || s.T != "akkoord.key-succession" || s.V != 1 || s.Old != KeyID(oldPub) {
		return s, ErrSignature
	}
	pub, err := base64.StdEncoding.DecodeString(s.NewKey)
	if err != nil || len(pub) != ed25519.PublicKeySize || KeyID(pub) != s.New {
		return s, ErrSignature
	}
	return s, nil
}
