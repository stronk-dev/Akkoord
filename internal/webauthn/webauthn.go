package webauthn

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
)

// COSE algorithm identifiers we accept, in order of preference.
const (
	AlgES256 = -7
	AlgEdDSA = -8
	AlgRS256 = -257
)

// Algs is pubKeyCredParams for navigator.credentials.create.
var Algs = []int{AlgES256, AlgEdDSA, AlgRS256}

// Authenticator data flags.
const (
	flagUP = 0x01 // user present
	flagUV = 0x04 // user verified
	flagBE = 0x08 // backup eligible
	flagBS = 0x10 // backed up
	flagAT = 0x40 // attested credential data included
	flagED = 0x80 // extension data included
)

var (
	ErrOrigin    = errors.New("webauthn: wrong origin")
	ErrRPID      = errors.New("webauthn: wrong relying party")
	ErrType      = errors.New("webauthn: wrong ceremony type")
	ErrChallenge = errors.New("webauthn: wrong challenge")
	ErrPresence  = errors.New("webauthn: user not present")
	ErrVerified  = errors.New("webauthn: user not verified")
	ErrSignature = errors.New("webauthn: bad signature")
	ErrCounter   = errors.New("webauthn: sign counter went back (cloned authenticator?)")
	ErrKey       = errors.New("webauthn: unsupported or malformed key")
	ErrData      = errors.New("webauthn: malformed data")
)

// RP is the relying party: this server as the browser sees it.
type RP struct {
	ID     string // e.g. "akkoord.example" (no scheme, no port)
	Origin string // e.g. "https://akkoord.example"
	// RequireUV refuses ceremonies without user verification (PIN or
	// biometrics). Off by default: verification is "preferred".
	RequireUV bool
}

// Credential is what registration yields and sign-in needs.
type Credential struct {
	ID        []byte
	PublicKey []byte // the COSE key, as registered
	Alg       int
	SignCount uint32
	UV        bool // the ceremony verified the user
	BackupOK  bool // backup eligible (a synced passkey)
}

// B64 decodes base64url (with or without padding), the encoding browsers
// and our client use for binary fields.
func B64(s string) ([]byte, error) {
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.URLEncoding.DecodeString(s)
}

type clientData struct {
	Type        string `json:"type"`
	Challenge   string `json:"challenge"`
	Origin      string `json:"origin"`
	CrossOrigin bool   `json:"crossOrigin"`
}

func (rp RP) checkClient(raw []byte, typ string, challenge []byte) error {
	var c clientData
	if err := json.Unmarshal(raw, &c); err != nil {
		return ErrData
	}
	if c.Type != typ {
		return ErrType
	}
	got, err := B64(c.Challenge)
	if err != nil || len(challenge) == 0 || subtle.ConstantTimeCompare(got, challenge) != 1 {
		return ErrChallenge
	}
	if c.Origin != rp.Origin || c.CrossOrigin {
		return ErrOrigin
	}
	return nil
}

type authData struct {
	rpIDHash []byte
	flags    byte
	count    uint32
	credID   []byte
	key      []byte // COSE key bytes
}

func parseAuthData(b []byte) (authData, error) {
	var a authData
	if len(b) < 37 {
		return a, ErrData
	}
	a.rpIDHash, a.flags, a.count = b[:32], b[32], binary.BigEndian.Uint32(b[33:37])
	rest := b[37:]
	if a.flags&flagAT != 0 {
		if len(rest) < 18 {
			return a, ErrData
		}
		n := int(binary.BigEndian.Uint16(rest[16:18]))
		if n == 0 || n > 1023 || len(rest) < 18+n {
			return a, ErrData
		}
		a.credID = rest[18 : 18+n]
		rest = rest[18+n:]
		_, used, err := decodeCBOR(rest)
		if err != nil {
			return a, ErrKey
		}
		a.key, rest = rest[:used], rest[used:]
	}
	if a.flags&flagED != 0 {
		_, used, err := decodeCBOR(rest)
		if err != nil {
			return a, ErrData
		}
		rest = rest[used:]
	}
	if len(rest) != 0 {
		return a, ErrData
	}
	return a, nil
}

func (rp RP) checkAuth(a authData) error {
	want := sha256.Sum256([]byte(rp.ID))
	if subtle.ConstantTimeCompare(a.rpIDHash, want[:]) != 1 {
		return ErrRPID
	}
	if a.flags&flagUP == 0 {
		return ErrPresence
	}
	if rp.RequireUV && a.flags&flagUV == 0 {
		return ErrVerified
	}
	return nil
}

