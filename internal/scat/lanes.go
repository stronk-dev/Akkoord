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

var (
	reTimingTok = regexp.MustCompile(`^[WHQEST.+3]+$`)
	reTimingLet = regexp.MustCompile(`[WHQEST]`)
	reNoteStart = regexp.MustCompile(`(?i)^\s*(?:>|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:)`)
)

// timingLine is a rhythm line above or below a staff: two or more tokens
// of W H Q E S T, "." "+" "3".
func timingLine(l string) bool {
	toks := strings.Fields(l)
	if len(toks) < 2 || !reTimingLet.MatchString(l) {
		return false
	}
	for _, t := range toks {
		if !reTimingTok.MatchString(t) {
			return false
		}
	}
	return true
}

// laneLine is the one end rule, shared with web/src/song/lanes.ts
// (testdata/lanes): a lane holds only staff, drum, timing and grid lines,
// plus chord names right above a staff. A chord line over a lyric, a lyric,
// a note, a blank, a header or another label ends it.
func laneLine(lines []string, tabs []int, header func(string) (string, bool), i int) bool {
	if i >= len(lines) || strings.TrimSpace(lines[i]) == "" {
		return false
	}
	l := lines[i]
	if _, ok := header(l); ok {
		return false
	}
	if tabs[i] != 0 || reDrum.MatchString(l) || timingLine(l) {
		return true
	}
	if !isChordLine(l) {
		return false
	}
	if i+1 < len(lines) && tabs[i+1] != 0 {
		return true
	}
	if !strings.Contains(l, "|") {
		return false
	}
	// A bar-marked chord line over a sung line is that line's chords, not a grid.
	if i+1 == len(lines) {
		return true
	}
	n := lines[i+1]
	_, head := header(n)
	return strings.TrimSpace(n) == "" || head || isChordLine(n) || reNoteStart.MatchString(n) || laneName(n) != ""
}

type laneRange struct {
	row, end int
	name     string
}

// laneRanges finds each lane: a known part label whose next non-blank line
// is lane notation, up to the first line that is not.
func laneRanges(lines []string, tabs []int, header func(string) (string, bool)) []laneRange {
	var out []laneRange
	for i := 0; i < len(lines); i++ {
		if _, ok := header(lines[i]); ok {
			continue
		}
		name := laneName(lines[i])
		if name == "" {
			continue
		}
		j := i + 1
		for j < len(lines) && strings.TrimSpace(lines[j]) == "" {
			j++
		}
		if !laneLine(lines, tabs, header, j) {
			continue
		}
		end := j + 1
		for laneLine(lines, tabs, header, end) {
			end++
		}
		out = append(out, laneRange{i, end, name})
		i = end - 1
	}
	return out
}

// A lane label or a grid is non-sung notation. Mark it like tablature
// before pairing chords or guessing the language. Drop the label's remark.
func cleanLanes(lines []string, tabs []int, header func(string) (string, bool)) {
	for _, r := range laneRanges(lines, tabs, header) {
		lines[r.row] = r.name + ":"
		tabs[r.row] = 3
		for j := r.row + 1; j < r.end; j++ {
			if tabs[j] != 0 || strings.TrimSpace(lines[j]) == "" {
				continue
			}
			tabs[j] = 3
			if isChordLine(lines[j]) {
				lines[j] = chordsOnly(lines[j])
			} else if !timingLine(lines[j]) {
				lines[j] = ">" // guard: nothing else can reach a lane
			}
		}
	}
}
