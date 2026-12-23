// Package remark places an opmerking on a song (G25 B4, DESIGN §4f): the Go
// twin of web/src/song/remarkanchor.ts. An opmerking is a message with an
// optional anchor: a range of words or a point in the source (text), bars
// of a tab staff (bars), a stretch of a take (take) or of the reference
// (ref), or a whole section (section). Text, bars and section anchors name
// the revision they were made on; Reanchor moves them to a newer revision
// through a line diff (a chord line counts by its lyric) and a column diff
// inside the line, and gives nil whenever the place is not certain (Plek
// kwijt), never a guess. A section is its header row, so a rename in place
// keeps it. Anchors carry rows, columns, bars and times only, never line
// text. Columns count code points; times are seconds.
//
// Both implementations run the golden cases in testdata/remarkanchor.
package remark

import (
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// Anchor kinds.
const (
	KindText    = "text"
	KindBars    = "bars"
	KindTake    = "take"
	KindRef     = "ref"
	KindSection = "section"
)

// Anchor is one place on a song. Which fields count depends on Kind; the
// JSON form is the one remarkanchor.ts uses.
type Anchor struct {
	Kind           string
	Rev            int64
	Row, Col       int
	Row2, Col2     int
	Bar, Bar2      int
	Rec            int64
	Link           string
	At, End        *float64
	Name           string
	HasRow         bool // a section by its header row (not only by name)
	hasAt, hasRow2 bool
}

// MarshalJSON writes the fields of the anchor's kind.
func (a Anchor) MarshalJSON() ([]byte, error) {
	m := map[string]any{"kind": a.Kind}
	switch a.Kind {
	case KindText:
		m["rev"], m["row"], m["col"], m["row2"], m["col2"] = a.Rev, a.Row, a.Col, a.Row2, a.Col2
	case KindBars:
		m["rev"], m["row"], m["bar"], m["bar2"] = a.Rev, a.Row, a.Bar, a.Bar2
	case KindTake, KindRef:
		if a.Kind == KindTake {
			m["rec"] = a.Rec
		} else {
			m["link"] = a.Link
		}
		if a.At != nil {
			m["at"] = *a.At
		}
		if a.End != nil {
			m["end"] = *a.End
		}
	case KindSection:
		if a.HasRow {
			m["rev"], m["row"] = a.Rev, a.Row
		}
		if a.Name != "" {
			m["name"] = a.Name
		}
	}
	return json.Marshal(m)
}

// UnmarshalJSON reads any kind; Parse checks it.
func (a *Anchor) UnmarshalJSON(b []byte) error {
	var r struct {
		Kind       string
		Rev        int64
		Row, Col   *int
		Row2, Col2 *int
		Bar, Bar2  int
		Rec        int64
		Link, Name string
		At, End    *float64
	}
	if err := json.Unmarshal(b, &r); err != nil {
		return err
	}
	*a = Anchor{Kind: r.Kind, Rev: r.Rev, Bar: r.Bar, Bar2: r.Bar2, Rec: r.Rec, Link: r.Link, Name: r.Name, At: r.At, End: r.End}
	if r.Row != nil {
		a.Row, a.HasRow = *r.Row, true
	}
	if r.Col != nil {
		a.Col = *r.Col
	}
	if r.Row2 != nil {
		a.Row2, a.hasRow2 = *r.Row2, true
	}
	if r.Col2 != nil {
		a.Col2 = *r.Col2
	}
	a.hasAt = r.At != nil
	return nil
}

// ErrAnchor: an anchor that is not well formed.
var ErrAnchor = errors.New("bad anchor")

// reLink: a reference as the song's Link/YouTube/Spotify line names it, a provider and an id.
var reLink = regexp.MustCompile(`^(yt|sp):[A-Za-z0-9_-]{1,64}$`)

// Check: is the anchor well formed (its shape, not its place)? Times are
// seconds, at most a day.
func (a Anchor) Check() error {
	okTime := func(t *float64) bool { return t == nil || (!math.IsNaN(*t) && *t >= 0 && *t <= 86400) }
	switch a.Kind {
	case KindText:
		if a.Rev <= 0 || !a.HasRow || !a.hasRow2 || a.Row < 0 || a.Col < 0 || a.Row2 < a.Row || a.Col2 < 0 || (a.Row2 == a.Row && a.Col2 < a.Col) {
			return ErrAnchor
		}
	case KindBars:
		if a.Rev <= 0 || !a.HasRow || a.Row < 0 || a.Bar < 1 || a.Bar2 < a.Bar || a.Bar2 > 999 {
			return ErrAnchor
		}
	case KindTake:
		if a.Rec <= 0 || !okTime(a.At) || !okTime(a.End) || (a.End != nil && (a.At == nil || *a.End < *a.At)) {
			return ErrAnchor
		}
	case KindRef:
		if !reLink.MatchString(a.Link) || a.At == nil || !okTime(a.At) || !okTime(a.End) || (a.End != nil && *a.End < *a.At) {
			return ErrAnchor
		}
	case KindSection:
		if !a.HasRow || a.Rev <= 0 || a.Row < 0 {
			return ErrAnchor
		}
	default:
		return ErrAnchor
	}
	return nil
}

// Shapes of the pen mark (DESIGN §4f).
const (
	ShapeRing    = "ring"
	ShapeWavy    = "wavy"
	ShapeCaret   = "caret"
	ShapeBracket = "bracket"
	ShapeSection = "section"
	ShapeDotted  = "dotted"
)

// Span is columns [From, To) on one source row.
type Span struct {
	Row  int `json:"row"`
	From int `json:"from"`
	To   int `json:"to"`
}

// Place is where and how a mark is drawn.
type Place struct {
	Shape string `json:"shape"`
	Spans []Span `json:"spans"`
}

// LineTime is a sung line's time in a source, [At, End) in seconds.
type LineTime struct {
	Row int     `json:"row"`
	At  float64 `json:"at"`
	End float64 `json:"end"`
}

func norm(src string) string {
	return strings.ReplaceAll(strings.ReplaceAll(src, "\r\n", "\n"), "\r", "\n")
}

func isSpace(r rune) bool { return r == ' ' || r == '\t' }

// keys: a row's key for the line diff; a chord line is known by the lyric under it.
func keys(lines, kinds []string) []string {
	out := make([]string, len(lines))
	for i, l := range lines {
		if kinds[i] != "chord" {
			out[i] = l
			continue
		}
		out[i] = "\x00chords"
		if i+1 < len(lines) && kinds[i+1] == "text" {
			out[i] += "|" + lines[i+1]
		}
	}
	return out
}

// seqMap maps every item of a to the same item of b by a longest common
// subsequence (common head and tail first), or -1; ties as remarkanchor.ts.
func seqMap[T comparable](a, b []T) []int {
	out := make([]int, len(a))
	for i := range out {
		out[i] = -1
	}
	lo := 0
	for lo < len(a) && lo < len(b) && a[lo] == b[lo] {
		out[lo] = lo
		lo++
	}
	ea, eb := len(a), len(b)
	for ea > lo && eb > lo && a[ea-1] == b[eb-1] {
		ea--
		eb--
		out[ea] = eb
	}
	n, m := ea-lo, eb-lo
	if n == 0 || m == 0 || n*m > 4_000_000 {
		return out
	}
	w := m + 1
	L := make([]uint32, (n+1)*w)
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			if a[lo+i] == b[lo+j] {
				L[i*w+j] = L[(i+1)*w+j+1] + 1
			} else {
				L[i*w+j] = max(L[(i+1)*w+j], L[i*w+j+1])
			}
		}
	}
	for i, j := 0, 0; i < n && j < m; {
		switch {
		case a[lo+i] == b[lo+j]:
			out[lo+i] = lo + j
			i++
			j++
		case L[(i+1)*w+j] >= L[i*w+j+1]:
			i++
		default:
			j++
		}
	}
	return out
}

