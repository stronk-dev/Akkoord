// Package mediaproc holds the ffmpeg recipes for derived recording files
// (DESIGN §9). The app's local lane and the processing worker link this one
// package, so a waveform or listening copy is the same wherever it is made.
//
//   - probe:   ffprobe metadata (format, codec, rate, channels, bitrate) and duration
//   - peaks:   multi-resolution waveform peaks from one decoding pass, whose
//     sample count is the exact duration
//   - proxy:   a light listening copy, Opus in WebM at 96 kb/s, loudness-normalised
//     (EBU R128 loudnorm to -16 LUFS)
//   - render:  the condensed recording or one chapter, skips cut out with
//     20 ms fades and the chapter gains applied, loudness-normalised
//
// Commands are fixed argument lists run with exec.CommandContext (no shell);
// the only input is a stored file. Nothing here knows names or titles.
package mediaproc

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	PeakRate     = 16000 // Hz, mono, for the peak levels
	RenderRate   = 48000 // Hz, stereo float, for proxies and renders
	OpusBitrate  = "96k"
	Loudnorm     = "loudnorm=I=-16:TP=-1.5:LRA=11"
	renderFade   = 0.02 // s, at every cut
	gainSmoothTC = 0.01 // s, time constant of gain changes between chapters
)

// PeakLevels are the samples per peak pair (at PeakRate) of the stored levels.
var PeakLevels = []int{256, 1024, 4096}

// PeakPairs is the number of min/max pairs a level holds for samples.
func PeakPairs(samples int64, spp int) int64 { return (samples + int64(spp) - 1) / int64(spp) }

// Tools names the binaries ("" = absent).
type Tools struct{ FFmpeg, FFprobe string }

// Command builds a low-priority process with a fixed argument list. Its
// stderr is kept (the last few KB) for the error message.
func (t Tools) Command(ctx context.Context, bin string, args ...string) (*exec.Cmd, *TailBuf) {
	cmd := exec.CommandContext(ctx, bin, args...)
	ownGroup(cmd)
	cmd.WaitDelay = 2 * time.Second
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "LC_ALL=C"} // nothing else of ours leaks in
	tail := &TailBuf{max: 4 << 10}
	cmd.Stderr = tail
	return cmd, tail
}

// Start starts cmd and lowers its priority where the OS lets us.
func Start(cmd *exec.Cmd) error {
	if err := cmd.Start(); err != nil {
		return err
	}
	lowerPriority(cmd.Process.Pid)
	return nil
}

// Failed adds the last line of stderr to err.
func Failed(err error, tail *TailBuf) error {
	if msg := strings.TrimSpace(tail.String()); msg != "" {
		if i := strings.LastIndexByte(msg, '\n'); i >= 0 {
			msg = msg[i+1:]
		}
		return fmt.Errorf("%w: %s", err, msg)
	}
	return err
}

// TailBuf keeps the last max bytes written.
type TailBuf struct {
	mu  sync.Mutex
	b   []byte
	max int
}

func (t *TailBuf) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if len(t.b) > t.max {
		t.b = t.b[len(t.b)-t.max:]
	}
	return len(p), nil
}

func (t *TailBuf) String() string { t.mu.Lock(); defer t.mu.Unlock(); return string(t.b) }

func roundMS(v float64) float64 { return math.Round(v*1000) / 1000 }

func cleanName(s string, max int) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, strings.TrimSpace(s))
	for utf8.RuneCountInString(s) > max {
		_, n := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-n]
	}
	return s
}

// ---------- probe ----------

type ProbeMeta struct {
	Format   string `json:"format,omitempty"`
	Codec    string `json:"codec,omitempty"`
	Rate     int    `json:"rate,omitempty"`
	Channels int    `json:"channels,omitempty"`
	Bitrate  int    `json:"bitrate,omitempty"` // bit/s
}

