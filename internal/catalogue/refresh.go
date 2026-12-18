package catalogue

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type Dataset struct {
	ID       string `json:"id"`
	Download int64  `json:"download"`
	Disk     int64  `json:"disk"`
	Rows     int64  `json:"rows"`
	Last     int64  `json:"last"`
	Error    string `json:"error,omitempty"`
	Running  bool   `json:"running"`
	// Need is the free disk a refresh requires before it starts.
	Need int64 `json:"need,omitempty"`
	// Cause names why the last build stopped (netcheck causes or space,
	// stalled, policy, interrupted, checksum, format), Host the host it
	// concerns. Error is the Dutch sentence; the raw error is only logged.
	Cause    string    `json:"cause,omitempty"`
	Host     string    `json:"host,omitempty"`
	Failed   int64     `json:"failed,omitempty"`
	Progress *Progress `json:"progress,omitempty"`
	// Attempts counts the failed builds in a row (a restart not included).
	// Next is when the next automatic attempt starts, for a failed dataset.
	Attempts int   `json:"attempts,omitempty"`
	Next     int64 `json:"next,omitempty"`
}
type snapshot struct {
	Dataset
	Checked int64
	Digest  string
	Scope   string
}

// Manager builds the datasets as independent jobs: each runs on its own,
// concurrently with the others, under its own writer lock. A build has no
// time limit. It stops only when it stalls: no bytes or rows for Stall.
type Manager struct {
	Dir    string
	Config func(context.Context) (Config, error)
	Free   func(string) (uint64, bool)
	HTTP   *http.Client
	// Releases supplied by the app to a remote builder. Empty means the
	// ones compiled into this build.
	Pinned map[string]Source
	// Stall is how long a streaming phase may go without new bytes or rows
	// (default 15 minutes). Tick is the watchdog and progress interval
	// (default 5 s). Now is the clock (tests).
	Stall time.Duration
	Tick  time.Duration
	Now   func() time.Time
}

// DefaultStall is the default for Manager.Stall.
const DefaultStall = 15 * time.Minute

var datasets = []string{"musicbrainz", "chordonomicon", "choco"}

// Index formats: a change bumps one, and the dataset rebuilds once at its
// next refresh from the same pinned release.
const (
	chordonomiconFormat = "parts"
	musicbrainzFormat   = "spotify-all"
)

func (m Manager) now() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}
func (m Manager) stall() time.Duration {
	if m.Stall > 0 {
		return m.Stall
	}
	return DefaultStall
}
func (m Manager) tick() time.Duration {
	if m.Tick > 0 {
		return m.Tick
	}
	return 5 * time.Second
}

