package scat

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

// The same source coordinates and optional fields as the browser parser.
// Rows in these fixtures include section headers. The end row is exclusive.
type goldenPart struct {
	Part        string
	Row, End, N int
	Anchor      *int
	Spec        string
	Strings     []string
	Ref         string
	Times       int
}
type goldenSection struct {
	Title  string
	Lanes  []goldenPart
	Shared []int
}
type goldenSong struct {
	Sections []goldenSection
	Warnings []int
}

func laneShape(t *testing.T, src string) goldenSong {
	lines := strings.Split(src, "\n")
	header := func(l string) (string, bool) {
		if m := reHeader.FindStringSubmatch(l); m != nil {
			return m[1], true
		}
		return "", false
	}
	lanes, warnings := scanLanes(lines, tabRows(lines), header)
	song := goldenSong{Warnings: append([]int{}, warnings...)}
	var sec *goldenSection
	for i := 0; i < len(lines); i++ {
		if title, ok := header(lines[i]); ok {
			song.Sections = append(song.Sections, goldenSection{Title: title, Lanes: []goldenPart{}, Shared: []int{}})
			sec = &song.Sections[len(song.Sections)-1]
		} else if len(lanes) > 0 && lanes[0].row == i {
			r := lanes[0]
			lanes = lanes[1:]
			p := goldenPart{Part: r.name, Row: r.row, End: r.end, N: r.n, Spec: r.spec.text, Strings: r.strings, Ref: r.ref, Times: r.times}
			if r.anchor >= 0 {
				p.Anchor = &r.anchor
			}
			if sec == nil {
				t.Fatalf("part before first section at %d", i)
			}
			sec.Lanes = append(sec.Lanes, p)
			i = r.end - 1
		} else if sec != nil && strings.TrimSpace(lines[i]) != "" {
			sec.Shared = append(sec.Shared, i)
		}
	}
	return song
}

func TestLaneGoldens(t *testing.T) {
	paths, err := filepath.Glob("../../testdata/lanes/[0-9][0-9]-*.golden.json")
	if err != nil || len(paths) < 23 {
		t.Fatalf("expected 23 part fixtures, got %d: %v", len(paths), err)
	}
	for i, path := range paths {
		base := strings.TrimSuffix(path, ".golden.json")
		name := filepath.Base(base)
		if !strings.HasPrefix(name, fmt.Sprintf("%02d-", i+1)) {
			t.Fatalf("missing fixture %d", i+1)
		}
		t.Run(name, func(t *testing.T) {
			read := func(file string) []byte {
				b, err := os.ReadFile(file)
				if err != nil {
					t.Fatal(err)
				}
				return b
			}
			src := string(read(base + ".txt"))
			var want goldenSong
			if err := json.Unmarshal(read(path), &want); err != nil {
				t.Fatal(err)
			}
			got := laneShape(t, src)
			if !reflect.DeepEqual(got, want) {
				b, _ := json.Marshal(got)
				t.Errorf("wrong part structure: %s", b)
			}
			if strings.HasPrefix(name, "01-") || strings.HasPrefix(name, "19-") {
				out := Render(src, 19)
				gold := base + ".scat.txt"
				if *update {
					if err := os.WriteFile(gold, []byte(out), 0644); err != nil {
						t.Fatal(err)
					}
				} else if out != string(read(gold)) {
					t.Errorf("scat differs:\n%s", out)
				}
			}
		})
	}
}

func TestPartNotationPrivacy(t *testing.T) {
	source := "[Intro]\nBas (3 BEA): Riff Stad\n|-----|\n|---3-|\n|-----|\nTHE SHEET\n[Refrein]\nBas: Riff Stad x2\n"
	for _, out := range []string{Render(source, 19), Sheet(source, 19), Chart(source)} {
		if !strings.Contains(out, "Bas (3 BEA):\n|-----|") || strings.Contains(out, "Stad") || strings.Contains(out, "THE") || strings.Count(out, "Bas") != 1 {
			t.Fatalf("spec, remark or reference: %q", out)
		}
	}
	if counts, _ := AlignmentShape(source); !slices.Equal(counts, []int{1, 0}) {
		t.Errorf("sung lines: %v", counts)
	}
	if got := Render("[Intro]\nBas (avondzon):\nG|---3---|", 19); strings.Contains(got, "avondzon") {
		t.Fatal(got)
	}
	if timingLine("THE SHEET") || !timingLine("Q. E E Q") {
		t.Fatal("rhythm token boundaries")
	}
}
