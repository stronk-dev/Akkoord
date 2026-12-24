package scat

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode"
)

var update = flag.Bool("update", false, "rewrite testdata/scat golden files")

const dir = "../../testdata/scat"

// songs: the scat test songs plus the parser's, all original or public domain
// (see testdata/songs/README.md).
func songs() []string {
	a, _ := filepath.Glob(filepath.Join(dir, "*.txt"))
	b, _ := filepath.Glob(filepath.Join(dir, "../songs/*.txt"))
	var out []string
	for _, f := range append(a, b...) {
		if !strings.HasSuffix(f, ".scat.txt") {
			out = append(out, f)
		}
	}
	return out
}

func TestGolden(t *testing.T) {
	n := 0
	for _, f := range songs() {
		n++
		src, _ := os.ReadFile(f)
		got := Render(string(src), 42)
		gold := filepath.Join(dir, strings.TrimSuffix(filepath.Base(f), ".txt")+".scat.txt")
		if *update {
			os.WriteFile(gold, []byte(got), 0o644)
			continue
		}
		want, err := os.ReadFile(gold)
		if err != nil {
			t.Fatalf("%s: %v (run go test ./internal/scat -update)", gold, err)
		}
		if got != string(want) {
			t.Errorf("%s differs from golden:\n%s", f, got)
		}
	}
	if n < 6 {
		t.Fatalf("only %d golden songs", n)
	}
}

// sungWords: every word of three or more letters on the lyric lines and notes
// of a song (headers, metadata, chord, tab and label lines excluded).
func sungWords(src string) map[string]bool {
	words := map[string]bool{}
	lines := strings.Split(src, "\n")
	inBody := false
	for _, l := range lines {
		if reHeader.MatchString(l) {
			inBody = true
			continue
		}
		if !inBody || isChordLine(l) || reTab.MatchString(l) || reLabel.MatchString(l) {
			continue
		}
		// A vocal part cue keeps only its role words; a singer's name is private.
		if t, ok := noteText(l); ok {
			if c, ok := partCue(t); ok && c.part == "vocals" {
				for _, v := range c.voices {
					if name, ok := strings.CutPrefix(v, "name:"); ok {
						for _, w := range strings.FieldsFunc(name, func(r rune) bool { return !unicode.IsLetter(r) }) {
							words[w] = true
						}
					}
				}
				continue
			}
		}
		// In a part marker only the vocabulary word is public. Count every
		// word after the colon (including quoted lyrics) as private.
		if laneName(l) != "" {
			_, l, _ = strings.Cut(l, ":")
		}
		for _, w := range strings.FieldsFunc(strings.ToLower(l), func(r rune) bool { return !unicode.IsLetter(r) }) {
			if len([]rune(w)) >= 3 {
				words[w] = true
			}
		}
	}
	return words
}

func outWords(s string) []string {
	return strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) })
}

func TestNoLyricWordSurvives(t *testing.T) {
	for _, f := range songs() {
		b, _ := os.ReadFile(f)
		src := string(b)
		sung := sungWords(src)
		for seed := uint64(0); seed < 50; seed++ {
			out := Render(src, seed)
			// The body: everything from the first section on (the title may be a lyric hook and is public).
			body := out
			if i := strings.Index(out, "\n["); i >= 0 {
				body = out[i:]
			}
			for _, w := range outWords(body) {
				if sung[w] {
					t.Fatalf("%s seed %d: lyric word %q in scat:\n%s", f, seed, w, out)
				}
			}
		}
	}
}

func TestImportTimesStayPrivate(t *testing.T) {
	body := "Title: Rondje\n[Couplet]\n| C | G |\n  Lampen aan\n"
	if Render("Line times: 7.234 8.937\nWord times: abc:400:0@200 -\nTempo map: 0:00=90 1:10=114\nVocal parts: Couplet\n"+body, 7) != Render(body, 7) {
		t.Fatal("line timing metadata affected the public song")
	}
}