func (m Manager) state(id string) snapshot {
	var s snapshot
	if m.Dir != "" {
		if data, err := os.ReadFile(filepath.Join(m.Dir, id+".json")); err == nil {
			_ = json.Unmarshal(data, &s)
		}
		if f, err := os.Stat(filepath.Join(m.Dir, id+".db")); err == nil {
			s.Disk = f.Size()
		} else {
			s.Rows = 0
			s.Disk = 0
			s.Digest = ""
		}
	}
	s.ID = id
	if s.Download == 0 {
		s.Download = map[string]int64{"musicbrainz": 7_000_000_000, "chordonomicon": 264198044, "choco": 467069896}[id]
	}
	return s
}
func (m Manager) save(s snapshot) error {
	path := filepath.Join(m.Dir, s.ID+".json")
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if err = os.WriteFile(path+".tmp", data, 0600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

// Each dataset has its own writer lock in a separate SQLite file. The CLI
// and the server cannot rebuild the same dataset at once, different
// datasets build side by side, and a crash releases the lock.
func (m Manager) lock(ctx context.Context, id string) (func(), error) {
	db, err := open(filepath.Join(m.Dir, "writer-"+id+".db"), "_txlock=immediate")
	if err != nil {
		return nil, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		db.Close()
		return nil, errBusy
	}
	return func() { tx.Rollback(); db.Close() }, nil
}
func (m Manager) Status(ctx context.Context) []Dataset {
	out := make([]Dataset, 0, len(datasets))
	for _, id := range datasets {
		s := m.state(id)
		d := s.Dataset
		d.Next = 0
		switch {
		case d.Running:
			if unlock, err := m.lock(ctx, id); err == nil {
				// The process that built it is gone: the next pass resumes it.
				unlock()
				d.Running = false
				phase := ""
				if d.Progress != nil {
					phase = d.Progress.Phase
				}
				d.Cause, _, d.Error = explain(context.Canceled, phase, 0)
				d.Next = m.now().Unix()
			}
		case d.Error != "":
			d.Next = s.Checked + int64(retryAfter(d.Cause, d.Attempts)/time.Second)
		}
		out = append(out, d)
	}
	return out
}

// Known reports whether id names a dataset.
func Known(id string) bool { return slices.Contains(datasets, id) }

// Busy reports whether a build of the dataset runs now, here or in
// another process.
func (m Manager) Busy(ctx context.Context, id string) bool {
	if m.Dir == "" {
		return false
	}
	unlock, err := m.lock(ctx, id)
	if err != nil {
		return true
	}
	unlock()
	return false
}

// retryAfter is the wait after a failed build. A restart resumes within a
// minute. A cause that may pass by itself (a stall, the network, a host)
// retries after 5 minutes, 15 minutes, an hour, then every 6 hours. A cause
// that needs someone to act (disk space, settings, the dataset's format or
// a corrupt download) waits 12 hours, or for Opnieuw proberen in Beheer.
func retryAfter(cause string, attempts int) time.Duration {
	switch cause {
	case causeInterrupted:
		return time.Minute
	case causeSpace, causePolicy, causeFormat, causeChecksum:
		return 12 * time.Hour
	}
	backoff := []time.Duration{5 * time.Minute, 15 * time.Minute, time.Hour, 6 * time.Hour}
	return backoff[min(max(attempts, 1), len(backoff))-1]
}

// scopeOf is the index scope a dataset's build follows: the MusicBrainz
// scope with its index format, or a chord set's index format.
func scopeOf(c Config, id string) string {
	switch id {
	case "musicbrainz":
		// The index format rides along: an index built before every
		// Spotify link was kept rebuilds once at its next refresh.
		return c.Scope + ":" + musicbrainzFormat
	case "chordonomicon":
		// An index built before part tags were kept rebuilds once from
		// the same pinned release.
		return chordonomiconFormat
	}
	return ""
}

// due is when a dataset's next automatic build starts. A build whose
// process died is due at once; a failure waits its backoff; a changed
// scope is due at once; otherwise the configured cadence.
func due(c Config, s snapshot) time.Time {
	switch {
	case s.Running:
		return time.Time{}
	case s.Error != "":
		return time.Unix(s.Checked, 0).Add(retryAfter(s.Cause, s.Attempts))
	case s.Scope != scopeOf(c, s.ID):
		return time.Time{}
	}
	cadence := 30 * 24 * time.Hour
	if c.Cadence == "weekly" {
		cadence = 7 * 24 * time.Hour
	}
	return time.Unix(s.Checked, 0).Add(cadence)
}

// Due reports whether an enabled dataset that is not building is due.
func (m Manager) Due(ctx context.Context) bool {
	c, err := m.Config(ctx)
	if err != nil || m.Dir == "" {
		return false
	}
	for _, id := range datasets {
		if c.Enabled(id) && !m.now().Before(due(c, m.state(id))) && !m.Busy(ctx, id) {
			return true
		}
	}
	return false
}

// Refresh starts every enabled dataset that is due, each as its own job,
// and waits for the ones it started. A dataset already building (here or
// in another process) is left alone and reported as busy.
func (m Manager) Refresh(ctx context.Context, force bool) error {
	return m.refresh(ctx, force, "")
}

// Retry starts one enabled dataset now, whatever its schedule, and waits
// for it. It reports errBusy when that dataset is already building.
func (m Manager) Retry(ctx context.Context, id string) error {
	if !Known(id) {
		return errors.New("unknown dataset")
	}
	return m.refresh(ctx, true, id)
}

func (m Manager) refresh(ctx context.Context, force bool, only string) error {
	c, err := m.Config(ctx)
	if err != nil {
		return err
	}
	if !c.MusicBrainz && !c.Enabled("chordonomicon") && !c.ChoCo {
		if force {
			return errors.New("no catalogue selected")
		}
		return nil
	}
	if m.Dir == "" {
		return errors.New("catalogue directory unavailable")
	}
	if err = os.MkdirAll(m.Dir, 0700); err != nil {
		return err
	}
	errs := make([]error, len(datasets))
	var wg sync.WaitGroup
	for i, id := range datasets {
		if !c.Enabled(id) || only != "" && id != only {
			if id == only {
				errs[i] = fmt.Errorf("%s: not enabled", id)
			}
			continue
		}
		unlock, err := m.lock(ctx, id)
		if err != nil {
			errs[i] = fmt.Errorf("%s: %w", id, err)
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer unlock()
			if err := m.job(ctx, c, id, force); err != nil {
				errs[i] = fmt.Errorf("%s: %w", id, err)
			}
		}()
	}
	wg.Wait()
	return errors.Join(errs...)
}

// policy is the part of the configuration one dataset's build depends on.
// Switching another dataset on or off leaves this build alone.
func policy(c Config, id string) string {
	if !c.Enabled(id) {
		return "off"
	}
	if id == "musicbrainz" {
		return "on:" + c.Scope
	}
	return "on"
}

// job runs one dataset under its lock.
func (m Manager) job(ctx context.Context, c Config, id string, force bool) error {
	s := m.state(id)
	scope := scopeOf(c, id)
	if !force && m.now().Before(due(c, s)) {
		return nil
	}
	t := newTracker(id, m.now)
	t.phase("resolve", 0, 0)
	var mu sync.Mutex
	s.Running, s.Error, s.Cause, s.Host, s.Failed, s.Next = true, "", "", "", 0, 0
	p := t.snapshot()
	s.Progress = &p
	if err := m.save(s); err != nil {
		return err
	}
	// The watchdog writes progress for Status and Beheer while the job runs.
	report := func() {
		p := t.snapshot()
		mu.Lock()
		s.Progress = &p
		_ = m.save(s)
		mu.Unlock()
	}
	t.onPhase = report
	got, err := m.update(ctx, c, scope, s, t, report)
	p = t.snapshot()
	mu.Lock()
	defer mu.Unlock()
	if got != nil {
		s.Rows, s.Last, s.Scope, s.Digest, s.Download = got.rows, m.now().Unix(), scope, got.digest, got.download
	}
	s.Running = false
	s.Checked = m.now().Unix()
	s.Progress = &p
	if err != nil {
		s.Cause, s.Host, s.Error = explain(err, p.Phase, m.stall())
		s.Failed = s.Checked
		if s.Cause != causeInterrupted {
			s.Attempts++
		}
		if s.Cause == causeInterrupted {
			slog.Info("catalogue dataset interrupted", "dataset", id, "phase", p.Phase)
		} else {
			slog.Warn("catalogue dataset failed", "dataset", id, "phase", p.Phase, "cause", s.Cause, "attempt", s.Attempts,
				"retry_in", retryAfter(s.Cause, s.Attempts).String(), "err", err)
		}
	} else {
		s.Progress = nil
		s.Attempts = 0
	}
	if saveErr := m.save(s); saveErr != nil {
		return saveErr
	}
	return err
}

// scopeKind is the MusicBrainz scope (links, all) without the index format.
func scopeKind(scope string) string {
	kind, _, _ := strings.Cut(scope, ":")
	return kind
}

func required(id, scope string) uint64 {
	// Allow for downloads and joins as well as three times the estimated
	// index size. These are conservative admission floors, not measurements.
	switch id {
	case "musicbrainz":
		if scopeKind(scope) == "all" {
			return 42 << 30
		}
		return 25 << 30
	case "choco":
		return 2 << 30
	default:
		return 2 << 30
	}
}

// Required is the free disk a refresh of this dataset waits for: the
// admission floor or three times the current index, whichever is larger.
func Required(id, scope string, disk int64) uint64 {
	return max(required(id, scope), 3*uint64(max(disk, 0)))
}

// Builds in this process reserve their disk need, minus what they already
// wrote, so concurrent builds are admitted against the sum of their needs.
var reserved = struct {
	sync.Mutex
	need map[string]uint64 // dir/id
}{need: map[string]uint64{}}

func scratch(dir, id string) uint64 {
	var n int64
	for _, suffix := range []string{".part", ".next", ".next.stage"} {
		if f, err := os.Stat(filepath.Join(dir, id+suffix)); err == nil {
			n += f.Size()
		}
	}
	return uint64(n)
}
func (m Manager) admit(id string, need uint64) (func(), error) {
	reserved.Lock()
	defer reserved.Unlock()
	var others uint64
	for key, n := range reserved.need {
		dir, other := filepath.Split(key)
		if filepath.Clean(dir) == filepath.Clean(m.Dir) && other != id {
			if used := scratch(m.Dir, other); used < n {
				others += n - used
			}
		}
	}
	free, ok := m.Free(m.Dir)
	if !ok || free < need+others {
		return nil, &spaceError{need: need, others: others, free: free, known: ok}
	}
	key := filepath.Join(m.Dir, id)
	reserved.need[key] = need
	return func() { reserved.Lock(); delete(reserved.need, key); reserved.Unlock() }, nil
}

// installed is what a finished build changes in the dataset's state.
type installed struct {
	rows, download int64
	digest         string
}

func (m Manager) update(parent context.Context, c Config, scope string, s snapshot, t *tracker, report func()) (*installed, error) {
	ctx, cancel := context.WithCancelCause(parent)
	defer cancel(nil)
	id := s.ID
	h := m.HTTP
	if h == nil {
		h = client()
	}
	r, err := m.resolve(ctx, h, id)
	if err != nil {
		return nil, err
	}
	if s.Digest == r.digest && s.Scope == scope && s.Rows > 0 {
		return nil, nil
	}
	// Reclaim only scratch files left by an interrupted writer. The
	// previous index and any resumable download stay available.
	for _, suffix := range []string{".next", ".next.stage"} {
		if e := os.Remove(filepath.Join(m.Dir, id+suffix)); e != nil && !errors.Is(e, os.ErrNotExist) {
			return nil, e
		}
	}
	release, err := m.admit(id, Required(id, scope, s.Disk))
	if err != nil {
		return nil, err
	}
	defer release()
	// The watchdog writes progress, cancels on an opt-out of this dataset
	// or low disk, and stops a build that stalls. Never a time limit.
	done := make(chan struct{})
	defer func() { cancel(nil); <-done }()
	go func() {
		defer close(done)
		tk := time.NewTicker(m.tick())
		defer tk.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tk.C:
				report()
				current, e := m.Config(ctx)
				free, ok := m.Free(m.Dir)
				switch {
				case e != nil || policy(current, id) != policy(c, id):
					cancel(errPolicy)
				case !ok || free < 1<<30:
					cancel(errLowDisk)
				case t.idle() >= m.stall():
					cancel(errStalled)
				default:
					continue
				}
				return
			}
		}
	}()
	got, err := m.build(ctx, c, id, scope, r, h, t)
	if cause := context.Cause(ctx); err != nil && cause != nil && !errors.Is(cause, context.Canceled) {
		return nil, cause
	}
	return got, err
}

