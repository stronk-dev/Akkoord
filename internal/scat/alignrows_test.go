package scat

import (
	"reflect"
	"testing"
)

// The rows an alignment's line times stand for: per section in arranged
// order, the sung lines only (no chords, tabs, labels or notes).
func TestAlignmentRows(t *testing.T) {
	body := "Title: Zoutwater\nOrder: Couplet, Refrein, Couplet\n\n[Couplet]\nAm      F\nde zee is zout\nhet water koud\n\n[Refrein]\nC   G\nla la la\n> langer aanhouden\nna na na\n"
	got := AlignmentRows(body)
	want := [][]int{{5, 6}, {10, 12}, {5, 6}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("rows %v, want %v", got, want)
	}
	counts, _ := AlignmentShape(body)
	for i, r := range got {
		if len(r) != counts[i] {
			t.Fatalf("section %d: %d rows for %d sung lines", i, len(r), counts[i])
		}
	}
}
