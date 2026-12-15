package server

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A published edition gets its own timeline, recording ID and file. No
// references to the original audio, comments, waveform or cut list are sent.
type editionPlan struct {
	chapters []recChapter
	spans    []recSpan
	duration float64
}

func planEdition(src store.Recording) (editionPlan, error) {
	var p editionPlan
	var chapters []recChapter
	var skips []recSpan
	if json.Unmarshal(src.Chapters, &chapters) != nil || json.Unmarshal(src.Skips, &skips) != nil {
		return p, errors.New("invalid source")
	}
	for _, c := range chapters {
		if c.Omit {
			continue
		}
		start := p.duration
		pos, end := c.Start, min(c.End, src.Duration)
		var marks []recMark
		keep := func(a, b float64) {
			if roundMS(b-a) < 0.05 {
				return
			}
			p.spans = append(p.spans, recSpan{a, b})
			for _, mk := range c.Marks {
				if mk.T >= a && mk.T < b {
					marks = append(marks, recMark{roundMS(p.duration + mk.T - a), mk.Label})
				}
			}
			p.duration = roundMS(p.duration + b - a)
		}
		for _, skip := range skips {
			if skip.Start >= end {
				break
			}
			if skip.End <= pos {
				continue
			}
			keep(pos, skip.Start)
			pos = max(pos, skip.End)
		}
		keep(pos, end)
		if p.duration > start {
			c.Start, c.End, c.Marks = start, p.duration, marks
			p.chapters = append(p.chapters, c)
		}
	}
	if len(p.chapters) == 0 {
		return p, errors.New("no playable chapters")
	}
	return p, nil
}

type editionStatus struct {
	State   string `json:"state"`
	Percent int    `json:"percent"`
	ID      int64  `json:"id,omitempty"`
}
type editionQueue struct {
	sync.Mutex
	source int64
	status editionStatus
}

func (q *editionQueue) busy(id int64) bool {
	q.Lock()
	defer q.Unlock()
	return q.source == id && q.status.State == "running"
}

func (s *server) editionStatus(w http.ResponseWriter, r *http.Request) {
	src, ok := s.recording(w, r)
	if !ok {
		return
	}
	if src.Uploader != member(r).ID || src.Parent != 0 || src.State != "draft" {
		writeErr(w, 404, "not found")
		return
	}
	q := &s.editions
	q.Lock()
	st := editionStatus{State: "idle"}
	if q.source == src.ID {
		st = q.status
	}
	q.Unlock()
	if src.Edition != 0 {
		st = editionStatus{State: "done", ID: src.Edition, Percent: 100}
	}
	if st.State == "done" && st.ID != src.Edition {
		st = editionStatus{State: "idle"}
	}
	writeJSON(w, 200, st)
}

