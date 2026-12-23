package scat

import (
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// LineKinds classifies every source row as web/src/song/parse.ts lineKinds
// does, folded to what an opmerking's anchor needs (internal/remark):
// blank, meta (before the first section), header, note, tab, chord or text.
func LineKinds(src string) []string {
	lines := strings.Split(normLines(src), "\n")
	bracketed := false
	for _, l := range lines {
		if reHeader.MatchString(l) {
			bracketed = true
			break
		}
	}
	isHeader := func(l string) bool {
		if bracketed {
			return reHeader.MatchString(l)
		}
		return reBareHeader.MatchString(l)
	}
	first := metaEnd(lines, isHeader, bracketed)
	exp := make([]string, len(lines))
	for i, l := range lines {
		exp[i] = strings.TrimRightFunc(strings.ReplaceAll(l, "\t", "    "), unicode.IsSpace)
	}
	tabs := tabRows(exp)
	out := make([]string, len(lines))
	for i, l := range lines {
		switch {
		case strings.TrimSpace(l) == "":
			out[i] = "blank"
		case i < first:
			out[i] = "meta"
		case isHeader(l):
			out[i] = "header"
		case reNote.MatchString(l):
			out[i] = "note"
		case tabs[i] != 0:
			out[i] = "tab"
		case isChordLine(l):
			out[i] = "chord"
		default:
			out[i] = "text"
		}
	}
	return out
}

func normLines(src string) string {
	return strings.ReplaceAll(strings.ReplaceAll(src, "\r\n", "\n"), "\r", "\n")
}

// metaEnd mirrors parse.ts metaEnd: the first body row.
func metaEnd(lines []string, isHeader func(string) bool, bracketed bool) int {
	first := -1
	for i, l := range lines {
		if isHeader(l) {
			first = i
			break
		}
	}
	if first < 0 {
		first = 0
		for first < len(lines) && (strings.TrimSpace(lines[first]) == "" || reKV.MatchString(lines[first]) || reOrn.MatchString(lines[first])) {
			first++
		}
	}
	if first > 0 && !bracketed && first < len(lines) && (reTab.MatchString(lines[first]) || reDrum.MatchString(lines[first]) || (strings.Contains(lines[first], "|") && isChordLine(lines[first]))) {
		i := first - 1
		for i >= 0 && strings.TrimSpace(lines[i]) == "" {
			i--
		}
		if i >= 0 && laneName(lines[i]) != "" {
			return i
		}
	}
	return first
}

// reTimes: start times on a header, "Refrein @1:02", "Intro @0:00.5 @2:10" (parse.ts TIMES).
var (
	reTimes = regexp.MustCompile(`^(.*?)\s*((?:@\s*\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?s?\s*)+)$`)
	reClock = regexp.MustCompile(`^\s*(\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?)s?\s*$`)
)

// HeaderName splits a section header line into its name and start times in
// seconds (parse.ts headerLine + headerName); ok is false for a non-header.
func HeaderName(line string) (name string, times []float64, ok bool) {
	m := reHeader.FindStringSubmatch(line)
	if m == nil {
		return "", nil, false
	}
	raw := m[1]
	t := reTimes.FindStringSubmatch(raw)
	if t == nil || strings.TrimSpace(t[1]) == "" {
		return strings.TrimSpace(raw), nil, true
	}
	for _, x := range strings.Split(t[2], "@")[1:] {
		c, good := parseClock(x)
		if !good {
			return strings.TrimSpace(raw), nil, true
		}
		times = append(times, c)
	}
	return strings.TrimSpace(t[1]), times, true
}

func parseClock(s string) (float64, bool) {
	m := reClock.FindStringSubmatch(s)
	if m == nil {
		return 0, false
	}
	parts := strings.Split(m[1], ":")
	last, err := strconv.ParseFloat(parts[len(parts)-1], 64)
	if err != nil || (len(parts) > 1 && last >= 60) {
		return 0, false
	}
	v := 0.0
	for _, p := range parts[:len(parts)-1] {
		n, _ := strconv.Atoi(p)
		v = (v + float64(n)) * 60
	}
	return v + last, true
}
