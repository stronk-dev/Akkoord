package laststop

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A clean stop leaves nothing; a run that ends without end() is the next
// start's unclean stop, with the crash line when Go wrote one.
func TestBegin(t *testing.T) {
	db := filepath.Join(t.TempDir(), "akkoord.db")
	prev, end, err := Begin(db)
	if err != nil || prev != nil {
		t.Fatalf("first start: %+v %v", prev, err)
	}
	end()
	if _, err := os.Stat(db + ".running"); !os.IsNotExist(err) {
		t.Fatal("a clean stop leaves the marker")
	}
	if _, err := os.Stat(db + ".crash"); !os.IsNotExist(err) {
		t.Fatal("a clean stop leaves an empty crash file")
	}
	prev, end, _ = Begin(db)
	if prev != nil {
		t.Fatalf("after a clean stop: %+v", prev)
	}
	// The run is killed: end is never called. Go crashed and wrote why.
	end = nil
	at := time.Now().Add(-90 * time.Second).Truncate(time.Second)
	os.Chtimes(db+".running", at, at)
	os.WriteFile(db+".crash", []byte("\ngoroutine 7 [running]:\npanic: runtime error: index out of range [3] with length 3\n\ngoroutine 1 [running]:\n"), 0o600)
	prev, end2, _ := Begin(db)
	defer end2()
	if prev == nil || prev.At != at.Unix() || prev.Started == 0 || prev.Crash != "panic: runtime error: index out of range [3] with length 3" {
		t.Fatalf("unclean stop: %+v", prev)
	}
	if b, _ := os.ReadFile(db + ".crash"); len(b) != 0 {
		t.Fatal("the crash file starts empty for this run")
	}
}

// A kill without a crash: the stop without a reason.
func TestBeginKilled(t *testing.T) {
	db := filepath.Join(t.TempDir(), "akkoord.db")
	os.WriteFile(db+".running", []byte(`{"started":1700000000}`), 0o600)
	prev, end, _ := Begin(db)
	defer end()
	if prev == nil || prev.Started != 1700000000 || prev.Crash != "" {
		t.Fatalf("killed: %+v", prev)
	}
}
