package store

import "testing"

// A session chapter's clock starts at the chapter and skips its cuts.
func TestRemarkClockOfChapter(t *testing.T) {
	c := remarkClock{start: 100, end: 200, cuts: []PracticeSkip{{Start: 120, End: 130}}}
	for _, x := range []struct {
		t, want float64
		ok      bool
	}{{100, 0, true}, {110, 10, true}, {125, 20, true}, {140, 30, true}, {90, 0, false}, {210, 0, false}} {
		got, ok := c.toClock(x.t)
		if ok != x.ok || (ok && got != x.want) {
			t.Fatalf("toClock(%v) = %v %v, want %v %v", x.t, got, ok, x.want, x.ok)
		}
	}
}
