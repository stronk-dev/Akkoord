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
