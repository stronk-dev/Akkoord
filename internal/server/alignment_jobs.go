package server

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
	"strconv"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

var errAlignmentBusy = errors.New("alignment waiting for capacity")

const envelopeStep = .05

// A single encoder owns this volatile cache. Process multiple chapters of
// the same vocal stream without repeatedly decoding a two-hour rehearsal.
// Drop it when the queue drains. Never retain audio, lyrics or a file.
type alignmentEnvelope struct {
	id, gen  int64
	identity string
	digest   string
	amps     []float64
}

func (s *server) alignmentBusy() bool {
	if s.stems == nil {
		return false
	}
	st := s.stems.status(s)
	if st == nil {
		return false
	}
	for _, d := range st.Devices {
		if d.ID == "cpu" && (d.Busy >= 50 || d.Reason == "busy" || d.Reason == "memory") {
			return true
		}
	}
	return st.Active && st.Device == "cpu"
}

// playEnvelope uses only the selected source's own time axis, dropping
// clipped skips exactly once. Sample centres inside a cut cannot leak into
// a neighbouring run. Retain the peak, not the mean, for short entrances.
func playEnvelope(a store.Alignment, raw []float64, step float64) []float64 {
	if step <= 0 || a.Duration <= 0 || a.Duration > maxRecDuration || a.End > float64(len(raw))*step+.25 {
		return nil
	}
	out := make([]float64, int(math.Ceil(a.Duration/envelopeStep)))
	skipped := 0.0
	gap := 0
	for i := max(0, int(a.Start/step)); i < len(raw); i++ {
		t := (float64(i) + .5) * step
		if t < a.Start {
			continue
		}
		if t >= a.End {
			break
		}
		for gap < len(a.Skips) && t >= a.Skips[gap].End {
			skipped += a.Skips[gap].End - a.Skips[gap].Start
			gap++
		}
		if gap < len(a.Skips) && t >= a.Skips[gap].Start {
			continue
		}
		n := int((t - a.Start - skipped) / envelopeStep)
		if n >= 0 && n < len(out) {
			out[n] = max(out[n], raw[i])
		}
	}
	return out
}

func (s *server) mixPeaks(rec store.Recording, a store.Alignment) []float64 {
	if rec.PeakRate <= 0 {
		return nil
	}
	spp := peakLevels[0]
	step := float64(spp) / float64(rec.PeakRate)
	if step > envelopeStep {
		return nil
	}
	f, err := os.Open(s.derivedPath(rec.ID, "peaks."+strconv.Itoa(spp)))
	if err != nil {
		return nil
	}
	defer f.Close()
	start := int(a.Start / step)
	count := int(math.Ceil(a.End/step)) - start
	if start < 0 || count <= 0 || count > maxRecDuration*peakRate/spp {
		return nil
	}
	data := make([]byte, 2*count)
	n, err := f.ReadAt(data, int64(start*2))
	if err != nil && err != io.EOF || n == 0 || n%2 != 0 {
		return nil
	}
	raw := make([]float64, n/2)
	for i := range raw {
		raw[i] = max(math.Abs(float64(int8(data[i*2]))), math.Abs(float64(int8(data[i*2+1])))) / 128
	}
	// This window begins at a stored peak boundary, possibly a fraction of
	// a bin before the chapter.
	offset := float64(start) * step
	a.Start -= offset
	a.End -= offset
	a.Skips = append([]store.PracticeSkip(nil), a.Skips...)
	for i := range a.Skips {
		a.Skips[i].Start -= offset
		a.Skips[i].End -= offset
	}
	return playEnvelope(a, raw, step)
}

