package server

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
)

// Optional server-side ffmpeg (DESIGN §9). When ffmpeg/ffprobe are found at
// startup the server derives, one job at a time and at low priority:
//
//   - probe:   ffprobe metadata (format, codec, rate, channels, bitrate) and duration
//   - peaks:   multi-resolution waveform peaks from one decoding pass, whose
//     sample count is the exact duration
//   - proxy:   a light listening copy, Opus in WebM at 96 kb/s, loudness-normalised
//     (EBU R128 loudnorm to -16 LUFS)
//   - short / chapter: the condensed recording or one chapter, skips cut out
//     with 20 ms fades and the chapter gains applied, loudness-normalised
//
// Commands are fixed argument lists run with exec.CommandContext (no shell);
// the only input is the stored file, which the upload already sniffed. Without
// ffmpeg everything falls back to what the browser does.

const (
	peakRate     = 16000 // Hz, mono, for the peak levels
	renderRate   = 48000 // Hz, stereo float, for proxies and renders
	opusBitrate  = "96k"
	loudnorm     = "loudnorm=I=-16:TP=-1.5:LRA=11"
	renderFade   = 0.02 // s, at every cut
	gainSmoothTC = 0.01 // s, time constant of gain changes between chapters
)

// peakLevels are the samples per peak pair (at peakRate) of the stored levels.
var peakLevels = []int{256, 1024, 4096}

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

// command builds a low-priority process with a fixed argument list. Its
// stderr is kept (the last few KB) for the error message.
func (t tools) command(ctx context.Context, bin string, args ...string) (*exec.Cmd, *tailBuf) {
	cmd := exec.CommandContext(ctx, bin, args...)
	ownGroup(cmd)
	cmd.WaitDelay = 2 * time.Second
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "LC_ALL=C"} // nothing else of ours leaks in
	tail := &tailBuf{max: 4 << 10}
	cmd.Stderr = tail
	return cmd, tail
}

// start starts cmd and lowers its priority where the OS lets us.
func start(cmd *exec.Cmd) error {
	if err := cmd.Start(); err != nil {
		return err
	}
	lowerPriority(cmd.Process.Pid)
	return nil
}

func failed(err error, tail *tailBuf) error {
	if msg := strings.TrimSpace(tail.String()); msg != "" {
		if i := strings.LastIndexByte(msg, '\n'); i >= 0 {
			msg = msg[i+1:]
		}
		return fmt.Errorf("%w: %s", err, msg)
	}
	return err
}

// tailBuf keeps the last max bytes written.
type tailBuf struct {
	mu  sync.Mutex
	b   []byte
	max int
}

func (t *tailBuf) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if len(t.b) > t.max {
		t.b = t.b[len(t.b)-t.max:]
	}
	return len(p), nil
}

func (t *tailBuf) String() string { t.mu.Lock(); defer t.mu.Unlock(); return string(t.b) }

// ---------- probe ----------

type probeMeta struct {
	Format   string `json:"format,omitempty"`
	Codec    string `json:"codec,omitempty"`
	Rate     int    `json:"rate,omitempty"`
	Channels int    `json:"channels,omitempty"`
	Bitrate  int    `json:"bitrate,omitempty"` // bit/s
}

