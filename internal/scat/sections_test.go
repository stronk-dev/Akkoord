package scat

import (
	"strings"
	"testing"
)

// A header is band text: on every public rendering it keeps only its known
// type plus a number, any other name becomes "Deel n" (hard rule 1).
func TestSectionNamesNeverLeak(t *testing.T) {
	src := "Title: Rondje\nOrder: Intro, Refrein: zing de nacht, Couplet 2 (de boot vaart weg), Lantaarn in de haven, Refrein: zing de nacht, Pre-chorus: hold me close\n" +
		"[Intro]\n| C | G |\n" +
		"[Refrein: zing de nacht @1:02]\nAm      F\nlantaarn in de nacht\n" +
		"[Couplet 2 (de boot vaart weg)]\nC       G\nmarmer op de stoep\n" +
		"[Lantaarn in de haven]\nC       G\nstille straat\n" +
		"[Refrein: zing de nacht]\n" +
		"[Pre-chorus: hold me close]\nF\nlaat maar gaan\n" +
		"[Briefje aan Merel]\n| F |\n"
	for _, got := range []string{Render(src, 3), Sheet(src, 3), Chart(src)} {
		low := strings.ToLower(got)
		for _, bad := range []string{"zing", "nacht", "boot", "vaart", "weg", "lantaarn", "haven", "hold", "close", "briefje", "merel", "@1:02"} {
			if strings.Contains(low, bad) {
				t.Errorf("public sheet contains %q:\n%s", bad, got)
			}
		}
		for _, ok := range []string{"[Intro]", "[Refrein]", "[Couplet 2]", "[Deel 1]", "[Pre-chorus]", "[Deel 2]"} {
			if !strings.Contains(got, ok) {
				t.Errorf("public sheet lacks %s:\n%s", ok, got)
			}
		}
	}
	if got := Render(src, 3); !strings.Contains(got, "Order: Intro, Refrein, Couplet 2, Deel 1, Refrein, Pre-chorus\n") {
		t.Errorf("Order: not rewritten through the same names:\n%s", got)
	}
}

func TestSectionNameMapping(t *testing.T) {
	n := newSectionNames()
	for _, c := range []struct{ in, want string }{
		{"Couplet 1", "Couplet 1"},
		{"verse 2:", "Verse 2"},
		{"REFREIN", "Refrein"},
		{"Refrein: alles wat ik wil", "Refrein 2"}, // a second, different chorus keeps its own name
		{"refrein", "Refrein"},                     // same key as REFREIN
		{"Pre-refrein", "Pre-refrein"},
		{"V1", "V1"},
		{"pc", "PC"},
		{"Intros en zo", "Deel 1"},
		{"Bridgetown", "Deel 2"},
		{"Solo @2:10", "Solo"},
		{"Bridge", "Bridge"},
	} {
		if got := n.name(c.in); got != c.want {
			t.Errorf("%q -> %q, want %q", c.in, got, c.want)
		}
	}
}

// The public name depends only on the type word, number and order: two songs
// whose free header text differs get the same scat.
func TestSectionNamesDependOnlyOnStructure(t *testing.T) {
	a := "Title: X\n[Refrein: zing de nacht]\nAm\nlantern window\n[Waar de rivier stroomt]\nC\nquiet oak\n"
	b := "Title: X\n[Refrein: kom maar thuis]\nAm\nmonkeys pillow\n[Anders dan gisteren]\nC\nbrief ash\n"
	if Render(a, 9) != Render(b, 9) {
		t.Fatalf("header text changed the scat:\n%s\n---\n%s", Render(a, 9), Render(b, 9))
	}
}
