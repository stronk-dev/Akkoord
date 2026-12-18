package scat

import (
	"strings"
)

// compact keeps a chord line's chords and bar marks, two spaces apart, and
// drops remarks like "(mute)", which could be words.
func compact(l string) string {
	var out []string
	for _, t := range tokenize(l) {
		if t.chord || isBar(t.text) {
			out = append(out, t.text)
		}
	}
	return strings.Join(out, "  ")
}

var (
	sharps = []string{"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}
	flats  = []string{"C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"}
	pitch  = map[string]int{"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
)

// note shifts a root like "F#" or "Bb" by n semitones; ok is false when it
// is not a note name.
func note(root string, n int, flat bool) (string, bool) {
	root = strings.NewReplacer("♯", "#", "♭", "b").Replace(root)
	if root == "" {
		return "", false
	}
	p, ok := pitch[root[:1]]
	if !ok {
		return "", false
	}
	switch root[1:] {
	case "#":
		p++
	case "b":
		p--
	case "":
	default:
		return "", false
	}
	p = ((p+n)%12 + 12) % 12
	if flat {
		return flats[p], true
	}
	return sharps[p], true
}

// TransposeChord moves a chord symbol ("Am7", "D/F#", "(G)") by n semitones.
// Anything that is not a chord comes back unchanged.
func TransposeChord(sym string, n int, flat bool) string {
	if n%12 == 0 {
		return sym
	}
	pre, post := "", ""
	if strings.HasPrefix(sym, "(") && strings.HasSuffix(sym, ")") {
		pre, post, sym = "(", ")", sym[1:len(sym)-1]
	}
	m := reRoot.FindStringSubmatch(sym)
	if m == nil || !isChord(sym) {
		return pre + sym + post
	}
	root, ok := note(m[1], n, flat)
	if !ok {
		return pre + sym + post
	}
	out := root + m[2]
	if m[3] != "" {
		if b, ok := note(m[3], n, flat); ok {
			out += "/" + b
		} else {
			out += "/" + m[3]
		}
	}
	return pre + out + post
}

// FlatKey reports whether a key is usually spelled with flats (F, Bb, Dm…).
func FlatKey(key string) bool {
	k := strings.TrimSpace(key)
	switch k {
	case "F", "Bb", "Eb", "Ab", "Db", "Gb", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm":
		return true
	}
	return strings.Contains(k, "b") && len(k) > 1 && k[1] == 'b'
}

// TransposeKey moves a key ("G", "Am") by n semitones, spelled the usual way.
func TransposeKey(key string, n int) string {
	k := strings.TrimSpace(key)
	if k == "" || n%12 == 0 {
		return k
	}
	up := TransposeChord(k, n, false)
	if FlatKey(TransposeChord(k, n, true)) {
		return TransposeChord(k, n, true)
	}
	return up
}

// TransposeChart moves every chord on the chord lines of a chart (Chart's or
// Render's output) by n semitones. Headers, scat and tab lines stay as they
// are. Chords keep their columns unless a longer name pushes the next one.
func TransposeChart(text string, n int, flat bool) string {
	if n%12 == 0 {
		return text
	}
	lines := strings.Split(text, "\n")
	for i, l := range lines {
		if reHeader.MatchString(l) || !isChordLine(l) {
			continue
		}
		toks := tokenize(l)
		var b []rune
		for _, t := range toks {
			txt := t.text
			if t.chord {
				lead := len(txt) - len(strings.TrimLeft(txt, "|"))
				core := strings.TrimLeft(txt, "|")
				trail := len(core) - len(strings.TrimRight(core, "|*"))
				core = core[:len(core)-trail]
				txt = txt[:lead] + TransposeChord(core, n, flat) + txt[lead+len(core):]
			}
			col := t.col
			if len(b) > 0 && col < len(b)+1 {
				col = len(b) + 1
			}
			for len(b) < col {
				b = append(b, ' ')
			}
			b = append(b, []rune(txt)...)
		}
		lines[i] = string(b)
	}
	return strings.Join(lines, "\n")
}

// IsChord reports whether sym is a chord symbol ("Am7", "D/F#", "(G)").
func IsChord(sym string) bool { return isChord(sym) }
