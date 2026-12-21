//go:build linux || darwin

package procworker

import (
	"context"
	"slices"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/stemload"
)

// One local reservation per encoder, including software. Keep separate
// from the Partijen model and its active-device checkpoint state.
type videoPool struct {
	enc    VideoEncoders
	sample func(context.Context, int) stemload.VideoCapacity
	mu     sync.Mutex
	busy   map[string]bool
	retry  map[string]time.Time
}

type videoSlot struct {
	pool *videoPool
	gpu  string
}

func (p *videoPool) acquire(ctx context.Context) *videoSlot {
	load := p.sample(ctx, p.enc.SessionLimit)
	p.mu.Lock()
	defer p.mu.Unlock()
	if ctx.Err() != nil {
		return nil
	}
	if p.busy == nil {
		p.busy = map[string]bool{}
		p.retry = map[string]time.Time{}
	}
	for _, gpu := range p.enc.GPUs {
		if !p.busy[gpu] && time.Now().After(p.retry[gpu]) && slices.Contains(load.GPUs, gpu) {
			p.busy[gpu] = true
			return &videoSlot{pool: p, gpu: gpu}
		}
	}
	if load.CPU && p.enc.Software && !p.busy[""] {
		p.busy[""] = true
		return &videoSlot{pool: p}
	}
	return nil
}

func (v *videoSlot) release() {
	v.pool.mu.Lock()
	defer v.pool.mu.Unlock()
	delete(v.pool.busy, v.gpu)
}

// Recheck after transfer and between renditions. A driver or session
// failure gives other work a chance before the next hardware attempt.
func (v *videoSlot) device(ctx context.Context, failed bool) (string, error) {
	p := v.pool
	load := p.sample(ctx, p.enc.SessionLimit)
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if v.gpu != "" && !failed && slices.Contains(load.GPUs, v.gpu) {
		return v.gpu, nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if failed {
		p.retry[v.gpu] = time.Now().Add(time.Minute)
	}
	if !load.CPU || !p.enc.Software || v.gpu != "" && p.busy[""] {
		return "", errYield
	}
	delete(p.busy, v.gpu)
	v.gpu = ""
	p.busy[""] = true
	return "", nil
}
