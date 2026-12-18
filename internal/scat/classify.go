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

var (
	reRoot = regexp.MustCompile(`^([A-G][#b♯♭]?)(.*?)(?:/([A-G][#b♯♭]?))?$`)
	// JS has o(?=\d) for "o7" (dim); RE2 has no lookahead, o\d{1,2} accepts the same strings.
	reQuality = regexp.MustCompile(`^(?:maj|min|mi|ma|m|M|dim|aug|sus|add|alt|no|omit|°|o\d{1,2}|ø|Δ|\+|-|\d{1,2}|/\d{1,2}|[#b♯♭]|\(|\)|,)*$`)
	reBar     = regexp.MustCompile(`(?i)^(?:\|+:?|:?\|+|/+|-+|%|\.{1,3}|\*+|N\.?C\.?|[x×]|\d{1,2}|[x×]\d+\.?|\d+[x×]\.?|\([x×]?\d+[x×]?\)|\(|\)|=|,)$`)
	reRemark  = regexp.MustCompile(`^\([^()]{1,16}\)$`)
	reParen   = regexp.MustCompile(`^\((.*)\)$`)

	reHeader     = regexp.MustCompile(`^\s*\[([^\]]{1,60})\]\s*$`)
	reKV         = regexp.MustCompile(`^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$`)
	reGrip       = regexp.MustCompile(`^\s*(\S+)\s*[=:]?\s+([x\dX]{6}|(?:(?:x|X|\d{1,2})[\s-]){5}(?:x|X|\d{1,2}))\s*$`)
	reBareHeader = regexp.MustCompile(`(?i)^\s*((?:intro|verse|couplet|pre-?chorus|chorus|refrein|bridge|brug|outro|solo|instrumental|interlude|break|coda|end(?:ing)?)(?:\s+\d+)?)\s*:?\s*$`)
	reTab        = regexp.MustCompile(`^\s*[a-gA-G][#b]?\s*\|[-\dhpbrsx/\\~|().=*^ ]{3,}$`)
	reNote       = regexp.MustCompile(`(?i)^\s*(?:>\s?(.*)|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:\s*(.*?)\s*\})\s*$`)
	reRule       = regexp.MustCompile(`^[\s\-=_*~#.]+$`)
	reLabel      = regexp.MustCompile(`(?i)^\s*(?:solo|intro|outro|riff|bridge|instrumental|interlude|break|coda|fill|tag|ending|refrein|couplet|tussenspel|herhaal|repeat)\b[^a-z]*$`)
	reURL        = regexp.MustCompile(`^\s*https?://\S+(?:\s+·\s+\S.*)?\s*$`)
	// reLinkLabel splits "https://… · live" into the link and its label.
	reLinkLabel = regexp.MustCompile(`^(https?://\S+)\s+·\s+\S.*$`)
)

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

// isChordLine: at least one chord and nothing but chords, bar/repeat marks and
// fewer parenthesised remarks than chords.
func isChordLine(line string) bool {
	chords, remarks := 0, 0
	for _, t := range tokenize(line) {
		switch {
		case t.chord:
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
