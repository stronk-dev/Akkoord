package webauthn

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"math/big"
	"sort"
)

// Fake is a software authenticator for tests (Go and the server's own
// tests): it makes real attestation and assertion objects, signed with a
// key generated in memory. Not used by the server itself.
type Fake struct {
	RPID   string
	Origin string
	Alg    int
	Count  uint32 // the next sign counter is Count+1 (0 stays 0 when Fixed)
	Fixed  bool   // never count (like synced passkeys, always 0)
	NoUV   bool
	ID     []byte
	ec     *ecdsa.PrivateKey
	ed     ed25519.PrivateKey
	rs     *rsa.PrivateKey
}

// NewFake makes an authenticator with a fresh key of alg.
func NewFake(rpID, origin string, alg int) *Fake {
	f := &Fake{RPID: rpID, Origin: origin, Alg: alg, ID: make([]byte, 16)}
	rand.Read(f.ID)
	switch alg {
	case AlgES256:
		f.ec, _ = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	case AlgEdDSA:
		_, f.ed, _ = ed25519.GenerateKey(rand.Reader)
	case AlgRS256:
		f.rs, _ = rsa.GenerateKey(rand.Reader, 2048)
	}
	return f
}

// COSE is the authenticator's public key as a COSE_Key.
func (f *Fake) COSE() []byte {
	switch f.Alg {
	case AlgES256:
		x, y := make([]byte, 32), make([]byte, 32)
		f.ec.PublicKey.X.FillBytes(x)
		f.ec.PublicKey.Y.FillBytes(y)
		return encodeCBOR(map[int64]any{1: int64(2), 3: int64(AlgES256), -1: int64(1), -2: x, -3: y})
	case AlgEdDSA:
		return encodeCBOR(map[int64]any{1: int64(1), 3: int64(AlgEdDSA), -1: int64(6), -2: []byte(f.ed.Public().(ed25519.PublicKey))})
	case AlgRS256:
		return encodeCBOR(map[int64]any{1: int64(3), 3: int64(AlgRS256), -1: f.rs.N.Bytes(), -2: big.NewInt(int64(f.rs.E)).Bytes()})
	}
	return nil
}

func (f *Fake) clientData(typ string, challenge []byte, origin string) []byte {
	b, _ := json.Marshal(map[string]any{"type": typ, "challenge": base64.RawURLEncoding.EncodeToString(challenge), "origin": origin, "crossOrigin": false})
	return b
}

func (f *Fake) authData(rpID string, attested bool) []byte {
	h := sha256.Sum256([]byte(rpID))
	flags := byte(flagUP | flagBE)
	if !f.NoUV {
		flags |= flagUV
	}
	if !f.Fixed {
		f.Count++
	}
	out := append([]byte(nil), h[:]...)
	if attested {
		flags |= flagAT
	}
	out = append(out, flags)
	out = binary.BigEndian.AppendUint32(out, f.Count)
	if attested {
		out = append(out, make([]byte, 16)...) // AAGUID: zero, as with "none" attestation
		out = binary.BigEndian.AppendUint16(out, uint16(len(f.ID)))
		out = append(out, f.ID...)
		out = append(out, f.COSE()...)
	}
	return out
}

// Create answers navigator.credentials.create() for challenge. Overrides:
// origin and rpID ("" = the authenticator's own).
func (f *Fake) Create(challenge []byte, origin, rpID string) (clientDataJSON, attestationObject []byte) {
	if origin == "" {
		origin = f.Origin
	}
	if rpID == "" {
		rpID = f.RPID
	}
	cd := f.clientData("webauthn.create", challenge, origin)
	att := encodeCBOR(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": f.authData(rpID, true)})
	return cd, att
}

// Get answers navigator.credentials.get() for challenge.
func (f *Fake) Get(challenge []byte, origin, rpID string) Assertion {
	if origin == "" {
		origin = f.Origin
	}
	if rpID == "" {
		rpID = f.RPID
	}
	cd := f.clientData("webauthn.get", challenge, origin)
	ad := f.authData(rpID, false)
	h := sha256.Sum256(cd)
	msg := append(append([]byte(nil), ad...), h[:]...)
	return Assertion{ClientDataJSON: cd, AuthenticatorData: ad, Signature: f.sign(msg)}
}

func (f *Fake) sign(msg []byte) []byte {
	switch f.Alg {
	case AlgES256:
		d := sha256.Sum256(msg)
		s, _ := ecdsa.SignASN1(rand.Reader, f.ec, d[:])
		return s
	case AlgEdDSA:
		return ed25519.Sign(f.ed, msg)
	case AlgRS256:
		d := sha256.Sum256(msg)
		s, _ := rsa.SignPKCS1v15(rand.Reader, f.rs, crypto.SHA256, d[:])
		return s
	}
	return nil
}

// encodeCBOR writes the few shapes the fake needs (canonical enough for CTAP2).
func encodeCBOR(v any) []byte {
	head := func(major byte, n uint64) []byte {
		switch {
		case n < 24:
			return []byte{major<<5 | byte(n)}
		case n < 1<<8:
			return []byte{major<<5 | 24, byte(n)}
		case n < 1<<16:
			return binary.BigEndian.AppendUint16([]byte{major<<5 | 25}, uint16(n))
		case n < 1<<32:
			return binary.BigEndian.AppendUint32([]byte{major<<5 | 26}, uint32(n))
		}
		return binary.BigEndian.AppendUint64([]byte{major<<5 | 27}, n)
	}
	switch x := v.(type) {
	case int64:
		if x >= 0 {
			return head(0, uint64(x))
		}
		return head(1, uint64(-1-x))
	case []byte:
		return append(head(2, uint64(len(x))), x...)
	case string:
		return append(head(3, uint64(len(x))), x...)
	case map[int64]any:
		keys := make([]int64, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		// CTAP2 canonical order: shorter encodings first, then bytewise.
		sort.Slice(keys, func(i, j int) bool {
			a, b := encodeCBOR(keys[i]), encodeCBOR(keys[j])
			if len(a) != len(b) {
				return len(a) < len(b)
			}
			return string(a) < string(b)
		})
		out := head(5, uint64(len(x)))
		for _, k := range keys {
			out = append(out, encodeCBOR(k)...)
			out = append(out, encodeCBOR(x[k])...)
		}
		return out
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Slice(keys, func(i, j int) bool {
			if len(keys[i]) != len(keys[j]) {
				return len(keys[i]) < len(keys[j])
			}
			return keys[i] < keys[j]
		})
		out := head(5, uint64(len(x)))
		for _, k := range keys {
			out = append(out, encodeCBOR(k)...)
			out = append(out, encodeCBOR(x[k])...)
		}
		return out
	}
	panic("encodeCBOR: unsupported")
}
