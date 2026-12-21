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
	"strconv"
	"strings"
)

// Session photos and videos (docs/SESSION_PHOTOS.md §8) and the alignment
// envelope. The app's local lane and a processing machine run these same
// recipes. A machine only ever gets an item whose location data the app
// removed already, or a recording's audio.

// VideoMeta is what ffprobe says about a video.
type VideoMeta struct {
	Duration float64
	Width    int // upright
	Height   int
	Codec    string
	PixFmt   string
	HDR      bool // PQ or HLG transfer
	Audio    string
}

// ProbeVideo reads a video's streams and duration.
func (t Tools) ProbeVideo(ctx context.Context, file string) (VideoMeta, error) {
	var vm VideoMeta
	cmd, tail := t.Command(ctx, t.FFprobe, "-v", "error", "-show_entries",
		"format=duration:stream=codec_type,codec_name,width,height,pix_fmt,color_transfer:stream_side_data=rotation", "-of", "json", "--", file)
	out, err := cmd.Output()
	if err != nil {
		return vm, Failed(err, tail)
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

// Run runs ffmpeg with args, reporting progress (seconds of output) when asked.
func (t Tools) Run(ctx context.Context, progress func(sec float64), args ...string) error {
	return t.runVideo(ctx, "", progress, args...)
}

func (t Tools) runVideo(ctx context.Context, gpu string, progress func(float64), args ...string) error {
	base := []string{"-nostdin", "-hide_banner", "-loglevel", "error", "-nostats"}
	if progress != nil {
		base = append(base, "-progress", "pipe:1")
	}
	cmd, tail := t.Command(ctx, t.FFmpeg, append(base, args...)...)
	if gpu != "" {
		cmd.Env = append(cmd.Env, "CUDA_VISIBLE_DEVICES="+gpu)
	}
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
		if progress != nil && (k == "out_time_us" || k == "out_time_ms") {
			if us, err := strconv.ParseInt(v, 10, 64); err == nil && us > 0 {
				progress(float64(us) / 1e6)
			}
		}
	}
	io.Copy(io.Discard, stdout)
	if err := cmd.Wait(); err != nil {
		return Failed(err, tail)
	}
	return nil
}

// RemuxClean copies the video and audio streams into a new file without any
// metadata, the index in front.
func (t Tools) RemuxClean(ctx context.Context, in, out, ext string) error {
	format := map[string]string{"mp4": "mp4", "mov": "mov", "webm": "matroska"}[ext]
	if format == "" {
		return errors.New("unknown container")
	}
	args := []string{"-i", in, "-map", "0:v", "-map", "0:a?", "-c", "copy", "-map_metadata", "-1", "-map_chapters", "-1"}
	if format != "matroska" {
		args = append(args, "-movflags", "+faststart")
	}
	return t.Run(ctx, nil, append(args, "-f", format, "-y", out)...)
}

// toneMap turns PQ/HLG into SDR BT.709 (zscale and tonemap, as in Debian's ffmpeg).
const toneMap = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"

// fit1080 limits the short side to 1080 px (portrait clips stay sharp).
const fit1080 = "scale='if(gte(iw,ih),-2,min(1080,iw))':'if(gte(iw,ih),min(1080,ih),-2)'"

// PosterEdge is the longest edge of a poster frame.
const PosterEdge = 1280

// Poster grabs one upright frame at sec as a JPEG, long edge at most 1280.
func (t Tools) Poster(ctx context.Context, in, out string, sec float64, hdr bool) error {
	vf := "scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))'"
	if hdr {
		vf = toneMap + "," + vf
	}
	err := t.Run(ctx, nil, "-ss", strconv.FormatFloat(sec, 'f', 3, 64), "-i", in, "-frames:v", "1", "-vf", vf, "-map_metadata", "-1", "-q:v", "3", "-f", "image2", "-y", out)
	if err != nil && hdr { // no zscale in this ffmpeg: a washed-out frame beats none
		return t.Poster(ctx, in, out, sec, false)
	}
	return err
}

// PlaybackCopies is the same recipe on this server and on a processing
// machine. For browser-ready originals and existing copies only the low
// file is needed. A failed extra encode must not discard a good main copy.
func (t Tools) PlaybackCopies(ctx context.Context, in, main, low string, vm VideoMeta, progress func(float64)) (bool, error) {
	return t.PlaybackOn(ctx, in, main, low, vm, progress, nil)
}

// VideoDevice selects a locally checked GPU UUID or "" for libx264.
// An unavailable device can decline work before starting another copy.
type VideoDevice func(failed bool) (string, error)

func (t Tools) PlaybackOn(ctx context.Context, in, main, low string, vm VideoMeta, progress func(float64), selectDevice VideoDevice) (bool, error) {
	// The small copy is optional on codec errors. A load veto instead
	// returns the lease, including when a GPU fails on the second copy.
	var veto error
	copyOne := func(out string, small bool, report func(float64)) error {
		if selectDevice != nil {
			gpu, err := selectDevice(false)
			veto = err
			if err != nil {
				return err
			}
			if gpu != "" {
				err = t.streamCopy(ctx, in, out, vm, small, report, gpu)
				if ctx.Err() != nil {
					return ctx.Err()
				}
				if err == nil {
					return nil
				}
				// One software retry of this output only. The worker decides
				// whether CPU is available, or yields the lease.
				if _, veto = selectDevice(true); veto != nil {
					return veto
				}
			}
		}
		return t.streamCopy(ctx, in, out, vm, small, report, "")
	}
	fraction := 1.0
	if main != "" {
		if low != "" {
			fraction = .75
		}
		if err := copyOne(main, false, func(sec float64) { progress(fraction * sec) }); err != nil {
			return false, err
		}
	} else {
		fraction = 0
	}
	if low == "" {
		return false, nil
	}
	err := copyOne(low, true, func(sec float64) { progress(fraction*vm.Duration + (1-fraction)*sec) })
	if err != nil && main != "" && ctx.Err() == nil && veto == nil {
		return false, nil
	}
	return err == nil, err
}

// Limit the short edge without enlarging small or portrait recordings.
// Both are progressive H.264/AAC MP4 with metadata removed and moov first.
func (t Tools) streamCopy(ctx context.Context, in, out string, vm VideoMeta, low bool, progress func(sec float64), gpu string) error {
	fit, crf, rate, buf, audio := fit1080, "21", "10M", "20M", "160k"
	if low {
		fit, crf, rate, buf, audio = "scale='if(gte(iw,ih),-2,min(480,iw))':'if(gte(iw,ih),min(480,ih),-2)'", "26", "1100k", "2200k", "96k"
	}
	vf := fit + ",format=yuv420p"
	if vm.HDR {
		vf = toneMap + "," + fit
	}
	var args []string
	encoder := []string{"-c:v", "libx264", "-preset", "medium", "-crf", crf}
	if gpu != "" {
		args = []string{"-hwaccel", "cuda", "-hwaccel_device", "0", "-hwaccel_output_format", "cuda"}
		vf = "scale_cuda=" + strings.TrimPrefix(fit, "scale=") + ":format=nv12"
		if vm.HDR {
			// Keep the 10-bit signal through resizing. Use the same Hable
			// conversion as the app before sending SDR back to NVENC.
			vf = "scale_cuda=" + strings.TrimPrefix(fit, "scale=") + ":format=p010le,hwdownload,format=p010le,format=yuv420p10le," + toneMap + ",hwupload_cuda"
		}
		encoder = []string{"-c:v", "h264_nvenc", "-gpu", "0", "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", crf, "-b:v", "0"}
	}
	args = append(args, "-i", in, "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf)
	args = append(args, encoder...)
	args = append(args, "-maxrate", rate, "-bufsize", buf, "-profile:v", "high",
		"-c:a", "aac", "-b:a", audio, "-ac", "2", "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", "-y", out)
	err := t.runVideo(ctx, gpu, progress, args...)
	if err != nil && gpu == "" && vm.HDR && ctx.Err() == nil {
		vm.HDR = false
		return t.streamCopy(ctx, in, out, vm, low, progress, gpu)
	}
	return err
}

// HEICToJPEG converts a HEIC/AVIF photo to a JPEG without metadata (upright).
func (t Tools) HEICToJPEG(ctx context.Context, in, out string) error {
	return t.Run(ctx, nil, "-i", in, "-frames:v", "1", "-map_metadata", "-1", "-q:v", "2", "-f", "image2", "-y", out)
}

// PlaysAsIs: the original is already what the playback copy would be
// (H.264 4:2:0 SDR up to 1080p with AAC or no audio, in MP4/MOV).
func PlaysAsIs(vm VideoMeta, ext string) bool {
	return (ext == "mp4" || ext == "mov") && vm.Codec == "h264" && vm.PixFmt == "yuv420p" && !vm.HDR &&
		min(vm.Width, vm.Height) <= 1080 && (vm.Audio == "" || vm.Audio == "aac")
}

// ---------- alignment envelope ----------

// EnvelopeStep is the envelope's resolution: one amplitude per 50 ms.
const EnvelopeStep = .05

// Envelope decodes the first audio stream from in and returns its peak
// amplitude (0..1) per EnvelopeStep. Input is restricted to this one
// private pipe, also for playlist-shaped files: no protocol, path or URL a
// recording names may be opened. maxDuration caps the decoded seconds.
func (t Tools) Envelope(ctx context.Context, in io.Reader, maxDuration int) ([]float64, error) {
	const rate = 8000
	cmd, tail := t.Command(ctx, t.FFmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
		"-protocol_whitelist", "pipe", "-i", "pipe:0", "-vn", "-map", "0:a:0", "-ac", "1", "-ar", strconv.Itoa(rate),
		"-t", strconv.Itoa(maxDuration), "-f", "s16le", "-")
	cmd.Stdin = in
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = Start(cmd); err != nil {
		return nil, err
	}
	r := bufio.NewReaderSize(pipe, 32<<10)
	var amps []float64
	buf := make([]byte, int(rate*EnvelopeStep)*2)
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
		if len(amps) > int(float64(maxDuration)/EnvelopeStep) {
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
		return nil, Failed(errors.New("cannot decode alignment audio"), tail)
	}
	return amps, nil
}

// EnvelopeBytes encodes an envelope as little-endian float32, the format a
// machine hands in (envelope.f32).
func EnvelopeBytes(amps []float64) []byte {
	b := make([]byte, 4*len(amps))
	for i, v := range amps {
		binary.LittleEndian.PutUint32(b[4*i:], math.Float32bits(float32(v)))
	}
	return b
}

// ParseEnvelope reads envelope.f32 back. It refuses a length that is not
// whole floats and any value outside 0..1.
func ParseEnvelope(b []byte) ([]float64, error) {
	if len(b) == 0 || len(b)%4 != 0 {
		return nil, errors.New("envelope length")
	}
	out := make([]float64, len(b)/4)
	for i := range out {
		v := float64(math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:])))
		if math.IsNaN(v) || v < 0 || v > 1 {
			return nil, errors.New("envelope value")
		}
		out[i] = v
	}
	return out, nil
}
