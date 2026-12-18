package server

import (
	"context"
	"encoding/binary"
	"errors"
	"math"
	"os"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
)

// Videos (docs/SESSION_PHOTOS.md §8). The original is kept with its location
// removed; with ffmpeg a 1080p H.264 copy plays in every browser.
//
// Metadata, always (pure Go, at upload): the MP4/QuickTime container is walked
// and every metadata box that can hold a location (moov/udta with ©xyz and
// loci, moov/meta with com.apple.quicktime.location.ISO6709, the same under
// each trak, and top-level uuid/XMP, meta and udta boxes) is renamed "free"
// in place and zeroed: same size, so no offset moves and nothing is re-encoded. With
// ffmpeg the file is then also remuxed without any metadata
// (-map_metadata -1, stream copy, video and audio streams only, so timed
// metadata tracks go) and with the index in front (faststart).
//
// Without ffmpeg: MP4/MOV is kept (blanked as above) and plays as it is in
// browsers that can decode it; the browser sends a poster frame. WebM/MKV
// cannot be blanked in pure Go, so it is refused without ffmpeg. A container
// the walk cannot read stays in its uploader's tray with warn 'meta' and can
// never be shared.

// sniffMedia names what the first bytes are: kind photo|video, the extension
// and type to store and serve. "" for anything else.
func sniffMedia(b []byte) (kind, ext, mime string) {
	has := func(off int, sig string) bool { return len(b) >= off+len(sig) && string(b[off:off+len(sig)]) == sig }
	switch {
	case len(b) >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF:
		return "photo", "jpg", "image/jpeg"
	case has(0, "\x89PNG\r\n\x1a\n"):
		return "photo", "png", "image/png"
	case has(0, "RIFF") && has(8, "WEBP"):
		return "photo", "webp", "image/webp"
	case has(4, "ftyp") && len(b) >= 12:
		switch string(b[8:12]) {
		case "heic", "heix", "hevc", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "avif", "avis":
			return "photo", "heic", "image/heic"
		case "qt  ":
			return "video", "mov", "video/quicktime"
		}
		return "video", "mp4", "video/mp4"
	case has(4, "moov") || has(4, "mdat") || has(4, "wide") || has(4, "free") || has(4, "skip"):
		return "video", "mov", "video/quicktime"
	case has(0, "\x1a\x45\xdf\xa3"):
		return "video", "webm", "video/webm"
	}
	return "", "", ""
}

// movInfo is what the container says (all optional).
type movInfo struct {
	Duration float64 // seconds
	Created  int64   // unix ms (mvhd creation_time, UTC), 0: none
	Width    int     // upright
	Height   int
}

var errBadContainer = errors.New("cannot read the video container")

// blankMovMeta renames the metadata boxes of an MP4/MOV file to "free" in
// place and reads duration, creation time and size on the way.
func blankMovMeta(path string) (movInfo, error) {
	var info movInfo
	f, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return info, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return info, err
	}
	size := st.Size()
	// blank renames the box at off to "free" and zeroes its contents, so
	// nothing of it is left in the file.
	blank := func(off, hl, n int64) error {
		if _, err := f.WriteAt([]byte("free"), off+4); err != nil {
			return err
		}
		zero := make([]byte, 64<<10)
		for p := off + hl; p < off+n; p += int64(len(zero)) {
			if _, err := f.WriteAt(zero[:min(int64(len(zero)), off+n-p)], p); err != nil {
				return err
			}
		}
		return nil
	}
	// header reads a box header at off within [off, end): type, header length, box length.
	header := func(off, end int64) (string, int64, int64, error) {
		var h [16]byte
		if end-off < 8 {
			return "", 0, 0, errBadContainer
		}
		if _, err := f.ReadAt(h[:8], off); err != nil {
			return "", 0, 0, errBadContainer
		}
		n, hl := int64(binary.BigEndian.Uint32(h[:4])), int64(8)
		switch n {
		case 0:
			n = end - off
		case 1:
			if _, err := f.ReadAt(h[8:16], off+8); err != nil {
				return "", 0, 0, errBadContainer
			}
			n, hl = int64(binary.BigEndian.Uint64(h[8:16])), 16
		}
		if n < hl || off+n > end {
			return "", 0, 0, errBadContainer
		}
		return string(h[4:8]), hl, n, nil
	}
	var walk func(from, end int64, depth int) error
	walk = func(from, end int64, depth int) error {
		for off := from; off < end; {
			if end-off < 8 { // padding at the end of a parent
				break
			}
			typ, hl, n, err := header(off, end)
			if err != nil {
				return err
			}
			body := off + hl
			switch {
			case typ == "udta" || typ == "meta" || (typ == "uuid" && depth <= 1) || typ == "XMP_" || typ == "loci" || typ == "\xa9xyz":
				if err := blank(off, hl, n); err != nil {
					return err
				}
			case typ == "moov" || typ == "trak":
				if depth < 3 {
					if err := walk(body, off+n, depth+1); err != nil {
						return err
					}
				}
			case typ == "mvhd":
				info.readMvhd(f, body, n-hl)
			case typ == "tkhd":
				info.readTkhd(f, body, n-hl)
			}
			off += n
		}
		return nil
	}
	if err := walk(0, size, 0); err != nil {
		return info, err
	}
	return info, f.Sync()
}

