package server

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A Back-up card that says a target is idle shows what that target's last
// run or Hersteltest left behind, never the result of the one before: an
// admin who waits for "klaar" (and every wait in the tests) reads the
// result in the same answer.
func TestBackupStateIdleShowsTheResult(t *testing.T) {
	ctx := context.Background()
	tick := backupTick
	backupTick = time.Hour
	t.Cleanup(func() { backupTick = tick })
	var srv *server
	setupWith(t, func(s *server) { srv = s })
	usb := t.TempDir()
	if err := srv.st.SetBackupFolder(ctx, store.Actor{}, usb); err != nil {
		t.Fatal(err)
	}
	b := srv.backups
	slot := backupSlot{folderDest, kindFolder}

	// A Hersteltest after another, as fast as the store allows; begun names
	// the newest one that claimed the slot.
	var begun atomic.Int64
	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := int64(1); ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			if !b.destBegin(kindFolder, true) {
				t.Error("slot taken")
				return
			}
			begun.Store(i)
			srv.st.SetBackupCheck(ctx, kindFolder, restoreCheck{At: i, Dest: folderDest})
			b.destEnd(kindFolder)
			time.Sleep(time.Millisecond)
		}
	}()

	var bad atomic.Value
	var seen atomic.Int64
	deadline := time.Now().Add(3 * time.Second)
	var obs sync.WaitGroup
	for range 4 {
		obs.Add(1)
		go func() {
			defer obs.Done()
			for time.Now().Before(deadline) && bad.Load() == nil {
				// Every Hersteltest up to b0 had started when the card was
				// asked; idle means each of them ended, so its result shows.
				b0 := begun.Load()
				st := srv.targetState(ctx, slot)
				if b0 == 0 || st.Running || st.Checking {
					continue
				}
				seen.Add(1)
				if st.Check == nil || st.Check.At < b0 {
					bad.Store(st.Check)
				}
			}
		}()
	}
	obs.Wait()
	close(stop)
	wg.Wait()
	if c := bad.Load(); c != nil {
		t.Fatalf("idle with an older Hersteltest than one that had started: %+v (after %d idle answers)", c.(*restoreCheck), seen.Load())
	}
	if seen.Load() == 0 {
		t.Fatal("never idle")
	}
}
