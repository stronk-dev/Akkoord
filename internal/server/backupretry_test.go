package server

import (
	"fmt"
	"testing"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// A backup the machine's link cut off (its lanes restart after a duty
// change) is not a failure that waits backupRetry: it counts as offline,
// which the loop retries after backupLinkRetry seconds. A duty change also
// clears the wait after any earlier failure and wakes the loop.
func TestBackupRetryAfterDutyChange(t *testing.T) {
	if got := backupErrCode(kindMachine, fmt.Errorf("put: %w", recstore.ErrUnavailable)); got != errBackupOffline.Error() {
		t.Fatalf("a dropped link: %q", got)
	}
	if got := backupErrCode(kindMachine, fmt.Errorf("boom")); got != "failed" {
		t.Fatalf("another error: %q", got)
	}
	if backupLinkRetry >= backupRetry || backupLinkRetry > 15 {
		t.Fatalf("link retry %d s, failure retry %d s", backupLinkRetry, backupRetry)
	}
	s := &server{st: &store.Store{}, backups: &backupService{kick: make(chan struct{}, 1), runs: map[string]*destRun{}}}
	r := s.backups.run(kindMachine)
	r.lastErr, r.lastAttempt = "failed", s.now().Unix()
	s.backupDutiesChanged()
	if r.lastAttempt != 0 {
		t.Fatal("a duty change keeps the failure's wait")
	}
	select {
	case <-s.backups.kick:
	default:
		t.Fatal("a duty change does not wake the backup loop")
	}
	// A running backup is left alone.
	r.running, r.lastAttempt = true, 5
	s.backupDutiesChanged()
	if r.lastAttempt != 5 {
		t.Fatal("a running backup's state changed")
	}
}
