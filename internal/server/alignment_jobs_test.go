package server

import (
	"os"
	"strconv"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestAlignmentPlayableEnvelope(t *testing.T) {
	a := store.Alignment{Start: 60, End: 120, Duration: 55, Skips: []store.PracticeSkip{{Start: 75, End: 80}}}
	raw := make([]float64, 2400)
	raw[1199], raw[1510], raw[1800] = .6, 1, .75
	got := playEnvelope(a, raw, envelopeStep)
	if len(got) != 1100 || got[500] != .75 {
		t.Fatal("wrong playable offset", len(got))
	}
	for i, y := range got {
		if i != 500 && y != 0 {
			t.Fatal("outside chapter or skipped", i, y)
		}
	}
	// The published file has already lost the count-in and its cuts.
	child := store.Alignment{Start: 0, End: 55, Duration: 55}
	rendered := playEnvelope(child, got, envelopeStep)
	if len(rendered) != len(got) || rendered[500] != .75 {
		t.Fatal("double cut")
	}
}

func TestAlignmentMixPeaks(t *testing.T) {
	s := server{recDir: t.TempDir()}
	rec := store.Recording{ID: 5, PeakRate: peakRate}
	spp := peakLevels[0]
	data := make([]byte, 2*peakRate*4/spp)
	for i := 0; i < len(data); i += 2 {
		ts := float64(i/2*spp) / peakRate
		if ts >= 1.2 && ts < 1.6 {
			data[i] = 128
		}
		if ts >= 2.1 && ts < 2.2 {
			data[i+1] = 64
		}
	}
	path := s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp))
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	a := store.Alignment{Start: 1, End: 3, Duration: 1.4, Skips: []store.PracticeSkip{{Start: 1.1, End: 1.7}}}
	amps := s.mixPeaks(rec, a)
	if len(amps) != 28 || amps[10] != .5 || a.Skips[0].Start != 1.1 {
		t.Fatal(amps, a.Skips)
	}
	for _, amp := range amps {
		if amp > .5 {
			t.Fatal("skipped sound", amp)
		}
	}
}
