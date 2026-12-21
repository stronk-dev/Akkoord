package mediaproc

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"time"
)

// CheckVideo encodes synthetic material and exercises the playback recipe
// including decoding, scaling and AAC. A compiled-in encoder alone says
// nothing about the driver, device access or available encoder sessions.
func (t Tools) CheckVideo(ctx context.Context, gpu string) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	dir, err := os.MkdirTemp("", "akkoord-encoder-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	in, out := filepath.Join(dir, "check.mp4"), filepath.Join(dir, "copy.mp4")
	codec := "libx264"
	if gpu != "" {
		codec = "h264_nvenc"
	}
	if err = t.runVideo(ctx, gpu, nil, "-f", "lavfi", "-i", "color=size=640x512:rate=10:duration=0.3",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=0.3", "-pix_fmt", "yuv420p", "-c:v", codec, "-c:a", "aac", "-y", in); err != nil {
		return err
	}
	if err = t.streamCopy(ctx, in, out, VideoMeta{}, true, nil, gpu); err != nil {
		return err
	}
	vm, err := t.ProbeVideo(ctx, out)
	if err != nil {
		return err
	}
	if vm.Codec != "h264" || vm.Audio != "aac" || vm.PixFmt != "yuv420p" || vm.Height != 480 || vm.Width != 600 || vm.Duration <= 0 {
		return errors.New("invalid video self-check output")
	}
	return nil
}
