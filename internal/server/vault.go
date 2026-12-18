package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/vaultcodec"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type vaultService struct {
	dir      string
	cfg      vaultlink.Config
	link     *vaultlink.Hub
	storage  *vaultcodec.Storage
	reserved atomic.Int64
	revoked  atomic.Bool
	session  string
}
type vaultReport struct {
	Version    string           `json:"version,omitempty"`
	Trust      *vaultlink.Trust `json:"trust,omitempty"`
	Revoked    bool             `json:"revoked"`
	Session    string           `json:"session,omitempty"`
	Enabled    bool             `json:"enabled"`
	Connected  bool             `json:"connected"`
	Healthy    bool             `json:"healthy"`
	Ready      bool             `json:"ready"`
	Encrypted  bool             `json:"encrypted"`
	RemoteOnly bool             `json:"remote_only"`
	Free       int64            `json:"free"`
	Used       int64            `json:"used"`
	Cache      int64            `json:"cache"`
	Limit      int64            `json:"limit"`
	Seen       int64            `json:"seen"`
	Expires    int64            `json:"expires"`
	Missing    int              `json:"missing"`
	Unknown    int              `json:"unknown"`
}

func (s *server) vaultReport() *vaultReport {
	v := s.vault
	if v == nil {
		return nil
	}
	r := &vaultReport{Enabled: v.cfg.Enabled, RemoteOnly: v.cfg.AllowRemoteOnly, Encrypted: v.cfg.ActiveKey != "", Limit: v.cfg.CacheMiB << 20}
	r.Revoked = v.revoked.Load()
	if v.link == nil {
		return r
	}
	if !r.Revoked {
		r.Session = v.session
	}
	st := v.link.Status()
	r.Trust = &st.Trust
	r.Version = st.Version
	r.Connected, r.Healthy, r.Ready = st.Connected, st.Healthy, st.Ready
	r.Free, r.Used, r.Seen, r.Expires = st.Free, st.Used, st.Seen, st.Expires
	r.Missing, r.Unknown, r.Cache = st.Missing, st.Unknown, v.storage.CacheUsed()
	return r
}

// Fail closed for remote writes, while keeping the main app and local media
// available even if a separate private address or credential is missing.
func WithStorageWorker(dir string) Option {
	return func(s *server) {
		v := &vaultService{dir: dir}
		s.vault = v
		s.st.MirrorOnly = true
		s.remote, s.target = nil, ""
		if err := s.configureVault(v); err != nil {
			slog.Error("private recording worker disabled; check storage configuration, target and listener")
		}
	}
}

func (s *server) configureVault(v *vaultService) error {
	cfg, err := vaultlink.ReadConfig(v.dir)
	if err != nil {
		return err
	}
	v.cfg = cfg
	if _, e := os.Lstat(filepath.Join(v.dir, "runtime", "revoked")); e == nil {
		v.revoked.Store(true)
		return nil
	} else if !errors.Is(e, os.ErrNotExist) {
		return e
	}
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
	link, err := vaultlink.Start(v.dir, cfg)
	if err != nil {
		return err
	}
	c := vaultcodec.Config{Target: target, CacheDir: s.recDir + ".cache", KeyDir: filepath.Join(v.dir, "keys"), ActiveKey: cfg.ActiveKey, CacheBytes: cfg.CacheMiB << 20, ReserveBytes: int64(min(s.recReserve, uint64(math.MaxInt64-maxChunk))) + maxChunk, ExtraReserve: v.reserved.Load}
	codec, err := vaultcodec.New(link, c)
	if err != nil {
		link.Close()
		return err
	}
	s.st.MirrorOnly = !cfg.AllowRemoteOnly
	v.link, v.storage = link, codec
	v.session = rand.Text()
	s.remote, s.target = codec, target
	return nil
}

func (s *server) startVault() {
	v := s.vault
	ctx := s.jobs.ctx
	s.jobs.wg.Add(2)
	go func() {
		defer s.jobs.wg.Done()
		v.link.Reconcile(ctx, func(ctx context.Context, keys []string) (int, int, error) {
			missing, unknown, err := s.st.ReconcileInventory(ctx, s.target, keys, s.remote.Stat)
			if err == nil {
				s.transfers.signal()
			}
			return missing, unknown, err
		})
	}()
	go func() {
		defer s.jobs.wg.Done()
		tick := time.NewTicker(3 * time.Second)
		defer tick.Stop()
		for {
			if space, err := s.recordingSpace(ctx); err == nil {
				v.reserved.Store(int64(space.Pending))
			}
			status := v.link.Status()
			if err := writeWorkerStatus(v.dir, status); err != nil {
				slog.Warn("unable to publish local storage worker status")
			}
			select {
			case <-tick.C:
			case <-ctx.Done():
				return
			}
		}
	}()
}

// Only the management CLI reads this local health receipt. Never write the
// worker identity or its certificate into the browser's admin JSON.
func writeWorkerStatus(dir string, status vaultlink.Status) error {
	path := filepath.Join(dir, "runtime")
	f, err := os.CreateTemp(path, ".status-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(status)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(path, "status.json"))
}
func isVaultTarget(target string) bool { return strings.HasPrefix(target, "worker-") }

// The marker blocks re-enrolment on reboot and routine upgrades. Only an
// operator issuing fresh certificates can remove it. Never unlink audio.
func (s *server) revokeStorageWorker(w http.ResponseWriter, r *http.Request) {
	var q struct {
		Session string `json:"session"`
	}
	if !readJSON(w, r, &q) {
		return
	}
	v := s.vault
	if v == nil || v.link == nil || v.session != q.Session || !v.revoked.CompareAndSwap(false, true) {
		writeErr(w, 409, "storage session changed")
		return
	}
	marker := filepath.Join(v.dir, "runtime", "revoked")
	// Stop access even if the volume is unexpectedly full.
	v.link.Close()
	f, err := os.OpenFile(marker, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err == nil {
		err = f.Sync()
		f.Close()
		if d, e := os.Open(filepath.Dir(marker)); e == nil {
			if err == nil {
				err = d.Sync()
			}
			d.Close()
		} else {
			err = e
		}
	}
	if err != nil && !errors.Is(err, os.ErrExist) {
		writeErr(w, 500, "listener stopped but revocation was not persisted")
		return
	}
	if err = s.st.LogStorageRevocation(r.Context(), s.actor(r)); err != nil {
		serverErr(w, err)
		return
	}
	s.catalogueRevoked(r.Context())
	s.adminChanged()
	w.WriteHeader(204)
}
