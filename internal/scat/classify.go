package scat

// Line classification, ported from web/src/song/chord.ts and parse.ts. The
// client parser stays authoritative; this mirrors it closely enough that the
// scat text parses into the same structure (a Node test checks that).

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// tabBody is one character of a staff line's body: dashes (also typed as em
// or en dashes), frets, techniques, bars and repeat marks.
const tabBody = `[-\x{2014}\x{2013}\dhpbrstxX/\\~|().=*^<>: ]`

const ornNotes = `\+\s*[EADGBe]\d{1,2}(?:[\s,]+[EADGBe]\d{1,2})*`

var (
	reRoot = regexp.MustCompile(`^([A-G][#b♯♭]?)(.*?)(?:/([A-G][#b♯♭]?))?$`)
	// JS has o(?=\d) for "o7" (dim); RE2 has no lookahead, o\d{1,2} accepts the same strings.
	reQuality = regexp.MustCompile(`^(?:maj|min|mi|ma|m|M|dim|aug|sus|add|alt|no|omit|°|o\d{1,2}|ø|Δ|\+|-|\d{1,2}|/\d{1,2}|[#b♯♭]|\(|\)|,)*$`)
	reBar     = regexp.MustCompile(`(?i)^(?:\|+:?|:?\|+|/+|-+|%|\.{1,3}|\*+|N\.?C\.?|[x×]|\d{1,2}|[x×]\d+\.?|\d+[x×]\.?|\([x×]?\d+[x×]?\)|\(|\)|=|,)$`)
	reRemark  = regexp.MustCompile(`^\([^()]{1,16}\)$`)
	reParen   = regexp.MustCompile(`^\((.*)\)$`)

	// A header may carry a short comment after it ("[Refrein] fuzz aan"): band text, never in the scat.
	reHeaderLine = regexp.MustCompile(`^\s*\[([^\]]{1,60})\](?:\s+([^\[\]]*?))?\s*$`)
	reKV         = regexp.MustCompile(`^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$`)
	// A grip table line, optionally with suggested versieringen after a "+" ("Am  x02210  + B3"),
	// or the versieringen alone ("Am  + B3 G0"), as parse.ts (DESIGN §4). The scat keeps the grip, never the "+" part.
	reGrip       = regexp.MustCompile(`^\s*(\S+)\s*[=:]?\s+([x\dX]{6}|(?:(?:x|X|\d{1,2})[\s-]){5}(?:x|X|\d{1,2}))(?:\s+` + ornNotes + `)?\s*$`)
	reOrn        = regexp.MustCompile(`^\s*(\S+)\s*[=:]?\s+` + ornNotes + `\s*$`)
	reBareHeader = regexp.MustCompile(`(?i)^\s*((?:intro|verse|couplet|pre-?chorus|chorus|refrein|bridge|brug|outro|solo|instrumental|interlude|break|coda|end(?:ing)?)(?:\s+\d+)?)\s*:?\s*$`)
	// Tab staves, as parse.ts tabRows: a named line ("e|--3--") always; the
	// looser forms (spaced "e  --3--", nameless "|---3---|") only in a run of
	// four or more; palm-mute lines beside a staff.
	reDrum     = regexp.MustCompile(`^\s*(HHf?|SD|BD|T1|T2|FT|CR|RD|CB)\s*\|[-xXoO.*+| \d]+(?:\s+x\d+)?\s*$`)
	reTab      = regexp.MustCompile(`^\s*[a-gA-G][#b]?\s*\|` + tabBody + `{3,}$`)
	reTabLoose = regexp.MustCompile(`^\s*[a-gA-G][#b]?\s+[-\x{2014}\x{2013}]` + tabBody + `{2,}$`)
	reTabBare  = regexp.MustCompile(`^\s*(?:\|{1,2}:?|[-\x{2014}\x{2013}])` + tabBody + `{2,}$`)
	reTabAnnot = regexp.MustCompile(`(?i)^\s*(?:(?:P\.?\s?M\.?|let ring)[-.\s|]*)+$`)
	reTabName  = regexp.MustCompile(`^\s*[a-gA-G]?[#b]?\s*`)
	reNote     = regexp.MustCompile(`(?i)^\s*(?:>\s?(.*)|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:\s*(.*?)\s*\})\s*$`)
	reRule     = regexp.MustCompile(`^[\s\-=_*~#.]+$`)
	reLabel    = regexp.MustCompile(`(?i)^\s*(?:solo|intro|outro|riff|bridge|instrumental|interlude|break|coda|fill|tag|ending|refrein|couplet|tussenspel|herhaal|repeat)\b[^a-z]*$`)
	reURL      = regexp.MustCompile(`^\s*https?://\S+(?:\s+·\s+\S.*)?\s*$`)
	// reLinkLabel splits "https://… · live" into the link and its label.
	reLinkLabel = regexp.MustCompile(`^(https?://\S+)\s+·\s+\S.*$`)
)

