package scat

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestRhythmNotation(t *testing.T) {
	b, err := os.ReadFile("../../testdata/rhythm.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Line  string
		Music bool
		Marks []string
	}
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		if isChordLine(c.Line) != c.Music {
			t.Errorf("wrong class: %q", c.Line)
		}
		src := "[Intro]\n" + c.Line + "\n"
		for _, public := range []string{Render(src, 19), Chart(src)} {
			for _, mark := range c.Marks {
				if !strings.Contains(public, mark) {
					t.Errorf("lost %q in %q", mark, public)
				}
			}
			if !c.Music && strings.Contains(strings.ToLower(public), strings.ToLower(c.Line)) {
				t.Errorf("sung text in public chart: %q", public)
			}
			if strings.Contains(public, "voorzichtig") {
				t.Errorf("remark in %q", public)
			}
		}
	}
}

func TestRhythmPrivacy(t *testing.T) {
	src := "[Couplet]\nBas: zonder de brug\nG|-----|\nD|-----|\nA|-3---|\nE|-----|\n| HIT . . STOP |\nDe haven slaapt\n\nG\nStop\n\nAm\nA hit\n"
	for _, public := range []string{Render(src, 7), Chart(src)} {
		if strings.Count(public, "STOP") != 1 || strings.Count(public, "HIT") != 1 {
			t.Errorf("lost break: %q", public)
		}
		for _, word := range []string{"haven", "slaapt", "Stop", "A hit", "zonder", "brug"} {
			if strings.Contains(public, word) {
				t.Errorf("leaked %q in %q", word, public)
			}
		}
	}
	counts, _ := AlignmentShape(src)
	if len(counts) != 1 || counts[0] != 3 {
		t.Errorf("sung lines: %v", counts)
	}
}
