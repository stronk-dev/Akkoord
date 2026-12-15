package scat

// Syllable counting: a Dutch + English heuristic over vowel groups. It only
// has to be plausible (a singer sees roughly how many notes a line has); the
// count is all that leaves this file, never the letters.

import (
	"strings"
	"unicode"
)

// Plain and accented vowels. Diaeresis marks a new syllable (Dutch ruïne,
// beëindigen; English naïve).
var vowels = map[rune]bool{}
var diaeresis = map[rune]bool{}

func init() {
	for _, r := range "aeiouyáàâãåéèêíìîóòôõúùûý" {
		vowels[r] = true
	}
	for _, r := range "äëïöüÿ" {
		vowels[r] = true
		diaeresis[r] = true
	}
}

func isVowel(w []rune, i int) bool {
	r := w[i]
	if !vowels[r] {
		return false
	}
	// Word-initial y before a vowel is a consonant: you, yeah.
	if r == 'y' && i == 0 && len(w) > 1 && vowels[w[1]] {
		return false
	}
	return true
}

// Function words that tell the languages apart (shared ones left out).
var (
	enWords = set("the and you your i i'm me my it's is are to of on that this with what don't can't so but for be was we're they're oh baby love just like know when all")
	nlWords = set("de het een en ik je jij niet van wat op met naar ook maar dat die zijn mijn jouw nog als er te wij jou mij hoe waar heb ben bent zo")
)

func set(s string) map[string]bool {
	m := map[string]bool{}
	for _, w := range strings.Fields(s) {
		m[w] = true
	}
	return m
}

// english guesses the language of the lyric lines: English only when its
// function words clearly outnumber Dutch ones.
func english(lines []string) bool {
	en, nl := 0, 0
	for _, l := range lines {
		for _, w := range strings.Fields(strings.ToLower(l)) {
			w = strings.Trim(w, ".,!?;:\"()")
			if enWords[w] {
				en++
			}
			if nlWords[w] {
				nl++
			}
		}
	}
	return en > nl
}

// syllableStarts returns, for a word (lower-case letters only), the index
// where each syllable starts. A word with letters but no vowel ("hmm", "'t")
// is one syllable.
func syllableStarts(w []rune, en bool) []int {
	type group struct{ start, end int } // vowel run [start, end)
	var gs []group
	for i := 0; i < len(w); i++ {
		if !isVowel(w, i) {
			continue
		}
		if len(gs) > 0 && gs[len(gs)-1].end == i && !diaeresis[w[i]] {
			gs[len(gs)-1].end = i + 1
			continue
		}
		gs = append(gs, group{i, i + 1})
	}
	// Hiatus inside a vowel run: pi-a-no, ra-di-o, stu-di-o (but English -tion, -cial: one).
	for i := 0; i < len(gs); i++ {
		g := gs[i]
		for j := g.start; j+1 < g.end; j++ {
			if w[j] != 'i' && w[j] != 'u' || !strings.ContainsRune("aou", w[j+1]) {
				continue
			}
			if w[j] == 'u' && j > 0 && (w[j-1] == 'q' || w[j-1] == 'g') { // quality, guard
				continue
			}
			if w[j] == 'i' && en && j > 0 && strings.ContainsRune("tscx", w[j-1]) { // nation, special
				continue
			}
			if j > g.start && (w[j-1] == 'e' || w[j-1] == 'o' || w[j-1] == 'a') { // eu, ou, au: diphthongs
				continue
			}
			gs = append(gs[:i+1], append([]group{{j + 1, g.end}}, gs[i+1:]...)...)
			gs[i].end = j + 1
			break
		}
	}
	if en && len(gs) > 1 {
		n, last := len(w), gs[len(gs)-1]
		cons := func(i int) bool { return i >= 0 && i < n && !vowels[w[i]] }
		switch {
		// Silent e: make, love, time (but table, little keep it).
		case last.start == n-1 && last.end == n && w[n-1] == 'e' && cons(n-2) && !(w[n-2] == 'l' && cons(n-3)):
			gs = gs[:len(gs)-1]
		// makes, loves (but places, boxes keep it).
		case last.start == n-2 && last.end == n-1 && w[n-2] == 'e' && w[n-1] == 's' && cons(n-3) && !strings.ContainsRune("sxzcg", w[n-3]) && !(n >= 4 && w[n-3] == 'h' && strings.ContainsRune("cs", w[n-4])):
			gs = gs[:len(gs)-1]
		// loved, played (but wanted, needed keep it).
		case last.start == n-2 && last.end == n-1 && w[n-2] == 'e' && w[n-1] == 'd' && cons(n-3) && !strings.ContainsRune("td", w[n-3]):
			gs = gs[:len(gs)-1]
		}
	}
	if len(gs) == 0 {
		if len(w) == 0 {
			return nil
		}
		return []int{0}
	}
	starts := []int{0}
	for i := 1; i < len(gs); i++ {
		prev, cur := gs[i-1].end, gs[i].start
		switch c := cur - prev; {
		case c == 0:
			starts = append(starts, cur)
		case c == 1:
			starts = append(starts, cur-1)
		default:
			starts = append(starts, prev+1)
		}
	}
	return starts
}

// lyricWord is one whitespace-separated token of a lyric line that is sung.
type lyricWord struct {
	cols []int // column (in runes) of each syllable start
}

// lyricWords splits a lyric line into sung words with syllable columns.
// Tokens without letters or digits ("&", "-") are not sung and disappear.
func lyricWords(line string, en bool) []lyricWord {
	var out []lyricWord
	for _, t := range tokenize(line) {
		var letters []rune
		var at []int // column of each letter
		for i, r := range []rune(t.text) {
			if unicode.IsLetter(r) {
				letters = append(letters, unicode.ToLower(r))
				at = append(at, t.col+i)
			}
		}
		var w lyricWord
		if len(letters) > 0 {
			for _, s := range syllableStarts(letters, en) {
				w.cols = append(w.cols, at[s])
			}
		} else { // numbers: one syllable per run of digits
			digit := false
			for i, r := range []rune(t.text) {
				d := unicode.IsDigit(r)
				if d && !digit {
					w.cols = append(w.cols, t.col+i)
				}
				digit = d
			}
		}
		if len(w.cols) > 0 {
			out = append(out, w)
		}
	}
	return out
}

// Syllables counts the sung syllables of a line (for tests and tools).
func Syllables(line string, en bool) int {
	n := 0
	for _, w := range lyricWords(line, en) {
		n += len(w.cols)
	}
	return n
}
