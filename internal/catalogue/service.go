package catalogue

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

// Service builds and answers the catalogue on a storage worker whose host
// opted in. It holds only open data: the app's configuration revision, the
// pinned releases and the indexes. It never logs query text.
type Service struct {
	Dir    string
	Budget int64
	Disk   func(string) (uint64, bool)
	HTTP   *http.Client

	mu    sync.Mutex
	state remoteState
	wake  chan Request
}

type remoteState struct {
	Configured bool     `json:"configured"`
	Config     Config   `json:"config"`
	Manifest   []Source `json:"manifest"`
}

// Status is the worker's catalogue report to the app.
type Status struct {
	Configured bool      `json:"configured"`
	Rev        int64     `json:"rev"`
	Config     Config    `json:"config"`
	Datasets   []Dataset `json:"datasets"`
	Used       int64     `json:"used"`
	Free       int64     `json:"free"`
	Budget     int64     `json:"budget"`
}

// Configure is the app's configure body.
type Configure struct {
	Config   Config   `json:"config"`
	Manifest []Source `json:"manifest"`
}

const stateFile = "remote.json"

func OpenService(dir string, budget int64, disk func(string) (uint64, bool)) (*Service, error) {
	if !filepath.IsAbs(dir) || budget <= 0 || disk == nil {
		return nil, errors.New("invalid catalogue directory")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	s := &Service{Dir: dir, Budget: budget, Disk: disk, wake: make(chan Request, 8)}
	if b, err := os.ReadFile(filepath.Join(dir, stateFile)); err == nil {
		var st remoteState
		if json.Unmarshal(b, &st) == nil && st.Config.Valid() && validManifest(st.Manifest) {
			s.state = st
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return s, nil
}

func validManifest(m []Source) bool {
	seen := map[string]bool{}
	for _, src := range m {
		if !src.Valid() || seen[src.ID] {
			return false
		}
		seen[src.ID] = true
	}
	return len(m) <= len(datasets)
}

func (s *Service) current() remoteState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state
}
func (s *Service) config(context.Context) (Config, error) {
	st := s.current()
	if !st.Configured {
		return Config{}, errors.New("catalogue not configured")
	}
	return st.Config, nil
}
func (s *Service) persist(st remoteState) error {
	b, err := json.Marshal(st)
	if err != nil {
		return err
	}
	path := filepath.Join(s.Dir, stateFile)
	if err = os.WriteFile(path+".tmp", b, 0600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

// used counts every file in the catalogue directory: downloads, staging
// and indexes all draw on the catalogue's own budget.
func (s *Service) used() int64 {
	var n int64
	_ = filepath.WalkDir(s.Dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if info, e := d.Info(); e == nil {
				n += info.Size()
			}
		}
		return nil
	})
	return n
}
func (s *Service) free(dir string) (uint64, bool) {
	disk, ok := s.Disk(dir)
	if !ok {
		return 0, false
	}
	left := s.Budget - s.used()
	if left <= 0 {
		return 0, true
	}
	return min(disk, uint64(left)), true
}

func (s *Service) manager() Manager {
	pins := map[string]Source{}
	for _, src := range s.current().Manifest {
		pins[src.ID] = src
	}
	return Manager{Dir: s.Dir, Config: s.config, Free: s.free, HTTP: s.HTTP, Pinned: pins}
}

// Run refreshes on the configured cadence, soon after a start, after a
// failed build's backoff and whenever the app asks. Each pass starts the
// datasets that are due and not already building, so a long MusicBrainz
// build never holds back a newly enabled chord set. Refresh logs each
// dataset's failure itself.
func (s *Service) Run(ctx context.Context) {
	var wg sync.WaitGroup
	defer wg.Wait()
	Loop(ctx, s.wake, func() (Manager, bool) { return s.manager(), s.current().Configured }, &wg)
}
func (s *Service) poke(r Request) {
	select {
	case s.wake <- r:
	default:
	}
}

func strict(body []byte, v any) bool {
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	return d.Decode(v) == nil && !d.More()
}
func reply(v any) ([]byte, string) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, "unavailable"
	}
	return b, ""
}

