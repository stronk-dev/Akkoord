package scat

import (
	"regexp"
	"strings"
	"unicode"
)

var reInline = regexp.MustCompile(`\[[^\]]{0,20}\]`)

// LyricLines returns the sung lines of song source src: every line that is
// not a section header, leading metadata, a chord line, tablature, a grip, a
// note, a link or a rule. The release guard (DESIGN §7.0.5) refuses a note
// that quotes one of them; nothing here leaves the server.
func LyricLines(src string) []string {
	src = strings.ReplaceAll(strings.ReplaceAll(src, "\r\n", "\n"), "\r", "\n")
	var out []string
	head := true // the metadata block before the first other line
	lines := strings.Split(strings.ReplaceAll(src, "\t", "    "), "\n")
	for i, l := range lines {
		lines[i] = strings.TrimRightFunc(l, unicode.IsSpace)
	}
	tabs := tabRows(lines)
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if t == "" {
			continue
		}
		if head && reKV.MatchString(t) {
			continue
		}
		head = false
		if reHeader.MatchString(t) || reBareHeader.MatchString(t) || tabs[i] != 0 || reGrip.MatchString(t) || reOrn.MatchString(t) ||
			reNote.MatchString(t) || reRule.MatchString(t) || reURL.MatchString(t) || reLabel.MatchString(t) || isChordLine(t) {
			continue
		}
		if t = strings.TrimSpace(reInline.ReplaceAllString(t, "")); t != "" { // ChordPro: [Am]words
			out = append(out, t)
		}
	}
	return out
}

// FoldWords lowercases s and keeps its words (letters and digits), one space
// apart: "Zing, de NACHT!" → "zing de nacht".
func FoldWords(s string) string {
	return strings.Join(strings.FieldsFunc(strings.ToLower(s), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}), " ")
}

// QuotesLyrics reports whether text contains a line of song source src of
// at least minWords words (case and punctuation folded).
func QuotesLyrics(text, src string, minWords int) bool {
	hay := " " + FoldWords(text) + " "
	if strings.TrimSpace(hay) == "" {
		return false
	}
	for _, l := range LyricLines(src) {
		f := FoldWords(l)
		if len(strings.Fields(f)) >= minWords && strings.Contains(hay, " "+f+" ") {
			return true
		}
	}
	return false
}
