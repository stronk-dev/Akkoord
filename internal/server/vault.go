package server

// Recordings on a machine (DESIGN §9, "Machines"): the machine that holds
// the data class "recordings" keeps opaque, by default encrypted objects for
// this app. The app keeps its storage settings in a private folder
// (config.json and keys/): the vault id every store of this app carries, the
// local cache, the active key and whether recordings may live only on the
// machine. The machine's objects lane arrives over the machine link
// (machines.go); nothing here listens on its own.

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/vaultcodec"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type vaultService struct {
	dir      string
	cfg      vaultlink.Config
	storage  *vaultcodec.Storage
	reserved atomic.Int64
	session  string
}
type vaultReport struct {
	Version    string `json:"version,omitempty"`
	Machine    string `json:"machine,omitempty"` // the machine holding recordings
	Name       string `json:"name,omitempty"`
	Revoked    bool   `json:"revoked"`
	Session    string `json:"session,omitempty"`
	Enabled    bool   `json:"enabled"`
	Connected  bool   `json:"connected"`
	Healthy    bool   `json:"healthy"`
	Ready      bool   `json:"ready"`
	Encrypted  bool   `json:"encrypted"`
	RemoteOnly bool   `json:"remote_only"`
	Free       int64  `json:"free"`
	Used       int64  `json:"used"`
	Cache      int64  `json:"cache"`
	Limit      int64  `json:"limit"`
	Seen       int64  `json:"seen"`
	Missing    int    `json:"missing"`
	Unknown    int    `json:"unknown"`
}

func (s *server) vaultReport() *vaultReport {
	v := s.vault
	if v == nil || v.storage == nil {
		return nil
	}
	r := &vaultReport{Enabled: v.cfg.Enabled, RemoteOnly: v.cfg.AllowRemoteOnly, Encrypted: v.cfg.ActiveKey != "", Limit: v.cfg.CacheMiB << 20, Session: v.session}
	r.Cache = v.storage.CacheUsed()
	id, h := s.objectsHub()
	if id == "" {
		return r
	}
	r.Machine, r.Name = id, s.machineNames(context.Background())[id]
	if h == nil {
		return r
	}
	st := h.Status()
	r.Version = st.Version
	r.Connected, r.Healthy, r.Ready = st.Connected, st.Healthy, st.Ready
	r.Free, r.Used, r.Seen = st.Free, st.Used, st.Seen
	r.Missing, r.Unknown = st.Missing, st.Unknown
	return r
}

// WithStorageWorker lets a machine hold recordings, with the app's storage
// settings in dir (made on first use). Remote writes fail closed, while the
// app and local media stay available when something is missing.
func WithStorageWorker(dir string) Option {
	return func(s *server) {
		v := &vaultService{dir: dir}
		s.vault = v
		s.st.MirrorOnly = true
		s.remote, s.target = nil, ""
		if err := s.configureVault(v); err != nil {
			slog.Error("recordings on a machine are disabled; check the storage settings folder", "err", err)
		}
	}
}

func (s *server) configureVault(v *vaultService) error {
	cfg, err := vaultlink.ReadConfig(v.dir)
	if errors.Is(err, os.ErrNotExist) {
		if err = os.MkdirAll(v.dir, 0o700); err == nil {
			cfg, err = vaultlink.InitConfig(v.dir)
		}
	}
	if err != nil {
		return err
	}
	v.cfg = cfg
	if !cfg.Enabled {
		return nil
	}
	if s.recDir == "" || os.Getenv("AKKOORD_S3_ENDPOINT") != "" {
		return errors.New("conflicting storage")
	}
	target := "worker-" + cfg.ID
	if err = s.st.CheckTarget(context.Background(), target); err != nil {
		return err
	}
	c := vaultcodec.Config{Target: target, CacheDir: s.recDir + ".cache", KeyDir: filepath.Join(v.dir, "keys"), ActiveKey: cfg.ActiveKey, CacheBytes: cfg.CacheMiB << 20, ReserveBytes: int64(min(s.recReserve, uint64(math.MaxInt64-maxChunk))) + maxChunk, ExtraReserve: v.reserved.Load}
	codec, err := vaultcodec.New(machineStore{s}, c)
	if err != nil {
		return err
	}
	s.st.MirrorOnly = !cfg.AllowRemoteOnly
	v.storage = codec
	v.session = rand.Text()
	s.remote, s.target = codec, target
	return nil
}

// objectsHub is the machine that holds recordings and its open lanes (nil
// while it has not connected).
func (s *server) objectsHub() (string, *vaultlink.Hub) {
	id := s.classHolder("recordings")
	if id == "" || s.machines == nil {
		return id, nil
	}
	return id, s.machines.hub(id)
}

// machineStore is the raw object store under the codec: the objects lane of
// whichever machine holds recordings now. Without one, every operation is
// temporarily unavailable, never "missing".
type machineStore struct{ s *server }

func (m machineStore) hub() (*vaultlink.Hub, error) {
	_, h := m.s.objectsHub()
	if h == nil {
		return nil, recstore.ErrUnavailable
	}
	return h, nil
}
func (m machineStore) Put(ctx context.Context, key string, src io.Reader, size int64, sum string) error {
	// A paused holder takes no new copies: they wait here, as for an
	// unreachable machine, and go on after Hervatten.
	if id, _ := m.s.objectsHub(); m.s.paused(id) {
		return recstore.ErrUnavailable
	}
	h, err := m.hub()
	if err != nil {
		return err
	}
	return h.Put(ctx, key, src, size, sum)
}
func (m machineStore) Get(ctx context.Context, key string) (io.ReadSeekCloser, error) {
	h, err := m.hub()
	if err != nil {
		return nil, err
	}
	return h.Get(ctx, key)
}
func (m machineStore) Stat(ctx context.Context, key string) (int64, error) {
	h, err := m.hub()
	if err != nil {
		return 0, err
	}
	return h.Stat(ctx, key)
}
func (m machineStore) Delete(ctx context.Context, key string) error {
	h, err := m.hub()
	if err != nil {
		return err
	}
	return h.Delete(ctx, key)
}
func (m machineStore) List(ctx context.Context) ([]string, error) {
	h, err := m.hub()
	if err != nil {
		return nil, err
	}
	return h.List(ctx)
}

var errNotHolder = errors.New("machine no longer holds recordings")

// reconcile checks a machine's inventory while it holds recordings. A new
// boot cannot inherit a previous receipt; an unknown object is never a
// deletion request.
func (s *server) reconcile(id string, h *vaultlink.Hub) {
	if s.remote == nil || s.jobs == nil {
		return
	}
	ctx := s.jobs.ctx
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		h.Reconcile(ctx, func(ctx context.Context, keys []string) (int, int, error) {
			if s.classHolder("recordings") != id {
				return 0, 0, errNotHolder
			}
			missing, unknown, err := s.st.ReconcileInventory(ctx, s.target, keys, s.remote.Stat)
			if err == nil {
				s.transfers.signal()
			}
			return missing, unknown, err
		})
	}()
}

// startVault keeps the codec's reserve in step with uploads in progress.
func (s *server) startVault() {
	v := s.vault
	ctx := s.jobs.ctx
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		tick := time.NewTicker(3 * time.Second)
		defer tick.Stop()
		for {
			if space, err := s.recordingSpace(ctx); err == nil {
				v.reserved.Store(int64(space.Pending))
			}
			select {
			case <-tick.C:
			case <-ctx.Done():
				return
			}
		}
	}()
}

func isVaultTarget(target string) bool { return strings.HasPrefix(target, "worker-") }
