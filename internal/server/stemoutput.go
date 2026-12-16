package server

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Accept one complete bundle in a fixed order. The worker never chooses
// filenames, content types, storage targets, source ids or output generations.
func (s *server) stemOutput(ctx context.Context, r *http.Request, a *stemAttempt) error {
	p := a.set
	sizes := strings.Split(r.Header.Get("X-Sizes"), ",")
	if len(sizes) != len(partNames) || len(r.Header.Get("X-SHA256")) != 64 {
		return errChecksum
	}
	p.Files = make(map[string]store.PartFile)
	p.Bytes = 0
	limit := int64(2 << 30)
	if a.probed && a.duration > 0 {
		limit = min(limit, int64(a.duration*32768)+(2<<20))
	}
	for i, name := range partNames {
		n, err := strconv.ParseInt(sizes[i], 10, 64)
		if err != nil || n < 64 || n > limit {
			return errChecksum
		}
		p.Files[name] = store.PartFile{Offset: p.Bytes, Size: n, Ext: "m4a", MIME: "audio/mp4"}
		p.Bytes += n
	}
	if p.Bytes != r.ContentLength {
		return errChecksum
	}
	// Leave room for both the staged bundle and the immutable local copy.
	if err := s.roomFor(2 * p.Bytes); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.recDir, ".parts-*")
	if err != nil {
		return err
	}
	// Unlink immediately where supported. No private scratch file after a crash.
	if os.Remove(f.Name()) != nil {
		defer os.Remove(f.Name())
	}
	defer f.Close()
	h := sha256.New()
	if _, err = io.CopyN(io.MultiWriter(f, h), r.Body, p.Bytes); err != nil {
		return err
	}
	p.Digest = hex.EncodeToString(h.Sum(nil))
	if p.Digest != r.Header.Get("X-SHA256") {
		return errChecksum
	}
	var duration float64
	for _, name := range partNames {
		file := p.Files[name]
		d := stemDuration(f, file)
		if d <= 0 || d > maxRecDuration+1 || duration > 0 && math.Abs(d-duration) > .025 ||
			a.probed && a.duration > 0 && math.Abs(d-a.duration) > max(1, a.duration*.005) {
			return errChecksum
		}
		if s.ff.ffprobe != "" && !s.ff.validStem(ctx, io.NewSectionReader(f, file.Offset, file.Size)) {
			return errChecksum
		}
		if duration == 0 {
			duration = d
		}
	}
	p.Gen, p.Model, p.WeightsSHA, p.Version, p.Runner, p.MadeAt = a.claim.Input.Gen, stemsModel, stemsWeights, "1", a.claim.RunnerID, time.Now().Unix()
	return s.saveParts(ctx, p, f)
}

// The pinned encoder writes a fast-start M4A with mvhd first inside
// moov, followed by media data. Read just the headers even for long sets.
func stemDuration(f *os.File, file store.PartFile) float64 {
	var info movInfo
	var head [16]byte
	end := file.Offset + file.Size
	off := file.Offset
	for boxes := 0; boxes < 8 && end-off >= 16; boxes++ {
		if _, err := f.ReadAt(head[:], off); err != nil {
			return 0
		}
		n := int64(binary.BigEndian.Uint32(head[:4]))
		if n < 8 || n > end-off {
			return 0
		}
		kind := string(head[4:8])
		if boxes == 0 && (kind != "ftyp" || string(head[8:12]) != "M4A ") {
			return 0
		}
		switch kind {
		case "moov":
			length := int64(binary.BigEndian.Uint32(head[8:12]))
			if length < 28 || length > n-8 || string(head[12:16]) != "mvhd" {
				return 0
			}
			info.readMvhd(f, off+16, length-8)
		case "mdat":
			if off+n == end {
				return info.Duration
			}
			return 0
		case "free", "ftyp":
		default:
			return 0
		}
		off += n
	}
	return 0
}

func (t tools) validStem(ctx context.Context, input io.Reader) bool {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd, _ := t.command(ctx, t.ffprobe, "-v", "error", "-protocol_whitelist", "pipe", "-f", "mov", "-show_entries", "stream=codec_name,channels", "-of", "json", "pipe:0")
	cmd.Stdin = input
	out, err := cmd.Output()
	var result struct {
		Streams []struct {
			Codec    string `json:"codec_name"`
			Channels int    `json:"channels"`
		}
	}
	return err == nil && json.Unmarshal(out, &result) == nil && len(result.Streams) == 1 && result.Streams[0].Codec == "aac" && result.Streams[0].Channels == 2
}
