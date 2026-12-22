package machine

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"github.com/stronk-dev/akkoord/internal/procworker"
	"github.com/stronk-dev/akkoord/internal/stemload"
)

// ReadyEvery is how often a linked machine measures its readiness again;
// the heartbeats in between repeat the last measurement.
const ReadyEvery = 30 * time.Second

// Readiness measures what Beheer shows in a GPU host's Details. It is the
// host's own flags: the devices and session limit for video and Partijen,
// and where the Partijen runtime lives.
type Readiness struct {
	Devices string
	// GPU: this host is meant to be a GPU host (the CUDA images), so a
	// missing driver is reported rather than taken for a NAS.
	GPU          bool
	SessionLimit int
	Script       string
	Python       string
	Models       string
	// Now and probe are for tests.
	Now   func() time.Time
	probe func(ctx context.Context, devices string, limit int) stemload.Ready
}

// Report measures once. nil for a machine that is no GPU host: no NVIDIA
// driver visible, no GPU asked for with -devices, and no Partijen runtime.
func (r Readiness) Report(ctx context.Context) *Ready {
	probe := r.probe
	if probe == nil {
		probe = stemload.Readiness
	}
	now := time.Now
	if r.Now != nil {
		now = r.Now
	}
	limit := max(1, r.SessionLimit)
	nv := probe(ctx, r.Devices, limit)
	parts := r.parts()
	asked := r.GPU || r.Devices != "" && r.Devices != "auto" && r.Devices != "cpu"
	if (nv.NVIDIA == "missing" || nv.NVIDIA == "off") && !asked && parts == nil {
		return nil
	}
	out := &Ready{At: now().Unix(), NVIDIA: nv.NVIDIA, Driver: nv.Driver, CUDA: nv.CUDA, GPUs: []ReadyGPU{}, Parts: parts}
	if nv.NVIDIA == "ok" {
		out.NVENCLimit = limit
	}
	for _, g := range nv.GPUs {
		out.GPUs = append(out.GPUs, ReadyGPU{Index: g.Index, Name: g.Name, Busy: g.Busy, Encode: g.Encode, Decode: g.Decode, Free: g.Free,
			NVENCUsed: g.Sessions, Video: g.Video, Parts: g.Parts})
	}
	return out
}

// parts reports the Partijen runtime when any of it is on this host (the
// script or the model folder); nil when none is.
func (r Readiness) parts() *ReadyParts {
	if r.Script == "" && r.Models == "" {
		return nil
	}
	fi, err := os.Stat(r.Script)
	script := err == nil && fi.Mode().IsRegular()
	_, merr := os.Stat(r.Models)
	if !script && merr != nil {
		return nil
	}
	python := r.Python
	if python == "" {
		python = "python3"
	}
	_, perr := exec.LookPath(python)
	p := &ReadyParts{Script: script, Python: perr == nil, Models: []ReadyModel{}}
	for _, name := range procworker.ModelFiles {
		fi, err := os.Stat(filepath.Join(r.Models, name))
		p.Models = append(p.Models, ReadyModel{Name: name, OK: err == nil && fi.Mode().IsRegular() && fi.Size() > 0})
	}
	return p
}