// lineMatcher is what a header pattern offers: the plain regexp for bare
// headers, headerMatcher for bracketed ones.
type lineMatcher interface {
	MatchString(string) bool
	FindStringSubmatch(string) []string
}

// headerMatcher matches a bracketed header as parse.ts headerLine does: with
// or without a comment after it, but not "[Am] words" (an inline chord) or a
// header followed by chords. The submatch is the bracket's text only.
type headerMatcher struct{}

func (headerMatcher) FindStringSubmatch(l string) []string {
	m := reHeaderLine.FindStringSubmatch(l)
	if m == nil {
		return nil
	}
	if r := strings.TrimSpace(m[2]); r != "" && (isChord(strings.TrimSpace(m[1])) || isChordLine(r)) {
		return nil
	}
	return m[:2]
}

func (h headerMatcher) MatchString(l string) bool { return h.FindStringSubmatch(l) != nil }

var reHeader lineMatcher = headerMatcher{}

func isChord(sym string) bool {
	if m := reParen.FindStringSubmatch(sym); m != nil {
		sym = m[1]
	}
	m := reRoot.FindStringSubmatch(sym)
	return m != nil && utf8.RuneCountInString(m[2]) <= 12 && reQuality.MatchString(m[2])
}

// bareToken strips bar marks around a token and tab footnote stars ("|Am*|").
func bareToken(tok string) string {
	tok = strings.TrimRight(strings.TrimLeft(tok, "|"), "|")
	return strings.TrimRight(tok, "*")
}

type token struct {
	col   int // in runes
	text  string
	chord bool
}

func tokenize(line string) []token {
	var out []token
	r := []rune(line)
	for i := 0; i < len(r); {
		if unicode.IsSpace(r[i]) {
			i++
			continue
		}
		j := i
		for j < len(r) && !unicode.IsSpace(r[j]) {
			j++
		}
		t := string(r[i:j])
		b := bareToken(t)
		out = append(out, token{col: i, text: t, chord: b != "" && isChord(b)})
		i = j
	}
	return out
}

func isBar(text string) bool { return reBar.MatchString(strings.TrimSuffix(text, ",")) }

// Rhythm words are notation only between written bars. Do not extend
// isBar: marksOnly uses it on lyric lines, where "stop" may be sung.
func rhythmMark(text string) string {
	word := strings.Trim(text, "|")
	for _, r := range word {
		if r > 127 {
			return ""
		}
	}
	switch strings.ToUpper(word) {
	case "HIT", "STOP", "PUSH", "N.C.", "TACET", "FERMATE", "VAMP":
		return strings.ToUpper(word)
	}
	return ""
}

func hasRhythm(line string) bool {
	for _, t := range tokenize(line) {
		if rhythmMark(t.text) != "" {
			return true
		}
	}
	return false
}

// isChordLine mirrors web/src/song/chord.ts. Columns count runes here.
func isChordLine(line string) bool {
	first, last := -1, -1
	for col, r := range []rune(line) {
		if r == '|' {
			if first < 0 {
				first = col
			}
			last = col
		}
	}
	chords, remarks := 0, 0
	for _, t := range tokenize(line) {
		mark := rhythmMark(t.text)
		switch {
		case t.chord, mark == "N.C.", mark != "" && first >= 0 && first <= t.col && last >= t.col+len([]rune(t.text))-1:
			chords++
		case reRemark.MatchString(t.text):
			remarks++
		case !isBar(t.text):
			return false
		}
	}
	return chords > 0 && remarks < chords
}

