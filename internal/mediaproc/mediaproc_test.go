package mediaproc

import (
	"bufio"
	"bytes"
	"testing"
)

// The level files hold ceil(samples/spp) pairs; the last pair covers the
// remainder. The app checks uploaded peaks against exactly this.
func TestPeakPairs(t *testing.T) {
	for _, c := range []struct {
		n    int64
		spp  int
		want int64
	}{{0, 256, 0}, {1, 256, 1}, {256, 256, 1}, {257, 256, 2}, {16000, 4096, 4}} {
		var buf bytes.Buffer
		w := &peakWriter{spp: c.spp, w: bufio.NewWriter(&buf)}
		for i := int64(0); i < c.n; i++ {
			w.add(int16(i))
		}
		w.flush()
		w.w.Flush()
		if got := PeakPairs(c.n, c.spp); got != c.want || int64(buf.Len()) != 2*c.want {
			t.Errorf("%d/%d: pairs %d, bytes %d, want %d", c.n, c.spp, got, buf.Len(), c.want)
		}
	}
}
