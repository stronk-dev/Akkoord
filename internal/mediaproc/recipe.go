package mediaproc

import (
	"context"
	"errors"
	"math"
	"slices"
)

// RenderRecipe is everything a condensed render needs besides the source
// file: the app plans it from the recording's edit document, the app or the
// processing worker runs it. Numbers only (times in seconds, gains in dB),
// never a name, title or chapter text.
type RenderRecipe struct {
	Keeps    []Span  `json:"keeps"`              // the kept stretches, in order
	Gains    []Gain  `json:"gains,omitempty"`    // chapter gains over their spans
	Duration float64 `json:"duration"`           // the source's length (fades at its edges are skipped)
	RecGain  float64 `json:"rec_gain,omitempty"` // the whole recording's volume
	Norm     bool    `json:"norm,omitempty"`     // loudness-normalised while decoding
	Limiter  bool    `json:"limiter,omitempty"`  // something is boosted
	Bitrate  string  `json:"bitrate,omitempty"`  // "" = OpusBitrate
}

// RenderBitrates are the Opus bitrates a recipe may name: the listening
// copy's and the published take's.
var RenderBitrates = []string{"", OpusBitrate, "160k"}

var errRecipe = errors.New("invalid render recipe")

// Valid bounds a recipe received over the wire before any of it reaches a
// command line or an allocation.
func (r RenderRecipe) Valid(maxDuration float64) error {
	ok := func(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) && v >= 0 && v <= maxDuration+1 }
	if !ok(r.Duration) || len(r.Keeps) == 0 || len(r.Keeps) > 10000 || len(r.Gains) > 10000 ||
		math.IsNaN(r.RecGain) || math.Abs(r.RecGain) > 60 || !slices.Contains(RenderBitrates, r.Bitrate) {
		return errRecipe
	}
	last := 0.0
	for _, s := range r.Keeps {
		if !ok(s.Start) || !ok(s.End) || s.Start < last || s.End <= s.Start {
			return errRecipe
		}
		last = s.End
	}
	for _, g := range r.Gains {
		if !ok(g.Start) || !ok(g.End) || g.End < g.Start || math.IsNaN(g.Gain) || math.Abs(g.Gain) > 60 {
			return errRecipe
		}
	}
	return nil
}

// Condenser is the recipe's sample stream at RenderRate, stereo.
func (r RenderRecipe) Condenser() *Condenser {
	c := NewCondenser(r.Keeps, r.Gains, r.Duration, RenderRate, 2)
	c.SetRecGain(r.RecGain)
	return c
}

// Length is the rendered duration in seconds.
func (r RenderRecipe) Length() float64 {
	return float64(r.Condenser().Total()) / RenderRate
}

// RenderRecipe renders file into out (Opus in WebM) as planned.
func (t Tools) RenderRecipe(ctx context.Context, file, out string, r RenderRecipe, progress func(frac float64)) error {
	return t.Render(ctx, file, out, r.Condenser(), RenderOpts{Norm: r.Norm, Limiter: r.Limiter, Bitrate: r.Bitrate}, progress)
}
