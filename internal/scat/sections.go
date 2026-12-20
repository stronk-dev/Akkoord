package scat

import (
	"regexp"
	"strconv"
	"strings"
)

// Section names on a public rendering. A header is band text: "[Refrein: zing
// de nacht]" would carry sung words out of the band. So the scat keeps only
// the section's known type plus a number ("Refrein", "Couplet 2", "V1") and
// calls any other section "Deel n", numbered by first appearance. No free
// text passes through, and the result depends only on which known word (if
// any) the name starts with, its number and the order of first appearance.

// sectionTypes: the structural words a header may start with, and the label
// the scat writes for each. Longest alternatives first.
var sectionTypes = []struct {
	re    *regexp.Regexp
	label string
}{
	{regexp.MustCompile(`^pre[- ]?refrein`), "Pre-refrein"},
	{regexp.MustCompile(`^pre[- ]?chorus`), "Pre-chorus"},
	{regexp.MustCompile(`^intro`), "Intro"},
	{regexp.MustCompile(`^couplet`), "Couplet"},
	{regexp.MustCompile(`^verse`), "Verse"},
	{regexp.MustCompile(`^refrein`), "Refrein"},
	{regexp.MustCompile(`^chorus`), "Chorus"},
	{regexp.MustCompile(`^brug`), "Brug"},
	{regexp.MustCompile(`^bridge`), "Bridge"},
	{regexp.MustCompile(`^solo`), "Solo"},
	{regexp.MustCompile(`^outro`), "Outro"},
	{regexp.MustCompile(`^instrumentaal`), "Instrumentaal"},
	{regexp.MustCompile(`^instrumental`), "Instrumental"},
	{regexp.MustCompile(`^interlude`), "Interlude"},
	{regexp.MustCompile(`^tussenspel`), "Tussenspel"},
	{regexp.MustCompile(`^break`), "Break"},
	{regexp.MustCompile(`^coda`), "Coda"},
	{regexp.MustCompile(`^riff`), "Riff"},
	{regexp.MustCompile(`^tab`), "Tab"},
	{regexp.MustCompile(`^ending`), "Ending"},
	{regexp.MustCompile(`^end`), "End"},
	{regexp.MustCompile(`^slot`), "Slot"},
}

var (
	// After the type word: an optional number, then a word boundary (so
	// "Briefje" is not "Brug" and "Intros" is unknown, not Intro).
	reSectionRest = regexp.MustCompile(`^[\s.#:-]*(\d{1,2})?(?:$|[^\pL\d])`)
	// Short codes as an Order: line writes them: V1, C, B, PC, I, O.
	reSectionCode = regexp.MustCompile(`^(pc|[vcbio])(\d{0,2})$`)
	// Start times in a header ("[Refrein @1:02 @2:30]"), as parse.ts TIMES.
	reSectionTimes = regexp.MustCompile(`\s*(?:@\s*\d{1,4}(?::\d{1,2}){0,2}(?:\.\d+)?s?\s*)+$`)
)

// sectionKey is the identity the client parser uses for a section name:
// without start times, trimmed, case-insensitive.
func sectionKey(raw string) string {
	k := strings.TrimSpace(raw)
	if s := reSectionTimes.ReplaceAllString(k, ""); strings.TrimSpace(s) != "" {
		k = s
	}
	return strings.ToLower(strings.TrimSpace(k))
}

// sectionType returns the public label for a key that starts with a known
// type word ("refrein: zing de nacht" -> "Refrein", "couplet 2" -> "Couplet 2").
func sectionType(key string) (string, bool) {
	if m := reSectionCode.FindStringSubmatch(key); m != nil {
		return strings.ToUpper(m[1]) + m[2], true
	}
	for _, t := range sectionTypes {
		loc := t.re.FindStringIndex(key)
		if loc == nil {
			continue
		}
		m := reSectionRest.FindStringSubmatch(key[loc[1]:])
		if m == nil {
			return "", false
		}
		if m[1] != "" {
			n, _ := strconv.Atoi(m[1])
			return t.label + " " + strconv.Itoa(n), true
		}
		return t.label, true
	}
	return "", false
}

// sectionNames maps band section names to public ones, in order of first
// appearance. Two different names never share a public one, so an Order:
// line and repeat headers still find the same sections.
type sectionNames struct {
	byKey   map[string]string
	used    map[string]bool
	unknown int
}

func newSectionNames() *sectionNames {
	return &sectionNames{byKey: map[string]string{}, used: map[string]bool{}}
}

func (s *sectionNames) name(raw string) string {
	key := sectionKey(raw)
	if v, ok := s.byKey[key]; ok {
		return v
	}
	label, ok := sectionType(key)
	if !ok {
		s.unknown++
		label = "Deel " + strconv.Itoa(s.unknown)
	}
	out := label
	for n := 2; s.used[strings.ToLower(out)]; n++ {
		out = label + " " + strconv.Itoa(n)
	}
	s.used[strings.ToLower(out)] = true
	s.byKey[key] = out
	return out
}

// order rewrites an Order: value through the same names.
func (s *sectionNames) order(v string) string {
	var out []string
	for _, p := range strings.Split(v, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, s.name(p))
		}
	}
	return strings.Join(out, ", ")
}
