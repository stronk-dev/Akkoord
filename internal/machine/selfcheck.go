package machine

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/procworker"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// AudioKinds are the derivation kinds a machine with a working ffmpeg can
// make (peaks, listening copies, renders, takes, the alignment envelope).
// VideoKinds need ffprobe as well, and the playback copy an H.264 encoder.
// Probe (reads the upload's header) and location removal (mclean) stay on
// the app and are never offered.
var (
	AudioKinds = []string{"peaks", "proxy", "rlow", "short", "chapter", "publish", "align", "align-vocal"}
	VideoKinds = []string{"mprep", "mstream"}
)

// Probe is the self-check: which tools work on this host. ffmpeg "" looks
// on PATH, "none" skips it.
type Probe struct {
	Devices      string
	VideoOff     bool
	SessionLimit int
	FFmpeg       string
	// FFprobe: "" looks on PATH, "none" skips it (no video kinds then).
	FFprobe string
	// Restrict, when set, limits the offered kinds (-kinds on the host).
	Restrict []string
	// Parts, when set, checks the Partijen separator (script, interpreter
	// and models on this host); Partijen are offered when it passes.
	Parts func() bool
}

// Run makes the processing part of the offers.
func (p Probe) Run(ctx context.Context) Processing {
	out, _ := p.Check(ctx)
	return out
}

// Check reports the offers and separately returns the local device choices.
func (p Probe) Check(ctx context.Context) (Processing, procworker.VideoEncoders) {
	var video procworker.VideoEncoders
	video.SessionLimit = max(1, p.SessionLimit)
	if p.Devices == "" {
		p.Devices = "auto"
	}
	var out Processing
	ff := ""
	if p.FFmpeg != "none" {
		name := p.FFmpeg
		if name == "" {
			name = "ffmpeg"
		}
		ff, _ = exec.LookPath(name)
	}
	if ff == "" {
		out.Checks = append(out.Checks, Check{Name: "ffmpeg", Reason: "missing"})
	} else {
		if err := (mediaproc.Tools{FFmpeg: ff}).SelfCheck(ctx); err != nil {
			out.Checks = append(out.Checks, Check{Name: "ffmpeg", Reason: "selfcheck"})
		} else {
			out.Checks = append(out.Checks, Check{Name: "ffmpeg", OK: true})
			out.Kinds = append(out.Kinds, AudioKinds...)
		}
		fp := ""
		if p.FFprobe != "none" {
			name := p.FFprobe
			if name == "" {
				name = "ffprobe"
			}
			fp, _ = exec.LookPath(name)
		}
		if fp == "" {
			out.Checks = append(out.Checks, Check{Name: "ffprobe", Reason: "missing"})
		} else {
			out.Checks = append(out.Checks, Check{Name: "ffprobe", OK: true})
			// Preparation still shares the audio lane and its self-check.
			if len(out.Kinds) > 0 {
				out.Kinds = append(out.Kinds, "mprep")
			}
		}

		if fp != "" && !p.VideoOff && (p.Restrict == nil || slices.Contains(p.Restrict, "mstream")) {
			tools := mediaproc.Tools{FFmpeg: ff, FFprobe: fp}
			video.Software = tools.CheckVideo(ctx, "") == nil
			out.Checks = append(out.Checks, encoderCheck("libx264", video.Software))
			if p.Devices != "cpu" {
				if m, err := stemload.New("", p.Devices); err == nil {
					for _, gpu := range m.Video(ctx, video.SessionLimit).GPUs {
						if tools.CheckVideo(ctx, gpu) == nil {
							video.GPUs = append(video.GPUs, gpu)
						}
					}
				}
				out.Checks = append(out.Checks, encoderCheck("nvenc", len(video.GPUs) > 0))
			}
			if video.Available() {
				out.Kinds = append(out.Kinds, "mstream")
			}
		}
	}
	if p.Parts != nil {
		if p.Parts() {
			out.Checks = append(out.Checks, Check{Name: "parts", OK: true})
			out.Kinds = append([]string{"parts"}, out.Kinds...)
		} else {
			out.Checks = append(out.Checks, Check{Name: "parts", Reason: "missing"})
		}
	}
	if p.Restrict != nil {
		out.Restricted = true
		out.Kinds = slices.DeleteFunc(out.Kinds, func(k string) bool { return !slices.Contains(p.Restrict, k) })
	}
	if out.Kinds == nil {
		out.Kinds = []string{}
	}
	return out, video
}

func encoderCheck(name string, ok bool) Check {
	if ok {
		return Check{Name: name, OK: true}
	}
	reason := "selfcheck"
	if name == "nvenc" {
		reason = "unavailable"
	}
	return Check{Name: name, Reason: reason}
}

// pool reports a host folder: free and total bytes and whether the machine
// can write there. A folder that does not exist yet is made (0700).
func pool(id string, classes []string, dir string) Pool {
	p := Pool{ID: id, Classes: classes, Path: dir}
	if !filepath.IsAbs(dir) {
		p.Reason = "path"
		return p
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		p.Reason = "missing"
		return p
	}
	f, err := os.CreateTemp(dir, vaultdisk.CheckPrefix+"*")
	if err != nil {
		p.Reason = "readonly"
	} else {
		f.Close()
		os.Remove(f.Name())
		p.OK = true
	}
	p.Free, p.Total = diskSpace(dir)
	return p
}

func host() (string, string, int) { return runtime.GOOS, runtime.GOARCH, runtime.NumCPU() }
