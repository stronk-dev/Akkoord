package store

import "testing"

// A band export writes drawers as person keys and an import reads them as its
// own seats; a drawer not in the map is dropped, a stroke without one stays.
func TestMapInkAuthors(t *testing.T) {
	in := `[{"id":"x","a":7},{"id":"y","a":9},{"id":"z"}]`
	got := MapInkAuthors(in, func(a int64) int64 { return map[int64]int64{7: 3}[a] })
	if got != `[{"a":3,"id":"x"},{"id":"y"},{"id":"z"}]` {
		t.Fatalf("mapped = %s", got)
	}
	if MapInkAuthors(`[{"id":"z"}]`, func(int64) int64 { return 1 }) != `[{"id":"z"}]` {
		t.Fatal("no drawers: unchanged")
	}
}