// Handle implements one protocol operation. Codes: "refused" for a request
// this host will not serve, "stale" for a query under another revision,
// "conflict" for a malformed body and "unavailable" otherwise.
func (s *Service) Handle(ctx context.Context, op string, body []byte) ([]byte, string) {
	switch op {
	case "configure":
		var in Configure
		if !strict(body, &in) {
			return nil, "conflict"
		}
		if !in.Config.Valid() || !validManifest(in.Manifest) {
			return nil, "refused"
		}
		s.mu.Lock()
		st := remoteState{Configured: true, Config: in.Config, Manifest: in.Manifest}
		err := s.persist(st)
		if err == nil {
			s.state = st
		}
		s.mu.Unlock()
		if err != nil {
			return nil, "unavailable"
		}
		s.poke(Request{})
		return reply(map[string]int64{"rev": in.Config.Rev})
	case "status":
		st := s.current()
		free, _ := s.free(s.Dir)
		return reply(Status{Configured: st.Configured, Rev: st.Config.Rev, Config: st.Config,
			Datasets: s.manager().Status(ctx), Used: s.used(), Free: int64(min(free, 1<<62)), Budget: s.Budget})
	case "refresh":
		var in struct {
			Force bool `json:"force"`
		}
		if !strict(body, &in) {
			return nil, "conflict"
		}
		if !s.current().Configured {
			return nil, "refused"
		}
		s.poke(Request{Force: in.Force})
		return reply(struct{}{})
	case "retry":
		// Opnieuw proberen for one dataset: start it now, whatever its
		// schedule. Busy says it was already building.
		var in struct {
			ID string `json:"id"`
		}
		if !strict(body, &in) || !Known(in.ID) {
			return nil, "conflict"
		}
		st := s.current()
		if !st.Configured || !st.Config.Enabled(in.ID) {
			return nil, "refused"
		}
		if s.manager().Busy(ctx, in.ID) {
			return reply(map[string]bool{"busy": true})
		}
		select {
		case s.wake <- Request{ID: in.ID}:
		default:
			return nil, "unavailable"
		}
		return reply(map[string]bool{"busy": false})
	case "drop":
		var in struct {
			ID string `json:"id"`
		}
		if !strict(body, &in) || !Known(in.ID) {
			return nil, "conflict"
		}
		if err := s.drop(ctx, in.ID); err != nil {
			return nil, "unavailable"
		}
		return reply(struct{}{})
	case "records", "charts", "chart-search":
		var q Query
		if !strict(body, &q) || !q.Valid() {
			return nil, "conflict"
		}
		st := s.current()
		if !st.Configured {
			return nil, "unavailable"
		}
		if q.Rev != st.Config.Rev {
			return nil, "stale"
		}
		ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		if op == "records" {
			out := Records(ctx, s.Dir, st.Config, q.Artist, q.Title, q.Spotify)
			if out == nil {
				out = []Recording{}
			}
			return reply(out)
		}
		if op == "chart-search" {
			out, tried := SearchCharts(ctx, s.Dir, st.Config, ChartQuery{Artist: q.Artist, Title: q.Title, Spotify: q.Spotify, Candidates: q.Candidates})
			if out == nil {
				out = []Chart{}
			}
			return reply(ChartReply{Charts: out, Tried: tried})
		}
		out := Charts(ctx, s.Dir, st.Config, q.Artist, q.Title, q.Spotify)
		if out == nil {
			out = []Chart{}
		}
		return reply(out)
	}
	return nil, "conflict"
}

// Stop serving one dataset at once, cancel its build and remove its files.
// A later configure that enables it starts a fresh build.
func (s *Service) drop(ctx context.Context, id string) error {
	s.mu.Lock()
	st := s.state
	switch id {
	case "musicbrainz":
		st.Config.MusicBrainz = false
	case "chordonomicon":
		st.Config.Chordonomicon = false
	case "choco":
		st.Config.ChoCo = false
	}
	err := s.persist(st)
	if err == nil {
		s.state = st
	}
	s.mu.Unlock()
	if err != nil {
		return err
	}
	// A running build notices the changed policy within its 5 s check.
	m := s.manager()
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	for {
		unlock, err := m.lock(ctx, id)
		if err == nil {
			defer unlock()
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	return RemoveDataset(s.Dir, id)
}

// RemoveDataset deletes one dataset's index, state, download and staging.
func RemoveDataset(dir, id string) error {
	if !slices.Contains(datasets, id) || dir == "" {
		return errors.New("unknown dataset")
	}
	var errs []error
	for _, suffix := range []string{".db", ".json", ".part", ".part.digest", ".next", ".next.stage"} {
		if err := os.Remove(filepath.Join(dir, id+suffix)); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}