func TestDropsNotesAndPrivateMeta(t *testing.T) {
	src, _ := os.ReadFile(filepath.Join(dir, "nachtbus.txt"))
	out := Render(string(src), 7)
	for _, bad := range []string{"zachter", "spelen", "iedereen", "gitaar", "drums", "Joris", "Merel", "example.invalid", "Oefenen", "stil", ">", "{c"} {
		if strings.Contains(out, bad) {
			t.Errorf("scat contains %q:\n%s", bad, out)
		}
	}
	for _, ok := range []string{"Title: Nachtbus naar huis", "Artist: De Testband", "Key: Em", "Tempo: 104", "Capo: 2", "Order: Couplet, Refrein, Brug, Refrein", "Em  022000", "[Brug]", "| Em | C | G | D |  x2", "e|-----0---------|", "Solo"} {
		if !strings.Contains(out, ok) {
			t.Errorf("scat lacks %q:\n%s", ok, out)
		}
	}
}

// Kanttekeningen (">> …" under a header or line, also as ChordPro {c: >> …}) are band-only like
// "> notes": the scat drops them, and the rest scats as if they were never there.
func TestDropsKanttekeningen(t *testing.T) {
	body := "Title: Rondje\n[Refrein]\n%sAm      F\nlantaarn in de nacht\n%s| C | G |\n%s"
	with := fmt.Sprintf(body, ">> Fuzz aan, ingetogen\n", ">> samen stoppen\n", "{c: >> laat ringen}\n")
	out := Render(with, 5)
	for _, got := range []string{out, Sheet(with, 5), Chart(with)} {
		for _, bad := range []string{"Fuzz", "ingetogen", "samen", "stoppen", "ringen", ">", "{c"} {
			if strings.Contains(got, bad) {
				t.Errorf("public sheet contains %q:\n%s", bad, got)
			}
		}
	}
	if out != Render(fmt.Sprintf(body, "", "", ""), 5) {
		t.Errorf("kanttekeningen changed the scat:\n%s", out)
	}
}

// A run of lines with a kanttekening (">> text {" … ">> }") and a comment
// after a header ("[Refrein] fuzz aan") are band text too: the scat keeps the
// header's name and drops the rest, as if they were never there.
func TestDropsRunsAndHeaderComments(t *testing.T) {
	body := "Title: Rondje\n[Refrein]%s\n%sAm      F\nlantaarn in de nacht\nC       G\nmarmer op de stoep\n%s"
	with := fmt.Sprintf(body, " fuzz aan, ingetogen", ">> samen stoppen {\n", ">> }\n")
	out := Render(with, 5)
	for _, got := range []string{out, Sheet(with, 5), Chart(with)} {
		if !strings.Contains(got, "[Refrein]") {
			t.Errorf("public sheet lost the header:\n%s", got)
		}
		for _, bad := range []string{"fuzz", "ingetogen", "samen", "stoppen", ">", "}"} {
			if strings.Contains(got, bad) {
				t.Errorf("public sheet contains %q:\n%s", bad, got)
			}
		}
	}
	if out != Render(fmt.Sprintf(body, "", "", ""), 5) {
		t.Errorf("a run or header comment changed the scat:\n%s", out)
	}
	// "[Am] words" stays an inline chord line, never a header.
	if headerMatcher.MatchString(headerMatcher{}, "[Am] lantaarn") || !reHeader.MatchString("[Refrein] fuzz aan") {
		t.Error("header comment matching is off")
	}
}

// Same syllable/word profile, same structure, same seed: same scat, whatever the words.
func TestDependsOnlyOnProfile(t *testing.T) {
	a := "Title: X\n[Verse]\nAm      F\nlantern window marble\nC\nquiet oak\nlantern window marble\n"
	b := "Title: X\n[Verse]\nAm      F\nmonkeys pillow butter\nC\nbrief ash\nmonkeys pillow butter\n"
	if Render(a, 3) != Render(b, 3) {
		t.Fatalf("different scat for equal profiles:\n%s\n---\n%s", Render(a, 3), Render(b, 3))
	}
	if Render(a, 3) == Render(a, 4) {
		t.Fatal("seed has no effect")
	}
}

