package scat

import (
	"regexp"
	"strconv"
	"strings"
)

// The road map of a song (W78 Vorm, W99): its sections in play order, each
// with the bars of one pass as written, the head's ×N and the rhythm
// directions on its shared chord lines. It mirrors the Vorm reading
// (web/src/song/vorm.ts writtenBars, autoscroll.ts timesOf, parse.ts arranged),
// pinned by testdata/vorm/roadmap.json on both sides, so a brief without login
// and the app's Vorm show the same map.
//
// It reads only structure (rule 2): section heads (Name through the same
// public names as Sheet), Order:, repeat counts, bar marks and the reserved
// rhythm words. Raw is the band's own head and goes only to a reader who may
// see the band's text.

// FormStep is one stop on the road map.
type FormStep struct {
	Name  string   // the public section name, as Sheet writes its head
	Raw   string   // the band's own head name (times and remark left off)
	Bars  int      // bars of one pass as written, 0 when not every line is in bars
	Times int      // the head's ×N, at least 1
	Hits  []string // rhythm directions (HIT, STOP, …) on its shared chord lines, in order
	Lanes []string // the part lanes in it, by their label word
}

// reHeadTimes is autoscroll.ts timesOf: "x2", "2x" or "×3" in a head's remark.
var reHeadTimes = regexp.MustCompile(`(?i)(?:^|\s)(?:[x×]\s*(\d)|(\d)\s*[x×])(?:\s|$)`)

func headTimes(remark string) int {
	m := reHeadTimes.FindStringSubmatch(remark)
	if m == nil {
		return 1
	}
	d := m[1]
	if d == "" {
		d = m[2]
	}
	n, _ := strconv.Atoi(d)
	if n < 1 || n > 8 {
		return 1
	}
	return n
}

// gridMeasures is gridline.ts gridLine: the measures of a chord line with bar
// marks and its "x2" after the last mark; ok is false without bar marks.
func gridMeasures(line string) (measures, times int, ok bool) {
	var toks []string
	for _, t := range tokenize(line) {
		for _, part := range splitBars(t.text) {
			if part == "" {
				continue
			}
			if reBarRun.MatchString(part) {
				part = "|"
			}
			toks = append(toks, part)
		}
	}
	has := false
	for _, t := range toks {
		if t == "|" {
			has = true
		}
	}
	if !has {
		return 0, 1, false
	}
	times, end := 1, len(toks)
	if end >= 2 && toks[end-2] == "|" {
		if m := reLineRepeat.FindStringSubmatch(toks[end-1]); m != nil {
			for _, d := range m[1:] {
				if d != "" {
					times, _ = strconv.Atoi(d)
				}
			}
			end--
		}
	}
	segs := [][]string{{}}
	for _, t := range toks[:end] {
		if t == "|" {
			segs = append(segs, []string{})
		} else {
			segs[len(segs)-1] = append(segs[len(segs)-1], t)
		}
	}
	opens, closes := toks[0] == "|", toks[end-1] == "|"
	lead := segs[0]
	body := 0
	for _, s := range segs[1:] {
		if len(s) > 0 {
			body++
		}
	}
	pickup := !opens && closes && len(lead) > 0 && body > 0
	measures = body
	if !pickup && !opens && len(lead) > 0 {
		measures++
	}
	return measures, max(1, min(16, times)), true
}

var (
	reGlued      = regexp.MustCompile(`(:?\|+:?)`)
	reBarRun     = regexp.MustCompile(`^:?\|+:?$`)
	reLineRepeat = regexp.MustCompile(`(?i)^(?:[x×](\d{1,2})|(\d{1,2})[x×]|\([x×]?(\d{1,2})[x×]?\))$`)
)

// splitBars splits glued bar marks off a token ("|Am|" → "|", "Am", "|"),
// keeping the marks as their own parts (JS split with a capture group).
func splitBars(tok string) []string {
	var out []string
	last := 0
	for _, loc := range reGlued.FindAllStringIndex(tok, -1) {
		out = append(out, tok[last:loc[0]], tok[loc[0]:loc[1]])
		last = loc[1]
	}
	return append(out, tok[last:])
}

// RhythmMark is the reserved rhythm direction a token names (HIT, STOP, PUSH,
// N.C., TACET, FERMATE, VAMP), or "" (chord.ts rhythmMark).
func RhythmMark(tok string) string { return rhythmMark(tok) }

// Form is the road map of song source src.
func Form(src string) []FormStep {
	lines, first, header := split(src)
	names := newSectionNames()
	for _, l := range lines[first:] {
		if name, ok := header(l); ok {
			names.name(name)
		}
	}
	order := ""
	for _, l := range lines[:first] {
		if kv := reKV.FindStringSubmatch(l); kv != nil && alias[strings.Join(strings.Fields(strings.ToLower(kv[1])), " ")] == "order" {
			order = kv[2]
		}
	}
	body := lines[first:]
	tabs := tabRows(body)
	inLane := make([]bool, len(body))
	laneAt := map[int]string{}
	for _, r := range laneRanges(body, tabs, header) {
		for i := r.row; i < r.end && i < len(body); i++ {
			inLane[i] = true
		}
		laneAt[r.row] = r.name
	}

	type section struct {
		key     string
		step    FormStep
		unknown bool // a line not in bars
		any     bool // a chord line in bars
		content bool // any line at all
	}
	var secs []*section
	var cur *section
	for i, l := range body {
		if name, ok := header(l); ok {
			raw, _, _ := HeaderName(l)
			if raw == "" {
				raw = strings.TrimSpace(name)
			}
			remark := ""
			if m := reHeaderLine.FindStringSubmatch(l); m != nil {
				remark = m[2]
			}
			cur = &section{key: sectionKey(name), step: FormStep{Name: names.name(name), Raw: raw, Times: headTimes(remark)}}
			secs = append(secs, cur)
			continue
		}
		if cur == nil {
			continue
		}
		if n, ok := laneAt[i]; ok {
			cur.step.Lanes = append(cur.step.Lanes, n)
			cur.content = true
		}
		if inLane[i] {
			continue
		}
		switch kind(body, tabs, i, header) {
		case "chords", "pair":
			cur.content = true
			m, times, ok := gridMeasures(l)
			if !ok {
				cur.unknown = true
			} else {
				cur.step.Bars += m * times
				cur.any = true
			}
			for _, t := range tokenize(l) {
				if r := rhythmMark(t.text); r != "" {
					cur.step.Hits = append(cur.step.Hits, r)
				}
			}
		case "lyric":
			cur.content = true
			cur.unknown = true
		case "paired", "tab", "label", "note":
			cur.content = true
		}
	}
	// A head written again without lines plays the section it names again.
	model := map[string]*section{}
	for _, s := range secs {
		if !s.any || s.unknown {
			s.step.Bars = 0
		}
		if _, ok := model[s.key]; !ok && s.content {
			model[s.key] = s
		}
	}
	for _, s := range secs {
		if m, ok := model[s.key]; ok && !s.content && m != s {
			s.step.Bars, s.step.Hits, s.step.Lanes = m.step.Bars, m.step.Hits, m.step.Lanes
		}
	}
	var out []FormStep
	if strings.TrimSpace(order) != "" {
		// Order: names sections in play order; a name it does not know is left out (parse.ts arranged).
		for _, n := range strings.Split(order, ",") {
			key := sectionKey(n)
			if key == "" {
				continue
			}
			for _, s := range secs {
				if s.key == key {
					out = append(out, s.step)
					break
				}
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	for _, s := range secs {
		out = append(out, s.step)
	}
	return out
}
