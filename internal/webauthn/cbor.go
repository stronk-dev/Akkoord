// Package webauthn verifies passkey registrations and sign-ins (WebAuthn
// Level 2/3) without a third-party library: a minimal CBOR decoder for the
// attestation object and COSE keys, and the checks of §7.1 and §7.2 of the
// spec that matter for a relying party that asks for "none" attestation.
//
// Supported algorithms: ES256 (-7, required), EdDSA (-8, Ed25519) and RS256
// (-257). Attestation statements are not verified (attestation "none" is
// requested): the server trusts the credential as the user's, not the make
// of the authenticator.
package webauthn

import (
	"encoding/binary"
	"errors"
	"math"
)

// ErrCBOR: malformed or unsupported CBOR.
var ErrCBOR = errors.New("webauthn: bad CBOR")

// maxDepth bounds nesting; authenticator data is shallow.
const maxDepth = 8

// decodeCBOR decodes one CBOR item from b and returns it with the number of
// bytes it used. Only definite lengths (CTAP2 canonical CBOR) are accepted.
// Values: int64 (major 0/1, when it fits), uint64 (larger unsigned), []byte,
// string, []any, map[any]any, bool, nil, float64.
func decodeCBOR(b []byte) (any, int, error) { return decodeItem(b, 0) }

func decodeItem(b []byte, depth int) (any, int, error) {
	if depth > maxDepth || len(b) == 0 {
		return nil, 0, ErrCBOR
	}
	major, info := b[0]>>5, b[0]&0x1f
	n, hdr, err := argument(b, info)
	if err != nil {
		return nil, 0, err
	}
	switch major {
	case 0:
		if n > math.MaxInt64 {
			return n, hdr, nil
		}
		return int64(n), hdr, nil
	case 1:
		if n > math.MaxInt64 {
			return nil, 0, ErrCBOR
		}
		return -1 - int64(n), hdr, nil
	case 2, 3:
		if info == 31 || n > uint64(len(b)-hdr) {
			return nil, 0, ErrCBOR
		}
		end := hdr + int(n)
		if major == 2 {
			return append([]byte(nil), b[hdr:end]...), end, nil
		}
		return string(b[hdr:end]), end, nil
	case 4:
		if info == 31 || n > uint64(len(b)) {
			return nil, 0, ErrCBOR
		}
		out := make([]any, 0, n)
		off := hdr
		for i := uint64(0); i < n; i++ {
			v, used, err := decodeItem(b[off:], depth+1)
			if err != nil {
				return nil, 0, err
			}
			out = append(out, v)
			off += used
		}
		return out, off, nil
	case 5:
		if info == 31 || n > uint64(len(b)) {
			return nil, 0, ErrCBOR
		}
		out := make(map[any]any, n)
		off := hdr
		for i := uint64(0); i < n; i++ {
			k, used, err := decodeItem(b[off:], depth+1)
			if err != nil {
				return nil, 0, err
			}
			off += used
			switch k.(type) {
			case int64, string:
			default:
				return nil, 0, ErrCBOR // keys in WebAuthn are ints or text
			}
			if _, dup := out[k]; dup {
				return nil, 0, ErrCBOR
			}
			v, used, err := decodeItem(b[off:], depth+1)
			if err != nil {
				return nil, 0, err
			}
			off += used
			out[k] = v
		}
		return out, off, nil
	case 6: // a tag: skip it, keep the content
		v, used, err := decodeItem(b[hdr:], depth+1)
		return v, hdr + used, err
	case 7:
		switch info {
		case 20:
			return false, 1, nil
		case 21:
			return true, 1, nil
		case 22, 23:
			return nil, 1, nil
		case 25: // half float: not needed, decode roughly
			return float64(n), hdr, nil
		case 26:
			return float64(math.Float32frombits(uint32(n))), hdr, nil
		case 27:
			return math.Float64frombits(n), hdr, nil
		}
	}
	return nil, 0, ErrCBOR
}

// argument reads the head's argument (length or value).
func argument(b []byte, info byte) (uint64, int, error) {
	switch {
	case info < 24:
		return uint64(info), 1, nil
	case info == 24 && len(b) >= 2:
		return uint64(b[1]), 2, nil
	case info == 25 && len(b) >= 3:
		return uint64(binary.BigEndian.Uint16(b[1:])), 3, nil
	case info == 26 && len(b) >= 5:
		return uint64(binary.BigEndian.Uint32(b[1:])), 5, nil
	case info == 27 && len(b) >= 9:
		return binary.BigEndian.Uint64(b[1:]), 9, nil
	}
	return 0, 0, ErrCBOR
}
