package scat

import (
	"regexp"
	"strings"
	"unicode"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

var numberedVoice = regexp.MustCompile(`^zang [0-9]{1,2}$`)

// Never copy an arbitrary label, spelling or suffix from a lyric line.
// Only vocabulary words can pass, and only before actual notation.
func laneName(line string) string {
	raw, _, ok := strings.Cut(line, ":")
	if !ok || len(raw) > 100 {
		return ""
	}
	word := instruments.Norm(raw)
	switch word {
	case "bass riff", "bas riff":
		word = "bas"
	case "horns":
		word = "blazers"
	}
	if !instruments.Known(word) && !numberedVoice.MatchString(word) {
		return ""
	}
	runes := []rune(instruments.PartWord(word))
	runes[0] = unicode.ToUpper(runes[0])
	return string(runes)
}

// A lane label or a grid is non-sung notation. Mark it like tablature
// before pairing chords or guessing the language. Drop all other words.
func cleanLanes(lines []string, tabs []int, header func(string) (string, bool)) {
	for i := 0; i < len(lines); i++ {
		name := laneName(lines[i])
		if name == "" {
			continue
		}
		j := i + 1
		for j < len(lines) && strings.TrimSpace(lines[j]) == "" {
			j++
		}
		if j == len(lines) || tabs[j] == 0 && !(isChordLine(lines[j]) && (strings.Contains(lines[j], "|") || j+1 < len(lines) && tabs[j+1] != 0)) {
			continue
		}
		lines[i] = name + ":"
		tabs[i] = 3
		for ; j < len(lines); j++ {
			line := lines[j]
			if _, ok := header(line); ok || strings.TrimSpace(line) == "" || laneName(line) != "" {
				break
			}
			if tabs[j] != 0 {
				continue
			}
			if isChordLine(line) {
				lines[j] = chordsOnly(line)
				tabs[j] = 3
			} else {
				lines[j] = ">"
			}
		}
		i = j - 1
	}
}
