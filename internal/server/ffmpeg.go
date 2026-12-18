package server

import (
	"context"
	"os/exec"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
)

// Optional server-side ffmpeg (DESIGN §9). The recipes live in
// internal/mediaproc so the processing worker makes identical files. When
// ffmpeg/ffprobe are found at startup the server derives, one job at a time
// and at low priority: probe, peaks, proxy, short and chapter renders, takes.
// Without ffmpeg here or on a worker everything falls back to the browser.

const (
	peakRate    = mediaproc.PeakRate
	renderRate  = mediaproc.RenderRate
	opusBitrate = mediaproc.OpusBitrate
)

// peakLevels are the samples per peak pair (at peakRate) of the stored levels.
var peakLevels = mediaproc.PeakLevels

// FindFFmpeg resolves the ffmpeg and ffprobe to use: a flag value of "none"
// disables it, "" looks the name up on PATH, anything else must be an
// executable. Missing tools give "".
func FindFFmpeg(ffmpeg, ffprobe string) (string, string) {
	find := func(flag, name string) string {
		if flag == "none" || flag == "off" {
			return ""
		}
		if flag == "" {
			flag = name
		}
		p, err := exec.LookPath(flag)
		if err != nil {
			return ""
		}
		return p
	}
	return find(ffmpeg, "ffmpeg"), find(ffprobe, "ffprobe")
}

// WithFFmpeg enables the server derivations with these tools ("" = absent).
func WithFFmpeg(ffmpeg, ffprobe string) Option {
	return func(s *server) { s.ff = tools{ffmpeg: ffmpeg, ffprobe: ffprobe} }
}

type tools struct{ ffmpeg, ffprobe string }

type (
	tailBuf    = mediaproc.TailBuf
	probeMeta  = mediaproc.ProbeMeta
	condenser  = mediaproc.Condenser
	renderOpts = mediaproc.RenderOpts
)

func (t tools) mp() mediaproc.Tools { return mediaproc.Tools{FFmpeg: t.ffmpeg, FFprobe: t.ffprobe} }

func (t tools) command(ctx context.Context, bin string, args ...string) (*exec.Cmd, *tailBuf) {
	return t.mp().Command(ctx, bin, args...)
}

func start(cmd *exec.Cmd) error             { return mediaproc.Start(cmd) }
func failed(err error, tail *tailBuf) error { return mediaproc.Failed(err, tail) }

func (t tools) probe(ctx context.Context, file string) (float64, probeMeta, error) {
	return t.mp().Probe(ctx, file, maxRecDuration)
}

func (t tools) peaks(ctx context.Context, file string, out func(spp int) string, progress func(samples int64)) (int64, error) {
	return t.mp().Peaks(ctx, file, out, progress)
}

func (t tools) proxy(ctx context.Context, file, out string, channels int, progress func(sec float64)) error {
	return t.mp().Proxy(ctx, file, out, channels, progress)
}

func (t tools) render(ctx context.Context, file, out string, c *condenser, o renderOpts, progress func(frac float64)) error {
	return t.mp().Render(ctx, file, out, c, o, progress)
}

func spans(in []recSpan) []mediaproc.Span {
	out := make([]mediaproc.Span, len(in))
	for i, s := range in {
		out[i] = mediaproc.Span(s)
	}
	return out
}

func recSpans(in []mediaproc.Span) []recSpan {
	out := make([]recSpan, len(in))
	for i, s := range in {
		out[i] = recSpan(s)
	}
	return out
}

func keepSpansOf(skips []recSpan, from, to float64) []recSpan {
	if r := recSpans(mediaproc.KeepSpans(spans(skips), from, to)); len(r) > 0 {
		return r
	}
	return nil
}
func cutsOfKeeps(keeps []recSpan, d float64) []recSpan {
	return recSpans(mediaproc.CutsOfKeeps(spans(keeps), d))
}

// chapterGains are the chapters' volume changes (only gain and span are read).
func chapterGains(chapters []recChapter) []mediaproc.Gain {
	var gains []mediaproc.Gain
	for _, c := range chapters {
		if c.Gain != 0 {
			gains = append(gains, mediaproc.Gain{Start: c.Start, End: c.End, Gain: c.Gain})
		}
	}
	return gains
}

// newCondenser applies the chapters' gains.
func newCondenser(keeps []recSpan, chapters []recChapter, duration float64, rate, ch int) *condenser {
	return mediaproc.NewCondenser(spans(keeps), chapterGains(chapters), duration, rate, ch)
}