func count(xs []string, x string) int {
	n := 0
	for _, y := range xs {
		if y == x {
			n++
		}
	}
	return n
}

// mapRow: where old row r is in the new text, or -1 (see remarkanchor.ts mapRow).
func mapRow(KA, KB []string, mp []int, r int) int {
	if m := mp[r]; m >= 0 {
		if count(KA, KA[r]) != count(KB, KA[r]) {
			prev := (r == 0 && m == 0) || (r > 0 && mp[r-1] == m-1)
			next := (r == len(KA)-1 && m == len(KB)-1) || (r < len(KA)-1 && mp[r+1] == m+1)
			if !prev || !next {
				return -1
			}
		}
		return m
	}
	lo, hi := r-1, r+1
	for lo >= 0 && mp[lo] < 0 {
		lo--
	}
	for hi < len(KA) && mp[hi] < 0 {
		hi++
	}
	ns, ne := 0, len(KB)
	if lo >= 0 {
		ns = mp[lo] + 1
	}
	if hi < len(KA) {
		ne = mp[hi]
	}
	if hi-lo-1 != ne-ns {
		return -1
	}
	return ns + (r - lo - 1)
}

type span struct{ from, to int }

func tokens(l []rune) []span {
	var out []span
	for i := 0; i < len(l); {
		if isSpace(l[i]) {
			i++
			continue
		}
		j := i
		for j < len(l) && !isSpace(l[j]) {
			j++
		}
		out = append(out, span{i, j})
		i = j
	}
	return out
}

