package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// With AKKOORD_FFMPEG_TEST=1 and a real ffmpeg on PATH: the proxy and the
// renders keep the recording's timeline (where a tone starts), so chapters,
// skips and the condensed version's cuts line up with what you hear.
func TestRealFFmpegTimeline(t *testing.T) {
	if os.Getenv("AKKOORD_FFMPEG_TEST") != "1" {
		t.Skip("set AKKOORD_FFMPEG_TEST=1 to run against the real ffmpeg")
	}
	ff, fp := FindFFmpeg("", "")
	if ff == "" || fp == "" {
		t.Skip("no ffmpeg on PATH")
	}
	tl := tools{ff, fp}
	dir := t.TempDir()
	// 10 s at 44.1 kHz stereo: tones at 2-4 s and 6-8 s, silence around them.
	const rate = 44100
	pcm := make([]byte, 0, 10*rate*4)
	for i := 0; i < 10*rate; i++ {
		t := float64(i) / rate
		v := 0.0
		if t >= 2 && t < 4 || t >= 6 && t < 8 {
			v = 0.5 * math.Sin(2*math.Pi*440*t)
		}
		s := uint16(int16(v * 32767))
		pcm = binary.LittleEndian.AppendUint16(pcm, s)
		pcm = binary.LittleEndian.AppendUint16(pcm, s)
	}
	in := filepath.Join(dir, "in.flac")
	cmd := exec.Command(ff, "-loglevel", "error", "-f", "s16le", "-ar", "44100", "-ac", "2", "-i", "-", "-y", in)
	cmd.Stdin = bytes.NewReader(pcm)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("make input: %v %s", err, out)
	}
	ctx := context.Background()
	dur, meta, err := tl.probe(ctx, in)
	if err != nil || math.Abs(dur-10) > 0.01 || meta.Codec != "flac" || meta.Channels != 2 {
		t.Fatalf("probe = %v %+v %v", dur, meta, err)
	}
	n, err := tl.peaks(ctx, in, func(spp int) string { return filepath.Join(dir, "p."+itoa(int64(spp))) }, func(int64) {})
	if err != nil || n != 10*peakRate {
		t.Fatalf("peaks = %d %v", n, err)
	}
	onsets := func(file string) []float64 {
		out, err := exec.Command(ff, "-loglevel", "error", "-i", file, "-ac", "1", "-ar", "8000", "-f", "s16le", "-").Output()
		if err != nil {
			t.Fatal(err)
		}
		var on []float64
		loud := false
		for i := 0; i+1 < len(out); i += 2 {
			v := math.Abs(float64(int16(binary.LittleEndian.Uint16(out[i:])))) / 32768
			if !loud && v > 0.05 {
				on = append(on, float64(i/2)/8000)
			}
			if v > 0.05 {
				loud = true
			} else if loud && v < 0.001 {
				// stay "loud" through zero crossings: only a run of quiet ends it
				j := i
				for j < len(out) && j < i+400 && math.Abs(float64(int16(binary.LittleEndian.Uint16(out[j:]))))/32768 < 0.05 {
					j += 2
				}
				if j >= i+400 {
					loud = false
				}
			}
		}
		return on
	}
	near := func(got []float64, want ...float64) bool {
		if len(got) != len(want) {
			return false
		}
		for i := range want {
			if math.Abs(got[i]-want[i]) > 0.03 {
				return false
			}
		}
		return true
	}
	proxy := filepath.Join(dir, "proxy.webm")
	if err := tl.proxy(ctx, in, proxy, 2, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	if on := onsets(proxy); !near(on, 2, 6) {
		t.Fatalf("proxy onsets %v, want 2 and 6", on)
	}
	// Condensed: 4.5-5.5 cut out, so the second tone starts at 5.
	keeps := keepSpansOf([]recSpan{{4.5, 5.5}}, 0, 10)
	short := filepath.Join(dir, "short.webm")
	if err := tl.render(ctx, in, short, newCondenser(keeps, nil, 10, renderRate, 2), renderOpts{norm: true}, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	if on := onsets(short); !near(on, 2, 5) {
		t.Fatalf("condensed onsets %v, want 2 and 5", on)
	}
	// One chapter, 5.5-9 (decoding seeks): its tone starts 0.5 s in.
	ch := filepath.Join(dir, "chapter.webm")
	if err := tl.render(ctx, in, ch, newCondenser(keepSpansOf(nil, 5.5, 9), nil, 10, renderRate, 2), renderOpts{norm: true}, func(float64) {}); err != nil {
		t.Fatal(err)
	}
	if on := onsets(ch); !near(on, 0.5) {
		t.Fatalf("chapter onsets %v, want 0.5", on)
	}
}