func TestRepetition(t *testing.T) {
	src := "[Chorus]\nC     G\nhold the line, hold on\nAm    F\nanother line here now\n[Verse]\nsomething different\n[Chorus]\nC        G\nHold the line,  hold on!\nAm    F\nanother line here now\n"
	out := Render(src, 9)
	secs := strings.Split(out, "\n[")
	if len(secs) != 3 {
		t.Fatalf("sections: %q", out)
	}
	lyr := func(s string) []string {
		var l []string
		for _, x := range strings.Split(s, "\n")[1:] {
			if x != "" && !isChordLine(x) {
				l = append(l, strings.Join(strings.Fields(x), " "))
			}
		}
		return l
	}
	c1, c2 := lyr(secs[0]), lyr(secs[2])
	if strings.Join(c1, "|") != strings.Join(c2, "|") {
		t.Fatalf("repeated chorus scats differently:\n%s", out)
	}
	if c1[0] == c1[1] {
		t.Fatalf("different lines got the same scat:\n%s", out)
	}
}

// Chords stay over the same syllable index, and never collide.
func TestChordAlignment(t *testing.T) {
	chords := "C        Am          Fmaj7       G7sus4"
	lyric := "Wandelen langs het water, de zon gaat"
	c, s := pair(chords, lyric, false, 1)
	// Syllable columns in the scat line.
	var cols []int
	r := []rune(s)
	for i := range r {
		if r[i] != ' ' && r[i] != '-' && (i == 0 || r[i-1] == ' ' || r[i-1] == '-') {
			cols = append(cols, i)
		}
	}
	src := lyricWords(lyric, false)
	var scols []int
	for _, w := range src {
		scols = append(scols, w.cols...)
	}
	if len(cols) != len(scols) {
		t.Fatalf("syllables: scat %d, lyric %d (%q)", len(cols), len(scols), s)
	}
	idx := func(cs []int, col int) int {
		for i, x := range cs {
			if x == col {
				return i
			}
		}
		return -1
	}
	toks, orig := tokenize(c), tokenize(chords)
	if len(toks) != len(orig) {
		t.Fatalf("chords lost: %q", c)
	}
	for i := range toks {
		if toks[i].text != orig[i].text {
			t.Fatalf("chord %d changed: %q", i, c)
		}
		if a, b := idx(scols, orig[i].col), idx(cols, toks[i].col); a != b || a < 0 {
			t.Errorf("chord %s on syllable %d, scat puts it on %d\n%s\n%s", toks[i].text, a, b, c, s)
		}
		if i > 0 && toks[i].col <= toks[i-1].col+len(toks[i-1].text) {
			t.Errorf("chords collide: %q", c)
		}
	}

	// Narrow syllables under wide chords: the scat line is padded, alignment holds.
	c, s = pair("Cmaj7#11 Dm7b5 G13", "a        b     c", false, 1)
	for i, tk := range tokenize(c) {
		if got := []rune(s)[tk.col]; got == ' ' || got == '-' || (i > 0 && []rune(s)[tk.col-1] != ' ' && []rune(s)[tk.col-1] != '-') {
			t.Errorf("chord %s not at a syllable start:\n%s\n%s", tk.text, c, s)
		}
	}
	// Chords before and after the text keep their place.
	c, _ = pair("D     G         A", "      hey there", false, 1)
	if tokenize(c)[0].col != 0 || len(tokenize(c)) != 3 {
		t.Errorf("lead/trail chords: %q", c)
	}
}

func TestSyllables(t *testing.T) {
	for _, tc := range []struct {
		line string
		en   bool
		n    int
	}{
		{"zomerregen", false, 4},
		{"de stoep is warm", false, 4},
		{"lijn tuin goed oud ouder", false, 6},
		{"piano radio", false, 6},
		{"beëindigen ruïne", false, 7},
		{"make love time", true, 3},
		{"table little", true, 4},
		{"makes places loved wanted", true, 6},
		{"you yeah nation", true, 4},
		{"hmm 1999 & -", false, 2},
		{"lange zoete", false, 4},
	} {
		if got := Syllables(tc.line, tc.en); got != tc.n {
			t.Errorf("%q: %d syllables, want %d", tc.line, got, tc.n)
		}
	}
	if !english([]string{"the water and you"}) || english([]string{"de stoep is warm en ik"}) {
		t.Error("language guess")
	}
}

