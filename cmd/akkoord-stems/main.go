//go:build linux || darwin

// Command akkoord-stems runs a single local Partijen worker. See deploy/stems.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/mediaproc"
	"github.com/stronk-dev/akkoord/internal/stemload"
	"github.com/stronk-dev/akkoord/internal/version"
)

func main() {
	addr := flag.String("server", "127.0.0.1:42082", "numeric loopback address:port")
	token := flag.String("token-file", "/etc/akkoord-stems/token", "private runner credential")
	devices := flag.String("devices", "auto", "cpu, cuda, auto or comma-separated NVIDIA indices")
	var workspace *int64
	flag.Func("workspace", "require the app to serve this positive workspace ID or explicit all", func(raw string) error {
		var id int64
		if raw != "all" {
			var err error
			id, err = stemload.WorkspaceID(raw)
			if err != nil {
				return err
			}
		}
		workspace = &id
		return nil
	})
	r := runner{beat: 15 * time.Second}
	flag.StringVar(&r.state, "state", "/var/lib/akkoord-stems", "private state and scratch directory")
	flag.StringVar(&r.models, "models", "/opt/akkoord-stems/models", "verified ONNX model directory")
	flag.StringVar(&r.script, "script", "/opt/akkoord-stems/worker.py", "separator script")
	flag.StringVar(&r.python, "python", "python3", "interpreter with the pinned CPU or CUDA packages")
	kinds := flag.String("kinds", "parts", "comma-separated job kinds to offer: parts, peaks, proxy, short, chapter, publish")
	slots := flag.String("slots", "", "concurrent jobs per class, e.g. audio=1")
	ffmpeg := flag.String("ffmpeg", "", "ffmpeg for derivation kinds (empty: PATH, none: off)")
	ffprobe := flag.String("ffprobe", "", "ffprobe to check the listening copy (empty: PATH, none: off)")
	flag.Parse()
	var audio []string
	var err error
	if r.partsLane, audio, err = parseKinds(*kinds); err != nil {
		log.Fatal(err)
	}
	if len(audio) > 0 {
		r.jobs = &jobs{kinds: audio, tools: mediaproc.Tools{FFmpeg: lookTool(*ffmpeg, "ffmpeg"), FFprobe: lookTool(*ffprobe, "ffprobe")}}
		if r.jobs.slots, err = parseSlots(*slots); err != nil {
			log.Fatal(err)
		}
	}
	r.jobsPoll = 5 * time.Second
	syscall.Umask(0077)
	secret, err := os.ReadFile(*token)
	if err != nil {
		log.Fatal("cannot read runner credential")
	}
	if r.client, err = newClient(*addr, strings.TrimSpace(string(secret))); err != nil {
		log.Fatal(err)
	}
	r.client.workspace = workspace
	if err = os.MkdirAll(r.state, 0700); err != nil {
		log.Fatal(err)
	}
	lock, err := os.Open(r.state)
	if err != nil {
		log.Fatal(err)
	}
	defer lock.Close()
	if info, err := lock.Stat(); err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		log.Fatal("state must be a private directory (0700)")
	}
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		log.Fatal("cannot lock state directory")
	}
	if err = os.Remove(filepath.Join(r.state, "source")); err != nil && !os.IsNotExist(err) {
		log.Fatal("cannot clean interrupted download")
	}
	// Derivation scratch never survives a restart.
	if old, _ := filepath.Glob(filepath.Join(r.state, "work-*")); len(old) > 0 {
		for _, d := range old {
			os.RemoveAll(d)
		}
	}
	m, err := stemload.New(filepath.Join(r.state, "profile.json"), *devices)
	if err != nil {
		log.Fatal(err)
	}
	r.monitor = m
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go m.Run(ctx)
	go r.report(ctx)
	if r.jobs != nil {
		for range r.jobs.slots["audio"] {
			go r.runJobs(ctx)
		}
	}
	if !r.partsLane {
		<-ctx.Done()
		return
	}
	if err := r.run(ctx); err != nil {
		log.Fatal(err)
	}
}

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
