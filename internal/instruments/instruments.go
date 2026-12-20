// Package instruments is the one list of instruments (J57, Instruments I1),
// read from web/src/music/instruments.json, the file the app's bundle reads
// too (web/src/music/instruments.ts). The rules here are the same as there;
// both run testdata/instruments/cases.json.
//
// Words are matched, never guessed from letters: an exact word (the word,
// part word, Dutch name, id or a synonym), then the longest run of words in
// a phrase ("Tweede stem hoog"), then a known word at the end of a compound
// ("jazzgitaar"). A word that matches nothing stays as it was typed.
package instruments

import (
	"encoding/json"
	"slices"
	"sort"
	"strings"
	"unicode"

	"github.com/stronk-dev/akkoord/web"
)

// Instrument is one entry of the list.
type Instrument struct {
	ID       string   `json:"id"`
	Word     string   `json:"word"`
	Part     string   `json:"part,omitempty"`
	Name     string   `json:"name"`
	Family   string   `json:"family"`
	Pitched  bool     `json:"pitched"`
	Chordal  bool     `json:"chordal"`
	Written  string   `json:"written,omitempty"`
	Octave   int      `json:"octave,omitempty"`
	Strings  []int    `json:"strings,omitempty"`
	Grip     bool     `json:"grip,omitempty"`
	Covers   string   `json:"covers,omitempty"`
	Synonyms []string `json:"synonyms"`
	// Also: words that name a kind of it (slaggitaar, backings, cajón): they
	// match it, but a role typed so keeps its own word.
	Also []string `json:"also,omitempty"`
}

// Families in list order.
var Families []string

// List is every instrument, in list order (by family).
var List []Instrument

var (
	familyWords = map[string][]string{}
	canon       = map[string]hit{} // the words that are the instrument
	index       = map[string]hit{} // canon and the kinds of it (Also)
	suffixes    []string
)

type hit struct {
	inst   *Instrument
	family string
}

func init() {
	var d struct {
		Families []struct {
			ID    string   `json:"id"`
			Words []string `json:"words"`
		} `json:"families"`
		Instruments []Instrument `json:"instruments"`
	}
	if err := json.Unmarshal(web.InstrumentsJSON, &d); err != nil {
		panic("instruments.json: " + err.Error())
	}
	List = d.Instruments
	for _, f := range d.Families {
		Families = append(Families, f.ID)
		familyWords[f.ID] = f.Words
		for _, w := range f.Words {
			canon[Norm(w)] = hit{family: f.ID}
		}
	}
	add := func(m map[string]hit, in *Instrument, words []string) {
		for _, w := range words {
			if k := Norm(w); k != "" {
				if _, ok := m[k]; !ok {
					m[k] = hit{inst: in}
				}
			}
		}
	}
	for i := range List {
		add(canon, &List[i], append([]string{List[i].Word, List[i].Part, List[i].Name, List[i].ID}, List[i].Synonyms...))
	}
	for k, h := range canon {
		index[k] = h
	}
	for i := range List {
		add(index, &List[i], List[i].Also)
	}
	for k := range index {
		if len([]rune(k)) >= 4 && !strings.Contains(k, " ") {
			suffixes = append(suffixes, k)
		}
	}
	sort.Slice(suffixes, func(a, b int) bool {
		la, lb := len([]rune(suffixes[a])), len([]rune(suffixes[b]))
		if la != lb {
			return la > lb
		}
		return suffixes[a] < suffixes[b]
	})
}

// Norm: lower case, one space between words, without punctuation other than - and '.
func Norm(s string) string {
	s = strings.ReplaceAll(strings.ToLower(s), "’", "'")
	s = strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || r == '-' || r == '\'' {
			return r
		}
		return ' '
	}, s)
	return strings.Join(strings.Fields(s), " ")
}

// ByID returns the instrument with that id.
func ByID(id string) (Instrument, bool) {
	for _, in := range List {
		if in.ID == id {
			return in, true
		}
	}
	return Instrument{}, false
}

func exact(s string) (hit, bool) {
	h, ok := canon[Norm(s)]
	return h, ok
}

func classify(s string) (hit, bool) {
	n := Norm(s)
	if n == "" {
		return hit{}, false
	}
	if h, ok := index[n]; ok {
		return h, true
	}
	w := strings.Split(n, " ")
	for l := len(w) - 1; l >= 1; l-- {
		for i := 0; i+l <= len(w); i++ {
			if h, ok := index[strings.Join(w[i:i+l], " ")]; ok {
				return h, true
			}
		}
	}
	for _, t := range w {
		for _, k := range suffixes {
			if len(t) > len(k) && strings.HasSuffix(t, k) {
				return index[k], true
			}
		}
	}
	return hit{}, false
}

// Of returns the instrument a role, part label or typed instrument names
// (exact, a run of words, a compound's ending); false for a family word or nothing.
func Of(s string) (Instrument, bool) {
	if h, ok := classify(s); ok && h.inst != nil {
		return *h.inst, true
	}
	return Instrument{}, false
}

