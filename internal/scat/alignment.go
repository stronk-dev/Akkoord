package scat

import (
	"regexp"
	"strings"
	"unicode"
)

var stamped = regexp.MustCompile(`^(.*?)\s*((?:@\s*\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?s?\s*)+)$`)

// AlignmentShape mirrors parseSong/arranged and lineTimeline using this
// package's existing private line classifier. Links are only from the
// metadata area. Never include these results in a scat render.
func AlignmentShape(body string) (counts []int, links []string) {
	counts, links, _, _ = alignmentShape(body, false)
	return
}

// AlignmentRows returns, in arranged order, the source rows (0-based, of the
// body as given) of each section's sung lines: the line an alignment's
// Lines[j] of block Seq times is rows[Seq][j]. Rows only, never text.
func AlignmentRows(body string) [][]int {
	_, _, _, rows := alignmentShape(body, false)
	return rows
}

// AlignmentWeights returns only relative sung-line lengths in arranged order.
func AlignmentWeights(body string) [][]int {
	_, _, weights, _ := alignmentShape(body, true)
	return weights
}
func alignmentShape(body string, weighted bool) (counts []int, links []string, weights [][]int, rows [][]int) {
	lines := strings.Split(strings.NewReplacer("\r\n", "\n", "\r", "\n", "\t", "    ").Replace(body), "\n")
	var header lineMatcher = reBareHeader
	for i, l := range lines {
		lines[i] = strings.TrimRightFunc(l, unicode.IsSpace)
		if reHeader.MatchString(lines[i]) {
			header = reHeader
		}
	}
	first := 0
	for first < len(lines) && !header.MatchString(lines[first]) {
		first++
	}
	if first == len(lines) {
		first = 0
		for first < len(lines) && (strings.TrimSpace(lines[first]) == "" || reKV.MatchString(lines[first])) {
			first++
		}
	}
	var order string
	for _, l := range lines[:first] {
		if reURL.MatchString(l) {
			links = append(links, linkURL(l))
			continue
		}
		if kv := reKV.FindStringSubmatch(l); kv != nil {
			switch alias[strings.ToLower(strings.TrimSpace(kv[1]))] {
			case "order":
				order = kv[2]
			case "link":
				links = append(links, linkURL(kv[2]))
			}
		}
	}
	var name string
	byName := map[string]int{}
	tabs := tabRows(lines[first:])
	// Labels and references carry private remarks, not sung syllables.
	cleanLanes(lines[first:], tabs, func(l string) (string, bool) { return "", header.MatchString(l) })
	for i, l := range lines[first:] {
		if h := header.FindStringSubmatch(l); h != nil {
			name = strings.TrimSpace(h[1])
			if m := stamped.FindStringSubmatch(name); m != nil && strings.TrimSpace(m[1]) != "" {
				name = strings.TrimSpace(m[1])
			}
			if weighted {
				weights = append(weights, nil)
			}
			byName[strings.ToLower(name)] = len(counts)
			counts = append(counts, 0)
			rows = append(rows, nil)
			continue
		}
		if strings.TrimSpace(l) == "" {
			continue
		}
		if len(counts) == 0 {
			if weighted {
				weights = append(weights, nil)
			}
			counts = append(counts, 0)
			rows = append(rows, nil)
		}
		if !reNote.MatchString(l) && tabs[i] == 0 && !reLabel.MatchString(l) && !isChordLine(l) {
			counts[len(counts)-1]++
			rows[len(rows)-1] = append(rows[len(rows)-1], first+i)
			if weighted {
				i := len(weights) - 1
				weights[i] = append(weights[i], max(1, Syllables(l, false)))
			}
		}
	}
	var ordered []int
	var result, orderedRows [][]int
	hasOrder := false
	for _, n := range strings.Split(order, ",") {
		n = strings.ToLower(strings.TrimSpace(n))
		if n == "" {
			continue
		}
		hasOrder = true
		if i, ok := byName[n]; ok {
			ordered = append(ordered, counts[i])
			orderedRows = append(orderedRows, rows[i])
			if weighted {
				result = append(result, weights[i])
			}
		}
	}
	if hasOrder {
		counts = ordered
		weights = result
		rows = orderedRows
	}
	return
}

// linkURL drops a link's label: "https://… · live" -> "https://…".
func linkURL(v string) string {
	v = strings.TrimSpace(v)
	if m := reLinkLabel.FindStringSubmatch(v); m != nil {
		return m[1]
	}
	return v
}