func (m Manager) build(ctx context.Context, c Config, id, scope string, r release, h *http.Client, t *tracker) (*installed, error) {
	base := filepath.Join(m.Dir, id)
	part := base + ".part"
	// A byte range is only reusable for the identical release.
	if old, err := os.ReadFile(part + ".digest"); err != nil || string(old) != r.digest {
		if err = os.Remove(part); err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		if err = os.WriteFile(part+".digest", []byte(r.digest), 0600); err != nil {
			return nil, err
		}
	}
	if err := download(ctx, h, r, part, t); err != nil {
		return nil, err
	}
	downloadInfo, err := os.Stat(part)
	if err != nil {
		return nil, err
	}
	next := base + ".next"
	defer os.Remove(next)
	rows, err := build(ctx, id, scope, part, next, t)
	if err != nil {
		return nil, err
	}
	t.phase("install", 0, 0)
	current, err := m.Config(ctx)
	if err != nil || policy(current, id) != policy(c, id) {
		return nil, errPolicy
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err = os.Rename(next, base+".db"); err != nil {
		return nil, err
	}
	_ = os.Remove(part)
	_ = os.Remove(part + ".digest")
	return &installed{rows: rows, download: downloadInfo.Size(), digest: r.digest}, nil
}

// Build in a private SQLite file, leaving concurrent readers on their
// existing snapshot. Never install an empty or partially parsed release.
func build(ctx context.Context, id, scope, part, next string, t *tracker) (int64, error) {
	for _, path := range []string{next, next + ".stage"} {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return 0, err
		}
	}
	defer os.Remove(next + ".stage")
	if t != nil {
		t.mu.Lock()
		for _, f := range []string{next, next + ".stage"} {
			t.files = append(t.files, f, f+"-journal", f+"-wal")
		}
		t.mu.Unlock()
	}
	db, err := open(next, "mode=rwc")
	if err != nil {
		return 0, err
	}
	defer db.Close()
	if _, err = db.ExecContext(ctx, `PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE; PRAGMA cache_size=-32768;`); err != nil {
		return 0, err
	}
	if id == "musicbrainz" {
		if _, err = db.ExecContext(ctx, "ATTACH DATABASE ? AS stage", next+".stage"); err != nil {
			return 0, err
		}
		if _, err = db.ExecContext(ctx, "PRAGMA stage.journal_mode=OFF;PRAGMA stage.synchronous=OFF;PRAGMA stage.cache_size=-32768"); err != nil {
			return 0, err
		}
	}
	tx, err := db.BeginTx(ctx, &sql.TxOptions{})
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	table := "charts"
	if id == "musicbrainz" {
		table = "records"
		err = importMusic(ctx, tx, part, scope, t)
	} else {
		err = importCharts(ctx, tx, id, part, t)
	}
	if err != nil {
		return 0, err
	}
	var count int64
	if err = tx.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&count); err != nil {
		return 0, err
	}
	if count < 1 {
		return 0, formatError("empty catalogue")
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	if err = db.Close(); err != nil {
		return 0, err
	}
	f, err := os.OpenFile(next, os.O_RDWR, 0600)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	return count, f.Sync()
}
