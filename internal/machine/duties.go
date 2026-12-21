package machine

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/catalogue"
	"github.com/stronk-dev/akkoord/internal/procworker"
	"github.com/stronk-dev/akkoord/internal/sqlitetmp"
	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// Assignment is what the app asked this machine to do at the last
// heartbeat: its duties, the vault id its store must carry while it holds
// recordings, the id of its backups folder while it holds database backups,
// and how to reach the lanes.
type Assignment struct {
	// Managed folders are resolved locally and never decoded from the app.
	recordings, backups, catalogue managedFolder
	ID                             string
	Duties                         []string
	Vault                          string
	Backups                        string
	// Base is the listener that answered (https://ip:port); Client makes
	// a client with the machine's certificate (timeout 0: none).
	Base   string
	Client func(timeout time.Duration) *http.Client
}

func (a Assignment) key() string {
	return a.recordings.key() + a.backups.key() + a.catalogue.key() + a.Base + "|" + a.Vault + "|" + a.Backups + "|" + strings.Join(a.Duties, ",")
}

// Has reports a duty.
func (a Assignment) Has(subject string) bool { return slices.Contains(a.Duties, subject) }

// StoreConfig is the host's folder for recordings: the pool root, and for
// a mounted pool the mount point and backing devices it must stay on.
type StoreConfig struct {
	Root      string
	Mount     string
	Backing   []string
	BudgetMiB int64
}

// ProcConfig is the host's processing setup: scratch, the Partijen
// separator and its models, devices, slots and tools.
type ProcConfig struct {
	Video                                  procworker.VideoEncoders
	State, Models, Script, Python, Devices string
	Slots                                  map[string]int
	FFmpeg, FFprobe                        string
}

// Lanes runs the duties a machine has, with what its host offers. The
// zero value does nothing.
type Lanes struct {
	Store              StoreConfig
	Catalogue          string
	CatalogueBudgetMiB int64
	// CatalogueHTTP downloads the datasets (nil: the default client).
	CatalogueHTTP *http.Client
	// CatalogueFree reports free disk for the catalogue (nil: the disk's).
	CatalogueFree func(string) (uint64, bool)
	Proc          ProcConfig
	// Offered: the processing kinds the self-check passed.
	Offered []string
	Log     *slog.Logger
}

func (l *Lanes) log() *slog.Logger {
	if l.Log != nil {
		return l.Log
	}
	return slog.Default()
}

// Run serves a until ctx ends. Nothing is stored and nothing runs without
// a duty: the store is opened (and made, when empty) only for
// class:recordings, its backups/ subfolder only for class:backups, the
// catalogue only for class:catalogue, and only the kinds the app assigned
// are claimed.
func (l *Lanes) Run(ctx context.Context, a Assignment) {
	// Each run owns a snapshot. A budget change also restarts a running duty.
	local := *l
	l = &local
	backupRoot := ""
	backupBudget := l.Store.BudgetMiB
	if l.Store.Root != "" {
		backupRoot = filepath.Join(filepath.Clean(l.Store.Root), vaultdisk.BackupsDir)
	} else {
		l.Store.Root, l.Store.BudgetMiB = a.recordings.path, a.recordings.budget
		backupRoot, backupBudget = a.backups.path, a.backups.budget
	}
	if l.Catalogue == "" {
		l.Catalogue, l.CatalogueBudgetMiB = a.catalogue.path, a.catalogue.budget
	}
	var wg sync.WaitGroup
	defer wg.Wait()
	var disk *vaultdisk.Disk
	if a.Has("class:recordings") && l.Store.Root != "" {
		d, err := l.openStore(a.Vault)
		if err != nil {
			l.log().Error("machine store unavailable: recordings stay on the app until it is fixed", "err", err)
		} else {
			disk = d
		}
	}
	var backups *vaultdisk.Disk
	if a.Has("class:backups") && backupRoot != "" {
		d, err := l.openBackups(a.Backups, backupRoot, backupBudget)
		if err != nil {
			l.log().Error("machine backups folder unavailable: the app keeps warning that backups are not made", "err", err)
		} else {
			backups = d
		}
	}
	var cat vaultlink.CatalogueService
	if a.Has("class:catalogue") && l.Catalogue != "" {
		free := l.CatalogueFree
		if free == nil {
			free = diskFree
		}
		budget := l.CatalogueBudgetMiB
		if budget <= 0 {
			budget = vaultlink.DefaultCatalogueBudgetMiB
		}
		// Index sorts use the catalogue disk, never a RAM-backed /tmp.
		if err := sqlitetmp.UseTempDir(filepath.Join(l.Catalogue, "tmp")); err != nil {
			l.log().Error("machine catalogue unavailable", "err", err)
		} else if svc, err := catalogue.OpenService(l.Catalogue, budget<<20, free); err != nil {
			l.log().Error("machine catalogue unavailable", "err", err)
		} else {
			if l.CatalogueHTTP != nil {
				svc.HTTP = l.CatalogueHTTP
			}
			wg.Add(1)
			go func() { defer wg.Done(); svc.Run(ctx) }()
			cat = svc
		}
	}
	if disk != nil || backups != nil || cat != nil {
		link := vaultlink.Link{Base: a.Base + strings.TrimSuffix(PathObjects, "/"), Target: a.ID,
			Client: func() *http.Client { return a.Client(25 * time.Second) }}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := vaultlink.RunPools(ctx, link, vaultlink.Pools{Recordings: disk, Backups: backups}, cat); err != nil && ctx.Err() == nil {
				l.log().Error("machine objects lane", "err", err)
			}
		}()
		l.log().Info("machine holds data", "recordings", disk != nil, "backups", backups != nil, "catalogue", cat != nil)
	}
	var kinds []string
	parts := false
	for _, d := range a.Duties {
		k, ok := strings.CutPrefix(d, "job:")
		if !ok || !slices.Contains(l.Offered, k) {
			continue
		}
		if k == "parts" {
			parts = true
		} else {
			kinds = append(kinds, k)
		}
	}
	if parts || len(kinds) > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			l.log().Info("machine processing", "parts", parts, "kinds", strings.Join(kinds, ","))
			for ctx.Err() == nil {
				err := procworker.Run(ctx, procworker.Options{Video: l.Proc.Video, Base: a.Base + strings.TrimSuffix(PathJobs, "/"), HTTP: a.Client(0),
					State: l.Proc.State, Models: l.Proc.Models, Script: l.Proc.Script, Python: l.Proc.Python, Devices: l.Proc.Devices,
					Parts: parts, Kinds: kinds, Slots: l.Proc.Slots, FFmpeg: l.Proc.FFmpeg, FFprobe: l.Proc.FFprobe})
				if ctx.Err() != nil {
					return
				}
				l.log().Error("machine processing stopped; trying again in a minute", "err", err)
				select {
				case <-ctx.Done():
				case <-time.After(time.Minute):
				}
			}
		}()
	}
	<-ctx.Done()
}

