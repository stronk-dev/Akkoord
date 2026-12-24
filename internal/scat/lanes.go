package scat

import (
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

var (
	numberedVoice = regexp.MustCompile(`^zang [0-9]+$`)
	reLaneSpec    = regexp.MustCompile(`^(.+?)\s*\(([^()]+)\)\s*$`)
	reCount       = regexp.MustCompile(`^([1-8])(?:\s+|$)`)
	reDrop        = regexp.MustCompile(`(?i)^drop\s+([A-G][#b]?)$`)
	reTuning      = regexp.MustCompile(`^([A-Ga-g][#b]?\s*){1,8}$`)
	rePitch       = regexp.MustCompile(`[A-Ga-g][#b]?`)
	reRiff        = regexp.MustCompile(`(?i)^(riff\s+.+?)(?:\s+x([1-9]\d*))?$`)
)

type laneSpec struct {
	text  string
	count int
	notes []string
	drop  string
}

func partSpec(raw string) (string, laneSpec) {
	m := reLaneSpec.FindStringSubmatch(raw)
	if m == nil {
		return raw, laneSpec{}
	}
	spec := laneSpec{text: strings.TrimSpace(m[2])}
	rest := spec.text
	if n := reCount.FindStringSubmatch(rest); n != nil {
		spec.count = int(n[1][0] - '0')
		rest = strings.TrimSpace(rest[len(n[0]):])
	}
	if d := reDrop.FindStringSubmatch(rest); d != nil {
		spec.drop = d[1]
	} else if reTuning.MatchString(rest) {
		spec.notes = rePitch.FindAllString(rest, -1)
		if spec.count == 0 {
			spec.count = len(spec.notes)
		}
	} else if rest != "" || spec.count == 0 {
		return "", laneSpec{}
	}
	return strings.TrimSpace(m[1]), spec
}

// Never copy an arbitrary label, spelling or suffix from a lyric line.
// Only vocabulary words can pass, and only before actual notation.
func laneName(line string) string {
	name, _, _ := laneLabel(line)
	return name
}

func laneLabel(line string) (string, laneSpec, string) {
	if isCueLine(line) { // "> Toetsen: orgel" above a grid is the band's cue, not a keys part
		return "", laneSpec{}, ""
	}
	raw, remark, ok := strings.Cut(line, ":")
	if !ok || utf8.RuneCountInString(strings.TrimSpace(raw)) > 60 {
		return "", laneSpec{}, ""
	}
	part, spec := partSpec(strings.TrimSpace(raw))
	word := instruments.Norm(part)
	switch word {
	case "bass riff", "bas riff":
		word = "bas"
	case "horns":
		word = "blazers"
	}
	if !instruments.Known(word) && !numberedVoice.MatchString(word) {
		return "", laneSpec{}, ""
	}
	runes := []rune(instruments.PartWord(word))
	runes[0] = unicode.ToUpper(runes[0])
	return string(runes), spec, strings.TrimSpace(remark)
}

var (
	reTimingTok = regexp.MustCompile(`^([WHQEST][.+3]*|[.+3]+)$`)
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
	if tabs[i] != 0 || reDrum.MatchString(l) {
		return true
	}
	// A rhythm annotation can also sit just above the staff's chord names.
	if i+2 < len(lines) && tabs[i+2] == 1 && timingLine(l) && isChordLine(lines[i+1]) {
		return true
	}
	if !isChordLine(l) || hasRhythm(l) {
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
	spec     laneSpec
	n        int
	anchor   int // -1 when standalone
	ref      string
	times    int
	strings  []string
}

// laneRanges finds each part after the metadata block. A single blank
// between systems belongs to the same part. Riff names cross sections,
// whereas part indices and anchors start over at every section.
func laneRanges(lines []string, tabs []int, header func(string) (string, bool)) []laneRange {
	lanes, _ := scanLanes(lines, tabs, header)
	return lanes
}

func scanLanes(lines []string, tabs []int, header func(string) (string, bool)) ([]laneRange, []int) {
	var out []laneRange
	var warnings []int
	definitions := map[string]bool{}
	counts := map[string]int{}
	system := func(i int) bool { return laneLine(lines, tabs, header, i) }
	for i := 0; i < len(lines); i++ {
		if _, ok := header(lines[i]); ok {
			clear(counts)
			continue
		}
		name, spec, remark := laneLabel(lines[i])
		if name == "" {
			continue
		}
		r := laneRange{row: i, end: i + 1, name: name, spec: spec, n: counts[name], anchor: -1}
		riff := reRiff.FindStringSubmatch(remark)
		id := ""
		if riff != nil {
			id = name + "\n" + instruments.Norm(riff[1])
		}
		j := i + 1
		for j < len(lines) && strings.TrimSpace(lines[j]) == "" {
			j++
		}
		if !system(j) {
			if riff == nil {
				continue
			}
			if !definitions[id] {
				warnings = append(warnings, i)
				continue
			}
			r.ref = riff[1]
			r.times = 1
			if riff[2] != "" {
				r.times, _ = strconv.Atoi(riff[2])
			}
		} else {
			if id != "" {
				definitions[id] = true
			}
			for {
				for system(j) {
					j++
				}
				if j >= len(lines) || strings.TrimSpace(lines[j]) != "" || !system(j+1) {
					break
				}
				j++
			}
			r.end = j
			if r.readSystems(lines, tabs) {
				warnings = append(warnings, i)
			}
		}
		switch {
		case len(out) > 0 && out[len(out)-1].end == i:
			r.anchor = out[len(out)-1].anchor
		case i > 0 && tabs[i-1] == 0 && isChordLine(lines[i-1]):
			r.anchor = i - 1
		case i > 1 && kind(lines, tabs, i-1, header) == "paired":
			r.anchor = i - 2
		}
		counts[name]++
		out = append(out, r)
		i = r.end - 1
	}
	return out, warnings
}

// readSystems records the first system's strings, high to low. The staff
// names win over a conflicting count. A warning never changes source text.
func (r *laneRange) readSystems(lines []string, tabs []int) (warn bool) {
	for i := r.row + 1; i < r.end; {
		if tabs[i] != 1 {
			i++
			continue
		}
		drum := reDrum.MatchString(lines[i])
		start := i
		var names []string
		named := true
		for ; i < r.end && tabs[i] == 1 && reDrum.MatchString(lines[i]) == drum; i++ {
			if drum {
				names = append(names, reDrum.FindStringSubmatch(lines[i])[1])
				continue
			}
			name := strings.TrimSpace(reTabName.FindString(lines[i]))
			named = named && name != ""
			names = append(names, name)
		}
		if drum {
			if r.strings == nil {
				r.strings = names
			}
			continue
		}
		// Repeated sets of string names without an intervening blank line.
		n := len(names)
		for size := 3; size <= 8 && size < n; size++ {
			if n%size != 0 {
				continue
			}
			if named && slices.Equal(names[size:], names[:n-size]) {
				n = size
				break
			}
		}
		if !named && n > 8 {
			if n%6 == 0 {
				n = 6
			} else if n%4 == 0 {
				n = 4
			}
		}
		if n > 8 || (r.spec.count > 0 && n != r.spec.count) {
			warn = true
		}
		for j := start; j < i; j++ {
			if (j-start)%n != 0 && lastBar(lines[j]) != lastBar(lines[j-1]) {
				warn = true
			}
		}
		if r.strings == nil {
			r.strings = r.resolveStrings(names[:n])
		}
	}
	return warn
}

func lastBar(line string) int {
	if j := strings.LastIndexByte(line, '|'); j >= 0 {
		return utf8.RuneCountInString(line[:j])
	}
	return -1
}

func (r laneRange) resolveStrings(names []string) []string {
	n := len(names)
	defaults := []string{"e", "B", "G", "D", "A", "E", "B", "F#"}
	if n == 4 || n == 5 {
		defaults = []string{"G", "D", "A", "E", "B"}
	}
	inst, _ := instruments.Exact(r.name)
	pitch := [...]string{"C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"}
	for i, name := range names {
		if name != "" {
			continue
		}
		switch {
		case len(r.spec.notes) == n:
			names[i] = r.spec.notes[n-i-1]
		case r.spec.drop != "" && i == n-1:
			names[i] = r.spec.drop
		case len(inst.Strings) == n:
			names[i] = pitch[inst.Strings[n-i-1]%12]
		default:
			names[i] = defaults[i%len(defaults)]
		}
	}
	return names
}

// A lane label or a grid is non-sung notation. Mark it like tablature
// before pairing chords or guessing the language. Drop the label's remark.
func cleanLanes(lines []string, tabs []int, header func(string) (string, bool)) {
	for _, r := range laneRanges(lines, tabs, header) {
		if r.ref != "" {
			// A reference carries a free-text name and no notation.
			lines[r.row] = ">"
			continue
		}
		label := r.name
		if r.spec.text != "" {
			label += " (" + r.spec.text + ")"
		}
		lines[r.row] = label + ":"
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

// Lane is one part's lane in a sheet (Sheet's or Chart's output): its label
// row and the row after its last line.
type Lane struct {
	Name     string // the part word as the label shows it ("Bas", "Blazers")
	Row, End int
}

// SheetLanes finds the lanes of a rendered sheet, by the one end rule above,
// so a page can show a reader's own part apart from the others (W81).
func SheetLanes(sheet string) []Lane {
	lines := strings.Split(sheet, "\n")
	header := func(l string) (string, bool) {
		if m := reHeader.FindStringSubmatch(l); m != nil {
			return strings.TrimSpace(m[1]), true
		}
		return "", false
	}
	var out []Lane
	for _, r := range laneRanges(lines, tabRows(lines), header) {
		if r.end > r.row+1 {
			out = append(out, Lane{Name: r.name, Row: r.row, End: r.end})
		}
	}
	return out
}
