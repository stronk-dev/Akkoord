package scat

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
)

// The shared examples (testdata/cues/cases.json), also read by web/src/song/cues.test.ts.
func TestPartCueCases(t *testing.T) {
	b, err := os.ReadFile("../../testdata/cues/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Cases []struct {
			Note string `json:"note"`
			Cue  *struct {
				Part   string   `json:"part"`
				Voices []string `json:"voices"`
				Sound  string   `json:"sound"`
			} `json:"cue"`
			Scat  *string `json:"scat"`
			Named *string `json:"named"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(b, &file); err != nil {
		t.Fatal(err)
	}
	if len(file.Cases) < 10 {
		t.Fatalf("only %d cases", len(file.Cases))
	}
	for _, c := range file.Cases {
		got, ok := partCue(c.Note)
		if (c.Cue != nil) != ok {
			t.Errorf("%q: cue %v, want %v", c.Note, ok, c.Cue != nil)
			continue
		}
		if ok && (got.part != c.Cue.Part || !slices.Equal(got.voices, c.Cue.Voices) || got.sound != c.Cue.Sound) {
			t.Errorf("%q: got %+v, want %+v", c.Note, got, *c.Cue)
		}
		want := ""
		if c.Scat != nil {
			want = *c.Scat
		}
		if s := (&singers{}).scatCue(c.Note); s != want {
			t.Errorf("%q: scat %q, want %q", c.Note, s, want)
		}
		// A personal link keeps the names as typed (M31); "named" is given
		// where it differs from the open sheet.
		if c.Named != nil {
			want = *c.Named
		}
		if s := (&singers{named: true}).scatCue(c.Note); s != want {
			t.Errorf("%q: named %q, want %q", c.Note, s, want)
		}
	}
}

// Part cues are band text (W85): who sings which line in role words, and the
// keys sound. On an open view a singer's name becomes a numbered singer, the
// same name the same number per song (M31, leader 25 Dec 2026: "Nummeren op
// open links"); a personal link keeps the names as typed. A plain note stays
// band-only.
func TestScatKeepsVoicesAsStructure(t *testing.T) {
	src := "Title: Rondje\n[Couplet]\n> Toetsen: orgel\n> Zang: Merel\nAm      F\nlantaarn in de nacht\n> Zang: Joris + 2e stem\nde haven is stil\n> zachter\n[Refrein]\n> Zang: Merel\nfietsen naar huis\n"
	out := Render(src, 3)
	for _, want := range []string{"> Toetsen: orgel\n", "> Zang: zanger 1\n", "> Zang: zanger 2 + 2e stem\n", "[Refrein]\n> Zang: zanger 1\n"} {
		if !strings.Contains(out, want) {
			t.Errorf("scat lacks %q:\n%s", want, out)
		}
	}
	for _, bad := range []string{"Merel", "merel", "Joris", "zachter", "lantaarn", "haven", "fietsen"} {
		if strings.Contains(out, bad) {
			t.Errorf("scat contains %q:\n%s", bad, out)
		}
	}
	if got := Sheet(src, 3); strings.Contains(got, "Merel") || strings.Contains(got, "Joris") || !strings.Contains(got, "> Zang: zanger 2 + 2e stem\n") {
		t.Errorf("open sheet keeps a name:\n%s", got)
	}
	// A personal link: the names as typed, the same scat otherwise.
	named := SheetNamed(src, 3)
	for _, want := range []string{"> Zang: Merel\n", "> Zang: Joris + 2e stem\n", "[Refrein]\n> Zang: Merel\n"} {
		if !strings.Contains(named, want) {
			t.Errorf("named sheet lacks %q:\n%s", want, named)
		}
	}
	if strings.ReplaceAll(strings.ReplaceAll(named, "Merel", "zanger 1"), "Joris", "zanger 2") != Sheet(src, 3) {
		t.Errorf("named sheet differs beyond the names:\n%s\nvs\n%s", named, Sheet(src, 3))
	}
	// The sung lines scat exactly as without the cues.
	plain := Render("Title: Rondje\n[Couplet]\nAm      F\nlantaarn in de nacht\nde haven is stil\n[Refrein]\nfietsen naar huis\n", 3)
	strip := func(s string) string {
		var keep []string
		for _, l := range strings.Split(s, "\n") {
			if !strings.HasPrefix(l, ">") {
				keep = append(keep, l)
			}
		}
		return strings.Join(keep, "\n")
	}
	if strip(out) != plain {
		t.Errorf("cues changed the scat of the sung lines:\n%s\nvs\n%s", out, plain)
	}
	// The chord chart has no sung lines, so no voices either; the keys
	// sound goes along.
	if c := Chart(src); strings.Contains(c, "Zang") || strings.Contains(c, "zachter") || !strings.Contains(c, "> Toetsen: orgel") {
		t.Errorf("chart cues:\n%s", c)
	}
}

// A keys cue above an instrumental grid is the band's cue, not a keys part:
// the grid stays shared (TS: lanes.ts laneRanges).
func TestKeysCueIsNoLane(t *testing.T) {
	src := "[Intro]\n> Toetsen: piano\n| G | D | Em | C |\n"
	if got := laneName("> Toetsen: piano"); got != "" {
		t.Fatalf("cue read as lane %q", got)
	}
	if out := Sheet(src, 1); !strings.Contains(out, "| G | D | Em | C |") {
		t.Fatalf("grid lost:\n%s", out)
	}
}

// Text is the band's own sheet without its metadata block: the real lyrics,
// section names and notes, for a personal link a lid ticked (W85) only.
func TestTextKeepsTheBandSheet(t *testing.T) {
	src := "Title: Rondje\nNotes: intern\nKey: Am\n\n[Couplet: zacht]\n> Toetsen: orgel\nAm      F\nlantaarn in de nacht\n\n\n[Refrein]\nfietsen naar huis\n"
	got := Text(src)
	want := "[Couplet: zacht]\n> Toetsen: orgel\nAm      F\nlantaarn in de nacht\n\n[Refrein]\nfietsen naar huis\n"
	if got != want {
		t.Fatalf("Text = %q, want %q", got, want)
	}
}

// The keys sound stays band text in every scat view, at most 40
// characters, but a cue that carries a sung line as written is dropped:
// the cue is no way around the scat.
func TestKeysCueCarriesNoLyricLine(t *testing.T) {
	src := "Title: Rondje\n[Couplet]\n> Toetsen: orgel, de haven is stil\nAm      F\nlantaarn in de nacht\nde haven is stil\n[Refrein]\n> Toetsen: Rhodes zacht\nfietsen naar huis\n"
	for name, out := range map[string]string{"scat": Render(src, 3), "chart": Chart(src)} {
		if strings.Contains(out, "haven") {
			t.Errorf("%s carries a lyric line in a cue:\n%s", name, out)
		}
		if !strings.Contains(out, "> Toetsen: Rhodes zacht") {
			t.Errorf("%s lost the plain keys cue:\n%s", name, out)
		}
	}
}

// The same case as web/src/song/cues.test.ts "renaming a name in cues touches only cue lines".
func TestRenameCueName(t *testing.T) {
	text := "[A]\n> Zang: Mila\nMila zingt hier\n> Zang: Mila en 2e stem\n{c: Zang: Mila}\n> Mila: lead\n"
	got, n := RenameCueName(text, "Mila", "Sam")
	want := "[A]\n> Zang: Sam\nMila zingt hier\n> Zang: Sam en 2e stem\n{c: Zang: Sam}\n> Mila: lead\n"
	if n != 3 || got != want {
		t.Fatalf("got %d %q", n, got)
	}
	if got, _ := RenameCueName(text, "mila", "lead"); strings.Split(got, "\n")[1] != "> Zang: lead" {
		t.Fatalf("role: %q", got)
	}
}
