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
	Lyrics bool            // the band's own sheet (W85): sung lines read as text, not monospace
	Voices map[string]bool // who they are in a part cue (scat.MyVoices): their own sung lines stand out (W79)
	Keys   bool            // they play keys: the keys cue is theirs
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
	Bars  int      // bars of one pass as written, 0 when not every line is in bars
	Times int      // ×Times: the head's repeat and the same section played again straight after
	Hits  []string // rhythm directions on its shared chord lines (HIT, STOP, …)
	Mine  bool     // the reader's own lane plays in it
}

// briefForm is the brief's road map of a song: the Vorm reading's (W78, W99;
// scat.Form), so the brief and the app's Vorm show the same map: play order
// from Order:, the head's ×N, the bars of one pass and the hits. It reads the
// band's source but keeps only structure (rule 2); the band's own section
// names only on a link ticked for the real text (W85), else the public ones
// the scat sheet's heads use.
func briefForm(src string, p briefPart) []formStep {
	var out []formStep
	for _, s := range scat.Form(src) {
		st := formStep{Name: s.Name, Bars: s.Bars, Times: s.Times, Hits: s.Hits}
		if p.Lyrics {
			st.Name = s.Raw
		}
		if len(p.Roles) > 0 {
			st.Mine = slices.ContainsFunc(s.Lanes, p.own)
		}
		// A section played again straight after is one stop: its times add up.
		if n := len(out); n > 0 && out[n-1].Name == st.Name && out[n-1].Bars == st.Bars && slices.Equal(out[n-1].Hits, st.Hits) {
			out[n-1].Times += st.Times
			out[n-1].Mine = out[n-1].Mine || st.Mine
			continue
		}
		out = append(out, st)
	}
	return out
}

// hitsText: a section's rhythm directions, each once in written order, with
// how often when more than once ("HIT · 2 STOP").
func hitsText(hits []string) string {
	var order []string
	n := map[string]int{}
	for _, h := range hits {
		if n[h] == 0 {
			order = append(order, h)
		}
		n[h]++
	}
	for i, h := range order {
		if n[h] > 1 {
			order[i] = strconv.Itoa(n[h]) + " " + h
		}
	}
	return strings.Join(order, " · ")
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
		if len(s.Hits) > 0 {
			sb.WriteString(` <span class="h">` + e(hitsText(s.Hits)) + `</span>`)
		}
		sb.WriteString(`</li>`)
	}
	sb.WriteString(`</ol>`)
	return sb.String()
}
