package catalogue

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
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
}
type snapshot struct {
	Dataset
	Checked int64
	Digest  string
	Scope   string
}
type Manager struct {
	Dir    string
	Config func(context.Context) (Config, error)
	Free   func(string) (uint64, bool)
	HTTP   *http.Client
	// Releases supplied by the app to a remote builder. Empty means the
	// ones compiled into this build.
	Pinned map[string]Source
}

var datasets = []string{"musicbrainz", "chordonomicon", "choco"}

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

// The writer lock lives in a separate SQLite file. The CLI and the server
// cannot rebuild at the same time and crashes release it automatically.
func (m Manager) lock(ctx context.Context) (func(), error) {
	db, err := open(filepath.Join(m.Dir, "writer.db"), "_txlock=immediate")
	if err != nil {
		return nil, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		db.Close()
		return nil, errors.New("catalogue writer busy")
	}
	return func() { tx.Rollback(); db.Close() }, nil
}
func (m Manager) Status(ctx context.Context) []Dataset {
	out := make([]Dataset, 0, len(datasets))
	for _, id := range datasets {
		d := m.state(id).Dataset
		if d.Running {
			if unlock, err := m.lock(ctx); err == nil {
				unlock()
				d.Running = false
				d.Error = "Onderbroken."
			}
		}
		out = append(out, d)
	}
	return out
}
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
	unlock, err := m.lock(ctx)
	if err != nil {
		return err
	}
	defer unlock()
	var failures []error
	for _, id := range datasets {
		if !c.Enabled(id) {
			continue
		}
		current, err := m.Config(ctx)
		if err != nil || c != current {
			return errors.New("catalogue policy changed")
		}
		s := m.state(id)
		scope := ""
		if id == "musicbrainz" {
			scope = c.Scope
		}
		cadence := 30 * 24 * time.Hour
		if c.Cadence == "weekly" {
			cadence = 7 * 24 * time.Hour
		}
		if s.Error != "" {
			cadence = 12 * time.Hour
		}
		if !force && !s.Running && s.Scope == scope && time.Since(time.Unix(s.Checked, 0)) < cadence {
			continue
		}
		s.Running = true
		s.Error = ""
		if err = m.save(s); err != nil {
			return err
		}
		err = m.update(ctx, c, scope, &s)
		s.Running = false
		s.Checked = time.Now().Unix()
		if err != nil {
			s.Error = "Bijwerken mislukt. Controleer het serverlog."
			if errors.Is(err, errSpace) {
				s.Error = "Onvoldoende vrije opslag of vrije ruimte onbekend."
			}
			if errors.Is(err, context.Canceled) {
				s.Error = "Onderbroken."
			}
			failures = append(failures, fmt.Errorf("%s: %w", id, err))
		}
		if saveErr := m.save(s); saveErr != nil {
			return saveErr
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
	return errors.Join(failures...)
}

var errSpace = errors.New("insufficient free disk or free space unknown")

func required(id, scope string) uint64 {
	// Allow for downloads and joins as well as three times the estimated
	// index size. These are conservative admission floors, not measurements.
	switch id {
	case "musicbrainz":
		if scope == "all" {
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

func (m Manager) update(parent context.Context, c Config, scope string, s *snapshot) error {
	ctx, cancel := context.WithTimeout(parent, 12*time.Hour)
	defer cancel()
	id := s.ID
	h := m.HTTP
	if h == nil {
		h = client()
	}
	r, err := m.resolve(ctx, h, id)
	if err != nil {
		return err
	}
	if s.Digest == r.digest && s.Scope == scope && s.Rows > 0 {
		return nil
	}
	// Reclaim only scratch files left by an interrupted writer. The
	// previous index and any resumable download stay available.
	for _, suffix := range []string{".next", ".next.stage"} {
		if e := os.Remove(filepath.Join(m.Dir, id+suffix)); e != nil && !errors.Is(e, os.ErrNotExist) {
			return e
		}
	}
	if free, ok := m.Free(m.Dir); !ok || free < Required(id, scope, s.Disk) {
		return errSpace
	}
	// Cancel a download or a join on an operator opt-out or low disk.
	done := make(chan struct{})
	defer func() { cancel(); <-done }()
	go func() {
		defer close(done)
		t := time.NewTicker(5 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				current, e := m.Config(ctx)
				free, ok := m.Free(m.Dir)
				if e != nil || current != c || !ok || free < 1<<30 {
					cancel()
					return
				}
			}
		}
	}()
	base := filepath.Join(m.Dir, id)
	part := base + ".part"
	// A byte range is only reusable for the identical release.
	if old, err := os.ReadFile(part + ".digest"); err != nil || string(old) != r.digest {
		if err = os.Remove(part); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if err = os.WriteFile(part+".digest", []byte(r.digest), 0600); err != nil {
			return err
		}
	}
	if err = download(ctx, h, r, part); err != nil {
		return err
	}
	downloadInfo, err := os.Stat(part)
	if err != nil {
		return err
	}
	next := base + ".next"
	defer os.Remove(next)
	rows, err := build(ctx, id, scope, part, next)
	if err != nil {
		return err
	}
	current, err := m.Config(ctx)
	if err != nil || current != c || ctx.Err() != nil {
		return errors.New("catalogue interrupted")
	}
	if err = os.Rename(next, base+".db"); err != nil {
		return err
	}
	s.Rows = rows
	s.Last = time.Now().Unix()
	s.Scope = scope
	s.Digest = r.digest
	s.Download = downloadInfo.Size()
	_ = os.Remove(part)
	_ = os.Remove(part + ".digest")
	return nil
}

// Build in a private SQLite file, leaving concurrent readers on their
// existing snapshot. Never install an empty or partially parsed release.
func build(ctx context.Context, id, scope, part, next string) (int64, error) {
	for _, path := range []string{next, next + ".stage"} {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return 0, err
		}
	}
	defer os.Remove(next + ".stage")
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
		err = importMusic(ctx, tx, part, scope)
	} else {
		err = importCharts(ctx, tx, id, part)
	}
	if err != nil {
		return 0, err
	}
	var count int64
	if err = tx.QueryRowContext(ctx, "SELECT count(*) FROM "+table).Scan(&count); err != nil {
		return 0, err
	}
	if count < 1 {
		return 0, errors.New("empty catalogue")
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
