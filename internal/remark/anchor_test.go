package remark

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// The golden cases are shared with web/src/song/remarkanchor.test.ts: the
// server places and moves anchors exactly as the app draws them.
type goldenCase struct {
	Name   string          `json:"name"`
	Old    string          `json:"old"`
	New    *string         `json:"new"`
	Anchor Anchor          `json:"anchor"`
	Lines  []LineTime      `json:"lines"`
	Moved  json.RawMessage `json:"moved"`
	Place  json.RawMessage `json:"place"`
}

func TestGolden(t *testing.T) {
	raw, err := os.ReadFile("../../testdata/remarkanchor/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var g struct {
		Texts map[string][]string `json:"texts"`
		Kinds map[string][]string `json:"kinds"`
		Cases []goldenCase        `json:"cases"`
	}
	if err := json.Unmarshal(raw, &g); err != nil {
		t.Fatal(err)
	}
	text := func(k string) string { return strings.Join(g.Texts[k], "\n") }
	same := func(t *testing.T, what string, got any, want json.RawMessage) {
		t.Helper()
		var w, h any
		json.Unmarshal(want, &w)
		b, _ := json.Marshal(got)
		json.Unmarshal(b, &h)
		if !reflect.DeepEqual(w, h) {
			t.Errorf("%s: got %s, want %s", what, b, want)
		}
	}
	for k, want := range g.Kinds {
		if got := scat.LineKinds(text(k)); !reflect.DeepEqual(got, want) {
			t.Errorf("kinds %s: got %v, want %v", k, got, want)
		}
	}
	for _, c := range g.Cases {
		t.Run(c.Name, func(t *testing.T) {
			a, src := &c.Anchor, text(c.Old)
			if c.New != nil {
				a = Reanchor(src, text(*c.New), c.Anchor)
				same(t, "moved", a, c.Moved)
				src = text(*c.New)
			}
			if a != nil && c.Place != nil {
				same(t, "place", PlaceOf(*a, src, c.Lines), c.Place)
			}
		})
	}
}

func TestSectionRow(t *testing.T) {
	src := "[Couplet]\nla\n\n[Refrein @1:02]\nda\n\n[Refrein]\nda"
	if r, ok := SectionRow(src, "couplet"); !ok || r != 0 {
		t.Fatalf("couplet: %d %v", r, ok)
	}
	if _, ok := SectionRow(src, "Refrein"); ok {
		t.Fatal("a doubled name has no row")
	}
}
