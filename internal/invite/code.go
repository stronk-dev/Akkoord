// Package invite generates pronounceable codes from a public Dutch dictionary.
package invite

import (
	"crypto/rand"
	_ "embed"
	"fmt"
	"math/big"
	"regexp"
	"strings"
)

//go:embed words_nl.txt
var dictionary string
var words = strings.Fields(dictionary)

func pick(n int) int {
	v, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		panic(err)
	}
	return int(v.Int64())
}

func word() string   { return words[pick(len(words))] }
func pair() string   { return fmt.Sprintf("%02d", pick(100)) }
func Check() string  { return pair() + pair() }
func Device() string { return word() + "-" + pair() + "-" + word() }
func Band() string   { return Device() + "-" + pair() }
func Share() string  { return Band() + "-" + word() }

// Setup is single use and needs no approver. Eight words and seven pairs
// give more than 128 bits, even if the band name is known.
func Setup() string {
	v := word()
	for range 7 {
		v += "-" + pair() + "-" + word()
	}
	return v
}

var gap = regexp.MustCompile("[^a-z0-9]+")

func Slug(name string) string {
	name = strings.NewReplacer("é", "e", "ë", "e", "è", "e", "ï", "i", "ö", "o", "ü", "u", "á", "a", "ä", "a", "ó", "o", "ç", "c").Replace(strings.ToLower(name))
	v := strings.Trim(gap.ReplaceAllString(name, "-"), "-")
	if v == "" {
		return "band"
	}
	if len(v) > 48 {
		v = strings.TrimRight(v[:48], "-")
	}
	return v
}

// Recovery samples 132 independent random bits from the public dictionary.
func Recovery() string {
	var parts [12]string
	for i := range parts {
		parts[i] = word()
	}
	return strings.Join(parts[:], " ")
}

// PairAlphabet has no 0/O, 1/I/L or U/V lookalikes: symbols that read
// and type the same on any keyboard (29 symbols).
const PairAlphabet = "23456789ABCDEFGHJKMNPQRSTWXYZ"

// PairLen symbols: 29^8 ≈ 5·10^11 codes (≈ 38.8 bits). With a code alive for
// at most 10 minutes and failed tries capped per IP and per server (see
// server.attempts), guessing one is out of reach (docs/BANDS.md §15).
const PairLen = 8

// Pair is a short device-pairing code, stored and compared in its canonical
// form (Canon); shown grouped as K7QM-3XPA (Group).
func Pair() string {
	b := make([]byte, PairLen)
	for i := range b {
		b[i] = PairAlphabet[pick(len(PairAlphabet))]
	}
	return string(b)
}

// Canon returns the canonical pairing code for what someone typed or pasted
// (any case, dashes and spaces, or a /koppel/… or /d/… link), and whether it
// is one. Anything else is returned unchanged with false.
func Canon(s string) (string, bool) {
	t := strings.TrimSpace(s)
	if i := strings.LastIndexByte(t, '/'); i >= 0 {
		t = t[i+1:]
	}
	var b strings.Builder
	for _, r := range strings.ToUpper(t) {
		switch {
		case r == '-' || r == ' ' || r == '–' || r == '—':
			continue
		case r < 128 && strings.IndexByte(PairAlphabet, byte(r)) >= 0:
			b.WriteRune(r)
		default:
			return s, false
		}
	}
	if b.Len() != PairLen {
		return s, false
	}
	return b.String(), true
}

// Group shows a canonical code as two groups of four: K7QM-3XPA.
func Group(code string) string {
	if len(code) != PairLen {
		return code
	}
	return code[:4] + "-" + code[4:]
}

// ReclaimLen: a reclaim code (Lid terugkoppelen, DESIGN §6.3) is longer
// than a pairing code: 12 symbols, ≈58 bits. It lives up to a day and moves
// a member to a new account (after a wait), so it gets a wider margin.
const ReclaimLen = 12

// Reclaim makes a reclaim code (canonical form; shown as K7QM-3XPA-H4KD).
func Reclaim() string { return Pair() + Pair()[:4] }

// CanonReclaim is Canon for reclaim codes.
func CanonReclaim(s string) (string, bool) {
	t := strings.TrimSpace(s)
	if i := strings.LastIndexByte(t, '/'); i >= 0 {
		t = t[i+1:]
	}
	var b strings.Builder
	for _, r := range strings.ToUpper(t) {
		switch {
		case r == '-' || r == ' ' || r == '–' || r == '—':
			continue
		case r < 128 && strings.IndexByte(PairAlphabet, byte(r)) >= 0:
			b.WriteRune(r)
		default:
			return s, false
		}
	}
	if b.Len() != ReclaimLen {
		return s, false
	}
	return b.String(), true
}

// GroupReclaim shows a reclaim code in three groups of four.
func GroupReclaim(code string) string {
	if len(code) != ReclaimLen {
		return code
	}
	return code[:4] + "-" + code[4:8] + "-" + code[8:]
}
