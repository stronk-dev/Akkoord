package scat

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestLanePrivacy(t *testing.T) {
	for name, makeText := range map[string]func(string) string{
		"public": func(src string) string { return Render(src, 19) },
		"sheet":  func(src string) string { return Sheet(src, 19) },
		"chart":  Chart,
	} {
		t.Run(name, func(t *testing.T) {
			source := "[Refrein]\nBass riff: avondzon\nG|---3----|\n> avondzon\nDrums: avondzon\nHH|x-x-x-x-|\nSD|--o---o-|\nBD|o---o---| x4\nBlazers: avondzon\n| F# A B . | G . . . |"
			out := makeText(source)
			if other := makeText(strings.ReplaceAll(source, "avondzon", "bomen bij de haven")); out != other {
				t.Fatalf("remark or prose changes output:\n%q\n%q", out, other)
			}
			for _, part := range []string{"Bas:\nG|---3----|", "Drums:\nHH|x-x-x-x-|", "BD|o---o---| x4", "Blazers:\n| F#"} {
				if !strings.Contains(out, part) {
					t.Errorf("missing notation %q in %q", part, out)
				}
			}
			for _, in := range []string{
				"Bijnaam: avondzon\nHH|x---|",
				"Bas avondzon:\nG|--3--|",
				"Bas: avondzon\nZing avondzon",
				"Zang 42: avondzon\n| C G . . |",
				"Drums: avondzon\nHH|--avondzon--|",
				"Bas: avondzon\nG|--3--|\n> avondzon\nSD|avondzon",
			} {
				got := strings.ToLower(makeText("[Refrein]\n" + in))
				if strings.Contains(got, "avondzon") || strings.Contains(got, "bijnaam") {
					t.Errorf("private text survived: %q", got)
				}
			}
		})
	}
}

// TestLaneCases runs testdata/lanes/cases.json, shared with
// web/src/song/lanes.test.ts, so both sides end a lane at the same line
// and a sung line after a lane stays sung.
func TestLaneCases(t *testing.T) {
	b, err := os.ReadFile("../../testdata/lanes/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Cases []struct {
			Name  string
			Text  []string
			Lanes [][3]any
			Sung  []string
		}
	}
	if err := json.Unmarshal(b, &file); err != nil {
		t.Fatal(err)
	}
	header := func(l string) (string, bool) {
		if m := reHeader.FindStringSubmatch(l); m != nil {
			return strings.TrimSpace(m[1]), true
		}
		return "", false
	}
	for _, c := range file.Cases {
		t.Run(c.Name, func(t *testing.T) {
			lines := append([]string(nil), c.Text...)
			tabs := tabRows(lines)
			var got, want []string
			for _, r := range laneRanges(lines, tabs, header) {
				got = append(got, fmt.Sprint(r.name, r.row, r.end))
			}
			for _, l := range c.Lanes {
				want = append(want, fmt.Sprint(l[0], int(l[1].(float64)), int(l[2].(float64))))
			}
			if strings.Join(got, ";") != strings.Join(want, ";") {
				t.Fatalf("lanes %v, want %v", got, want)
			}
			cleanLanes(lines, tabs, header)
			for _, s := range c.Sung {
				row := slices.Index(c.Text, s)
				if k := kind(lines, tabs, row, header); k != "lyric" && k != "paired" || lines[row] != s {
					t.Errorf("%q reads as %s (%q), want a sung line", s, k, lines[row])
				}
			}
			out := Render(strings.Join(c.Text, "\n"), 7)
			for _, s := range c.Sung {
				if strings.Contains(out, s) {
					t.Errorf("lyric %q copied into scat", s)
				}
			}
		})
	}
}