// cols maps columns of an old line onto its new version (-1: not certain).
type cols struct {
	same       bool
	a, b       []rune
	ta, tb     []span
	tok, alike bool
	pos        []int
}

func colsOf(oldLine, newLine string, chords bool) *cols {
	c := &cols{same: oldLine == newLine}
	if c.same {
		return c
	}
	c.a, c.b = []rune(oldLine), []rune(newLine)
	if chords {
		c.ta, c.tb = tokens(c.a), tokens(c.b)
		c.tok = len(c.ta) > 0 && len(c.ta) == len(c.tb)
	}
	c.pos = seqMap(c.a, c.b)
	kept := 0
	for _, p := range c.pos {
		if p >= 0 {
			kept++
		}
	}
	c.alike = kept*2 >= max(len(c.a), len(c.b))
	return c
}

func (c *cols) tokStart(col int) int {
	if c.tok {
		for k, t := range c.ta {
			if t.from == col {
				return c.tb[k].from
			}
		}
	}
	return -1
}

func (c *cols) tokEnd(col int) int {
	if c.tok {
		for k, t := range c.ta {
			if t.to == col {
				return c.tb[k].to
			}
		}
	}
	return -1
}

func (c *cols) cStart(col int) int {
	switch {
	case !c.alike:
		return -1
	case col < len(c.a):
		return c.pos[col]
	case len(c.a) == 0:
		return 0
	case c.pos[len(c.a)-1] >= 0:
		return c.pos[len(c.a)-1] + 1
	}
	return -1
}

func (c *cols) cEnd(col2 int) int {
	switch {
	case !c.alike:
		return -1
	case col2 > 0:
		if c.pos[col2-1] >= 0 {
			return c.pos[col2-1] + 1
		}
		return -1
	case len(c.a) == 0:
		return 0
	}
	return c.pos[0]
}

func (c *cols) start(col int) int {
	if c.same {
		return col
	}
	if s := c.tokStart(col); s >= 0 {
		return s
	}
	return c.cStart(col)
}

func (c *cols) end(col2 int) int {
	if c.same {
		return col2
	}
	if e := c.tokEnd(col2); e >= 0 {
		return e
	}
	return c.cEnd(col2)
}

func (c *cols) rng(col, col2 int) (int, int, bool) {
	if c.same {
		return col, col2, true
	}
	if s, e := c.tokStart(col), c.tokEnd(col2); s >= 0 && e >= 0 {
		return s, e, true
	}
	if !c.alike {
		return 0, 0, false
	}
	for k := col; k < col2; k++ {
		if c.pos[k] < 0 || c.pos[k] != c.pos[col]+(k-col) {
			return 0, 0, false
		}
	}
	return c.pos[col], c.pos[col2-1] + 1, true
}

// barsOf: the bars of a staff line, the columns between its bar lines
// (empty ones skipped); without bar lines, one bar.
func barsOf(line string) []span {
	l := []rune(line)
	var pipes []int
	for i, r := range l {
		if r == '|' {
			pipes = append(pipes, i)
		}
	}
	if len(pipes) == 0 {
		t := tokens(l)
		if len(t) == 0 {
			return nil
		}
		return []span{{t[0].from, t[len(t)-1].to}}
	}
	var out []span
	for k, p := range pipes {
		from, to := p+1, len(l)
		if k+1 < len(pipes) {
			to = pipes[k+1]
		}
		for _, r := range l[from:to] {
			if !isSpace(r) {
				out = append(out, span{from, to})
				break
			}
		}
	}
	return out
}

func validText(lines []string, a Anchor) bool {
	ok := func(r, c int) bool { return r >= 0 && r < len(lines) && c >= 0 && c <= len([]rune(lines[r])) }
	return ok(a.Row, a.Col) && ok(a.Row2, a.Col2) && (a.Row < a.Row2 || (a.Row == a.Row2 && a.Col <= a.Col2))
}

