//go:build !(linux || darwin)

package procworker

import (
	"context"
	"errors"
	"net/http"
)

// Options configure one processing lane on a machine (Linux and macOS only).
type Options struct {
	Video                                  VideoEncoders
	Base                                   string
	HTTP                                   *http.Client
	State, Models, Script, Python, Devices string
	Parts                                  bool
	Kinds                                  []string
	Slots                                  map[string]int
	FFmpeg, FFprobe                        string
}

var ModelFiles = []string{"mel-roformer.fp16.onnx", "htdemucs_fp16weights.onnx"}

func PartsReady(script, python, models string) bool { return false }
func Run(ctx context.Context, o Options) error {
	return errors.New("processing runs on Linux and macOS machines")
}
func LookTool(flag, name string) string { return "" }
