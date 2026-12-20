package instruments

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

type cases struct {
	Of       [][2]string `json:"of"`
	Family   [][2]string `json:"family"`
	Word     [][2]string `json:"word"`
	Part     [][2]string `json:"part"`
	Meets    [][3]any    `json:"meets"`
	WordsForRaw [][2]json.RawMessage `json:"wordsFor"`
	Rank        [][2]any             `json:"rank"`
}

// The same cases as web/src/music/instruments.test.ts: both sides answer alike.
func TestSharedCases(t *testing.T) {
	b, err := os.ReadFile("../../testdata/instruments/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var c cases
	if err := json.Unmarshal(b, &c); err != nil {
		t.Fatal(err)
	}
	for _, x := range c.Of {
		got, _ := Of(x[0])
		if got.ID != x[1] {
			t.Errorf("Of(%q) = %q, want %q", x[0], got.ID, x[1])
		}
	}
	for _, x := range c.Family {
		if got := FamilyOf(x[0]); got != x[1] {
			t.Errorf("FamilyOf(%q) = %q, want %q", x[0], got, x[1])
		}
	}
	for _, x := range c.Word {
		if got := Word(x[0]); got != x[1] {
			t.Errorf("Word(%q) = %q, want %q", x[0], got, x[1])
		}
	}
	for _, x := range c.Part {
		if got := PartWord(x[0]); got != x[1] {
			t.Errorf("PartWord(%q) = %q, want %q", x[0], got, x[1])
		}
	}
	for _, x := range c.Meets {
		if got := Meets(x[0].(string), x[1].(string)); got != x[2].(bool) {
			t.Errorf("Meets(%q, %q) = %v", x[0], x[1], got)
		}
	}
	for _, x := range c.WordsForRaw {
		var in string
		var want []string
		json.Unmarshal(x[0], &in)
		json.Unmarshal(x[1], &want)
		got := WordsFor(in)
		if !slices.Equal(got, want) && !(len(got) == 0 && len(want) == 0) {
			t.Errorf("WordsFor(%q) = %v, want %v", in, got, want)
		}
	}
	for _, x := range c.Rank {
		if got := Rank(x[0].(string)); got != int(x[1].(float64)) {
			t.Errorf("Rank(%q) = %d, want %v", x[0], got, x[1])
		}
	}
}

// Every entry is whole: a family of the list, a Dutch name, strings for a
// grip instrument, covers that exist, and no word claimed by two entries.
func TestListIsWhole(t *testing.T) {
	seen := map[string]string{}
	for _, in := range List {
		if !slices.Contains(Families, in.Family) {
			t.Errorf("%s: family %q", in.ID, in.Family)
		}
		if in.Name == "" || in.Word == "" || in.Word != Norm(in.Word) {
			t.Errorf("%s: name %q word %q", in.ID, in.Name, in.Word)
		}
		if in.Grip && len(in.Strings) == 0 {
			t.Errorf("%s: a grip instrument without strings", in.ID)
		}
		if in.Covers != "" {
			if _, ok := ByID(in.Covers); !ok {
				t.Errorf("%s: covers %q", in.ID, in.Covers)
			}
		}
		if in.Grip && in.Family != "fretted" {
			t.Errorf("%s: grips only for fretted instruments", in.ID)
		}
		switch in.Written {
		case "", "Bb", "Eb", "F", "ask":
		default:
			t.Errorf("%s: written %q", in.ID, in.Written)
		}
		for _, w := range append(append([]string{in.Word, in.Part, in.Name}, in.Synonyms...), in.Also...) {
			k := Norm(w)
			if k == "" {
				continue
			}
			if o, ok := seen[k]; ok && o != in.ID {
				t.Errorf("%q is %s and %s", k, o, in.ID)
			}
			seen[k] = in.ID
		}
	}
	// The six grip instruments of music/instrument.ts, in its order (stored settings and grips use these ids).
	var grips []string
	for _, in := range Grips() {
		grips = append(grips, in.ID)
	}
	if want := []string{"guitar", "guitar7", "bass", "bass5", "ukulele", "bariuke"}; !slices.Equal(grips, want) {
		t.Errorf("grip ids %v, want %v", grips, want)
	}
	if GripStrings()[""] != 6 || GripStrings()["bass5"] != 5 {
		t.Errorf("grip strings %v", GripStrings())
	}
}

// A role typed before matches the band's roles by exact words only.
func TestMeetsExact(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"blazers", "trompet", true}, {"bas", "contrabas", true}, {"leadgitaar", "gitaar", false}, {"Tweede stem hoog", "zang", false}, {"mijn rol", "Mijn  rol", true}} {
		if got := MeetsExact(c.a, c.b); got != c.want {
			t.Errorf("MeetsExact(%q, %q) = %v", c.a, c.b, got)
		}
	}
}
