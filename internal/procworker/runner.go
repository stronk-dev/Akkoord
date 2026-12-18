//go:build linux || darwin

package procworker

import (
	"bufio"
	"context"
	"errors"
	"io"
	"log"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/stemload"
)

type monitor interface {
	Status() stemload.Status
	Active(string)
	Allow(context.Context, string, bool) bool
	UUID(string) string
}

type runner struct {
	*client
	monitor                       monitor
	state, python, script, models string
	progress                      atomic.Int64
	reports                       sync.Mutex
	terminalReport                bool
	modelsChecked                 sync.Map // device id -> bounded preflight result
	scratchBlocked                atomic.Bool
	beat                          time.Duration
	partsLane                     bool // -kinds includes parts
	jobs                          *jobs
	jobsPoll                      time.Duration
}

var (
	errYield  = errors.New("resource pressure")
	errEngine = errors.New("separator failed")
)

// Never hand a file name or command line from the server to the child.
// UUID remapping avoids assuming the CUDA runtime and nvidia-smi index
// devices in the same order. Keep the token out of the child environment.
func (r *runner) command(ctx context.Context, device string, args ...string) (*exec.Cmd, error) {
	visible := ""
	if device != "cpu" {
		visible = r.monitor.UUID(device)
		if visible == "" {
			return nil, errYield
		}
		device = "cuda:0"
	}
	cmd := exec.CommandContext(ctx, r.python, append([]string{r.script, "--models", r.models, "--device", device}, args...)...)
	cmd.Env = append(os.Environ(), "CUDA_VISIBLE_DEVICES="+visible, "OPENBLAS_NUM_THREADS=1", "OMP_NUM_THREADS=1", "ORT_DISABLE_TELEMETRY=1", "PYTHONDONTWRITEBYTECODE=1", "PYTHONUNBUFFERED=1")
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = 2 * time.Second
	return cmd, nil
}

func (r *runner) check(ctx context.Context, device string) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	cmd, err := r.command(ctx, device, "--check")
	if err != nil {
		return err
	}
	r.monitor.Active(device)
	defer r.monitor.Active("")
	return cmd.Run()
}

func (r *runner) separate(ctx context.Context, device, input, dir string, long bool) error {
	if !r.monitor.Allow(ctx, device, long) {
		return errYield
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd, err := r.command(ctx, device, "--threads", "1", "--input", input, "--work", dir)
	if err != nil {
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	r.monitor.Active(device)
	defer r.monitor.Active("")
	if err = cmd.Start(); err != nil {
		return err
	}
	// The engine flushes an atomic checkpoint and releases its model
	// sessions before requesting permission for the next chunk.
	scan := bufio.NewScanner(out)
	for scan.Scan() {
		v, ok := strings.CutPrefix(scan.Text(), "progress ")
		p, e := strconv.ParseFloat(v, 64)
		if !ok || e != nil || math.IsNaN(p) || p < 0 || p > 1 {
			cancel()
			cmd.Wait()
			return errEngine
		}
		r.progress.Store(int64(p * 1000))
		if !r.monitor.Allow(ctx, device, long) {
			in.Close()
			cmd.Wait()
			return errYield
		}
		if _, e = io.WriteString(in, "continue\n"); e != nil {
			cancel()
			cmd.Wait()
			return errEngine
		}
	}
	if scan.Err() != nil {
		cancel()
	}
	if err = cmd.Wait(); err != nil || scan.Err() != nil {
		if exit, ok := err.(*exec.ExitError); ok && exit.ExitCode() == 75 {
			return errYield
		}
		return errEngine
	}
	return nil
}

// Always fetch again after a yield. A checkpoint is reusable only for
// the same source identity, generation AND content, even after a restore.
func (r *runner) process(ctx context.Context, j claim, device string) error {
	var fs syscall.Statfs_t
	if syscall.Statfs(r.state, &fs) != nil {
		r.scratchBlocked.Store(true)
		return errYield
	}
	free := uint64(fs.Bavail) * uint64(fs.Bsize)
	if free < uint64(j.Size)+(2<<30) {
		r.scratchBlocked.Store(true)
		return errYield
	}
	r.scratchBlocked.Store(false)
	input := filepath.Join(r.state, "source")
	defer os.Remove(input)
	key, err := r.source(ctx, j, input)
	if err != nil {
		return err
	}
	dir := filepath.Join(r.state, "job-"+key)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	err = r.separate(ctx, device, input, dir, j.Duration <= 0 || j.Duration > 600)
	if err == nil {
		err = r.complete(ctx, j.Lease, dir)
	}
	if (errors.Is(err, errYield) || ctx.Err() != nil) && !errors.Is(context.Cause(ctx), errLost) && !errors.Is(err, errLost) && err != nil {
		now := time.Now()
		os.Chtimes(dir, now, now)
	} else {
		os.RemoveAll(dir)
	}
	return err
}

func (r *runner) fraction() float64 { return float64(r.progress.Load()) / 1000 }

func (r *runner) execute(parent context.Context, j claim, device string) {
	r.progress.Store(0)
	ctx, stop := context.WithTimeout(parent, 4*time.Hour)
	defer stop()
	ctx, cancel := context.WithCancelCause(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(r.beat)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := r.post(ctx, "/heartbeat", j.Lease, map[string]float64{"progress": r.fraction()}, nil); err != nil {
					cancel(err)
					return
				}
			}
		}
	}()
	err := r.process(ctx, j, device)
	interrupted := ctx.Err() != nil
	cancel(nil)
	<-done
	if err == nil {
		log.Print("separation complete")
		return
	}
	if errors.Is(err, errLost) || errors.Is(context.Cause(ctx), errLost) {
		log.Print("lease revoked")
		return
	}
	path := "/yield"
	if !errors.Is(err, errYield) && !interrupted {
		path = "/fail"
		log.Print("source, separation or output failed")
	}
	if r.post(context.Background(), path, j.Lease, nil, nil) != nil {
		log.Print("unable to release lease")
	}
}

// A stale checkpoint for a deleted source must expire even if no more
// jobs arrive. Only sweep directories generated by this worker.
func sweep(state string, now time.Time) error {
	entries, err := os.ReadDir(state)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if !e.IsDir() || len(e.Name()) != 68 || !strings.HasPrefix(e.Name(), "job-") || strings.Trim(e.Name()[4:], "0123456789abcdef") != "" {
			continue
		}
		info, err := e.Info()
		if err != nil {
			return err
		}
		if now.Sub(info.ModTime()) >= 24*time.Hour {
			if err := os.RemoveAll(filepath.Join(state, e.Name())); err != nil {
				return err
			}
		}
	}
	return nil
}
