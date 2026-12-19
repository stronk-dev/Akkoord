package server

import (
	"context"
	"io"
	"os"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// maxThumbFile caps how much of a peak file a thumbnail reads (the coarsest
// level: about 2 bytes per 4096 samples, so hours of audio fit).
const maxThumbFile = 1 << 20

// thumbs returns waveform thumbnails (store.ThumbOf) for recordings the
// caller already lists for this member: from the stored overview peaks, else
// from the coarsest multi-resolution peak file the server made (takes the
// server rendered have no overview). Missing or unreadable: no thumbnail.
func (s *server) thumbs(ctx context.Context, ws int64, ids []int64) map[int64][]int {
	out, files, err := s.st.PeakThumbs(ctx, ws, ids)
	if err != nil {
		return map[int64][]int{}
	}
	coarse := strconv.Itoa(peakLevels[len(peakLevels)-1])
	for _, id := range files {
		f, err := os.Open(s.derivedPath(id, "peaks."+coarse))
		if err != nil {
			continue
		}
		b, _ := io.ReadAll(io.LimitReader(f, maxThumbFile))
		f.Close()
		p := make([]int, len(b)-len(b)%2)
		for i := range p {
			p[i] = int(int8(b[i]))
		}
		if t := store.ThumbOf(p, store.ThumbBins); t != nil {
			out[id] = t
		}
	}
	return out
}
