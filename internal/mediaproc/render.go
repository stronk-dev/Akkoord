package mediaproc

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
	"strconv"
)

// Span is a stretch of the recording's timeline in seconds.
type Span struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

// Gain is a chapter's volume change in dB over its span.
type Gain struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Gain  float64 `json:"gain"`
}

// Total is the number of frames the condensed stream holds.
func (c *Condenser) Total() int64 { return c.total }

// ---------- condensed renders ----------

// KeepSpans is the part of [from, to] outside the skips, each piece at least
// 50 ms (web/src/music/export.ts keepSpans, the same rounding).
func KeepSpans(skips []Span, from, to float64) []Span {
	var out []Span
	t := from
	for _, s := range skips {
		if s.End <= t || s.Start >= to {
			continue
		}
		if s.Start-t >= 0.05 {
			out = append(out, Span{roundMS(t), roundMS(s.Start)})
		}
		t = max(t, s.End)
	}
	if to-t >= 0.05 {
		out = append(out, Span{roundMS(t), roundMS(to)})
	}
	return out
}

// CutsOfKeeps is what a condensed file of [0, d] leaves out (export.ts cutsOf).
func CutsOfKeeps(keeps []Span, d float64) []Span {
	out := []Span{}
	t := 0.0
	for _, k := range keeps {
		if k.Start-t > 1e-6 {
			out = append(out, Span{roundMS(t), roundMS(k.Start)})
		}
		t = k.End
	}
	if d-t > 1e-6 {
		out = append(out, Span{roundMS(t), roundMS(d)})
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

// Condenser cuts an interleaved float stream (from sample `pos` on) to the
// kept ranges, with linear fades at every cut and the chapter gains applied
// (smoothed, so a gain change between chapters does not click).
type Condenser struct {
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

func NewCondenser(keeps []Span, gains []Gain, duration float64, rate, ch int) *Condenser {
	c := &Condenser{rate: rate, ch: ch, fade: int64(renderFade * float64(rate)), alpha: float32(1 - math.Exp(-1/(gainSmoothTC*float64(rate))))}
	for _, s := range keeps {
		k := keepRange{a: int64(math.Round(s.Start * float64(rate))), b: int64(math.Round(s.End * float64(rate))), fin: s.Start > 0.001, fout: s.End < duration-0.001}
		c.keeps = append(c.keeps, k)
		c.total += k.b - k.a
	}
	for _, chp := range gains {
		if chp.Gain != 0 {
			c.gains = append(c.gains, gainRange{int64(math.Round(chp.Start * float64(rate))), int64(math.Round(chp.End * float64(rate))), float32(math.Pow(10, chp.Gain/20))})
		}
	}
	return c
}

// from and to: the first and last kept sample (decoding may start/stop there).
func (c *Condenser) From() int64 {
	if len(c.keeps) == 0 {
		return 0
	}
	return c.keeps[0].a
}
func (c *Condenser) Done() bool { return c.emitted >= c.total }

// setRecGain applies the whole recording's volume (dB) on top of the chapter gains.
func (c *Condenser) SetRecGain(db float64) { c.rec = float32(math.Pow(10, db/20)) }

func (c *Condenser) gainAt(i int64) float32 {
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
func (c *Condenser) Push(in []float32, out []float32) []float32 {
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
func (c *Condenser) Finish() []float32 {
	miss := c.total - c.emitted
	if miss <= 0 || miss > int64(c.rate) {
		return nil
	}
	c.emitted = c.total
	return make([]float32, int(miss)*c.ch)
}

// RenderOpts: how a render is made. The zero value: no loudness
// normalisation, no limiter, 96 kb/s Opus.
type RenderOpts struct {
	Norm    bool   // loudness-normalised while decoding (the recording's "Normaliseren")
	Limiter bool   // something is boosted
	Bitrate string // Opus bitrate, "" = OpusBitrate
}

// render decodes file, condenses it and encodes the result as Opus in WebM at out.
func (t Tools) Render(ctx context.Context, file, out string, c *Condenser, o RenderOpts, progress func(frac float64)) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	from := float64(c.From()) / float64(c.rate)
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
	if o.Norm {
		dargs = append(dargs, "-af", Loudnorm)
	}
	dargs = append(dargs, "-ar", strconv.Itoa(c.rate), "-ac", strconv.Itoa(c.ch), "-f", "f32le", "-")
	dec, dtail := t.Command(ctx, t.FFmpeg, dargs...)
	eargs := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-f", "f32le", "-ar", strconv.Itoa(c.rate), "-ac", strconv.Itoa(c.ch), "-i", "-"}
	if o.Limiter {
		eargs = append(eargs, "-af", "alimiter=limit=0.9:level=disabled")
	}
	bitrate := o.Bitrate
	if bitrate == "" {
		bitrate = OpusBitrate
	}
	eargs = append(eargs, "-map_metadata", "-1", "-c:a", "libopus", "-b:a", bitrate, "-f", "webm", "-y", out+".part")
	enc, etail := t.Command(ctx, t.FFmpeg, eargs...)
	dout, err := dec.StdoutPipe()
	if err != nil {
		return err
	}
	ein, err := enc.StdinPipe()
	if err != nil {
		return err
	}
	if err := Start(enc); err != nil {
		return err
	}
	if err := Start(dec); err != nil {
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
		for !c.Done() {
			k, rerr := r.Read(raw)
			b := append(carry, raw[:k]...)
			frame := 4 * c.ch
			whole := len(b) / frame * frame
			in = in[:0]
			for i := 0; i < whole; i += 4 {
				in = append(in, math.Float32frombits(binary.LittleEndian.Uint32(b[i:])))
			}
			carry = append([]byte(nil), b[whole:]...)
			outb = c.Push(in, outb[:0])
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
		if pad := c.Finish(); pad != nil {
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
		return Failed(eerr, etail)
	case !c.Done():
		os.Remove(out + ".part")
		if derr != nil {
			return Failed(derr, dtail)
		}
		return errors.New("the decoded audio ended early")
	}
	return os.Rename(out+".part", out)
}