// Probe runs ffprobe on file: duration (0 when the container does not say
// or claims more than maxDuration seconds) and metadata.
func (t Tools) Probe(ctx context.Context, file string, maxDuration float64) (float64, ProbeMeta, error) {
	var meta ProbeMeta
	cmd, tail := t.Command(ctx, t.FFprobe, "-v", "error", "-select_streams", "a:0",
		"-show_entries", "format=format_name,duration,bit_rate:stream=codec_name,sample_rate,channels,duration",
		"-of", "json", "--", file)
	out, err := cmd.Output()
	if err != nil {
		return 0, meta, Failed(err, tail)
	}
	var p struct {
		Format struct {
			Name     string `json:"format_name"`
			Duration string `json:"duration"`
			Bitrate  string `json:"bit_rate"`
		} `json:"format"`
		Streams []struct {
			Codec    string `json:"codec_name"`
			Rate     string `json:"sample_rate"`
			Channels int    `json:"channels"`
			Duration string `json:"duration"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(out, &p); err != nil {
		return 0, meta, fmt.Errorf("ffprobe output: %w", err)
	}
	num := func(s string) float64 {
		v, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
			return 0
		}
		return v
	}
	meta.Format = cleanName(p.Format.Name, 40)
	meta.Bitrate = int(num(p.Format.Bitrate))
	dur := num(p.Format.Duration)
	if len(p.Streams) > 0 {
		st := p.Streams[0]
		meta.Codec, meta.Rate, meta.Channels = cleanName(st.Codec, 40), int(num(st.Rate)), min(max(st.Channels, 0), 64)
		if d := num(st.Duration); d > 0 {
			dur = d
		}
	} else {
		return 0, meta, errors.New("no audio stream")
	}
	if dur > maxDuration {
		dur = 0
	}
	return dur, meta, nil
}

// ---------- peaks ----------

// peakWriter folds 16-bit mono samples into min/max int8 pairs per spp samples.
type peakWriter struct {
	spp    int
	n      int
	lo, hi int16
	w      *bufio.Writer
}

func (p *peakWriter) add(v int16) error {
	if p.n == 0 || v < p.lo {
		p.lo = v
	}
	if p.n == 0 || v > p.hi {
		p.hi = v
	}
	p.n++
	if p.n == p.spp {
		return p.flush()
	}
	return nil
}

func (p *peakWriter) flush() error {
	if p.n == 0 {
		return nil
	}
	p.n = 0
	_, err := p.w.Write([]byte{byte(int8(p.lo >> 8)), byte(int8(p.hi >> 8))})
	return err
}

// Peaks decodes file to mono at PeakRate and writes one file of int8 min/max
// pairs per level (out(spp) names it). Returns the number of samples decoded.
func (t Tools) Peaks(ctx context.Context, file string, out func(spp int) string, progress func(samples int64)) (int64, error) {
	cmd, tail := t.Command(ctx, t.FFmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-i", file,
		"-vn", "-map", "0:a:0", "-ac", "1", "-ar", strconv.Itoa(PeakRate), "-f", "s16le", "-")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return 0, err
	}
	var files []*os.File
	var ws []*peakWriter
	defer func() {
		for _, f := range files {
			f.Close()
		}
	}()
	for _, spp := range PeakLevels {
		f, err := os.OpenFile(out(spp)+".part", os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
		if err != nil {
			return 0, err
		}
		files = append(files, f)
		ws = append(ws, &peakWriter{spp: spp, w: bufio.NewWriterSize(f, 64<<10)})
	}
	if err := Start(cmd); err != nil {
		return 0, err
	}
	r := bufio.NewReaderSize(stdout, 256<<10)
	buf := make([]byte, 64<<10)
	var n int64
	var odd []byte
	for {
		k, rerr := r.Read(buf)
		b := buf[:k]
		if len(odd) > 0 && k > 0 {
			b = append(odd, b...)
			odd = nil
		}
		for i := 0; i+1 < len(b); i += 2 {
			v := int16(binary.LittleEndian.Uint16(b[i:]))
			for _, w := range ws {
				if err := w.add(v); err != nil {
					cmd.Cancel()
					cmd.Wait()
					return 0, err
				}
			}
			n++
		}
		if len(b)%2 == 1 {
			odd = []byte{b[len(b)-1]}
		}
		progress(n)
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			cmd.Cancel()
			cmd.Wait()
			return 0, rerr
		}
	}
	if err := cmd.Wait(); err != nil {
		return 0, Failed(err, tail)
	}
	for i, w := range ws {
		if err := w.flush(); err != nil {
			return 0, err
		}
		if err := w.w.Flush(); err != nil {
			return 0, err
		}
		if err := files[i].Close(); err != nil {
			return 0, err
		}
	}
	files = nil
	for _, spp := range PeakLevels {
		if err := os.Rename(out(spp)+".part", out(spp)); err != nil {
			return 0, err
		}
	}
	return n, nil
}

// ---------- proxy ----------

// Proxy encodes the listening copy: Opus in WebM, loudness-normalised.
// progress gets seconds of output done.
func (t Tools) Proxy(ctx context.Context, file, out string, channels int, progress func(sec float64)) error {
	return t.ListeningCopy(ctx, file, out, channels, false, progress)
}

// ListeningCopy strips metadata and encodes a normal or low-data listening copy.
func (t Tools) ListeningCopy(ctx context.Context, file, out string, channels int, low bool, progress func(sec float64)) error {
	bitrate := OpusBitrate
	if low {
		bitrate = "48k"
	}
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1",
		"-i", file, "-vn", "-map", "0:a:0", "-af", Loudnorm, "-ar", strconv.Itoa(RenderRate),
		"-map_metadata", "-1", "-map_chapters", "-1"} // a listening copy carries no tags (title, artist, encoder)
	if channels > 2 {
		args = append(args, "-ac", "2")
	}
	args = append(args, "-c:a", "libopus", "-b:a", bitrate, "-f", "webm", "-y", out+".part")
	cmd, tail := t.Command(ctx, t.FFmpeg, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := Start(cmd); err != nil {
		return err
	}
	sc := bufio.NewScanner(stdout)
	for sc.Scan() {
		k, v, _ := strings.Cut(sc.Text(), "=")
		if k == "out_time_us" || k == "out_time_ms" { // both are microseconds
			if us, err := strconv.ParseInt(v, 10, 64); err == nil && us > 0 {
				progress(float64(us) / 1e6)
			}
		}
	}
	if err := cmd.Wait(); err != nil {
		os.Remove(out + ".part")
		return Failed(err, tail)
	}
	return os.Rename(out+".part", out)
}

// SelfCheck proves that this ffmpeg can make the audio outputs: it lists
// libopus and encodes one second of a synthetic tone to Opus in WebM.
func (t Tools) SelfCheck(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd, tail := t.Command(ctx, t.FFmpeg, "-hide_banner", "-encoders")
	out, err := cmd.Output()
	if err != nil {
		return Failed(err, tail)
	}
	if !strings.Contains(string(out), " libopus ") {
		return errors.New("ffmpeg has no libopus encoder")
	}
	cmd, tail = t.Command(ctx, t.FFmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
		"-c:a", "libopus", "-b:a", OpusBitrate, "-f", "webm", "-")
	out, err = cmd.Output()
	if err != nil {
		return Failed(err, tail)
	}
	if len(out) < 4 || string(out[:4]) != "\x1a\x45\xdf\xa3" {
		return errors.New("ffmpeg made no WebM")
	}
	return nil
}
