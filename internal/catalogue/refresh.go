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
		d := m.state(id).Dataset
		if d.Running {
			if unlock, err := m.lock(ctx, id); err == nil {
				unlock()
				d.Running = false
				d.Cause, _, d.Error = explain(context.Canceled, "", 0)
			}
		}
		out = append(out, d)
	}
	return out
}

// Refresh starts every enabled dataset that is due, each as its own job,
// and waits for the ones it started. A dataset already building (here or
// in another process) is left alone and reported as busy.
func (m Manager) Refresh(ctx context.Context, force bool) error {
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
		if !c.Enabled(id) {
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
	scope := ""
	if id == "musicbrainz" {
		// The index format rides along: an index built before every
		// Spotify link was kept rebuilds once at its next refresh.
		scope = c.Scope + ":" + musicbrainzFormat
	}
	if id == "chordonomicon" {
		// The index format: an index built before part tags were kept
		// rebuilds once from the same pinned release.
		scope = chordonomiconFormat
	}
	cadence := 30 * 24 * time.Hour
	if c.Cadence == "weekly" {
		cadence = 7 * 24 * time.Hour
	}
	if s.Error != "" {
		cadence = 12 * time.Hour
	}
	if !force && !s.Running && s.Scope == scope && m.now().Sub(time.Unix(s.Checked, 0)) < cadence {
		return nil
	}
	t := newTracker(id, m.now)
	t.phase("resolve", 0, 0)
	var mu sync.Mutex
	s.Running, s.Error, s.Cause, s.Host, s.Failed = true, "", "", "", 0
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
		slog.Warn("catalogue dataset failed", "dataset", id, "phase", p.Phase, "cause", s.Cause, "err", err)
	} else {
		s.Progress = nil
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