// probe runs ffprobe on file: duration (0 when the container does not say)
// and metadata.
func (t tools) probe(ctx context.Context, file string) (float64, probeMeta, error) {
	var meta probeMeta
	cmd, tail := t.command(ctx, t.ffprobe, "-v", "error", "-select_streams", "a:0",
		"-show_entries", "format=format_name,duration,bit_rate:stream=codec_name,sample_rate,channels,duration",
		"-of", "json", "--", file)
	out, err := cmd.Output()
	if err != nil {
		return 0, meta, failed(err, tail)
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
	if dur > maxRecDuration {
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

// peaks decodes file to mono at peakRate and writes one file of int8 min/max
// pairs per level (out(spp) names it). Returns the number of samples decoded.
func (t tools) peaks(ctx context.Context, file string, out func(spp int) string, progress func(samples int64)) (int64, error) {
	cmd, tail := t.command(ctx, t.ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-i", file,
		"-vn", "-map", "0:a:0", "-ac", "1", "-ar", strconv.Itoa(peakRate), "-f", "s16le", "-")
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
	for _, spp := range peakLevels {
		f, err := os.OpenFile(out(spp)+".part", os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
		if err != nil {
			return 0, err
		}
		files = append(files, f)
		ws = append(ws, &peakWriter{spp: spp, w: bufio.NewWriterSize(f, 64<<10)})
	}
	if err := start(cmd); err != nil {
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
		return 0, failed(err, tail)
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
	for _, spp := range peakLevels {
		if err := os.Rename(out(spp)+".part", out(spp)); err != nil {
			return 0, err
		}
	}
	return n, nil
}

// ---------- proxy ----------

// proxy encodes the listening copy: Opus in WebM, loudness-normalised.
// progress gets seconds of output done.
func (t tools) proxy(ctx context.Context, file, out string, channels int, progress func(sec float64)) error {
	args := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1",
		"-i", file, "-vn", "-map", "0:a:0", "-af", loudnorm, "-ar", strconv.Itoa(renderRate)}
	if channels > 2 {
		args = append(args, "-ac", "2")
	}
	args = append(args, "-c:a", "libopus", "-b:a", opusBitrate, "-f", "webm", "-y", out+".part")
	cmd, tail := t.command(ctx, t.ffmpeg, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := start(cmd); err != nil {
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
		return failed(err, tail)
	}
	return os.Rename(out+".part", out)
}

// ---------- condensed renders ----------

// keepSpansOf is the part of [from, to] outside the skips, each piece at least
// 50 ms (web/src/music/export.ts keepSpans, the same rounding).
func keepSpansOf(skips []recSpan, from, to float64) []recSpan {
	var out []recSpan
	t := from
	for _, s := range skips {
		if s.End <= t || s.Start >= to {
			continue
		}
		if s.Start-t >= 0.05 {
			out = append(out, recSpan{roundMS(t), roundMS(s.Start)})
		}
		t = max(t, s.End)
	}
	if to-t >= 0.05 {
		out = append(out, recSpan{roundMS(t), roundMS(to)})
	}
	return out
}

// cutsOfKeeps is what a condensed file of [0, d] leaves out (export.ts cutsOf).
func cutsOfKeeps(keeps []recSpan, d float64) []recSpan {
	out := []recSpan{}
	t := 0.0
	for _, k := range keeps {
		if k.Start-t > 1e-6 {
			out = append(out, recSpan{roundMS(t), roundMS(k.Start)})
		}
		t = k.End
	}
	if d-t > 1e-6 {
		out = append(out, recSpan{roundMS(t), roundMS(d)})
	}
	return out
}

type keepRange struct {
	a, b      int64 // samples
	fin, fout bool
}

type gainRange struct {
	a, b int64
	g    float32 // linear
}

// condenser cuts an interleaved float stream (from sample `pos` on) to the
// kept ranges, with linear fades at every cut and the chapter gains applied
// (smoothed, so a gain change between chapters does not click).
type condenser struct {
	rate, ch     int
	keeps        []keepRange
	gains        []gainRange
	fade         int64
	pos, emitted int64
	total        int64
	k, gi        int
	g            float32
	gInit        bool
	alpha        float32
	rec          float32 // whole-recording gain (linear; 0 = unset = 1)
}

func newCondenser(keeps []recSpan, chapters []recChapter, duration float64, rate, ch int) *condenser {
	c := &condenser{rate: rate, ch: ch, fade: int64(renderFade * float64(rate)), alpha: float32(1 - math.Exp(-1/(gainSmoothTC*float64(rate))))}
	for _, s := range keeps {
		k := keepRange{a: int64(math.Round(s.Start * float64(rate))), b: int64(math.Round(s.End * float64(rate))), fin: s.Start > 0.001, fout: s.End < duration-0.001}
		c.keeps = append(c.keeps, k)
		c.total += k.b - k.a
	}
	for _, chp := range chapters {
		if chp.Gain != 0 {
			c.gains = append(c.gains, gainRange{int64(math.Round(chp.Start * float64(rate))), int64(math.Round(chp.End * float64(rate))), float32(math.Pow(10, chp.Gain/20))})
		}
	}
	return c
}

// from and to: the first and last kept sample (decoding may start/stop there).
func (c *condenser) from() int64 {
	if len(c.keeps) == 0 {
		return 0
	}
	return c.keeps[0].a
}
func (c *condenser) done() bool { return c.emitted >= c.total }

// setRecGain applies the whole recording's volume (dB) on top of the chapter gains.
func (c *condenser) setRecGain(db float64) { c.rec = float32(math.Pow(10, db/20)) }

func (c *condenser) gainAt(i int64) float32 {
	rec := c.rec
	if rec == 0 {
		rec = 1
	}
	for c.gi < len(c.gains) && c.gains[c.gi].b <= i {
		c.gi++
	}
	if c.gi < len(c.gains) && c.gains[c.gi].a <= i {
		return c.gains[c.gi].g * rec
	}
	return rec
}

// push takes interleaved frames and returns the kept, faded frames (appended to out).
func (c *condenser) push(in []float32, out []float32) []float32 {
	n := int64(len(in) / c.ch)
	for f := int64(0); f < n && c.k < len(c.keeps); f++ {
		i := c.pos + f
		for c.k < len(c.keeps) && c.keeps[c.k].b <= i {
			c.k++
		}
		if c.k >= len(c.keeps) {
			break
		}
		k := c.keeps[c.k]
		if i < k.a {
			continue
		}
		g := float32(1)
		if k.fin && i-k.a < c.fade {
			g = float32(i-k.a) / float32(c.fade)
		}
		if k.fout && k.b-i <= c.fade {
			g = min(g, float32(k.b-i-1)/float32(c.fade))
		}
		target := c.gainAt(i)
		if !c.gInit {
			c.g, c.gInit = target, true
		}
		c.g += (target - c.g) * c.alpha
		g *= c.g
		for j := 0; j < c.ch; j++ {
			out = append(out, in[int(f)*c.ch+j]*g)
		}
		c.emitted++
	}
	c.pos += n
	return out
}

// finish is the silence that reaches the exact length (a decoder may end a
// little early), at most a second.
func (c *condenser) finish() []float32 {
	miss := c.total - c.emitted
	if miss <= 0 || miss > int64(c.rate) {
		return nil
	}
	c.emitted = c.total
	return make([]float32, int(miss)*c.ch)
}

// renderOpts: how a render is made. The zero value: no loudness
// normalisation, no limiter, 96 kb/s Opus.
type renderOpts struct {
	norm    bool   // loudness-normalised while decoding (the recording's "Normaliseren")
	limiter bool   // something is boosted
	bitrate string // Opus bitrate, "" = opusBitrate
}

// render decodes file, condenses it and encodes the result as Opus in WebM at out.
func (t tools) render(ctx context.Context, file, out string, c *condenser, o renderOpts, progress func(frac float64)) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	from := float64(c.from()) / float64(c.rate)
	dargs := []string{"-nostdin", "-hide_banner", "-loglevel", "error"}
	if from > 1 {
		// Start decoding a little before the first kept sample (seeking is
		// sample-accurate when transcoding; the margin covers decoders that
		// are not).
		start := math.Floor(from) - 1
		dargs = append(dargs, "-ss", strconv.FormatFloat(start, 'f', 3, 64))
		c.pos = int64(math.Round(start * float64(c.rate)))
	}
	dargs = append(dargs, "-i", file, "-vn", "-map", "0:a:0")
	if o.norm {
		dargs = append(dargs, "-af", loudnorm)
	}
	dargs = append(dargs, "-ar", strconv.Itoa(c.rate), "-ac", strconv.Itoa(c.ch), "-f", "f32le", "-")
	dec, dtail := t.command(ctx, t.ffmpeg, dargs...)
	eargs := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-f", "f32le", "-ar", strconv.Itoa(c.rate), "-ac", strconv.Itoa(c.ch), "-i", "-"}
	if o.limiter {
		eargs = append(eargs, "-af", "alimiter=limit=0.9:level=disabled")
	}
	bitrate := o.bitrate
	if bitrate == "" {
		bitrate = opusBitrate
	}
	eargs = append(eargs, "-map_metadata", "-1", "-c:a", "libopus", "-b:a", bitrate, "-f", "webm", "-y", out+".part")
	enc, etail := t.command(ctx, t.ffmpeg, eargs...)
	dout, err := dec.StdoutPipe()
	if err != nil {
		return err
	}
	ein, err := enc.StdinPipe()
	if err != nil {
		return err
	}
	if err := start(enc); err != nil {
		return err
	}
	if err := start(dec); err != nil {
		ein.Close()
		enc.Wait()
		return err
	}
	pump := func() error {
		r := bufio.NewReaderSize(dout, 256<<10)
		raw := make([]byte, 4*c.ch*4096)
		in := make([]float32, 0, c.ch*4096)
		var outb []float32
		var wb []byte
		var carry []byte
		write := func(fs []float32) error {
			wb = wb[:0]
			for _, v := range fs {
				wb = binary.LittleEndian.AppendUint32(wb, math.Float32bits(v))
			}
			_, err := ein.Write(wb)
			return err
		}
		for !c.done() {
			k, rerr := r.Read(raw)
			b := append(carry, raw[:k]...)
			frame := 4 * c.ch
			whole := len(b) / frame * frame
			in = in[:0]
			for i := 0; i < whole; i += 4 {
				in = append(in, math.Float32frombits(binary.LittleEndian.Uint32(b[i:])))
			}
			carry = append([]byte(nil), b[whole:]...)
			outb = c.push(in, outb[:0])
			if len(outb) > 0 {
				if err := write(outb); err != nil {
					return err
				}
			}
			progress(float64(c.emitted) / float64(max(c.total, 1)))
			if rerr == io.EOF {
				break
			}
			if rerr != nil {
				return rerr
			}
		}
		if pad := c.finish(); pad != nil {
			return write(pad)
		}
		return nil
	}
	perr := pump()
	// Everything needed is decoded: the decoder may stop now.
	dec.Cancel()
	derr := dec.Wait()
	ein.Close()
	eerr := enc.Wait()
	switch {
	case perr != nil:
		os.Remove(out + ".part")
		return perr
	case eerr != nil:
		os.Remove(out + ".part")
		return failed(eerr, etail)
	case !c.done():
		os.Remove(out + ".part")
		if derr != nil {
			return failed(derr, dtail)
		}
		return errors.New("the decoded audio ended early")
	}
	return os.Rename(out+".part", out)
}
