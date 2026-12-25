package scat

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

// Part cues (W79, W80; DESIGN §4 "Part cues"): a performance note addressed
// to a part, "> Zang: 2e stem" or "> Toetsen: orgel". Shared with
// web/src/song/cues.ts through testdata/cues/cases.json.
//
// A part cue is band text, not lyrics, and the scat sheet keeps it as
// written (W85, leader 24 Dec 2026: "gewoon niet zo moeilijk doen"): who
// sings which line in fixed role words with a singer's name as typed, and the
// keys sound. It never depends on the sung lines (hard rule 2). Any other
// performance note stays band-only.

type cue struct {
	part   string   // "vocals" or "keys"
	voices []string // "lead", "2".."9", "all", "name:<lower-case name>"
	names  []string // per voice, a singer's name as typed ("" for a role)
	sound  string
}

var (
	cueLead   = regexp.MustCompile(`^(?:lead|leadzang|lead ?zang|lead ?vocals?|hoofdstem|1e(?: stem)?|1ste stem|eerste stem|stem 1|zang 1)$`)
	cueTwo    = regexp.MustCompile(`^(?:2(?:e|de|nd)?(?: stem)?|stem 2|zang 2|tweede(?: stem)?|second(?: voice)?|harmonie|harmony)$`)
	cueThree  = regexp.MustCompile(`^(?:3(?:e|de|rd)?(?: stem)?|stem 3|zang 3|derde(?: stem)?|third(?: voice)?)$`)
	cueNth    = regexp.MustCompile(`^([4-9])(?:e|de|th)?(?: stem)?$`)
	cueAll    = regexp.MustCompile(`^(?:samen|allen|allemaal|iedereen|tutti|unisono|all|together|everyone)$`)
	cueName   = regexp.MustCompile(`^\p{Lu}[\p{L}'’-]{0,23}(?: \p{Lu}[\p{L}'’-]{0,23})?$`)
	cueSinger = regexp.MustCompile(`(?i)^zanger\s+\d{1,2}$`)
	cueSplit  = regexp.MustCompile(`(?i)\s*(?:\+|,|&|/|\s(?:en|and)\s)\s*`)
	cueSpace  = regexp.MustCompile(`\s+`)
)

func cueRole(word string) string {
	w := cueSpace.ReplaceAllString(strings.ToLower(strings.TrimSpace(word)), " ")
	switch {
	case cueLead.MatchString(w):
		return "lead"
	case cueTwo.MatchString(w):
		return "2"
	case cueThree.MatchString(w):
		return "3"
	case cueNth.MatchString(w):
		return w[:1]
	case cueAll.MatchString(w):
		return "all"
	}
	return ""
}

func cueLabelVoice(part string) string {
	if r := cueRole(part); r != "" {
		return r
	}
	if in, ok := instruments.Of(part); ok && in.ID == "backing" {
		return "2"
	}
	if d := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, part); d != "" {
		return d
	}
	return "lead"
}

// partCue reads a note's text as a part cue; ok is false for a plain pencil note.
func partCue(note string) (cue, bool) {
	raw, text, found := strings.Cut(note, ":")
	label := strings.TrimSpace(raw)
	text = strings.TrimSpace(text)
	if !found || label == "" || utf8.RuneCountInString(label) > 30 {
		return cue{}, false
	}
	word := instruments.Norm(label)
	family := ""
	switch {
	case numberedVoice.MatchString(word):
		family = "vocals"
	case instruments.Known(word):
		family = instruments.FamilyOf(word)
	}
	switch family {
	case "keys":
		if text == "" || utf8.RuneCountInString(text) > 40 {
			return cue{}, false
		}
		return cue{part: "keys", sound: text}, true
	case "vocals":
	default:
		return cue{}, false
	}
	if text == "" {
		return cue{part: "vocals", voices: []string{cueLabelVoice(word)}, names: []string{""}}, true
	}
	var voices, names []string
	for _, w := range cueSplit.Split(text, -1) {
		if w == "" {
			continue
		}
		r := cueRole(w)
		// A numbered singer ("zanger 1") is how the scat sheet writes a name back.
		if w := strings.TrimSpace(w); r == "" && (cueName.MatchString(w) || cueSinger.MatchString(w)) {
			r = "name:" + cueSpace.ReplaceAllString(strings.ToLower(w), " ")
		}
		if r == "" {
			return cue{}, false
		}
		if !slices.Contains(voices, r) {
			voices = append(voices, r)
			name := ""
			if strings.HasPrefix(r, "name:") {
				name = cueSpace.ReplaceAllString(strings.TrimSpace(w), " ")
			}
			names = append(names, name)
		}
	}
	if len(voices) == 0 {
		return cue{}, false
	}
	return cue{part: "vocals", voices: voices, names: names}, true
}

