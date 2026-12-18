package catalogue

import (
	"context"
	"sync"
	"time"
)

// Request asks the scheduler for a pass. Force starts every enabled
// dataset that is not building; ID starts only that one (Opnieuw proberen).
type Request struct {
	Force bool
	ID    string
}

// StartDelay is the wait before the first pass after a start, so a build
// a restart interrupted resumes soon without slowing the start itself.
// CheckEvery is how often the scheduler looks for a due dataset: a failed
// build's backoff is honoured to within this interval.
var (
	StartDelay = 20 * time.Second
	CheckEvery = time.Minute
)

// Loop runs the catalogue builds of one side (the app host or a machine).
// It passes at start after StartDelay, whenever a dataset is due and on
// every request. Each pass is its own goroutine under wg; manager reports
// false while this side builds nothing.
func Loop(ctx context.Context, wake <-chan Request, manager func() (Manager, bool), wg *sync.WaitGroup) {
	first := time.NewTimer(StartDelay)
	defer first.Stop()
	t := time.NewTicker(CheckEvery)
	defer t.Stop()
	for {
		var req Request
		scheduled := false
		select {
		case <-ctx.Done():
			return
		case req = <-wake:
		case <-first.C:
			scheduled = true
		case <-t.C:
			scheduled = true
		}
		m, ok := manager()
		if !ok || scheduled && !m.Due(ctx) {
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if req.ID != "" {
				_ = m.Retry(ctx, req.ID)
				return
			}
			_ = m.Refresh(ctx, req.Force)
		}()
	}
}
