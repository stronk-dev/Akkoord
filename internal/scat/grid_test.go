package scat

import (
	"reflect"
	"testing"
)

// Held bars ("%") and beat dots ("| Am . . F |") keep a grid line a chord
// line, so the server counts the same sung lines as the client.
func TestGridTokensAreChordLines(t *testing.T) {
	for _, l := range []string{"| G | % |", "| Am . . F |", "E7 | Am F | G . . C | x2", "| G | % | % | C |"} {
		if !isChordLine(l) {
			t.Errorf("%q is no chord line", l)
		}
	}
	body := "[Intro]\n| G | % | Am . . F |\n\n[Couplet]\n| G | % |\neen regel\nnog een regel\n"
	counts, _ := AlignmentShape(body)
	if !reflect.DeepEqual(counts, []int{0, 2}) {
		t.Errorf("counts %v, want [0 2]", counts)
	}
	// The chart keeps both grid lines, held bars and dots, and drops the words.
	if got := Chart(body); got != "[Intro]\n|  G  |  %  |  Am  .  .  F  |\n\n[Couplet]\n|  G  |  %  |\n" {
		t.Errorf("chart %q", got)
	}
}

// Tab staves are classified like parse.ts tabRows: nameless and spaced staves
// only in a run of four or more lines, palm-mute lines beside a staff.
func TestTabRows(t *testing.T) {
	lines := []string{
		"e|--3--|", // named: always
		"",
		"|-----0-----|",
		"|---1---1---|",
		"|-2-------2-|",
		"|-----------|",
		"PM------",
		"",
		"|---3---|", // a lone nameless line is no staff
		"",
		"e  --------0--", // three spaced lines are too few
		"B  ------1----",
		"G  ----2------",
		"zomaar tekst",
	}
	want := []int{1, 0, 1, 1, 1, 1, 2, 0, 0, 0, 0, 0, 0, 0}
	if got := tabRows(lines); !reflect.DeepEqual(got, want) {
		t.Errorf("tabRows %v, want %v", got, want)
	}
	body := "[Riff]\n|-----0-----|\n|---1---1---|\n|-2-------2-|\n|-----------|\n[Couplet]\nla la\n|---3---|\n"
	counts, _ := AlignmentShape(body)
	if !reflect.DeepEqual(counts, []int{0, 2}) {
		t.Errorf("counts %v, want [0 2]", counts)
	}
	if got := LyricLines(body); !reflect.DeepEqual(got, []string{"la la", "|---3---|"}) {
		t.Errorf("lyric lines %q", got)
	}
}
