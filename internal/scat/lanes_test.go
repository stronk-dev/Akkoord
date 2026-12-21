package scat

import (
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
			source := "[Refrein]\nBass riff: avondzon\nG|---3----|\navondzon\nDrums: avondzon\nHH|x-x-x-x-|\nSD|--o---o-|\nBD|o---o---| x4\nBlazers: avondzon\n| F# A B . | G . . . |"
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
