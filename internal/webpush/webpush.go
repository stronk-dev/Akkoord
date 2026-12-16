// Package webpush encrypts Web Push messages (RFC 8291, aes128gcm content
// coding of RFC 8188) and signs VAPID headers (RFC 8292) with the standard
// library only: ECDH P-256, HKDF-SHA-256, AES-128-GCM and ECDSA P-256.
//
// Akkoord uses it for the opt-in browser notifications (DESIGN §10.8): the
// push service (Google, Mozilla, Apple, Microsoft) sees that a message
// arrives for a subscription, never what it says.
package webpush

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"strings"
	"time"
)

// RecordSize is the one record's size we announce (RFC 8188 rs). A push
// message is a single record, so it only has to be larger than the message.
const RecordSize = 4096

// MaxPlaintext: push services accept at least 4096 bytes of body; the
// header (86 bytes), the delimiter and the GCM tag (17) leave this much.
const MaxPlaintext = 3993

var (
	ErrKey     = errors.New("webpush: bad key")
	ErrTooLong = errors.New("webpush: message too long")
	ErrDecrypt = errors.New("webpush: cannot decrypt")
)

// B64 is the unpadded base64url encoding the Push API and VAPID use.
var B64 = base64.RawURLEncoding

// DecodeKey reads base64url with or without padding (browsers send both).
func DecodeKey(s string) ([]byte, error) {
	s = strings.TrimRight(strings.TrimSpace(s), "=")
	b, err := B64.DecodeString(s)
	if err != nil {
		b, err = base64.RawStdEncoding.DecodeString(s)
	}
	return b, err
}

// Encrypt encrypts plaintext for a subscription: uaPublic is its p256dh key
// (65 bytes, uncompressed), auth its 16-byte secret. A fresh sender key and
// salt are made for every message.
func Encrypt(plaintext, uaPublic, auth []byte) ([]byte, error) {
	as, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	return encrypt(plaintext, uaPublic, auth, as, salt)
}

// encrypt is Encrypt with the sender key and salt given (the RFC 8291 test vector).
func encrypt(plaintext, uaPublic, auth []byte, as *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	if len(plaintext) > MaxPlaintext {
		return nil, ErrTooLong
	}
	if len(auth) != 16 || len(salt) != 16 {
		return nil, ErrKey
	}
	ua, err := ecdh.P256().NewPublicKey(uaPublic)
	if err != nil {
		return nil, ErrKey
	}
	asPub := as.PublicKey().Bytes()
	secret, err := as.ECDH(ua)
	if err != nil {
		return nil, ErrKey
	}
	cek, nonce, err := keys(secret, auth, salt, uaPublic, asPub)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	// One record, the last: the plaintext, then the 0x02 delimiter (no padding).
	padded := append(append(make([]byte, 0, len(plaintext)+1), plaintext...), 2)
	out := make([]byte, 0, 16+4+1+len(asPub)+len(padded)+gcm.Overhead())
	out = append(out, salt...)
	out = binary.BigEndian.AppendUint32(out, RecordSize)
	out = append(out, byte(len(asPub)))
	out = append(out, asPub...)
	return gcm.Seal(out, nonce, padded, nil), nil
}

// keys derives the content encryption key and nonce (RFC 8291 §3.3, §3.4).
func keys(secret, auth, salt, uaPub, asPub []byte) (cek, nonce []byte, err error) {
	prkKey, err := hkdf.Extract(sha256.New, secret, auth)
	if err != nil {
		return nil, nil, err
	}
	info := "WebPush: info\x00" + string(uaPub) + string(asPub)
	ikm, err := hkdf.Expand(sha256.New, prkKey, info, 32)
	if err != nil {
		return nil, nil, err
	}
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, nil, err
	}
	if cek, err = hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16); err != nil {
		return nil, nil, err
	}
	nonce, err = hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	return cek, nonce, err
}

// Decrypt reverses Encrypt for the subscription's private key (what the
// browser does; used by tests and the fake push service).
func Decrypt(body []byte, ua *ecdh.PrivateKey, auth []byte) ([]byte, error) {
	if len(body) < 21 {
		return nil, ErrDecrypt
	}
	salt, idlen := body[:16], int(body[20])
	if len(body) < 21+idlen {
		return nil, ErrDecrypt
	}
	asPub := body[21 : 21+idlen]
	as, err := ecdh.P256().NewPublicKey(asPub)
	if err != nil {
		return nil, ErrDecrypt
	}
	secret, err := ua.ECDH(as)
	if err != nil {
		return nil, ErrDecrypt
	}
	cek, nonce, err := keys(secret, auth, salt, ua.PublicKey().Bytes(), asPub)
	if err != nil {
		return nil, err
	}
	block, _ := aes.NewCipher(cek)
	gcm, _ := cipher.NewGCM(block)
	p, err := gcm.Open(nil, nonce, body[21+idlen:], nil)
	if err != nil {
		return nil, ErrDecrypt
	}
	i := len(p) - 1
	for i >= 0 && p[i] == 0 {
		i--
	}
	if i < 0 || p[i] != 2 {
		return nil, ErrDecrypt
	}
	return p[:i], nil
}

