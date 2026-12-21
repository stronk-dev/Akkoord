//go:build linux || darwin

// Package procworker is a machine's processing lane (DESIGN §9): it claims
// Partijen and derivation jobs from the app over the machine link's jobs
// lane, downloads the source, runs the separator or ffmpeg locally and
// uploads the outputs. The machine's certificate identifies it; the app
// decides which kinds it may claim (its duties).
package procworker

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Options configure one processing lane on a machine.
type Options struct {
	Video VideoEncoders
	// Base is the jobs lane on the machine listener (https://…/m/v1/jobs),
	// HTTP a client with the machine's certificate and no overall timeout.
	Base string
	HTTP *http.Client
	// State is the private scratch and checkpoint folder (0700).
	State, Models, Script, Python, Devices string
	// Parts runs the Partijen lane; Kinds are the derivation kinds.
	Parts bool
	Kinds []string
	Slots map[string]int
	// FFmpeg and FFprobe are resolved paths ("" for none).
	FFmpeg, FFprobe string
}

// ModelFiles are the separator weights a Partijen machine needs.
var ModelFiles = []string{"mel-roformer.fp16.onnx", "htdemucs_fp16weights.onnx"}

// PartsReady is the self-check for Partijen: the script, the interpreter
// and both model files are in place. The real preflight (worker.py --check
// on the chosen device) runs before the first claim.
func PartsReady(script, python, models string) bool {
	if fi, err := os.Stat(script); err != nil || !fi.Mode().IsRegular() {
		return false
	}
	if _, err := exec.LookPath(python); err != nil {
		return false
	}
	for _, name := range ModelFiles {
		if fi, err := os.Stat(filepath.Join(models, name)); err != nil || !fi.Mode().IsRegular() || fi.Size() == 0 {
			return false
		}
	}
	return true
}

// Run keeps the lane going until ctx ends. It holds a lock on the state
// folder, so two lanes never share scratch.
func Run(ctx context.Context, o Options) error {
	if !o.Parts && len(o.Kinds) == 0 {
		return errors.New("processing: nothing to do")
	}
	r := runner{beat: 15 * time.Second, state: o.State, models: o.Models, script: o.Script, python: o.Python, partsLane: o.Parts}
	if r.python == "" {
		r.python = "python3"
	}
	if len(o.Kinds) > 0 {
		slots := o.Slots
		if slots == nil {
			slots = map[string]int{"audio": 1, "parts": 1, "video": 1}
		}
		r.jobs = &jobs{slots: slots, tools: mediaproc.Tools{FFmpeg: o.FFmpeg, FFprobe: o.FFprobe}}
		for _, k := range o.Kinds {
			if k == "mstream" {
				if slots["video"] > 0 && o.Video.Available() {
					r.jobs.video = &videoPool{enc: o.Video}
				}
			} else if slots["audio"] > 0 {
				r.jobs.kinds = append(r.jobs.kinds, k)
			}
		}
	}
	r.jobsPoll = 5 * time.Second
	r.client = newClient(o.Base, o.HTTP)
	syscall.Umask(0077)
	if err := os.MkdirAll(r.state, 0700); err != nil {
		return err
	}
	lock, err := os.Open(r.state)
	if err != nil {
		return err
	}
	defer lock.Close()
	if info, err := lock.Stat(); err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return errors.New("processing state must be a private directory (0700)")
	}
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return errors.New("processing: cannot lock the state directory")
	}
	defer syscall.Flock(int(lock.Fd()), syscall.LOCK_UN)
	if err = os.Remove(filepath.Join(r.state, "source")); err != nil && !os.IsNotExist(err) {
		return errors.New("processing: cannot clean an interrupted download")
	}
	// Derivation scratch never survives a restart.
	if old, _ := filepath.Glob(filepath.Join(r.state, "work-*")); len(old) > 0 {
		for _, d := range old {
			os.RemoveAll(d)
		}
	}
	devices := o.Devices
	if devices == "" {
		devices = "auto"
	}
	m, err := stemload.New(filepath.Join(r.state, "profile.json"), devices)
	if err != nil {
		return err
	}
	r.monitor = m
	if r.jobs != nil && r.jobs.video != nil {
		r.jobs.video.sample = m.Video
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go m.Run(ctx)
	go r.report(ctx)
	if r.jobs != nil {
		if len(r.jobs.kinds) > 0 {
			for range r.jobs.slots["audio"] {
				go r.runJobs(ctx, false)
			}
		}
		if r.jobs.video != nil {
			for range r.jobs.slots["video"] {
				go r.runJobs(ctx, true)
			}
		}
	}
	if !r.partsLane {
		<-ctx.Done()
		return nil
	}
	return r.run(ctx)
}