// openStore opens the recordings pool for this app's vault id. An empty
// folder is marked for it; a folder that belongs to another vault is
// refused, never reused.
func (l *Lanes) openStore(vault string) (*vaultdisk.Disk, error) {
	if !vaultlink.ValidID(vault) {
		return nil, errors.New("the app sent no valid vault id")
	}
	budget := l.Store.BudgetMiB
	if budget <= 0 {
		budget = 1 << 20 // 1 TiB unless the host says otherwise
	}
	cfg := vaultdisk.Config{Root: filepath.Clean(l.Store.Root), Mount: l.Store.Mount, Backing: l.Store.Backing, ID: vault, Budget: budget << 20}
	if err := os.MkdirAll(cfg.Root, 0o700); err != nil {
		return nil, err
	}
	if _, err := os.Stat(filepath.Join(cfg.Root, ".akkoord-vault")); errors.Is(err, os.ErrNotExist) {
		if err := vaultdisk.Init(cfg); err != nil {
			return nil, errors.New("the store folder is not empty and has no marker of this app")
		}
	}
	d, err := vaultdisk.Open(cfg)
	if err != nil {
		return nil, err
	}
	if err := d.CheapStatus(); err != nil {
		return nil, errors.New("the store folder belongs to another app or its disk is missing")
	}
	return d, nil
}

// openBackups opens the backups folder (backups/ for -store) for
// the app's backup id. It is a pool of its own: an empty folder is marked
// for that id, a folder of another id is refused. The store folder itself
// need not be marked for recordings.
func (l *Lanes) openBackups(id, root string, budget int64) (*vaultdisk.Disk, error) {
	if !vaultlink.ValidID(id) {
		return nil, errors.New("the app sent no valid backup id")
	}
	if budget <= 0 {
		budget = 1 << 20
	}
	cfg := vaultdisk.Config{Root: root, Mount: l.Store.Mount, Backing: l.Store.Backing, ID: id, Budget: budget << 20}
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, err
	}
	if _, err := os.Stat(filepath.Join(root, ".akkoord-vault")); errors.Is(err, os.ErrNotExist) {
		if err := vaultdisk.Init(cfg); err != nil {
			return nil, errors.New("the backups folder is not empty and has no marker of this app")
		}
	}
	d, err := vaultdisk.Open(cfg)
	if err != nil {
		return nil, err
	}
	if err := d.CheapStatus(); err != nil {
		return nil, errors.New("the backups folder belongs to another backup key or its disk is missing")
	}
	return d, nil
}

func diskFree(dir string) (uint64, bool) {
	free, total := diskSpace(dir)
	return free, total > 0
}
