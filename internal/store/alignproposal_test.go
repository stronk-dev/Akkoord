package store

import (
	"math"
	"testing"
)

func TestPerformanceProposal(t *testing.T) {
	a := make([]float64, 240)
	for _, start := range []int{20, 60, 140, 180} {
		for i := start; i < start+22; i++ {
			a[i] = .7
		}
	}
	p := suggestPerformance([][]int{{6, 6}, {6, 6}}, a, .05, 12, true)
	if len(p) != 2 || !validAlignment(p, []int{2, 2}, 12) {
		t.Fatalf("invalid path %+v", p)
	}
	for i, x := range []float64{1, 3, 7, 9} {
		if math.Abs(p[i/2].Lines[i%2]-x) > .15 {
			t.Fatalf("missed entrance at %.2f: %+v", x, p)
		}
	}
	if len(p[0].Ends) != 2 || p[0].Ends[1] > 4.2 {
		t.Fatalf("sang across solo %+v", p)
	}
	if suggestPerformance([][]int{{6}}, make([]float64, 40), .05, 2, false) != nil {
		t.Fatal("silence is not a timing")
	}
	if p := suggestPerformance([][]int{{}, {}}, a, .05, 12, false); len(p) != 2 || len(p[0].Lines) > 0 {
		t.Fatal("instrumental", p)
	}
}