func validBars(lines, kinds []string, a Anchor) bool {
	if a.Row < 0 || a.Row >= len(lines) || kinds[a.Row] != "tab" {
		return false
	}
	return a.Bar >= 1 && a.Bar2 >= a.Bar && a.Bar2 <= len(barsOf(lines[a.Row]))
}

func validHead(kinds []string, row int) bool {
	return row >= 0 && row < len(kinds) && kinds[row] == "header"
}

// Reanchor moves the anchor from the text it was made on to a newer text,
// or gives nil when its place there is not certain (Plek kwijt). Only text,
// bars and section anchors with a row depend on the text. Rev stays the
// caller's to set.
func Reanchor(oldSrc, newSrc string, a Anchor) *Anchor {
	if a.Kind != KindText && a.Kind != KindBars && !(a.Kind == KindSection && a.HasRow) {
		return &a
	}
	oldSrc, newSrc = norm(oldSrc), norm(newSrc)
	A, B := strings.Split(oldSrc, "\n"), strings.Split(newSrc, "\n")
	kA, kB := scat.LineKinds(oldSrc), scat.LineKinds(newSrc)
	switch a.Kind {
	case KindBars:
		if !validBars(A, kA, a) {
			return nil
		}
	case KindSection:
		if !validHead(kA, a.Row) {
			return nil
		}
	default:
		if !validText(A, a) {
			return nil
		}
	}
	if oldSrc == newSrc {
		return &a
	}
	KA, KB := keys(A, kA), keys(B, kB)
	mp := seqMap(KA, KB)
	switch a.Kind {
	case KindSection:
		r := mapRow(KA, KB, mp, a.Row)
		if r < 0 || kB[r] != "header" {
			return nil
		}
		a.Row = r
		return &a
	case KindBars:
		r := mapRow(KA, KB, mp, a.Row)
		if r < 0 || kB[r] != "tab" || len(barsOf(B[r])) != len(barsOf(A[a.Row])) {
			return nil
		}
		a.Row = r
		return &a
	}
	r1 := mapRow(KA, KB, mp, a.Row)
	r2 := r1
	if a.Row2 != a.Row {
		r2 = mapRow(KA, KB, mp, a.Row2)
	}
	if r1 < 0 || r2 < 0 || r2 < r1 {
		return nil
	}
	colsAt := func(o, n int) *cols { return colsOf(A[o], B[n], kA[o] == "chord" && kB[n] == "chord") }
	c1 := colsAt(a.Row, r1)
	if a.Row == a.Row2 {
		if a.Col == a.Col2 {
			p := c1.start(a.Col)
			if p < 0 {
				return nil
			}
			a.Row, a.Row2, a.Col, a.Col2 = r1, r1, p, p
			return &a
		}
		s, e, ok := c1.rng(a.Col, a.Col2)
		if !ok {
			return nil
		}
		a.Row, a.Row2, a.Col, a.Col2 = r1, r1, s, e
		return &a
	}
	s, e := c1.start(a.Col), colsAt(a.Row2, r2).end(a.Col2)
	if s < 0 || e < 0 || (r1 == r2 && e < s) {
		return nil
	}
	a.Row, a.Col, a.Row2, a.Col2 = r1, s, r2, e
	return &a
}

func trimmed(l []rune, from, to int) (int, int, bool) {
	for from < to && isSpace(l[from]) {
		from++
	}
	for to > from && isSpace(l[to-1]) {
		to--
	}
	return from, to, to > from
}

// sectionName: a header's name without its start times.
func sectionName(line string) string {
	if n, _, ok := scat.HeaderName(line); ok {
		return n
	}
	return strings.TrimSuffix(strings.TrimSpace(line), ":")
}

// SectionRow: the header row of the one section with this name, for a
// section thread from before section anchors; false when no section or more
// than one has it.
func SectionRow(src, name string) (int, bool) {
	src = norm(src)
	lines, kinds := strings.Split(src, "\n"), scat.LineKinds(src)
	want, hit := strings.ToLower(strings.TrimSpace(name)), -1
	for r, l := range lines {
		if kinds[r] != "header" || strings.ToLower(strings.TrimSpace(sectionName(l))) != want {
			continue
		}
		if hit >= 0 {
			return 0, false
		}
		hit = r
	}
	return hit, hit >= 0
}