// noteText is the text of a performance note line, ok false for any other line.
func noteText(l string) (string, bool) {
	m := reNote.FindStringSubmatch(l)
	if m == nil {
		return "", false
	}
	if m[1] != "" {
		return strings.TrimSpace(m[1]), true
	}
	return strings.TrimSpace(m[2]), true
}

// isCueLine: a note line that is a part cue (never a lane label).
func isCueLine(l string) bool {
	t, ok := noteText(l)
	if !ok {
		return false
	}
	_, ok = partCue(t)
	return ok
}

// singers numbers singer names by first appearance in one song. named keeps
// them as typed instead: only for the band itself and a personal link (M31).
type singers struct {
	named bool
	n     map[string]int
}

// vocal reads a note as a vocal part cue.
func (s *singers) vocal(note string) (cue, bool) {
	c, ok := partCue(note)
	return c, ok && c.part == "vocals"
}

// scatCue is the line the scat sheet keeps for a note, or "" to drop it. A
// part cue is band text (W85): a vocal cue in its fixed role words, a keys
// cue with its sound. A singer's name becomes "zanger N", the same name the
// same number in one song, on every open view (M31, leader 25 Dec 2026:
// "Nummeren op open links"); a personal link keeps it as typed. Any other
// note stays band-only.
func (s *singers) scatCue(note string) string {
	c, ok := partCue(note)
	if !ok {
		return ""
	}
	if c.part == "keys" {
		label, _, _ := strings.Cut(note, ":")
		return "> " + strings.TrimSpace(label) + ": " + c.sound
	}
	words := make([]string, 0, len(c.voices))
	for i, v := range c.voices {
		switch {
		case v == "lead":
			words = append(words, "lead")
		case v == "all":
			words = append(words, "samen")
		case strings.HasPrefix(v, "name:") && s.named:
			words = append(words, c.names[i])
		case strings.HasPrefix(v, "name:"):
			if s.n == nil {
				s.n = map[string]int{}
			}
			n, ok := s.n[v]
			if !ok {
				n = len(s.n) + 1
				s.n[v] = n
			}
			words = append(words, "zanger "+strconv.Itoa(n))
		default:
			words = append(words, v+"e stem")
		}
	}
	return "> Zang: " + strings.Join(words, " + ")
}

// quotesSung: does cue hold one of the sung lines (two words or more) as
// written? A part cue is band text that travels into every scat view
// (W85), so it must not carry the lyrics the scat replaces.
func quotesSung(cue string, sung []string) bool {
	hay := " " + FoldWords(cue) + " "
	for _, l := range sung {
		f := FoldWords(l)
		if len(strings.Fields(f)) >= 2 && strings.Contains(hay, " "+f+" ") {
			return true
		}
	}
	return false
}

// CueOf reads a note's text ("Zang: Noor + 2e stem", "Toetsen: orgel") as a
// part cue: its part ("vocals" or "keys") and, for vocals, who sings
// (web/src/song/cues.ts partCue). ok is false for a plain pencil note.
func CueOf(note string) (part string, voices []string, ok bool) {
	c, ok := partCue(note)
	return c.part, c.voices, ok
}

// MyVoices is cues.ts myVoices: the voices a person sings in a song, from
// their parts and their name. Any vocal part sings "samen" and its own voice
// (Zang or Zang 1 the lead, Zang 2 the second); the name matches a cue that
// names them, in full or by first name.
func MyVoices(parts []string, name string) map[string]bool {
	out := map[string]bool{}
	for _, p := range parts {
		w := instruments.Norm(strings.TrimSpace(p))
		if !numberedVoice.MatchString(w) && instruments.FamilyOf(w) != "vocals" {
			continue
		}
		out["all"] = true
		out[cueLabelVoice(w)] = true
	}
	if n := strings.ToLower(strings.TrimSpace(name)); n != "" {
		out["name:"+cueSpace.ReplaceAllString(n, " ")] = true
		out["name:"+strings.Fields(n)[0]] = true
	}
	return out
}

// PlaysKeys is cues.ts playsKeys over a person's parts.
func PlaysKeys(parts []string) bool {
	return slices.ContainsFunc(parts, func(p string) bool { return instruments.FamilyOf(instruments.Norm(p)) == "keys" })
}