// mac1904 is the QuickTime epoch.
var mac1904 = time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC)

func (m *movInfo) readMvhd(f *os.File, off, n int64) {
	b := make([]byte, min(n, 32))
	if _, err := f.ReadAt(b, off); err != nil || len(b) < 20 {
		return
	}
	var created uint64
	var scale uint32
	var dur uint64
	if b[0] == 1 {
		if len(b) < 32 {
			return
		}
		created, scale, dur = binary.BigEndian.Uint64(b[4:]), binary.BigEndian.Uint32(b[20:]), binary.BigEndian.Uint64(b[24:])
	} else {
		created, scale, dur = uint64(binary.BigEndian.Uint32(b[4:])), binary.BigEndian.Uint32(b[12:]), uint64(binary.BigEndian.Uint32(b[16:]))
	}
	if scale > 0 && dur != math.MaxUint32 && dur != math.MaxUint64 {
		m.Duration = math.Round(float64(dur)/float64(scale)*1000) / 1000
	}
	if created > 0 && created < 1<<40 {
		t := mac1904.Add(time.Duration(created) * time.Second)
		if t.Year() >= 2000 && t.Before(time.Now().Add(48*time.Hour)) {
			m.Created = t.UnixMilli()
		}
	}
}

func (m *movInfo) readTkhd(f *os.File, off, n int64) {
	b := make([]byte, min(n, 96))
	if _, err := f.ReadAt(b, off); err != nil {
		return
	}
	mat, wh := 40, 76
	if len(b) > 0 && b[0] == 1 {
		mat, wh = 52, 88
	}
	if len(b) < wh+8 {
		return
	}
	w, h := int(binary.BigEndian.Uint32(b[wh:])>>16), int(binary.BigEndian.Uint32(b[wh+4:])>>16)
	if w <= 0 || h <= 0 || w > 16384 || h > 16384 {
		return
	}
	a, bb := int32(binary.BigEndian.Uint32(b[mat:])), int32(binary.BigEndian.Uint32(b[mat+4:]))
	if a == 0 && bb != 0 { // rotated by 90 or 270 degrees
		w, h = h, w
	}
	if w*h > m.Width*m.Height {
		m.Width, m.Height = w, h
	}
}

// ---------- ffmpeg ----------

// The recipes are internal/mediaproc, which a processing machine runs too.

type videoMeta = mediaproc.VideoMeta

func (t tools) probeVideo(ctx context.Context, file string) (videoMeta, error) {
	return t.mp().ProbeVideo(ctx, file)
}

func (t tools) remuxClean(ctx context.Context, in, out, ext string) error {
	return t.mp().RemuxClean(ctx, in, out, ext)
}

func (t tools) poster(ctx context.Context, in, out string, sec float64, hdr bool) error {
	return t.mp().Poster(ctx, in, out, sec, hdr)
}

func (t tools) streamCopy(ctx context.Context, in, out string, vm videoMeta, progress func(sec float64)) error {
	return t.mp().StreamCopy(ctx, in, out, vm, progress)
}

func (t tools) heicToJPEG(ctx context.Context, in, out string) error {
	return t.mp().HEICToJPEG(ctx, in, out)
}

func playsAsIs(vm videoMeta, ext string) bool { return mediaproc.PlaysAsIs(vm, ext) }