func TestParserParity(t *testing.T) {
	for _, s := range []string{"Am", "C#m7b5", "Bb/D", "(G)", "Cmaj7", "Ddim", "Co7", "E7sus4"} {
		if !isChord(s) {
			t.Errorf("%s should be a chord", s)
		}
	}
	for _, s := range []string{"Go", "Do", "As", "Bee", "da", "Am7x"} {
		if isChord(s) {
			t.Errorf("%s should not be a chord", s)
		}
	}
	if !isChordLine("| Am7  | Dmaj7 | Am7 | E7sus4 |  x2") || isChordLine("A day in the life") || !isChordLine("G   D   (mute)  C") {
		t.Error("chord lines")
	}
}

// Provider ids, the lookup switch and link labels are band-only metadata:
// scat drops them, and alignment sees a labelled link by its URL alone.
func TestSourceKeysStayInTheBand(t *testing.T) {
	src := "Valse Wals\nISRC: NLXYZ2600001\nMusicBrainz: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\nBronnen: geen\n" +
		"Link: https://www.youtube.com/watch?v=abcdefghijk · live\nhttps://www.deezer.com/track/77 · studio\n\n[Couplet]\nC     G\nla la la\n"
	out := Render(src, 7)
	for _, leak := range []string{"NLXYZ", "aaaaaaaa", "geen", "deezer", "youtube", "live", "studio", "Bronnen", "ISRC"} {
		if strings.Contains(out, leak) {
			t.Fatalf("scat carries %q:\n%s", leak, out)
		}
	}
	if !strings.HasPrefix(out, "Title: Valse Wals\n") {
		t.Fatal(out)
	}
	_, links := AlignmentShape(src)
	if strings.Join(links, " ") != "https://www.youtube.com/watch?v=abcdefghijk https://www.deezer.com/track/77" {
		t.Fatal(links)
	}
}

// The band's sheet layout is a known field, so it is not taken for a free
// title line, and it stays out of scat like other band-only metadata.
func TestLayoutStaysInTheBand(t *testing.T) {
	for _, line := range []string{"Opmaak: 2 pagina's · akkoorden 120%", "Layout: 1 page"} {
		src := "Title: Valse Wals\n" + line + "\n\n[Couplet]\nC     G\nla la la\n"
		out := Render(src, 7)
		for _, leak := range []string{"Opmaak", "Layout", "pagina", "page", "akkoorden"} {
			if strings.Contains(out, leak) {
				t.Fatalf("scat carries %q:\n%s", leak, out)
			}
		}
		if !strings.HasPrefix(out, "Title: Valse Wals\n") {
			t.Fatal(out)
		}
	}
}

// Versieringen suggested in the grip table ("Am  x02210  + B3", "C  + B1") are band text: the
// scat keeps the grip, drops the "+" part, and never takes such a line for the title.
func TestDropsVersieringen(t *testing.T) {
	body := "[Refrein]\nAm      F\nlantaarn in de nacht\n"
	out := Render("Am  x02210  + B3 G0\nC  + B1\n"+body, 5)
	if !strings.Contains(out, "Am  x02210") || strings.Contains(out, "+") || strings.Contains(out, "B3") || strings.Contains(out, "B1") {
		t.Fatalf("versieringen leaked or grip lost:\n%s", out)
	}
	if out != Render("Am  x02210\n"+body, 5) {
		t.Fatal("versieringen changed the public song")
	}
	if got := LyricLines("C  + B1\n" + body); len(got) != 1 || got[0] != "lantaarn in de nacht" {
		t.Fatalf("lyric lines: %q", got)
	}
}
