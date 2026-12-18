package scat

import (
	"strings"
	"testing"
)

// A chord chart keeps the structure and the chords and drops every sung
// line, also its scat. Remarks that could be words go too.
func TestChart(t *testing.T) {
	src := "Title: Kadelicht\nKey: G\nNotes: geheime aantekening\n\n[Couplet]\nG        D (mute)\nvlinderkoorts in de stille straat\nEm   C\nmaanlicht over het plein\nzonder akkoord gezongen\n\n[Refrein]\n| G | D | Em | C |\n> een notitie\n"
	got := Chart(src)
	want := "[Couplet]\nG  D\nEm  C\n\n[Refrein]\n|  G  |  D  |  Em  |  C  |\n"
	if got != want {
		t.Fatalf("Chart =\n%q\nwant\n%q", got, want)
	}
	for _, no := range []string{"vlinder", "straat", "maanlicht", "zonder", "geheime", "notitie", "mute", "Kadelicht", "da", "doo"} {
		if strings.Contains(got, no) {
			t.Fatalf("chart carries %q", no)
		}
	}
}

func TestTransposeChart(t *testing.T) {
	for _, c := range []struct {
		sym  string
		n    int
		flat bool
		want string
	}{
		{"C", 2, false, "D"}, {"Am7", 3, false, "Cm7"}, {"D/F#", 1, true, "Eb/G"}, {"(G)", -2, false, "(F)"},
		{"Bb", 2, false, "C"}, {"F#m", 1, false, "Gm"}, {"N.C.", 3, false, "N.C."}, {"Cmaj7", 12, false, "Cmaj7"},
	} {
		if got := TransposeChord(c.sym, c.n, c.flat); got != c.want {
			t.Errorf("TransposeChord(%q, %d) = %q, want %q", c.sym, c.n, got, c.want)
		}
	}
	if got := TransposeChart("[Intro]\n|G  D|\nda-da doo\nC    Am\n", 2, false); got != "[Intro]\n|A  E|\nda-da doo\nD    Bm\n" {
		t.Fatalf("TransposeChart = %q", got)
	}
	if got := TransposeChart("C D\n", 1, false); got != "C# D#\n" {
		t.Fatalf("pushes = %q", got)
	}
	for k, want := range map[string]string{"G": "A", "C": "D", "D": "E", "Am": "Bm", "F": "G"} {
		if got := TransposeKey(k, 2); got != want {
			t.Errorf("TransposeKey(%q, 2) = %q, want %q", k, got, want)
		}
	}
	if got := TransposeKey("C", 3); got != "Eb" {
		t.Errorf("TransposeKey(C, 3) = %q", got)
	}
}