func gripOK(name, frets string) bool {
	if !isChord(name) {
		return false
	}
	var parts []string
	if strings.ContainsAny(strings.TrimSpace(frets), " -") {
		parts = strings.FieldsFunc(frets, func(r rune) bool { return r == '-' || unicode.IsSpace(r) })
	} else {
		parts = strings.Split(strings.TrimSpace(frets), "")
	}
	if len(parts) != 6 {
		return false
	}
	for _, p := range parts {
		if p == "x" || p == "X" {
			continue
		}
		n := 0
		for _, c := range p {
			n = n*10 + int(c-'0')
		}
		if n > 24 {
			return false
		}
	}
	return true
}

// field names (lower case, Dutch and English) -> canonical key, from FIELDS in parse.ts.
var alias = map[string]string{}

func init() {
	for k, names := range map[string][]string{
		"title":    {"title", "titel"},
		"artist":   {"artist", "artiest", "band", "uitvoerder"},
		"key":      {"key", "toonsoort", "toon"},
		"capo":     {"capo"},
		"tuning":   {"tuning", "stemming"},
		"tempo":    {"tempo", "bpm"},
		"time":     {"time", "maat", "maatsoort", "time signature", "meter"},
		"duration": {"duration", "duur", "length", "lengte", "tijd"},
		"order":    {"order", "volgorde"},
		"notes":    {"notes", "note", "notities", "notitie", "opmerking", "opmerkingen", "let op"},
		"credits":  {"credits", "writer", "writers", "composer", "componist", "tekst", "muziek", "auteur", "schrijver"},
		"status":   {"status", "stand"},
		"link":     {"link", "links", "url", "youtube", "spotify", "deezer", "luister", "listen"},
		// The band's sheet layout: known, so it is no free text, but never in scat.
		"layout": {"opmaak", "layout"},
		// Provider ids and the lookup switch: band-only, never in scat.
		"isrc":        {"isrc"},
		"musicbrainz": {"musicbrainz", "mbid"},
		"sources":     {"bronnen", "sources"},
	} {
		for _, n := range names {
			alias[n] = k
		}
	}
}

var (
	reBy   = regexp.MustCompile(`(?i)^(.*?)\s+(?:chords|tab|tabs|akkoorden)?\s*(?:by|door|van)\s+(.+)$`)
	reDash = regexp.MustCompile(`^(.*?)\s+[-–—]\s+(.+)$`)
)

// splitTitle: "Title by Artist" / "Artist - Title" -> title, artist.
func splitTitle(line string) (string, string) {
	t := strings.TrimSpace(line)
	if m := reBy.FindStringSubmatch(t); m != nil {
		return strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
	}
	if m := reDash.FindStringSubmatch(t); m != nil {
		return strings.TrimSpace(m[2]), strings.TrimSpace(m[1])
	}
	return t, ""
}

// dashy: most of a loose staff line's body is dashes.
func dashy(l string) bool {
	b := strings.Join(strings.Fields(reTabName.ReplaceAllString(l, "")), "")
	d, n := 0, 0
	for _, r := range b {
		n++
		if r == '-' || r == '\u2014' || r == '\u2013' || r == '=' {
			d++
		}
	}
	return d >= 3 && float64(d) >= float64(n)*0.4
}

// tabRows says which lines are tablature: 1 a staff line, 2 an annotation
// beside a staff, 0 anything else. Lines are expanded and right-trimmed.
// Mirrors web/src/song/parse.ts tabRows.
func tabRows(lines []string) []int {
	loose := func(l string) bool { return (reTabLoose.MatchString(l) || reTabBare.MatchString(l)) && dashy(l) }
	out := make([]int, len(lines))
	for i, l := range lines {
		if reTab.MatchString(l) || reDrum.MatchString(l) {
			out[i] = 1
		}
	}
	for i := 0; i < len(lines); {
		if !reTab.MatchString(lines[i]) && !loose(lines[i]) {
			i++
			continue
		}
		j := i
		for j < len(lines) && (reTab.MatchString(lines[j]) || loose(lines[j])) {
			j++
		}
		short := false
		if i > 0 && j-i < 4 {
			name, spec, _ := laneLabel(lines[i-1])
			short = name != "" && spec.count == j-i
		}
		if j-i >= 4 || short {
			for k := i; k < j; k++ {
				out[k] = 1
			}
		}
		i = j
	}
	for i, l := range lines {
		if out[i] == 0 && strings.TrimSpace(l) != "" && (reTabAnnot.MatchString(l) || timingLine(l)) && ((i > 0 && out[i-1] == 1) || (i+1 < len(lines) && out[i+1] == 1)) {
			out[i] = 2
		}
	}
	return out
}
