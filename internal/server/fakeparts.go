package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// WithFakeParts is exclusively for disposable test instances. This fixture
// separates frequency bands, not instruments. No ffmpeg, models or network.
func WithFakeParts(enabled bool) Option {
	return func(s *server) { s.fakeParts = enabled; s.fakeDelay = 3 * time.Second }
}

var errFakeInput = errors.New("test separator needs a small PCM16 WAV")

const fakeModel = "fake-bands-v1"
const maxFakeBytes = 16 << 20

func (s *server) fakeSplit(ctx context.Context, c store.Job, q *job, p store.PartSet) error {
	s.progress(q, .1)
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(s.fakeDelay):
	}
	rec, err := s.st.Recording(ctx, c.Workspace, c.Recording)
	if err != nil {
		return err
	}
	f, err := s.original(ctx, rec.ID, rec.Ext)
	if err != nil {
		return err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxFakeBytes+1))
	if err != nil {
		return err
	}
	data, files, err := fakeWAV(ctx, b)
	if err != nil {
		return err
	}
	s.progress(q, .9)
	p.Files, p.Bytes = files, int64(len(data))
	p.Model, p.Version, p.Gen, p.Runner, p.MadeAt = fakeModel, "fixture-1", c.Input.Gen, c.RunnerID, time.Now().Unix()
	// No weights in this fixture.
	p.Digest, err = digest(bytes.NewReader(data), p.Bytes)
	if err != nil {
		return err
	}
	return s.saveParts(ctx, p, bytes.NewReader(data))
}

// Accept only a canonical 44-byte PCM16 mono or stereo WAV. The split uses
// independent one-pole filters for each channel. Keep the exact frame count
// and compute residuals before quantisation to preserve the input timeline.
func fakeWAV(ctx context.Context, b []byte) ([]byte, map[string]store.PartFile, error) {
	le := binary.LittleEndian

	if len(b) <= 44 || len(b) > maxFakeBytes || string(b[:4]) != "RIFF" || string(b[8:16]) != "WAVEfmt " ||
		le.Uint32(b[16:]) != 16 || le.Uint16(b[20:]) != 1 || le.Uint16(b[34:]) != 16 ||
		string(b[36:40]) != "data" || int(le.Uint32(b[40:])) != len(b)-44 {
		return nil, nil, errFakeInput
	}
	channels, hz := int(le.Uint16(b[22:])), float64(le.Uint32(b[24:]))
	if (channels != 1 && channels != 2) || hz < 8000 || hz > 192000 || (len(b)-44)%(2*channels) != 0 {
		return nil, nil, errFakeInput
	}
	files := make(map[string]store.PartFile)
	out := make([]byte, len(partNames)*len(b))
	for i, name := range partNames {
		start := i * len(b)
		copy(out[start:], b[:44])
		files[name] = store.PartFile{Offset: int64(start), Size: int64(len(b)), Ext: "wav", MIME: "audio/wav"}
	}
	var low [2][3]float64
	var alpha [3]float64
	for i, f := range []float64{170, 700, 2600} {
		alpha[i] = 1 - math.Exp(-2*math.Pi*f/hz)
	}
	for pos := 44; pos < len(b); pos += 2 {
		if pos%65536 == 0 && ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		x := float64(int16(le.Uint16(b[pos:])))
		l := &low[((pos-44)/2)%channels]
		for i, a := range alpha {
			l[i] += a * (x - l[i])
		}
		for i, v := range [4]float64{l[2] - l[1], x - l[2], l[0], l[1] - l[0]} {
			y := math.Round(v)
			for k, sample := range [2]float64{y, x - y} {
				le.PutUint16(out[(i+4*k)*len(b)+pos:], uint16(int16(min(32767, max(-32768, sample)))))
			}
		}
	}
	return out, files, nil
}
