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
	"strconv"
	"strings"
	"time"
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

// videoMeta is what ffprobe says about a video.
type videoMeta struct {
	Duration float64
	Width    int // upright
	Height   int
	Codec    string
	PixFmt   string
	HDR      bool // PQ or HLG transfer
	Audio    string
}

func (t tools) probeVideo(ctx context.Context, file string) (videoMeta, error) {
	var vm videoMeta
	cmd, tail := t.command(ctx, t.ffprobe, "-v", "error", "-show_entries",
		"format=duration:stream=codec_type,codec_name,width,height,pix_fmt,color_transfer:stream_side_data=rotation", "-of", "json", "--", file)
	out, err := cmd.Output()
	if err != nil {
		return vm, failed(err, tail)
	}
	var p struct {
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
		Streams []struct {
			Type     string `json:"codec_type"`
			Codec    string `json:"codec_name"`
			Width    int    `json:"width"`
			Height   int    `json:"height"`
			PixFmt   string `json:"pix_fmt"`
			Transfer string `json:"color_transfer"`
			Side     []struct {
				Rotation float64 `json:"rotation"`
			} `json:"side_data_list"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(out, &p); err != nil {
		return vm, fmt.Errorf("ffprobe output: %w", err)
	}
	if d, err := strconv.ParseFloat(p.Format.Duration, 64); err == nil && d > 0 && !math.IsInf(d, 0) {
		vm.Duration = math.Round(d*1000) / 1000
	}
	for _, s := range p.Streams {
		switch s.Type {
		case "video":
			if vm.Codec != "" || s.Codec == "mjpeg" || s.Codec == "png" { // cover art
				continue
			}
			vm.Codec, vm.PixFmt, vm.Width, vm.Height = s.Codec, s.PixFmt, s.Width, s.Height
			vm.HDR = s.Transfer == "smpte2084" || s.Transfer == "arib-std-b67"
			for _, sd := range s.Side {
				if r := math.Mod(math.Abs(sd.Rotation), 180); r > 45 && r < 135 {
					vm.Width, vm.Height = vm.Height, vm.Width
				}
			}
		case "audio":
			if vm.Audio == "" {
				vm.Audio = s.Codec
			}
		}
	}
	if vm.Codec == "" {
		return vm, errors.New("no video stream")
	}
	return vm, nil
}

// run runs ffmpeg with args, reporting progress (seconds of output) when asked.
func (t tools) run(ctx context.Context, progress func(sec float64), args ...string) error {
	base := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-nostats"}
	if progress != nil {
		base = append(base, "-progress", "pipe:1")
	}
	cmd, tail := t.command(ctx, t.ffmpeg, append(base, args...)...)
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
		if progress != nil && (k == "out_time_us" || k == "out_time_ms") {
			if us, err := strconv.ParseInt(v, 10, 64); err == nil && us > 0 {
				progress(float64(us) / 1e6)
			}
		}
	}
	io.Copy(io.Discard, stdout)
	if err := cmd.Wait(); err != nil {
		return failed(err, tail)
	}
	return nil
}

// remuxClean copies the video and audio streams into a new file without any
// metadata, the index in front.
func (t tools) remuxClean(ctx context.Context, in, out, ext string) error {
	format := map[string]string{"mp4": "mp4", "mov": "mov", "webm": "matroska"}[ext]
	if format == "" {
		return errors.New("unknown container")
	}
	args := []string{"-i", in, "-map", "0:v", "-map", "0:a?", "-c", "copy", "-map_metadata", "-1", "-map_chapters", "-1"}
	if format != "matroska" {
		args = append(args, "-movflags", "+faststart")
	}
	return t.run(ctx, nil, append(args, "-f", format, "-y", out)...)
}

// toneMap turns PQ/HLG into SDR BT.709 (zscale and tonemap, as in Debian's ffmpeg).
const toneMap = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"

// fit1080 limits the short side to 1080 px (portrait clips stay sharp).
const fit1080 = "scale='if(gte(iw,ih),-2,min(1080,iw))':'if(gte(iw,ih),min(1080,ih),-2)'"

// poster grabs one upright frame at sec as a JPEG, long edge at most 1280.
func (t tools) poster(ctx context.Context, in, out string, sec float64, hdr bool) error {
	vf := "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'"
	if hdr {
		vf = toneMap + "," + vf
	}
	err := t.run(ctx, nil, "-ss", strconv.FormatFloat(sec, 'f', 3, 64), "-i", in, "-frames:v", "1", "-vf", vf, "-map_metadata", "-1", "-q:v", "3", "-f", "image2", "-y", out)
	if err != nil && hdr { // no zscale in this ffmpeg: a washed-out frame beats none
		return t.poster(ctx, in, out, sec, false)
	}
	return err
}

// streamCopy encodes the 1080p H.264 playback copy (CRF 21, faststart).
func (t tools) streamCopy(ctx context.Context, in, out string, vm videoMeta, progress func(sec float64)) error {
	vf := fit1080 + ",format=yuv420p"
	if vm.HDR {
		vf = toneMap + "," + fit1080
	}
	args := []string{"-i", in, "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf,
		"-c:v", "libx264", "-preset", "medium", "-crf", "21", "-maxrate", "10M", "-bufsize", "20M", "-profile:v", "high",
		"-c:a", "aac", "-b:a", "160k", "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", "-y", out}
	err := t.run(ctx, progress, args...)
	if err != nil && vm.HDR && ctx.Err() == nil {
		vm.HDR = false
		return t.streamCopy(ctx, in, out, vm, progress)
	}
	return err
}

// heicToJPEG converts a HEIC/AVIF photo to a JPEG without metadata (upright).
func (t tools) heicToJPEG(ctx context.Context, in, out string) error {
	return t.run(ctx, nil, "-i", in, "-frames:v", "1", "-map_metadata", "-1", "-q:v", "2", "-f", "image2", "-y", out)
}

// playsAsIs: the original is already what the playback copy would be
// (H.264 4:2:0 SDR up to 1080p with AAC or no audio, in MP4/MOV).
func playsAsIs(vm videoMeta, ext string) bool {
	return (ext == "mp4" || ext == "mov") && vm.Codec == "h264" && vm.PixFmt == "yuv420p" && !vm.HDR &&
		min(vm.Width, vm.Height) <= 1080 && (vm.Audio == "" || vm.Audio == "aac")
}