// SectionName: the name of the section whose header is at row, or "".
func SectionName(src string, row int) string {
	lines := strings.Split(norm(src), "\n")
	if row < 0 || row >= len(lines) {
		return ""
	}
	return sectionName(lines[row])
}

// PlaceOf: where and how the anchor is drawn on this text, or nil when it
// has no place there (Zonder plek op het blad). Text, bars and section
// anchors must already be on this text (Reanchor first). A take or ref is
// placed through the sung lines' times of its source, and a ref also
// through the section start times in the headers.
func PlaceOf(a Anchor, src string, lineTimes []LineTime) *Place {
	src = norm(src)
	lines, kinds := strings.Split(src, "\n"), scat.LineKinds(src)
	L := make([][]rune, len(lines))
	for i, l := range lines {
		L[i] = []rune(l)
	}
	head := func(r int) *Place {
		f, t, ok := trimmed(L[r], 0, len(L[r]))
		if !ok {
			return nil
		}
		return &Place{ShapeSection, []Span{{r, f, t}}}
	}
	caret := func() *Place { return &Place{ShapeCaret, []Span{{a.Row, a.Col, a.Col}}} }
	switch a.Kind {
	case KindText:
		if !validText(lines, a) {
			return nil
		}
		if a.Row == a.Row2 && a.Col == a.Col2 {
			return caret()
		}
		if a.Row == a.Row2 && kinds[a.Row] == "header" {
			return head(a.Row)
		}
		var spans []Span
		for r := a.Row; r <= a.Row2; r++ {
			k, edge := kinds[r], r == a.Row || r == a.Row2
			if k == "blank" || (!edge && k != "text" && k != "tab") {
				continue
			}
			from, to := 0, len(L[r])
			if r == a.Row {
				from = a.Col
			}
			if r == a.Row2 {
				to = a.Col2
			}
			if f, t, ok := trimmed(L[r], from, to); ok {
				spans = append(spans, Span{r, f, t})
			}
		}
		if len(spans) == 0 {
			return caret()
		}
		shape := ShapeWavy
		if len(spans) == 1 && !strings.ContainsAny(string(L[spans[0].Row][spans[0].From:spans[0].To]), " \t") {
			shape = ShapeRing
		}
		return &Place{shape, spans}
	case KindBars:
		if !validBars(lines, kinds, a) {
			return nil
		}
		bars := barsOf(lines[a.Row])
		from, to := bars[a.Bar-1].from, bars[a.Bar2-1].to
		var spans []Span
		for r := a.Row; r < len(lines) && kinds[r] == "tab"; r++ {
			spans = append(spans, Span{r, from, to})
		}
		return &Place{ShapeBracket, spans}
	case KindSection:
		if a.HasRow {
			if !validHead(kinds, a.Row) {
				return nil
			}
			return head(a.Row)
		}
		if r, ok := SectionRow(src, a.Name); ok && a.Name != "" {
			return head(r)
		}
		return nil
	case KindTake, KindRef:
	default:
		return nil
	}
	if a.At == nil || math.IsNaN(*a.At) || math.IsInf(*a.At, 0) {
		return nil
	}
	at, end := *a.At, *a.At
	if a.End != nil {
		end = *a.End
	}
	if len(lineTimes) > 0 {
		lt := append([]LineTime(nil), lineTimes...)
		sort.SliceStable(lt, func(i, j int) bool {
			if lt[i].At != lt[j].At {
				return lt[i].At < lt[j].At
			}
			return lt[i].Row < lt[j].Row
		})
		var spans []Span
		seen := map[int]bool{}
		for _, x := range lt {
			hit := x.At <= end && (x.End > at || x.At == at)
			if !hit || x.Row < 0 || x.Row >= len(lines) || seen[x.Row] {
				continue
			}
			if f, t, ok := trimmed(L[x.Row], 0, len(L[x.Row])); ok {
				seen[x.Row] = true
				spans = append(spans, Span{x.Row, f, t})
			}
		}
		if len(spans) == 0 {
			return nil
		}
		return &Place{ShapeDotted, spans}
	}
	if a.Kind == KindRef {
		hit, best := -1, 0.0
		for r, l := range lines {
			if kinds[r] != "header" {
				continue
			}
			_, times, _ := scat.HeaderName(l)
			for _, t := range times {
				if t <= at && (hit < 0 || t > best) {
					hit, best = r, t
				}
			}
		}
		if hit >= 0 {
			return head(hit)
		}
	}
	return nil
}