func (s *server) publishEdition(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Rev int64 `json:"rev"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	unlock := s.recLocks.lock(id)
	defer unlock()
	src, ok := s.recording(w, r)
	if !ok {
		return
	}
	m := member(r)
	if src.Parent != 0 || src.State != "draft" || src.Uploader != m.ID {
		writeErr(w, 403, "private draft required")
		return
	}
	if src.Rev != req.Rev {
		writeErr(w, 409, "stale")
		return
	}
	if src.Edition != 0 {
		writeJSON(w, 200, editionStatus{State: "done", ID: src.Edition, Percent: 100})
		return
	}
	plan, err := planEdition(src)
	if err != nil {
		writeErr(w, 400, "no playable chapters")
		return
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		writeErr(w, 503, "encoder unavailable")
		return
	}
	if free, ok := diskFree(s.recDir); ok && free < diskReserve+uint64(plan.duration*33000)+(1<<20) {
		writeErr(w, 507, "not enough disk space")
		return
	}
	q := &s.editions
	q.Lock()
	if q.status.State == "running" {
		same, st := q.source == id, q.status
		q.Unlock()
		if same {
			writeJSON(w, 202, st)
		} else {
			writeErr(w, 429, "encoder busy")
		}
		return
	}
	st := editionStatus{State: "running"}
	q.source, q.status = id, st
	q.Unlock()
	go s.makeEdition(m, src, plan)
	writeJSON(w, 202, st)
}

func (s *server) makeEdition(m store.Member, src store.Recording, p editionPlan) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()
	go func() {
		select {
		case <-s.hub.closing:
			cancel()
		case <-ctx.Done():
		}
	}()
	q := &s.editions
	progress := func(percent int) { q.Lock(); q.status.Percent = percent; q.Unlock() }
	id, err := s.renderEdition(ctx, m, src, p, progress)
	q.Lock()
	defer q.Unlock()
	if err != nil {
		slog.Warn("recording edition failed", "recording", src.ID, "err", err)
		q.status = editionStatus{State: "failed"}
		if errors.Is(err, store.ErrStale) {
			q.status.State = "stale"
		}
		return
	}
	q.status = editionStatus{State: "done", Percent: 100, ID: id}
	s.hub.publish(m.Workspace.ID, liveEvent{Type: "changed", Topic: "recordings", Path: fmt.Sprintf("/api/recordings/%d", id), Member: m.ID, By: m.DisplayName})
}

func (s *server) renderEdition(ctx context.Context, m store.Member, src store.Recording, p editionPlan, progress func(int)) (int64, error) {
	f, err := os.CreateTemp(s.recDir, ".edition-*.mp3")
	if err != nil {
		return 0, err
	}
	name := f.Name()
	defer os.Remove(name)
	defer f.Close()
	peaks, err := encodeEdition(ctx, s.audioPath(src.ID, src.Ext), f, p, progress)
	if err != nil {
		return 0, err
	}
	if err = f.Sync(); err != nil {
		return 0, err
	}
	stat, err := f.Stat()
	if err != nil {
		return 0, err
	}
	if stat.Size() == 0 {
		return 0, errors.New("empty edition")
	}
	out := store.Recording{Duration: p.duration, Size: stat.Size()}
	out.Peaks, _ = json.Marshal(peaks)
	out.Chapters, _ = json.Marshal(p.chapters)
	installed := ""
	id, err := s.st.CreateEdition(ctx, m, src, out, func(id int64) error {
		dest := s.audioPath(id, "mp3")
		if err := os.Link(name, dest); err != nil {
			return err
		}
		installed = dest
		return nil
	})
	if err != nil && installed != "" {
		os.Remove(installed)
	}
	return id, err
}

const editionRate = 48000
const frameBytes = 4 // stereo 16-bit PCM

func frame(t float64) int64 { return int64(math.Round(t * editionRate)) }

// Decode a single known audio container, never playlists or network inputs.
// Only the selected PCM frames cross into a fresh encoder. No stream copy,
// original tags, artwork, compressed frame overlap or seek preroll.
func encodeEdition(ctx context.Context, path string, out *os.File, p editionPlan, progress func(int)) ([]int, error) {
	format := map[string]string{".wav": "wav", ".mp3": "mp3", ".ogg": "ogg", ".webm": "matroska", ".flac": "flac", ".m4a": "mov", ".aac": "aac"}[filepath.Ext(path)]
	if format == "" {
		return nil, errors.New("unknown format")
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	dec := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error", "-threads", "1", "-protocol_whitelist", "file", "-f", format, "-i", path, "-map", "0:a:0", "-ac", "2", "-ar", "48000", "-f", "s16le", "pipe:1")
	raw, err := dec.StdoutPipe()
	if err != nil {
		return nil, err
	}
	enc := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "pipe:0", "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "256k", "-threads", "1", "-f", "mp3", "-y", out.Name())
	dst, err := enc.StdinPipe()
	if err != nil {
		return nil, err
	}
	defer dst.Close()
	if err = dec.Start(); err != nil {
		return nil, err
	}
	defer func() { cancel(); dec.Wait() }()
	if err = enc.Start(); err != nil {
		return nil, err
	}
	peaks, err := selectFrames(raw, dst, p, progress)
	dst.Close()
	if err != nil {
		cancel()
		enc.Wait()
		return nil, err
	}
	if err = enc.Wait(); err != nil {
		return nil, err
	}
	return peaks, nil
}

func selectFrames(in io.Reader, out io.Writer, p editionPlan, progress func(int)) ([]int, error) {
	total := frame(p.duration)
	bins := min(int64(4000), total)
	peaks := make([]int, 2*bins)
	buf := make([]byte, 64<<10)
	var pos, written int64
	last := -1
	for _, span := range p.spans {
		a, b := frame(span.Start), frame(span.End)
		if a < pos {
			return nil, errors.New("overlapping chapters")
		}
		if _, err := io.CopyN(io.Discard, in, (a-pos)*frameBytes); err != nil {
			return nil, err
		}
		for pos = a; pos < b; {
			n := min(int64(len(buf)/frameBytes), b-pos)
			block := buf[:n*frameBytes]
			if got, err := io.ReadFull(in, block); err != nil {
				// Codec padding and millisecond rounding can shorten the last
				// decoded block slightly. Only pad a short tail with silence.
				if (!errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF)) ||
					total-written-int64(got/frameBytes) > editionRate/10 || pos == a && got == 0 {
					return nil, err
				}
				clear(block[got:])
			}
			for i := int64(0); i < n; i++ {
				k := 2 * ((written + i) * bins / total)
				// 5 ms fades at cut boundaries avoid clicks without borrowing samples.
				gain := min(int64(240), pos+i-a, b-pos-i-1)
				for _, off := range []int64{0, 2} {
					pair := block[i*frameBytes+off:]
					sample := int(int16(binary.LittleEndian.Uint16(pair))) * int(gain) / 240
					binary.LittleEndian.PutUint16(pair, uint16(sample))
					peaks[k] = min(peaks[k], sample>>8)
					peaks[k+1] = max(peaks[k+1], sample>>8)
				}
			}
			if _, err := out.Write(block); err != nil {
				return nil, err
			}
			pos += n
			written += n
			pct := int(written * 99 / total)
			if pct != last {
				progress(pct)
				last = pct
			}
		}
	}
	if written != total {
		return nil, errors.New("duration mismatch")
	}
	return peaks, nil
}
