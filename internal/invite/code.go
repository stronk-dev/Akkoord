// Package invite generates pronounceable codes from a public Dutch dictionary,
// and recovery phrases from a word list per interface language.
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

// Recovery word lists per interface language (2048 words each, disjoint, so a
// phrase tells its own language). Dutch is the original list: every Dutch
// phrase ever issued stays valid, like the share codes (AGENTS rule 6).
var (
	//go:embed words_en.txt
	wordsEN string
	//go:embed words_de.txt
	wordsDE string
	//go:embed words_fr.txt
	wordsFR string
)

// Langs are the recovery word lists, Dutch first.
var Langs = []string{"nl", "en", "de", "fr"}

var lists = map[string][]string{"nl": words, "en": strings.Fields(wordsEN), "de": strings.Fields(wordsDE), "fr": strings.Fields(wordsFR)}
var langOf = func() map[string]string {
	m := map[string]string{}
	for _, l := range Langs {
		for _, w := range lists[l] {
			m[w] = l
		}
	}
	return m
}()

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

// Musician is a musician invite (/i/{code}, no band in it): three words and
// three pairs, about 53 bits. It is single use, lives 14 days and is checked
// under the public lookup limits; its shape differs from every other code, so
// a typed one finds its page.
func Musician() string { return Share() + "-" + pair() }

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
func Recovery() string { return RecoveryIn("nl") }

// RecoveryIn is Recovery from the word list of lang (nl, en, de, fr); any
// other value gets Dutch. Every list has 2048 words: the same 132 bits.
func RecoveryIn(lang string) string {
	list, ok := lists[lang]
	if !ok {
		list = words
	}
	var parts [12]string
	for i := range parts {
		parts[i] = list[pick(len(list))]
	}
	return strings.Join(parts[:], " ")
}

var fold = strings.NewReplacer(
	"à", "a", "á", "a", "â", "a", "ã", "a", "ä", "a", "å", "a", "ç", "c", "è", "e", "é", "e", "ê", "e", "ë", "e",
	"ì", "i", "í", "i", "î", "i", "ï", "i", "ñ", "n", "ò", "o", "ó", "o", "ô", "o", "õ", "o", "ö", "o", "ø", "o",
	"ù", "u", "ú", "u", "û", "u", "ü", "u", "ý", "y", "ÿ", "y", "ß", "ss", "œ", "oe", "æ", "ae")

// PhraseWords is how a typed or pasted phrase is read: lower case, accents
// folded, and anything but letters (numbering, dashes, commas, new lines)
// separates words. For a phrase as issued this is the identity; the
// recovery hash is taken over these words (web/src/app/recoverywords.ts
// does the same, testdata/phrases.json keeps both in step).
func PhraseWords(phrase string) []string {
	s := fold.Replace(strings.ToLower(phrase))
	return strings.FieldsFunc(s, func(r rune) bool { return r < 'a' || r > 'z' })
}

// NormalPhrase is PhraseWords joined by single spaces.
func NormalPhrase(phrase string) string { return strings.Join(PhraseWords(phrase), " ") }

// PhraseLang is the language whose list has the most of the phrase's words
// ("" when none has any), and the positions (0-based) of words in no list.
func PhraseLang(phrase string) (string, []int) {
	count := map[string]int{}
	unknown := []int{}
	for i, w := range PhraseWords(phrase) {
		if l, ok := langOf[w]; ok {
			count[l]++
		} else {
			unknown = append(unknown, i)
		}
	}
	best := ""
	for _, l := range Langs {
		if count[l] > count[best] {
			best = l
		}
	}
	return best, unknown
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

// Negotiate picks the interface language like the app does (web/src/app/i18n.ts):
// pref when it is one of Langs, else the first Accept-Language entry (by q,
// then order) whose primary subtag is one, else English.
func Negotiate(pref, acceptLanguage string) string {
	for _, l := range Langs {
		if pref == l {
			return l
		}
	}
	type tag struct {
		lang string
		q    float64
	}
	var tags []tag
	for _, part := range strings.Split(acceptLanguage, ",") {
		fields := strings.Split(strings.TrimSpace(part), ";")
		q := 1.0
		for _, f := range fields[1:] {
			if v, ok := strings.CutPrefix(strings.TrimSpace(f), "q="); ok {
				if _, err := fmt.Sscanf(v, "%g", &q); err != nil {
					q = 0
				}
			}
		}
		primary, _, _ := strings.Cut(strings.ToLower(fields[0]), "-")
		tags = append(tags, tag{primary, q})
	}
	best, bestQ := "en", 0.0
	for _, t := range tags {
		for _, l := range Langs {
			if t.lang == l && t.q > bestQ {
				best, bestQ = l, t.q
			}
		}
	}
	return best
}