// Register verifies a navigator.credentials.create() response (§7.1):
// clientDataJSON and attestationObject as the browser gave them, and the
// challenge the server issued (single use: the caller has already consumed
// it). The attestation statement is not checked (we ask for "none").
func (rp RP) Register(clientDataJSON, attestationObject, challenge []byte) (Credential, error) {
	if err := rp.checkClient(clientDataJSON, "webauthn.create", challenge); err != nil {
		return Credential{}, err
	}
	v, used, err := decodeCBOR(attestationObject)
	if err != nil || used != len(attestationObject) {
		return Credential{}, ErrData
	}
	m, ok := v.(map[any]any)
	if !ok {
		return Credential{}, ErrData
	}
	raw, ok := m["authData"].([]byte)
	if _, okf := m["fmt"].(string); !ok || !okf {
		return Credential{}, ErrData
	}
	a, err := parseAuthData(raw)
	if err != nil {
		return Credential{}, err
	}
	if err := rp.checkAuth(a); err != nil {
		return Credential{}, err
	}
	if a.flags&flagAT == 0 || len(a.credID) == 0 {
		return Credential{}, ErrData
	}
	alg, _, err := ParseKey(a.key)
	if err != nil {
		return Credential{}, err
	}
	return Credential{ID: append([]byte(nil), a.credID...), PublicKey: append([]byte(nil), a.key...), Alg: alg,
		SignCount: a.count, UV: a.flags&flagUV != 0, BackupOK: a.flags&flagBE != 0}, nil
}

// Assertion is a navigator.credentials.get() response.
type Assertion struct {
	ClientDataJSON    []byte
	AuthenticatorData []byte
	Signature         []byte
}

// Login verifies an assertion (§7.2) against the stored credential and the
// issued challenge. It returns the new sign counter and whether the user was
// verified. A counter that does not go up (when either side is non-zero)
// is refused: the authenticator may have been cloned.
func (rp RP) Login(as Assertion, cred Credential, challenge []byte) (uint32, bool, error) {
	if err := rp.checkClient(as.ClientDataJSON, "webauthn.get", challenge); err != nil {
		return 0, false, err
	}
	a, err := parseAuthData(as.AuthenticatorData)
	if err != nil {
		return 0, false, err
	}
	if a.flags&flagAT != 0 {
		return 0, false, ErrData // an assertion carries no new credential
	}
	if err := rp.checkAuth(a); err != nil {
		return 0, false, err
	}
	_, pub, err := ParseKey(cred.PublicKey)
	if err != nil {
		return 0, false, err
	}
	h := sha256.Sum256(as.ClientDataJSON)
	msg := append(append([]byte(nil), as.AuthenticatorData...), h[:]...)
	if !verify(pub, msg, as.Signature) {
		return 0, false, ErrSignature
	}
	if (a.count != 0 || cred.SignCount != 0) && a.count <= cred.SignCount {
		return 0, false, ErrCounter
	}
	return a.count, a.flags&flagUV != 0, nil
}

func verify(pub crypto.PublicKey, msg, sig []byte) bool {
	switch k := pub.(type) {
	case *ecdsa.PublicKey:
		d := sha256.Sum256(msg)
		return ecdsa.VerifyASN1(k, d[:], sig)
	case ed25519.PublicKey:
		return ed25519.Verify(k, msg, sig)
	case *rsa.PublicKey:
		d := sha256.Sum256(msg)
		return rsa.VerifyPKCS1v15(k, crypto.SHA256, d[:], sig) == nil
	}
	return false
}

// ParseKey reads a COSE_Key (RFC 9053) of a supported algorithm.
func ParseKey(b []byte) (int, crypto.PublicKey, error) {
	v, used, err := decodeCBOR(b)
	if err != nil || used != len(b) {
		return 0, nil, ErrKey
	}
	m, ok := v.(map[any]any)
	if !ok {
		return 0, nil, ErrKey
	}
	num := func(k int64) (int64, bool) { x, ok := m[k].(int64); return x, ok }
	byt := func(k int64) []byte { x, _ := m[k].([]byte); return x }
	kty, _ := num(1)
	alg, ok := num(3)
	if !ok {
		return 0, nil, ErrKey
	}
	switch {
	case alg == AlgES256 && kty == 2:
		crv, _ := num(-1)
		x, y := byt(-2), byt(-3)
		if crv != 1 || len(x) != 32 || len(y) != 32 {
			return 0, nil, ErrKey
		}
		raw := append(append([]byte{4}, x...), y...)
		pk, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), raw)
		if err != nil {
			return 0, nil, ErrKey
		}
		return AlgES256, pk, nil
	case alg == AlgEdDSA && kty == 1:
		crv, _ := num(-1)
		x := byt(-2)
		if crv != 6 || len(x) != ed25519.PublicKeySize {
			return 0, nil, ErrKey
		}
		return AlgEdDSA, ed25519.PublicKey(bytes.Clone(x)), nil
	case alg == AlgRS256 && kty == 3:
		n, e := byt(-1), byt(-2)
		if len(n) < 256 || len(n) > 1024 || len(e) == 0 || len(e) > 4 {
			return 0, nil, ErrKey // at least 2048-bit moduli
		}
		var ev int
		for _, c := range e {
			ev = ev<<8 | int(c)
		}
		if ev < 3 || ev%2 == 0 {
			return 0, nil, ErrKey
		}
		return AlgRS256, &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: ev}, nil
	}
	return 0, nil, fmt.Errorf("%w (alg %d, kty %d)", ErrKey, alg, kty)
}
