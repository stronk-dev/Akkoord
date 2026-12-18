//go:build linux || darwin

// Command akkoord-stems runs a single local Partijen worker. See deploy/stems.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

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
	flag.Parse()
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
	m, err := stemload.New(filepath.Join(r.state, "profile.json"), *devices)
	if err != nil {
		log.Fatal(err)
	}
	r.monitor = m
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go m.Run(ctx)
	go r.report(ctx)
	if err := r.run(ctx); err != nil {
		log.Fatal(err)
	}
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
				if err == nil && j.Lease != "" {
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
