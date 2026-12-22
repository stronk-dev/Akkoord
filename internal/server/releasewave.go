package server

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Only the released asset contributes peaks. A chapter never inherits
// the parent session waveform, even while its own render is pending.
func (s *server) releaseWavePath(c releaseCtx) string {
	if c.video.ID != 0 && s.media != nil {
		data, _ := os.ReadFile(s.media.Path(releaseSound(c.video) + ".peaks"))
		c.take.Peaks, c.rec.Peaks = data, data
	} else if c.x.Account == 0 && c.rec.ID != 0 && c.rec.PeakRate > 0 && s.recDir != "" {
		for i := len(peakLevels) - 1; i >= 0; i-- {
			spp := peakLevels[i]
			if i > 0 && c.rec.Duration*float64(c.rec.PeakRate)/float64(spp) < 240 {
				continue
			}
			// The coarsest level is under 30 KiB per hour. Use a
			// denser level only for clips shorter than one minute.
			data, err := os.ReadFile(s.derivedPath(c.rec.ID, "peaks."+strconv.Itoa(spp)))
			if err != nil || len(data) < 2 {
				continue
			}
			c.rec.Peaks, _ = json.Marshal(overview(data, 240))
			break
		}
	}
	return releaseWave(c)
}

// Video playback already makes an audio derivative. Keep a small overview
// next to that specific file. Removing the media removes both derivatives.
func (s *server) releaseSoundWave(ctx context.Context, v store.Media, audio, dir string) {
	level := func(spp int) string { return filepath.Join(dir, "peaks."+strconv.Itoa(spp)) }
	if n, err := s.ff.peaks(ctx, audio, level, func(int64) {}); err != nil || n == 0 {
		return
	}
	for i := len(peakLevels) - 1; i >= 0; i-- {
		spp := peakLevels[i]
		if i > 0 && v.Duration*peakRate/float64(spp) < 240 {
			continue
		}
		pairs, err := os.ReadFile(level(spp))
		if err != nil {
			return
		}
		data, err := json.Marshal(overview(pairs, 240))
		if err != nil {
			return
		}
		target := s.media.Path(releaseSound(v) + ".peaks")
		tmp := filepath.Join(dir, "overview")
		if os.WriteFile(tmp, data, 0600) == nil {
			_ = os.Rename(tmp, target)
		}
		return
	}
}
