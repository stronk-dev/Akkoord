package fed

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"strings"
)

// Content-Digest (RFC 9530) with sha-256 only: `sha-256=:<base64>:`.

// ContentDigest is the Content-Digest field value for body.
func ContentDigest(body []byte) string {
	sum := sha256.Sum256(body)
	return "sha-256=:" + base64.StdEncoding.EncodeToString(sum[:]) + ":"
}

var ErrDigest = errors.New("content-digest does not match the body")

// CheckDigest accepts a Content-Digest field (a structured dictionary; other
// algorithms are ignored) when its sha-256 member matches body.
func CheckDigest(field string, body []byte) error {
	want := sha256.Sum256(body)
	found := false
	for _, member := range splitTop(field, ',') {
		k, v, ok := strings.Cut(strings.TrimSpace(member), "=")
		if !ok || strings.TrimSpace(k) != "sha-256" {
			continue
		}
		v = strings.TrimSpace(v)
		if len(v) < 2 || v[0] != ':' || v[len(v)-1] != ':' {
			return ErrDigest
		}
		got, err := base64.StdEncoding.DecodeString(v[1 : len(v)-1])
		if err != nil || subtle.ConstantTimeCompare(got, want[:]) != 1 {
			return ErrDigest
		}
		found = true
	}
	if !found {
		return ErrDigest
	}
	return nil
}

// splitTop splits s on sep outside quoted strings and parentheses.
func splitTop(s string, sep byte) []string {
	var out []string
	depth, quoted, start := 0, false, 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case quoted && c == '\\':
			i++
		case c == '"':
			quoted = !quoted
		case quoted:
		case c == '(':
			depth++
		case c == ')':
			depth--
		case c == sep && depth == 0:
			out = append(out, s[start:i])
			start = i + 1
		}
	}
	return append(out, s[start:])
}