// ---------- VAPID (RFC 8292) ----------

// NewKey makes a VAPID key pair.
func NewKey() (*ecdsa.PrivateKey, error) { return ecdsa.GenerateKey(elliptic.P256(), rand.Reader) }

// ParseKey reads a private key stored with KeyBytes.
func ParseKey(raw []byte) (*ecdsa.PrivateKey, error) {
	return ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
}

// KeyBytes is the private scalar (32 bytes) to store.
func KeyBytes(k *ecdsa.PrivateKey) []byte {
	b, _ := k.Bytes()
	return b
}

// PublicKey is the uncompressed public key, the applicationServerKey the
// browser subscribes with.
func PublicKey(k *ecdsa.PrivateKey) []byte {
	b, _ := k.PublicKey.Bytes()
	return b
}

// Audience is the origin of a push endpoint (the JWT's aud).
func Audience(endpoint string) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", fmt.Errorf("webpush: bad endpoint")
	}
	return u.Scheme + "://" + u.Host, nil
}

// Claims are the VAPID JWT's claims.
type Claims struct {
	Aud string `json:"aud"`
	Exp int64  `json:"exp"`
	Sub string `json:"sub,omitempty"`
}

// Authorization signs a VAPID JWT for endpoint and returns the value of the
// Authorization header: "vapid t=<jwt>, k=<public key>". sub is a contact
// (https: or mailto:), exp at most 24 hours away.
func Authorization(k *ecdsa.PrivateKey, endpoint, sub string, exp time.Time) (string, error) {
	aud, err := Audience(endpoint)
	if err != nil {
		return "", err
	}
	head := B64.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`))
	claims, _ := json.Marshal(Claims{Aud: aud, Exp: exp.Unix(), Sub: sub})
	signing := head + "." + B64.EncodeToString(claims)
	sum := sha256.Sum256([]byte(signing))
	r, s, err := ecdsa.Sign(rand.Reader, k, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64) // JWS ES256: r and s, 32 bytes each
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return "vapid t=" + signing + "." + B64.EncodeToString(sig) + ", k=" + B64.EncodeToString(PublicKey(k)), nil
}

// Verify checks an Authorization header as a push service does: the JWT is
// ES256-signed by the key in k=, not expired at now, and returns its claims
// and that key.
func Verify(header string, now time.Time) (Claims, []byte, error) {
	var c Claims
	rest, ok := strings.CutPrefix(header, "vapid ")
	if !ok {
		return c, nil, errors.New("webpush: not a vapid header")
	}
	var t, k string
	for _, part := range strings.Split(rest, ",") {
		part = strings.TrimSpace(part)
		if v, ok := strings.CutPrefix(part, "t="); ok {
			t = v
		} else if v, ok := strings.CutPrefix(part, "k="); ok {
			k = v
		}
	}
	pubRaw, err := DecodeKey(k)
	if err != nil {
		return c, nil, ErrKey
	}
	pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), pubRaw)
	if err != nil {
		return c, nil, ErrKey
	}
	parts := strings.Split(t, ".")
	if len(parts) != 3 {
		return c, nil, errors.New("webpush: bad jwt")
	}
	var head struct{ Alg string }
	hb, err1 := B64.DecodeString(parts[0])
	cb, err2 := B64.DecodeString(parts[1])
	sig, err3 := B64.DecodeString(parts[2])
	if err1 != nil || err2 != nil || err3 != nil || json.Unmarshal(hb, &head) != nil || head.Alg != "ES256" || json.Unmarshal(cb, &c) != nil || len(sig) != 64 {
		return c, nil, errors.New("webpush: bad jwt")
	}
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if !ecdsa.Verify(pub, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		return c, nil, errors.New("webpush: bad signature")
	}
	if c.Exp < now.Unix() || c.Exp > now.Add(24*time.Hour).Unix() {
		return c, nil, errors.New("webpush: expired or too far ahead")
	}
	return c, pubRaw, nil
}
