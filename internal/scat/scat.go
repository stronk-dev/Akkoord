// Package scat turns a song into its scat version: the same plain-text song
// format, with every sung syllable replaced by a scat syllable (da, doo, bap…)
// and chords re-spaced to stay over the same syllable. It is what leaves the
// band: public links only ever receive this text, generated on the server.
//
// The output depends only on syllable counts per word, line and section
// structure, which lines repeat, chord anchors and the seed. It never depends
// on the letters of the lyrics, so it cannot be turned back into them.
// Performance notes and the Notes/Credits/Link/Status metadata are dropped;
// a part cue (who sings which line, the keys sound) is band text and stays
// as written (cues.go, W85). Text is the one exception: the real sheet, for
// a personal link a lid ticked (AGENTS.md rule 1).
package scat

import (
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// Scat syllables. Lowercase only, so a scat line can never parse as a chord
// line, a header, a label or a metadata field.
var (
	short = []string{"da", "ba", "doo", "dap", "bee", "di", "bop", "la", "dum", "shoo", "wa", "dee", "ya", "bam", "du", "ba", "da", "doo"}
	long  = []string{"daa", "baa", "dooh", "laa", "ooh", "waa", "yaa"} // line end: let the phrase ring
)

// rng is splitmix64: tiny, deterministic, good enough to pick syllables.
type rng uint64

func (r *rng) next() uint64 {
	*r += 0x9E3779B97F4A7C15
	z := uint64(*r)
	z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9
	z = (z ^ (z >> 27)) * 0x94D049BB133111EB
	return z ^ (z >> 31)
}

// Metadata that may leave the band, in output order with its canonical name.
var keep = []struct{ key, name string }{
	{"title", "Title"}, {"artist", "Artist"}, {"key", "Key"}, {"capo", "Capo"}, {"tuning", "Tuning"},
	{"tempo", "Tempo"}, {"time", "Time"}, {"duration", "Duration"}, {"order", "Order"},
}

// Render returns the scat version of song source src. The same seed gives the
// same scat; use a fresh random seed per share link.
func Render(src string, seed uint64) string { return render(src, seed, false, true, false) }

// Sheet is Render without the metadata block: the scat sheet under a title
// the caller shows itself.
func Sheet(src string, seed uint64) string { return render(src, seed, false, false, false) }

// SheetNamed is Sheet with the singers' names in part cues as typed instead
// of numbered: only for a personal link, made for one named person who plays
// with the band (M31; the personal brief). Every open view gets Sheet.
func SheetNamed(src string, seed uint64) string { return render(src, seed, false, false, true) }

// Chart returns a song's chord chart: the section headers, labels, tab lines
// and chord lines, each chord line compacted, and no sung line at all (also
// no scat). Metadata is left out. Like Render it never carries lyrics.
func Chart(src string) string { return render(src, 0, true, false, false) }

// Text is the band's own sheet without the metadata block: the real lyrics,
// section names, chords and notes. It is not scat. Only a personal link a lid
// ticked *Met echte tekst* for may receive it (AGENTS.md rule 1, W85); every
// other view without login gets Sheet, Render or Chart.
func Text(src string) string {
	lines, first, _ := split(src)
	var out []string
	for _, l := range lines[first:] {
		if strings.TrimSpace(l) == "" && (len(out) == 0 || out[len(out)-1] == "") {
			continue
		}
		out = append(out, l)
	}
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	if len(out) == 0 {
		return ""
	}
	return strings.Join(out, "\n") + "\n"
}

// split normalises a song's lines and finds where its body starts (the
// first section header, else past the metadata block).
func split(src string) ([]string, int, func(string) (string, bool)) {
	src = strings.ReplaceAll(strings.ReplaceAll(src, "\r\n", "\n"), "\r", "\n")
	src = strings.ReplaceAll(src, "\t", "    ")
	lines := strings.Split(src, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimRightFunc(l, unicode.IsSpace)
	}

	bracketed := false
	for _, l := range lines {
		if reHeader.MatchString(l) {
			bracketed = true
			break
		}
	}
	header := func(l string) (string, bool) {
		var re lineMatcher = reBareHeader
		if bracketed {
			re = reHeader
		}
		if m := re.FindStringSubmatch(l); m != nil {
			return strings.TrimSpace(m[1]), true
		}
		return "", false
	}
	first := -1
	for i, l := range lines {
		if _, ok := header(l); ok {
			first = i
			break
		}
	}
	if first < 0 {
		first = 0
		for first < len(lines) && (strings.TrimSpace(lines[first]) == "" || reKV.MatchString(lines[first])) {
			first++
		}
	}

	if !bracketed && first > 0 && first < len(lines) && (reTab.MatchString(lines[first]) || reDrum.MatchString(lines[first]) || (strings.Contains(lines[first], "|") && isChordLine(lines[first]))) {
		i := first - 1
		for i >= 0 && strings.TrimSpace(lines[i]) == "" {
			i--
		}
		if i >= 0 && laneName(lines[i]) != "" {
			first = i
		}
	}
	return lines, first, header
}

func render(src string, seed uint64, chart, meta, named bool) string {
	lines, first, header := split(src)
	// Section names, by first appearance in the body (DESIGN §6: type plus number only).
	names := newSectionNames()
	for _, l := range lines[first:] {
		if name, ok := header(l); ok {
			names.name(name)
		}
	}

	var out []string
	if meta {
		out = append(out, metadata(lines[:first], names)...)
	}
	body := lines[first:]
	tabs := tabRows(body)
	cleanLanes(body, tabs, header)

	// Language guess and repetition classes over the sung lines.
	var sung []string
	for i, l := range body {
		if k := kind(body, tabs, i, header); k == "lyric" || k == "paired" {
			sung = append(sung, l)
		}
	}
	en := english(sung)
	class := map[string]int{}

	var sec []string
	emit := func(l string) { sec = append(sec, l) }
	flush := func() {
		for len(sec) > 0 && sec[len(sec)-1] == "" {
			sec = sec[:len(sec)-1]
		}
		if len(sec) > 0 {
			if len(out) > 0 {
				out = append(out, "")
			}
			out = append(out, sec...)
		}
		sec = nil
	}
	prev := ""                     // kind of the last emitted line
	sing := &singers{named: named} // singers numbered by first appearance (part cues), or named
	for i := 0; i < len(body); i++ {
		l := body[i]
		if name, ok := header(l); ok {
			flush()
			emit("[" + names.name(name) + "]")
			prev = "header"
			continue
		}
		switch kind(body, tabs, i, header) {
		case "blank":
			if prev != "blank" && prev != "header" && len(sec) > 0 {
				emit("")
				prev = "blank"
			}
		case "note":
			// A part cue goes along (who sings which line, singers numbered on
			// an open view; the keys sound; W85, M31), unless it carries a sung
			// line of this song as written; every other note is dropped. The chart has no sung
			// lines, so no vocal cues.
			t, _ := noteText(l)
			if _, vocal := sing.vocal(t); chart && vocal {
				t = ""
			}
			if c := sing.scatCue(t); c != "" && !quotesSung(c, sung) {
				emit(c)
				prev = "other"
				continue
			}
			// Keep a chord-only line from pairing with the next lyric.
			if prev == "chords" {
				emit("")
				prev = "blank"
			}
		case "tab", "label":
			emit(l)
			prev = "other"
		case "chords":
			if chart {
				emit(compact(l))
			} else {
				emit(chordsOnly(l))
			}
			prev = "chords"
		case "pair":
			if chart {
				emit(compact(l))
				i++
				prev = "other"
				continue
			}
			c, s := pair(l, body[i+1], en, lineSeed(seed, class, body[i+1]))
			emit(c)
			emit(s)
			i++
			prev = "other"
		case "lyric":
			if chart {
				continue
			}
			_, s := pair("", l, en, lineSeed(seed, class, l))
			emit(s)
			prev = "other"
		}
	}
	flush()
	return strings.Join(out, "\n") + "\n"
}

// kind classifies body line i like parseSong does (headers aside).
func kind(body []string, tabs []int, i int, header func(string) (string, bool)) string {
	l := body[i]
	isHeader := func(s string) bool { _, ok := header(s); return ok }
	switch {
	case isHeader(l):
		return "header"
	case strings.TrimSpace(l) == "":
		return "blank"
	case reNote.MatchString(l):
		return "note"
	case tabs[i] != 0:
		return "tab"
	case isChordLine(l):
		if i+1 < len(body) {
			n := body[i+1]
			if strings.TrimSpace(n) != "" && !isHeader(n) && !isChordLine(n) && !reLabel.MatchString(n) && tabs[i+1] == 0 && !reNote.MatchString(n) {
				return "pair"
			}
		}
		return "chords"
	case reLabel.MatchString(l):
		return "label"
	case i > 0 && !isHeader(body[i-1]) && strings.TrimSpace(body[i-1]) != "" && !reNote.MatchString(body[i-1]) && tabs[i-1] == 0 && isChordLine(body[i-1]):
		return "paired" // the lyric half of a pair
	}
	return "lyric"
}

// metadata keeps the shareable fields (title, key, tempo…) and grip lines.
func metadata(lines []string, names *sectionNames) []string {
	meta := map[string]string{}
	var grips, free []string
	for _, l := range lines {
		if strings.TrimSpace(l) == "" || reRule.MatchString(l) {
			continue
		}
		if g := reGrip.FindStringSubmatch(l); g != nil && gripOK(g[1], g[2]) {
			grips = append(grips, g[1]+"  "+strings.TrimSpace(g[2]))
			continue
		}
		if o := reOrn.FindStringSubmatch(l); o != nil && isChord(o[1]) { // suggested versieringen: band text, dropped
			continue
		}
		if kv := reKV.FindStringSubmatch(l); kv != nil && !strings.EqualFold(kv[1], "http") && !strings.EqualFold(kv[1], "https") {
			name := strings.Join(strings.Fields(strings.ToLower(kv[1])), " ")
			if k, ok := alias[name]; ok {
				meta[k] = kv[2]
			}
			continue
		}
		if reURL.MatchString(l) {
			continue
		}
		free = append(free, strings.TrimSpace(l))
	}
	if len(free) > 0 {
		t, a := splitTitle(free[0])
		if _, ok := meta["title"]; !ok {
			meta["title"] = t
		}
		if _, ok := meta["artist"]; !ok && a != "" {
			meta["artist"] = a
		}
	}
	var out []string
	if v := strings.TrimSpace(meta["order"]); v != "" {
		meta["order"] = names.order(v)
	}
	for _, f := range keep {
		if v := strings.TrimSpace(meta[f.key]); v != "" {
			out = append(out, f.name+": "+v)
		}
	}
	return append(out, grips...)
}

// lineSeed: lines with the same text share a repetition class, numbered in
// order of first appearance, so repeats get the same scat. The seed mixes in
// only that class number, never the text.
func lineSeed(seed uint64, class map[string]int, line string) uint64 {
	var b strings.Builder
	for _, w := range strings.FieldsFunc(strings.ToLower(line), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }) {
		b.WriteString(w)
		b.WriteByte(' ')
	}
	k := b.String()
	c, ok := class[k]
	if !ok {
		c = len(class)
		class[k] = c
	}
	r := rng(seed ^ uint64(c+1)*0xD1B54A32D192ED03)
	return r.next()
}