func (s *server) decodeEnvelope(ctx context.Context, in io.Reader) ([]float64, error) {
	// Restrict input to this one private pipe, including for playlist-shaped
	// files. No protocol, path or URL supplied by a recording may be opened.
	const rate = 8000
	cmd, _ := s.ff.command(ctx, s.ff.ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
		"-protocol_whitelist", "pipe", "-i", "pipe:0", "-vn", "-map", "0:a:0", "-ac", "1", "-ar", strconv.Itoa(rate),
		"-t", strconv.Itoa(maxRecDuration), "-f", "s16le", "-")
	cmd.Stdin = in
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = start(cmd); err != nil {
		return nil, err
	}
	r := bufio.NewReaderSize(pipe, 32<<10)
	var amps []float64
	buf := make([]byte, int(rate*envelopeStep)*2)
	var readErr error
	for {
		n, e := io.ReadFull(r, buf)
		if n >= 2 {
			var peak float64
			for i := 0; i+1 < n; i += 2 {
				peak = max(peak, math.Abs(float64(int16(binary.LittleEndian.Uint16(buf[i:i+2])))))
			}
			amps = append(amps, peak/32768)
		}
		if e != nil {
			if e != io.EOF && e != io.ErrUnexpectedEOF {
				readErr = e
			}
			break
		}
		if len(amps) > maxRecDuration/envelopeStep {
			_ = pipe.Close()
			readErr = errors.New("audio exceeds duration limit")
			break
		}
	}
	err = cmd.Wait()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if readErr != nil {
		return nil, readErr
	}
	if err != nil || len(amps) == 0 {
		return nil, errors.New("cannot decode alignment audio")
	}
	return amps, nil
}

func (s *server) alignmentAmps(ctx context.Context, a store.Alignment, c store.Job) ([]float64, error) {
	rec, err := s.st.Recording(ctx, c.Workspace, c.Recording)
	if err != nil {
		return nil, err
	}
	vocal := c.Kind == "align-vocal"
	if !vocal {
		if mix := s.mixPeaks(rec, a); len(mix) > 0 {
			return mix, nil
		}
	}
	var p store.PartSet
	if vocal {
		p, err = s.st.Parts(ctx, c.Workspace, c.Recording, 0)
		if err != nil {
			return nil, err
		}
		if p.Gen != c.Input.Gen || p.Model == fakeModel && !s.fakeParts {
			return nil, store.ErrStale
		}
	}
	cache := &s.jobs.envelope
	if cache.id == rec.ID && cache.identity == a.AudioIdentity && cache.gen == p.Gen && cache.digest == p.Digest {
		return playEnvelope(a, cache.amps, envelopeStep), nil
	}
	if s.alignmentBusy() {
		return nil, errAlignmentBusy
	}
	var in io.Reader
	if vocal {
		part, ok := p.Files["vocals"]
		if !ok || part.Size <= 0 || part.Offset < 0 || part.Offset > p.Bytes-part.Size {
			return nil, store.ErrStale
		}
		f, err := s.openParts(ctx, p)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		if _, err = f.Seek(part.Offset, io.SeekStart); err != nil {
			return nil, err
		}
		in = io.LimitReader(f, part.Size)
	} else {
		f, err := s.original(ctx, rec.ID, rec.Ext)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		in = f
	}
	raw, err := s.decodeEnvelope(ctx, in)
	if err != nil {
		return nil, err
	}
	*cache = alignmentEnvelope{id: rec.ID, identity: a.AudioIdentity, gen: p.Gen, digest: p.Digest, amps: raw}
	return playEnvelope(a, raw, envelopeStep), nil
}

func (s *server) runAlignment(ctx context.Context, c store.Job) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	current := func() (store.Alignment, error) {
		a, err := s.st.AlignmentForJob(ctx, c.Workspace, c.Input.Song, c.Recording, c.Chapter)
		if err == nil && (a.Signature != c.Input.Clock || a.SongRev != c.Input.Sheet) {
			err = store.ErrStale
		}
		return a, err
	}
	a, err := current()
	var amps []float64
	if err == nil {
		amps, err = s.alignmentAmps(ctx, a, c)
	}
	if err == nil && len(amps) > 0 {
		if a, err = current(); err == nil {
			err = s.st.SavePerformanceProposal(ctx, c.Workspace, a, amps, envelopeStep, c.Kind == "align-vocal")
			if err == nil {
				return true, nil
			}
		}
	}
	// This is a retired input, not a model failure. The transactional
	// outbox has already scheduled the replacement, if one exists.
	if errors.Is(err, store.ErrStale) || errors.Is(err, store.ErrNotFound) || errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return false, err
}
