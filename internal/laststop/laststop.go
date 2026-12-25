// Package laststop tells whether the server's previous run ended cleanly
// (A2 OPR-14: "Beheer never says why it restarted"). While the server runs, a
// marker file next to the database holds the start time and is touched every
// minute; a clean stop removes it. Go writes a fatal crash (a panic in any
// goroutine, an out-of-memory abort) to a crash file next to it
// (runtime/debug.SetCrashOutput). At the next start a marker that is still
// there means the previous run stopped uncleanly: power, a kill, the
// container runtime, or the crash whose first line the crash file kept.
// Nothing else is recorded: no request, member or band data.
package laststop

import (
	"bufio"
	"encoding/json"
	"os"
	"runtime/debug"
	"strings"
	"sync"
	"time"
)

// Stop is a previous run that did not stop cleanly.
type Stop struct {
	// Started and At are unix seconds: when that run started, and the last
	// sign of life (the marker's last touch, within a minute of the stop).
	Started int64 `json:"started"`
	At      int64 `json:"at"`
	// Crash is the first line Go wrote when it crashed ("panic: …" or
	// "fatal error: …"), clipped; empty for a kill, power loss or OOM kill.
	Crash string `json:"crash,omitempty"`
}

// Every is how often the marker is touched.
var Every = time.Minute

type marker struct {
	Started int64 `json:"started"`
}

// Begin reads what the previous run left and marks this run as running. It
// returns the previous unclean stop (nil after a clean one or on the first
// start) and end, which a clean shutdown calls. Errors only mean the files
// could not be written: the server runs on without this record.
func Begin(dataPath string) (prev *Stop, end func(), err error) {
	run, crashPath := dataPath+".running", dataPath+".crash"
	if fi, e := os.Stat(run); e == nil {
		prev = &Stop{At: fi.ModTime().Unix()}
		if b, e := os.ReadFile(run); e == nil {
			var m marker
			if json.Unmarshal(b, &m) == nil {
				prev.Started = m.Started
			}
		}
		prev.Crash = firstCrashLine(crashPath)
	}
	now := time.Now()
	b, _ := json.Marshal(marker{Started: now.Unix()})
	if err = os.WriteFile(run, b, 0o600); err != nil {
		return prev, func() {}, err
	}
	f, e := os.OpenFile(crashPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if e == nil {
		if e = debug.SetCrashOutput(f, debug.CrashOptions{}); e != nil {
			f.Close()
			f = nil
		}
	} else {
		f = nil
	}
	stop := make(chan struct{})
	var once sync.Once
	go func() {
		t := time.NewTicker(Every)
		defer t.Stop()
		for {
			select {
			case <-stop:
				return
			case at := <-t.C:
				os.Chtimes(run, at, at)
			}
		}
	}()
	end = func() {
		once.Do(func() {
			close(stop)
			os.Remove(run)
			if f != nil {
				debug.SetCrashOutput(nil, debug.CrashOptions{})
				f.Close()
				if fi, e := os.Stat(crashPath); e == nil && fi.Size() == 0 {
					os.Remove(crashPath)
				}
			}
		})
	}
	return prev, end, nil
}

// firstCrashLine is the line that says why Go crashed, clipped to 200 runes.
func firstCrashLine(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for n := 0; sc.Scan() && n < 50; n++ {
		l := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(l, "panic:") || strings.HasPrefix(l, "fatal error:") {
			if r := []rune(l); len(r) > 200 {
				l = string(r[:200]) + "…"
			}
			return l
		}
	}
	return ""
}