// Only call on a line already classified as music. Canonicalise
// directions and never emit a free-text token, even in a marked bar.
func notationTokens(line string) []token {
	var out []token
	for _, t := range tokenize(line) {
		if rhythmMark(t.text) != "" {
			t.text = strings.ToUpper(t.text)
		} else if !t.chord && !isBar(t.text) {
			continue
		}
		out = append(out, t)
	}
	return out
}

// chordsOnly keeps a chord-only line's chords and bar marks at their columns
// and blanks out remarks like "(mute)", which could be words.
func chordsOnly(l string) string {
	toks := notationTokens(l)
	pos := make([]int, len(toks))
	for i, t := range toks {
		pos[i] = t.col
	}
	return place(toks, pos)
}

func place(toks []token, pos []int) string {
	var b []rune
	for i, t := range toks {
		for len(b) < pos[i] {
			b = append(b, ' ')
		}
		b = append(b, []rune(t.text)...)
	}
	return strings.TrimRightFunc(string(b), unicode.IsSpace)
}

// pair scats a lyric line and re-spaces the chord line above it (if any) so
// every chord stays over the same syllable. Where chord names are wider than
// the scat syllables under them, the scat line is padded instead of letting
// chords collide.
func pair(chordLine, lyric string, en bool, seed uint64) (string, string) {
	if marksOnly(lyric) { // "N.C.", "x2", "|": not sung, kept as written
		return chordsOnly(chordLine), lyric
	}
	words := lyricWords(lyric, en)
	lyricEnd := len([]rune(lyric))

	toks := notationTokens(chordLine)

	// Syllable list with columns, and the scat syllable for each.
	type syl struct {
		col  int
		word int
		text string
	}
	var sy []syl
	r := rng(seed)
	total := 0
	for _, w := range words {
		total += len(w.cols)
	}
	for wi, w := range words {
		for _, c := range w.cols {
			v := short
			if len(sy) == total-1 {
				v = long
			}
			sy = append(sy, syl{c, wi, v[r.next()%uint64(len(v))]})
		}
	}

	// Anchor each chord: before the text, on syllable k (+offset), or after the text.
	const lead, on, trail = 0, 1, 2
	type anchor struct{ kind, k, off int }
	an := make([]anchor, len(toks))
	for i, t := range toks {
		switch {
		case len(sy) == 0 || t.col < sy[0].col:
			an[i] = anchor{lead, 0, t.col}
		case t.col >= lyricEnd:
			an[i] = anchor{trail, 0, t.col - lyricEnd}
		default:
			k := 0
			for k+1 < len(sy) && sy[k+1].col <= t.col {
				k++
			}
			an[i] = anchor{on, k, t.col - sy[k].col}
		}
	}

	pos := make([]int, len(toks))
	end := -2 // column after the last placed chord; the next one starts at least one further
	ti := 0
	put := func(target int) {
		if target < end+1 {
			target = end + 1
		}
		if target < 0 {
			target = 0
		}
		pos[ti] = target
		end = target + len([]rune(toks[ti].text))
		ti++
	}
	for ti < len(toks) && an[ti].kind == lead {
		put(an[ti].off)
	}

	var b []rune
	pad := func(to int, c rune) {
		for len(b) < to {
			b = append(b, c)
		}
	}
	if len(sy) == 0 {
		pad(firstCol(lyric), ' ')
		b = append(b, '~') // nothing sung, but keep the line
	} else {
		pad(wordStart(lyric, sy[0].col), ' ')
	}
	for k, s := range sy {
		fill := ' '
		if k > 0 {
			if s.word == sy[k-1].word {
				b = append(b, '-')
				fill = '-'
			} else {
				b = append(b, ' ')
			}
		}
		for ti < len(toks) && an[ti].kind == on && an[ti].k == k && an[ti].off == 0 {
			pad(end+1, fill)
			put(len(b))
		}
		start := len(b)
		b = append(b, []rune(s.text)...)
		for ti < len(toks) && an[ti].kind == on && an[ti].k == k {
			put(start + min(an[ti].off, len([]rune(s.text))))
		}
	}
	for ti < len(toks) {
		put(len(b) + an[ti].off)
	}
	return place(toks, pos), strings.TrimRightFunc(string(b), unicode.IsSpace)
}

