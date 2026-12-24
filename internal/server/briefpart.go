package server

import (
	"html"
	"slices"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/instruments"
	"github.com/stronk-dev/akkoord/internal/scat"
)

// The personal brief follows the person's own part (W81; PERSONAS R4, R5):
// the written key of a transposing instrument, as Blad lezen Automatisch
// reads it signed in (web/src/song/reading.ts sheetReading), their own lane
// open and the other parts folded (as the app folds them, lanefold.ts), and
// the song's form before its sheet. The sheet stays scat (rule 1): this only
// moves chord and note names and groups the scat sheet's own lines.

// briefReading: how a person's part reads the band's concert-pitch sheet.
type briefReading struct {
	Semis int    // written above sounding, in semitones (instruments.ts writtenSemis)
	Label string // "B♭", "E♭", "F"
	Ask   bool   // a saxophone of no stated type: the sheet stays in concert
}

// writtenSemis is web/src/music/instruments.ts writtenSemis: pitch classes,
// never octaves (a tenor sax reads like a trumpet).
var writtenSemis = map[string]int{"Bb": 2, "Eb": 9, "F": 7}

// readingFor: the first of the person's parts with a written key decides;
// a part that depends on the type ("saxofoon") only when none does.
func readingFor(roles []string) briefReading {
	var r briefReading
	for _, role := range roles {
		in, ok := instruments.Of(role)
		if !ok {
			continue
		}
		if n, ok := writtenSemis[in.Written]; ok {
			return briefReading{Semis: n, Label: strings.ReplaceAll(in.Written, "b", "♭")}
		}
		if in.Written == "ask" {
			r.Ask = true
		}
	}
	return r
}

// briefPart: whose lanes a sheet opens. With no roles every lane is open;
// Out (they sit this song out, W86) folds every lane.
type briefPart struct {
	Roles  []string
	Out    bool
	Lyrics bool // the band's own sheet (W85): sung lines read as text, not monospace
}

func (p briefPart) own(lane string) bool {
	if p.Out {
		return false
	}
	if len(p.Roles) == 0 || lane == "Iedereen" { // web/src/song/lanes.ts LEGACY_SHARED_PART
		return true
	}
	return slices.ContainsFunc(p.Roles, func(r string) bool {
		return strings.EqualFold(r, lane) || instruments.Meets(r, lane)
	})
}

// formStep: one stop on a song's road map.
type formStep struct {
	Name  string
	Bars  int  // bars on its barred chord lines, 0 when it has none
	Times int  // the same section played again straight after: ×Times
	Mine  bool // the reader's own lane plays in it
}

// briefForm is the brief's road map of a song: its sections in order, with
// their bars and straight repeats, from the scat sheet's own structure.
// Hook for W78: once the Vorm reading lands (the drummer's "same sheet, less
// text"), build these steps from that reading's model so the brief and the
// app show the same map; the page below only needs []formStep.
func briefForm(sheet string, p briefPart) []formStep {
	lines := strings.Split(sheet, "\n")
	inLane := make([]bool, len(lines))
	var mineAt []int
	for _, l := range scat.SheetLanes(sheet) {
		for i := l.Row; i < l.End && i < len(lines); i++ {
			inLane[i] = true
		}
		if len(p.Roles) > 0 && p.own(l.Name) {
			mineAt = append(mineAt, l.Row)
		}
	}
	var out []formStep
	var cur *formStep
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if strings.HasPrefix(t, "[") && strings.HasSuffix(t, "]") {
			out = append(out, formStep{Name: strings.Trim(t, "[]"), Times: 1})
			cur = &out[len(out)-1]
			continue
		}
		if cur == nil {
			continue
		}
		if slices.Contains(mineAt, i) {
			cur.Mine = true
		}
		if !inLane[i] {
			cur.Bars += barCount(t)
		}
	}
	// A section played again straight after is one stop, ×2.
	var merged []formStep
	for _, s := range out {
		if n := len(merged); n > 0 && merged[n-1].Name == s.Name && merged[n-1].Bars == s.Bars {
			merged[n-1].Times++
			merged[n-1].Mine = merged[n-1].Mine || s.Mine
			continue
		}
		merged = append(merged, s)
	}
	return merged
}

// barCount: the bars of a barred chord line ("| C . . . | G . . . |"), 0 for
// any other line.
func barCount(line string) int {
	if !strings.Contains(line, "|") {
		return 0
	}
	n := 0
	for _, seg := range strings.Split(line, "|") {
		seg = strings.Trim(seg, ": ")
		if seg == "" {
			continue
		}
		for _, tok := range strings.Fields(seg) {
			if isRepeat(tok) {
				continue
			}
			c := strings.TrimRight(strings.Trim(tok, "()"), "*")
			if !scat.IsChord(c) && strings.Trim(c, "./%-") != "" && !strings.EqualFold(c, "N.C.") {
				return 0
			}
		}
		n++
	}
	return n
}

// formHTML draws the road map as one line of stops.
func formHTML(t pubText, steps []formStep) string {
	if len(steps) == 0 {
		return ""
	}
	e := html.EscapeString
	var sb strings.Builder
	sb.WriteString(`<ol class="form" aria-label="` + e(t.T("pub.g.form")) + `">`)
	for _, s := range steps {
		if s.Mine {
			sb.WriteString(`<li class="mine">`)
		} else {
			sb.WriteString(`<li>`)
		}
		sb.WriteString(e(s.Name))
		if s.Bars > 0 {
			sb.WriteString(` <span class="n">` + e(t.T("pub.g.bars", "n", s.Bars)) + `</span>`)
		}
		if s.Times > 1 {
			sb.WriteString(` <span class="x">×` + strconv.Itoa(s.Times) + `</span>`)
		}
		sb.WriteString(`</li>`)
	}
	sb.WriteString(`</ol>`)
	return sb.String()
}
