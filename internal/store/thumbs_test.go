package store

import (
	"slices"
	"testing"
)

func TestThumbOf(t *testing.T) {
	if ThumbOf(nil, 40) != nil || ThumbOf([]int{0, 0, 0, 0}, 40) != nil {
		t.Fatal("silence or nothing has no thumbnail")
	}
	// Fewer pairs than bins: one bin per pair, the loudest absolute value.
	if got := ThumbOf([]int{-20, 10, 0, 127, -128, 0}, 40); !slices.Equal(got, []int{15, 98, 99}) {
		t.Fatalf("per pair: %v", got)
	}
	// More pairs than bins: each bin keeps its loudest pair.
	p := make([]int, 0, 200)
	for i := range 100 {
		p = append(p, 0, i)
	}
	got := ThumbOf(p, 10)
	if len(got) != 10 || got[0] != 9 || got[9] != 99 {
		t.Fatalf("binned: %v", got)
	}
}