func marksOnly(l string) bool {
	toks := tokenize(l)
	for _, t := range toks {
		if !isBar(t.text) {
			return false
		}
	}
	return len(toks) > 0
}

func firstCol(l string) int {
	for i, r := range []rune(l) {
		if !unicode.IsSpace(r) {
			return i
		}
	}
	return 0
}

// wordStart: column where the whitespace-separated token containing col starts.
func wordStart(l string, col int) int {
	r := []rune(l)
	for col > 0 && !unicode.IsSpace(r[col-1]) {
		col--
	}
	return col
}

var reLength = regexp.MustCompile(`^(\d{1,2}):([0-5]\d)$`)

// Length is a song's written length in seconds, from its Duration field
// (m:ss, as the set's total reads it in web/src/app/setlists.ts), 0 when it
// has none. Metadata only: it never reads the sung lines.
func Length(src string) int {
	lines, first, _ := split(src)
	for _, l := range lines[:first] {
		kv := reKV.FindStringSubmatch(l)
		if kv == nil || alias[strings.Join(strings.Fields(strings.ToLower(kv[1])), " ")] != "duration" {
			continue
		}
		if m := reLength.FindStringSubmatch(strings.TrimSpace(kv[2])); m != nil {
			mm, _ := strconv.Atoi(m[1])
			ss, _ := strconv.Atoi(m[2])
			return mm*60 + ss
		}
	}
	return 0
}
