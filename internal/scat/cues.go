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
// The scat sheet keeps who sings which line as structure only (hard rule 2):
// the roles in fixed words, and a singer's name as "zanger N", numbered by
// first appearance in the song. A keys sound is free band text, a
// performance note like any other, and is dropped.

type cue struct {
	part   string   // "vocals" or "keys"
	voices []string // "lead", "2".."9", "all", "name:<lower-case name>"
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
		return cue{part: "vocals", voices: []string{cueLabelVoice(word)}}, true
	}
	var voices []string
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
		}
	}
	if len(voices) == 0 {
		return cue{}, false
	}
	return cue{part: "vocals", voices: voices}, true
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

// singers numbers singer names by first appearance in one song.
type singers map[string]int

// scatCue is the line the scat sheet keeps for a note, or "" to drop it.
func (s singers) scatCue(note string) string {
	c, ok := partCue(note)
	if !ok || c.part != "vocals" {
		return ""
	}
	words := make([]string, 0, len(c.voices))
	for _, v := range c.voices {
		switch {
		case v == "lead":
			words = append(words, "lead")
		case v == "all":
			words = append(words, "samen")
		case strings.HasPrefix(v, "name:"):
			n, ok := s[v]
			if !ok {
				n = len(s) + 1
				s[v] = n
			}
			words = append(words, "zanger "+strconv.Itoa(n))
		default:
			words = append(words, v+"e stem")
		}
	}
	return "> Zang: " + strings.Join(words, " + ")
}
