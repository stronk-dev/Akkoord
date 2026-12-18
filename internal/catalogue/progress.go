package catalogue

import (
	"io"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

// Progress is what a running (or the last failed) build reports. Every
// number is measured: bytes read or written and rows parsed, never a guess.
type Progress struct {
	Phase        string `json:"phase"` // resolve | verify | download | import | merge | index | install
	Step         int    `json:"step"`
	Steps        int    `json:"steps"`
	Done         int64  `json:"done,omitempty"`  // bytes in this phase
	Total        int64  `json:"total,omitempty"` // bytes this phase reads or writes, when known
	Rows         int64  `json:"rows,omitempty"`  // rows parsed so far
	Table        string `json:"table,omitempty"` // MusicBrainz table being read
	Rate         int64  `json:"rate,omitempty"`  // bytes per second over the last minute
	Started      int64  `json:"started"`
	PhaseStarted int64  `json:"phase_started"`
	Moved        int64  `json:"moved"` // last time bytes or rows grew
}

// Database steps are single SQL statements: their progress is the growth of
// the files they write. Installing is a rename and is never stopped.
var (
	quiet    = map[string]bool{"install": true}
	database = map[string]bool{"merge": true, "index": true}
)

func steps(id string) []string {
	if id == "musicbrainz" {
		return []string{"resolve", "verify", "download", "import", "merge", "index", "install"}
	}
	return []string{"resolve", "verify", "download", "import", "install"}
}

type tracker struct {
	now   func() time.Time
	id    string
	done  atomic.Int64
	rows  atomic.Int64
	moved atomic.Int64 // clock of the last byte
	// onPhase writes the status at once when a step starts.
	onPhase func()
	// files are the database files a build writes (main, journal, WAL);
	// their growth is the progress of the database steps.
	files []string
	used  int64 // tempUsed at the last snapshot of a database step
	mu    sync.Mutex
	p     Progress
	marks []mark // for the rate over the last minute
}
type mark struct {
	at   int64
	done int64
}

func newTracker(id string, now func() time.Time) *tracker {
	t := &tracker{now: now, id: id}
	at := now().Unix()
	t.p = Progress{Started: at, Steps: len(steps(id)), Moved: at}
	t.moved.Store(at)
	return t
}

// phase starts a step. A resumed download starts at its offset.
func (t *tracker) phase(name string, done, total int64) {
	if t == nil {
		return
	}
	defer func() {
		if t.onPhase != nil {
			t.onPhase()
		}
	}()
	t.mu.Lock()
	defer t.mu.Unlock()
	at := t.now().Unix()
	for i, s := range steps(t.id) {
		if s == name {
			t.p.Step = i + 1
		}
	}
	t.p.Phase, t.p.Total, t.p.Table, t.p.PhaseStarted, t.p.Moved, t.p.Rate = name, total, "", at, at, 0
	t.done.Store(done)
	t.moved.Store(at)
	t.marks = []mark{{at, done}}
}
func (t *tracker) total(n int64) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.p.Total = n
	t.mu.Unlock()
}
func (t *tracker) table(name string) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.p.Table = name
	t.mu.Unlock()
}
func (t *tracker) add(n int64) {
	if t != nil && n > 0 {
		t.done.Add(n)
		t.moved.Store(t.now().Unix())
	}
}
func (t *tracker) row() {
	if t != nil {
		t.rows.Add(1)
	}
}

// sqliteTemp measures the SQLite temp files this process has open.
var sqliteTemp = openTempBytes

// tempUsed is the used space of the file system SQLite writes its temp
// files to (the data disk: the server points SQLITE_TMPDIR there). Any
// change counts as movement of a database step. Another writer on that disk
// can only keep a step alive, never stop it.
var tempUsed = func() int64 { return usedBytes(tempFolder()) }

// written sums the sizes of the build's database files.
func (t *tracker) written() int64 {
	if t == nil {
		return 0
	}
	var n int64
	for _, f := range t.files {
		if info, err := os.Stat(f); err == nil {
			n += info.Size()
		}
	}
	return n
}

// snapshot reads the counters and measures the rate over the last minute.
// In a database step it first measures the files: growth counts as bytes.
func (t *tracker) snapshot() Progress {
	t.mu.Lock()
	defer t.mu.Unlock()
	if database[t.p.Phase] {
		// A sort writes SQLite temp files that are unlinked at once, so no
		// folder shows them: count this process's open ones as well. Any
		// change is movement; a finished sort pass shrinks them again.
		if n := t.written() + sqliteTemp(); n != t.done.Load() {
			t.done.Store(n)
			t.moved.Store(t.now().Unix())
		}
		// Where /proc is missing or does not show the temp files, the disk
		// they land on still fills and empties during a sort.
		if u := tempUsed(); u >= 0 && u != t.used {
			if t.used != 0 {
				t.moved.Store(t.now().Unix())
			}
			t.used = u
		}
	}
	at := t.now().Unix()
	done, rows := t.done.Load(), t.rows.Load()
	t.p.Moved = t.moved.Load()
	t.p.Done, t.p.Rows = done, rows
	t.marks = append(t.marks, mark{at, done})
	for len(t.marks) > 2 && at-t.marks[1].at >= 60 {
		t.marks = t.marks[1:]
	}
	if first := t.marks[0]; at > first.at && done >= first.done {
		t.p.Rate = (done - first.done) / (at - first.at)
	}
	return t.p
}

// idle is how long no byte moved: read or written in a streaming step,
// or grown on disk in a database step.
func (t *tracker) idle() time.Duration {
	phase := t.snapshot().Phase
	if quiet[phase] || phase == "" {
		return 0
	}
	return time.Duration(t.now().Unix()-t.moved.Load()) * time.Second
}

// counting reports bytes read through r to the tracker.
type counting struct {
	r io.Reader
	t *tracker
}

func (c counting) Read(b []byte) (int, error) {
	n, err := c.r.Read(b)
	c.t.add(int64(n))
	return n, err
}

// countingWriter reports bytes written.
type countingWriter struct {
	w io.Writer
	t *tracker
}

func (c countingWriter) Write(b []byte) (int, error) {
	n, err := c.w.Write(b)
	c.t.add(int64(n))
	return n, err
}