// Exact returns the instrument of an exact word (word, part, name, id, synonym).
func Exact(s string) (Instrument, bool) {
	if h, ok := exact(s); ok && h.inst != nil {
		return *h.inst, true
	}
	return Instrument{}, false
}

// FamilyOf returns the family a text names: its instrument's, or the family word's.
func FamilyOf(s string) string {
	h, ok := classify(s)
	if !ok {
		return ""
	}
	if h.inst != nil {
		return h.inst.Family
	}
	return h.family
}

// Word is the word a stored instrument is kept as ("Bassist" → basgitaar); a
// word that matches nothing comes back in lower case with one space between words.
func Word(s string) string {
	if h, ok := exact(s); ok && h.inst != nil {
		return h.inst.Word
	}
	return lowerFields(s)
}

func lowerFields(s string) string { return strings.Join(strings.Fields(strings.ToLower(s)), " ") }

// PartWord is the word a role (a part of the line-up) is kept as: the part
// word ("Bassist" → bas); a family word or an unknown word in lower case
// with one space between words.
func PartWord(s string) string {
	if h, ok := exact(s); ok && h.inst != nil {
		if h.inst.Part != "" {
			return h.inst.Part
		}
		return h.inst.Word
	}
	return lowerFields(s)
}

// Known: the text is a word of the list (an instrument, a kind of one or a family).
func Known(s string) bool {
	_, ok := index[Norm(s)]
	return ok
}

// Words is every instrument's word, in list order.
func Words() []string {
	out := make([]string, len(List))
	for i, in := range List {
		out[i] = in.Word
	}
	return out
}

func chain(in *Instrument) []string {
	out := []string{in.ID}
	for c := in.Covers; c != "" && !slices.Contains(out, c); {
		out = append(out, c)
		next, _ := ByID(c)
		c = next.Covers
	}
	return out
}

// Meets: a player of one meets the other (a part and an instrument, either
// way round): the same instrument, one that also plays the other (contrabas
// plays bas, piano plays toetsen, tweede stem plays zang), or a family word
// and an instrument of that family ("blazers" and trompet).
func Meets(a, b string) bool {
	x, okx := classify(a)
	y, oky := classify(b)
	if !okx || !oky {
		return Norm(a) != "" && Norm(a) == Norm(b)
	}
	if x.inst != nil && y.inst != nil {
		return slices.Contains(chain(x.inst), y.inst.ID) || slices.Contains(chain(y.inst), x.inst.ID)
	}
	fx, fy := x.family, y.family
	if x.inst != nil {
		fx = x.inst.Family
	}
	if y.inst != nil {
		fy = y.inst.Family
	}
	return fx == fy
}

// MeetsExact is Meets on exact words only (no runs of words, no compounds,
// no kinds): how a role typed before is matched to the band's roles, so a
// "Leadgitaar" part stays its own and never becomes gitaar.
func MeetsExact(a, b string) bool {
	x, okx := exact(a)
	y, oky := exact(b)
	if !okx || !oky {
		return Norm(a) != "" && Norm(a) == Norm(b)
	}
	if x.inst != nil && y.inst != nil {
		return slices.Contains(chain(x.inst), y.inst.ID) || slices.Contains(chain(y.inst), x.inst.ID)
	}
	fx, fy := x.family, y.family
	if x.inst != nil {
		fx = x.inst.Family
	}
	if y.inst != nil {
		fy = y.inst.Family
	}
	return fx == fy
}

// WordsFor: the words of the list a part asks for ("bas": basgitaar,
// 5-snarige bas, 6-snarige bas, contrabas); nil when it names nothing.
func WordsFor(part string) []string {
	if _, ok := classify(part); !ok {
		return nil
	}
	var out []string
	for _, in := range List {
		if Meets(part, in.Word) {
			out = append(out, in.Word)
		}
	}
	return out
}

// Rank: the usual band order (jam sheets, the line-up): drums, bass, guitar,
// keys, vocals, wind, strings, electronics; unknown words last.
func Rank(s string) int {
	order := []string{"drums", "fretted", "keys", "vocals", "wind", "bowed", "electronic"}
	h, ok := classify(s)
	if !ok {
		return len(order) + 1
	}
	if h.inst != nil && slices.Contains(chain(h.inst), "bass") {
		return 1
	}
	f := h.family
	if h.inst != nil {
		f = h.inst.Family
	}
	r := slices.Index(order, f)
	if r <= 0 {
		return r
	}
	return r + 1
}

// GripStrings: the string count per grip instrument id ("" is the 6-string
// guitar, as grips made before instruments existed carry no id).
func GripStrings() map[string]int {
	out := map[string]int{}
	for _, in := range List {
		if in.Grip {
			id := in.ID
			if id == "guitar" {
				id = ""
			}
			out[id] = len(in.Strings)
		}
	}
	return out
}

// Grips: the grip instruments in list order.
func Grips() []Instrument {
	var out []Instrument
	for _, in := range List {
		if in.Grip {
			out = append(out, in)
		}
	}
	return out
}