// LookTool resolves an ffmpeg or ffprobe flag: "" looks on PATH, "none"
// or "off" disables it.
func LookTool(flag, name string) string { return lookTool(flag, name) }

func lookTool(flag, name string) string {
	if flag == "none" || flag == "off" {
		return ""
	}
	if flag == "" {
		flag = name
	}
	p, err := exec.LookPath(flag)
	if err != nil {
		return ""
	}
	return p
}

// Serialize the final failure report with periodic snapshots. A failed
// preflight exits before leasing a recording, so this is the last chance
// to distinguish missing weights from a broken runtime.
func (r *runner) reportOnce(ctx context.Context, failed string) {
	r.reports.Lock()
	defer r.reports.Unlock()
	if r.terminalReport {
		return
	}
	r.terminalReport = failed != ""
	s := r.monitor.Status()
	s.Version = version.Worker()
	s.Model = "pending"
	if model, ok := r.modelsChecked.Load(s.Device); ok {
		s.Model = model.(string)
	}
	if !r.partsLane {
		s.Model = ""
	}
	s.Caps = r.caps(ctx)
	if failed != "" {
		s.Model = failed
	}
	s.ScratchBlocked = r.scratchBlocked.Load()
	if s.Active {
		s.Progress = r.fraction()
	}
	if err := r.post(ctx, "/status", "", s, nil); err != nil && ctx.Err() == nil {
		log.Print("cannot report worker status")
	}
}

func (r *runner) report(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		r.reportOnce(ctx, "")
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (r *runner) run(ctx context.Context) error {
	for ctx.Err() == nil {
		if err := sweep(r.state, time.Now()); err != nil {
			return errors.New("cannot clean expired checkpoints")
		}
		s := r.monitor.Status()
		if s.Device != "" && r.monitor.Allow(ctx, s.Device, !s.Short) {
			// Check real provider sessions before leasing any recording.
			if model, _ := r.modelsChecked.Load(s.Device); model != "ready" {
				r.modelsChecked.Store(s.Device, "checking")
				if err := r.check(ctx, s.Device); err != nil {
					if ctx.Err() != nil {
						return nil
					}
					result := "failed"
					for _, name := range []string{"mel-roformer.fp16.onnx", "htdemucs_fp16weights.onnx"} {
						if _, err := os.Stat(filepath.Join(r.models, name)); os.IsNotExist(err) {
							result = "missing"
						}
					}
					r.reportOnce(ctx, result)
					return errors.New("separator preflight failed, run worker.py --check with the configured models and device")
				}
				r.modelsChecked.Store(s.Device, "ready")
			} else {
				var j claim
				err := r.post(ctx, "/claim", "", map[string]bool{"short": s.Short}, &j)
				if err != nil && ctx.Err() == nil {
					log.Print("cannot claim work")
				}
				if err == nil && j.Lease != "" && !j.parts() {
					// Never run a kind on the Partijen lane it was not asked for.
					r.post(context.Background(), "/yield", j.Lease, nil, nil)
				} else if err == nil && j.Lease != "" {
					r.execute(ctx, j, s.Device)
				}
			}
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(10 * time.Second):
		}
	}
	return nil
}
