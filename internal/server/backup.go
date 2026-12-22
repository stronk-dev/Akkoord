package server

// Database backups on a machine (DESIGN §9, "Backups on a machine"). The
// machine with the duty class:backups keeps sealed snapshots of this
// database in the backups/ folder of its store. Every interval (default 15
// minutes) the app takes a consistent snapshot with VACUUM INTO and seals
// it together with the key files outside the database (provider.key, the recordings
// storage settings and keys, the media link key) under backup.key and ships it as one object
// over the machine link. backup.key stays on this host. Retention keeps the
// newest few, one per day and one per week within a budget.
//
//	GET  /api/admin/backups                 status, policy, snapshots
//	POST /api/admin/backups/run             take a backup now
//	POST /api/admin/backups/drill {key}     restore drill on a disposable copy
//	PUT  /api/admin/backups/policy {…}      interval, retention, budget
//
// `akkoord admin backup run|restore` reach the running server through
// db_backup_requests: only the server holds the machine link.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type backupService struct {
	kick chan struct{}
	mu   sync.Mutex
	// running: one backup, fetch or drill at a time.
	running     bool
	lastAttempt int64
	lastErr     string
	drill       backupDrill
	// folder: the backup to a folder on this server (backupfolder.go).
	folder folderRun
}

type backupDrill struct {
	At     int64  `json:"at"`
	Key    string `json:"key"`
	OK     bool   `json:"ok"`
	Error  string `json:"error,omitempty"`
	Schema int    `json:"schema,omitempty"`
}

// Error codes shown in Beheer (the page words them in Dutch).
var (
	errBackupNoMachine = errors.New("no_machine")
	errBackupOffline   = errors.New("offline")
	errBackupBusy      = errors.New("busy")
	errBackupNoFile    = errors.New("no_file")
	// errBackupRestored: after a restore into place, nothing is written
	// until an admin confirms this is now the server (the old host may
	// still be running against the same folder or machine).
	errBackupRestored = errors.New("restored")
)

// backupTick: how often the loop looks whether a backup is due.
// It also picks up CLI requests, so keep it short (one small query).
var backupTick = 5 * time.Second

func (s *server) startBackups() {
	b := &backupService{kick: make(chan struct{}, 1)}
	s.backups = b
	ctx := s.jobs.ctx
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		t := time.NewTicker(backupTick)
		defer t.Stop()
		for {
			s.backupPass(ctx)
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			case <-b.kick:
			}
		}
	}()
}

// backupPaths: the data folder (backup.key and provider.key live here) and
// the app's own working folder for snapshots and restore copies. "" for an
// in-memory database.
func (s *server) backupPaths() (data, work string) {
	f := s.st.DBFile(context.Background())
	if f == "" {
		return "", ""
	}
	data = filepath.Dir(f)
	return data, filepath.Join(data, ".akkoord-backup")
}

func (s *server) backupKey(create bool) (dbbackup.Key, error) {
	data, _ := s.backupPaths()
	if data == "" {
		return nil, errBackupNoFile
	}
	return dbbackup.LoadKey(filepath.Join(data, dbbackup.KeyFile), create)
}

// backupPoolID is the id the machine's backups folder carries ("" when the
// key cannot be made).
func (s *server) backupPoolID() string {
	k, err := s.backupKey(true)
	if err != nil {
		slog.Error("backup key unavailable", "err", err)
		return ""
	}
	return k.PoolID()
}

// backupFiles: the key files outside the database that a restore needs.
// They travel only inside the sealed backup.
func (s *server) backupFiles() []dbbackup.File {
	data, _ := s.backupPaths()
	out := []dbbackup.File{{Name: "provider.key", Path: filepath.Join(data, "provider.key")}}
	if s.vault != nil && s.vault.dir != "" {
		out = append(out, dbbackup.File{Name: "storage/config.json", Path: filepath.Join(s.vault.dir, "config.json")})
		keys, _ := filepath.Glob(filepath.Join(s.vault.dir, "keys", "*.key"))
		for _, k := range keys {
			out = append(out, dbbackup.File{Name: "storage/keys/" + filepath.Base(k), Path: k})
		}
	}
	// The secret of the signed media links, made now if it is not yet, so a
	// restored server still accepts the links it handed out.
	if lm, ok := s.media.(localMedia); ok && lm.dir != "" {
		s.mediaKey()
		out = append(out, dbbackup.File{Name: "media/.urlkey", Path: lm.Path(mediaURLKeyFile)})
	}
	return out
}

func (s *server) backupPolicy(ctx context.Context) dbbackup.Policy {
	p := dbbackup.DefaultPolicy
	if raw := s.st.BackupPolicy(ctx); raw != "" {
		var q dbbackup.Policy
		if json.Unmarshal([]byte(raw), &q) == nil && q.Valid() {
			p = q
		}
	}
	return p
}

// backupStaleAfter: Beheer warns when the last good backup is older than
// four intervals, and never sooner than an hour.
func backupStaleAfter(p dbbackup.Policy) time.Duration {
	return max(time.Hour, 4*time.Duration(p.IntervalMin)*time.Minute)
}

// backupPool is the backups pool of the machine holding the class.
func (s *server) backupPool() (string, vaultlink.Objects, error) {
	id := s.classHolder("backups")
	if id == "" {
		return "", vaultlink.Objects{}, errBackupNoMachine
	}
	if s.paused(id) {
		return id, vaultlink.Objects{}, errBackupOffline
	}
	h := s.machines.hub(id)
	if h == nil || !h.HasBackups() {
		return id, vaultlink.Objects{}, errBackupOffline
	}
	return id, h.Backups(), nil
}

func (b *backupService) begin() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.running {
		return false
	}
	b.running = true
	return true
}

func (b *backupService) end() { b.mu.Lock(); b.running = false; b.mu.Unlock() }

// backupPass answers queued CLI requests, then takes a backup when one is
// due.
func (s *server) backupPass(ctx context.Context) {
	for ctx.Err() == nil {
		req, err := s.st.NextBackupRequest(ctx)
		if err != nil {
			break
		}
		var detail string
		switch req.Kind {
		case "run":
			detail, err = s.backupNow(ctx)
		case "fetch":
			detail, err = s.backupFetch(ctx, req.Snapshot)
		}
		if err != nil {
			detail = err.Error()
		}
		s.st.FinishBackupRequest(ctx, req.ID, err == nil, detail)
	}
	// Paused after a restore into place: nothing is due until an admin
	// confirms (the Back-up card says so).
	if ctx.Err() != nil || s.st.RestoredPaused(ctx) != nil {
		return
	}
	s.folderPass(ctx)
	if s.classHolder("backups") == "" || ctx.Err() != nil {
		return
	}
	p := s.backupPolicy(ctx)
	now := s.now().Unix()
	b := s.backups
	b.mu.Lock()
	attempt, failed := b.lastAttempt, b.lastErr != ""
	b.mu.Unlock()
	var last int64
	if id := s.classHolder("backups"); id != "" {
		if snaps, err := s.st.DBBackups(ctx, id); err == nil && len(snaps) > 0 {
			last = max(last, snaps[0].At)
		}
	}
	if now-last < int64(p.IntervalMin)*60 || failed && now-attempt < 120 {
		return
	}
	// Not reachable (yet): say so, and try again on the next tick without
	// counting it as a failed attempt.
	if _, _, err := s.backupPool(); err != nil {
		b.mu.Lock()
		b.lastErr = backupCode(err)
		b.mu.Unlock()
		return
	}
	if _, err := s.backupNow(ctx); err != nil && !errors.Is(err, errBackupBusy) {
		slog.Warn("database backup not made", "err", err)
	}
}

// backupNow takes and ships one backup. The database changes all the time
// (machine heartbeats, sessions), so every interval ships one; retention
// bounds what is kept.
func (s *server) backupNow(ctx context.Context) (string, error) {
	b := s.backups
	if !s.beginBackup(ctx, b) {
		return "", errBackupBusy
	}
	defer b.end()
	out, err := s.backupOnce(ctx)
	b.mu.Lock()
	b.lastAttempt = s.now().Unix()
	b.lastErr = ""
	if err != nil {
		b.lastErr = backupCode(err)
	}
	b.mu.Unlock()
	s.adminChanged()
	return out, err
}

func backupCode(err error) string {
	for _, e := range []error{errBackupNoMachine, errBackupOffline, errBackupBusy, errBackupNoFile, errBackupRestored} {
		if errors.Is(err, e) {
			return e.Error()
		}
	}
	switch {
	case errors.Is(err, dbbackup.ErrCorrupt):
		return "corrupt"
	case errors.Is(err, dbbackup.ErrKey):
		return "key"
	case errors.Is(err, dbbackup.ErrNewer):
		return "newer"
	case errors.Is(err, store.ErrNotFound):
		return "missing"
	}
	return "failed"
}

func (s *server) backupOnce(ctx context.Context) (string, error) {
	if s.st.RestoredPaused(ctx) != nil {
		return "", errBackupRestored
	}
	id, pool, err := s.backupPool()
	if err != nil {
		return "", err
	}
	_, work := s.backupPaths()
	if work == "" {
		return "", errBackupNoFile
	}
	k, err := s.backupKey(true)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(work, 0o700); err != nil {
		return "", err
	}
	snap := filepath.Join(work, "snapshot.db")
	sealed := filepath.Join(work, "snapshot.akbak")
	defer os.Remove(snap)
	defer os.Remove(sealed)
	var schema int
	if err := s.st.DB.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&schema); err != nil {
		return "", err
	}
	if err := dbbackup.Snapshot(ctx, s.st.DB, snap); err != nil {
		return "", err
	}
	dbBytes, dbSum, err := dbbackup.FileSum(snap)
	if err != nil {
		return "", err
	}
	f, err := os.OpenFile(sealed, os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	defer f.Close()
	now := s.now()
	h := sha256.New()
	if _, err := dbbackup.Seal(io.MultiWriter(f, h), k, snap, schema, appVersion(), now.Unix(), s.backupFiles()); err != nil {
		return "", err
	}
	size, err := f.Seek(0, io.SeekCurrent)
	if err != nil {
		return "", err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))
	key := "akb-" + now.UTC().Format("20060102T150405Z") + "-" + strings.ToLower(rand.Text()[:8])
	if err := pool.Put(ctx, key, f, size, sum); err != nil {
		return "", err
	}
	if err := s.st.AddDBBackup(ctx, store.DBBackup{Key: key, Machine: id, At: now.Unix(), Bytes: size, SHA256: sum, DBBytes: dbBytes, DBSHA256: dbSum, Schema: schema}); err != nil {
		return "", err
	}
	slog.Info("database backup shipped", "key", key, "bytes", size)
	s.backupPrune(ctx, id, pool)
	return key, nil
}

// backupPrune deletes what the policy no longer keeps, on the machine first.
func (s *server) backupPrune(ctx context.Context, id string, pool vaultlink.Objects) {
	rows, err := s.st.DBBackups(ctx, id)
	if err != nil {
		return
	}
	snaps := make([]dbbackup.Snap, len(rows))
	for i, r := range rows {
		snaps[i] = dbbackup.Snap{Key: r.Key, At: r.At, Bytes: r.Bytes}
	}
	_, drop := dbbackup.Prune(snaps, s.backupPolicy(ctx), time.Local)
	for _, d := range drop {
		if err := pool.Delete(ctx, d.Key); err != nil {
			slog.Warn("old database backup not deleted; trying again after the next backup", "key", d.Key, "err", err)
			continue
		}
		s.st.DeleteDBBackup(ctx, d.Key)
	}
}

// backupSnapshot: the named snapshot of the holder, or its newest.
func (s *server) backupSnapshot(ctx context.Context, key string) (store.DBBackup, error) {
	id := s.classHolder("backups")
	if id == "" {
		return store.DBBackup{}, errBackupNoMachine
	}
	if key == "" {
		snaps, err := s.st.DBBackups(ctx, id)
		if err != nil || len(snaps) == 0 {
			return store.DBBackup{}, store.ErrNotFound
		}
		return snaps[0], nil
	}
	row, err := s.st.DBBackup(ctx, key)
	if err == nil && row.Machine != id {
		err = store.ErrNotFound
	}
	return row, err
}

// backupFetch copies a snapshot from the machine into the restore folder
// and checks it against the checksum the machine confirmed. It returns the
// file's path.
func (s *server) backupFetch(ctx context.Context, key string) (string, error) {
	b := s.backups
	if !s.beginBackup(ctx, b) {
		return "", errBackupBusy
	}
	defer b.end()
	return s.backupFetchLocked(ctx, key)
}

func (s *server) backupFetchLocked(ctx context.Context, key string) (string, error) {
	row, err := s.backupSnapshot(ctx, key)
	if err != nil {
		return "", err
	}
	_, pool, err := s.backupPool()
	if err != nil {
		return "", err
	}
	data, _ := s.backupPaths()
	dir := filepath.Join(data, "backup-restore")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, row.Key+".akbak")
	r, err := pool.Get(ctx, row.Key)
	if err != nil {
		return "", err
	}
	defer r.Close()
	f, err := os.OpenFile(dst+".part", os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), r)
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil && (n != row.Bytes || hex.EncodeToString(h.Sum(nil)) != row.SHA256) {
		err = dbbackup.ErrCorrupt
	}
	if err != nil {
		os.Remove(dst + ".part")
		return "", err
	}
	return dst, os.Rename(dst+".part", dst)
}

// backupDrill restores a snapshot into a disposable folder and checks it:
// the sealed file opens with backup.key, every file matches the manifest,
// the database passes integrity_check and its schema is the one recorded
// and one this program knows. Everything is deleted afterwards.
func (s *server) backupDrill(ctx context.Context, key string) backupDrill {
	b := s.backups
	res := backupDrill{At: s.now().Unix(), Key: key}
	fail := func(err error) backupDrill {
		res.Error = backupCode(err)
		slog.Warn("restore drill failed", "key", res.Key, "err", err)
		return res
	}
	if !s.beginBackup(ctx, b) {
		return fail(errBackupBusy)
	}
	defer b.end()
	defer func() { b.mu.Lock(); b.drill = res; b.mu.Unlock(); s.adminChanged() }()
	row, err := s.backupSnapshot(ctx, key)
	if err != nil {
		res = fail(err)
		return res
	}
	res.Key = row.Key
	path, err := s.backupFetchLocked(ctx, row.Key)
	if err != nil {
		res = fail(err)
		return res
	}
	defer os.Remove(path)
	_, work := s.backupPaths()
	os.MkdirAll(work, 0o700)
	dir, err := os.MkdirTemp(work, "drill-")
	if err != nil {
		res = fail(err)
		return res
	}
	defer os.RemoveAll(dir)
	k, err := s.backupKey(false)
	if err != nil {
		res = fail(err)
		return res
	}
	m, err := restoreFile(ctx, path, k, dir)
	if err == nil && (m.DBSHA256 != row.DBSHA256 || m.Schema != row.Schema) {
		err = dbbackup.ErrCorrupt
	}
	if err != nil {
		res = fail(err)
		return res
	}
	res.OK, res.Schema = true, m.Schema
	return res
}

// restoreFile opens, unpacks and verifies one sealed backup file.
func restoreFile(ctx context.Context, path string, k dbbackup.Key, dir string) (dbbackup.Manifest, error) {
	f, err := os.Open(path)
	if err != nil {
		return dbbackup.Manifest{}, err
	}
	defer f.Close()
	m, err := dbbackup.Restore(f, k, dir)
	if err != nil {
		return m, err
	}
	return m, dbbackup.Verify(ctx, dir, m, db.Latest())
}

// ---------- Beheer ----------

type backupStatus struct {
	// Restored: backups wait for an admin after a restore into place.
	Restored   *store.RestoredPause `json:"restored,omitempty"`
	Configured bool                 `json:"configured"`
	Machine    string               `json:"machine,omitempty"`
	Name       string               `json:"name,omitempty"`
	Connected  bool                 `json:"connected"`
	Running    bool                 `json:"running"`
	Policy     dbbackup.Policy      `json:"policy"`
	StaleAfter int64                `json:"stale_after"`
	Last       *store.DBBackup      `json:"last"`
	Good       int64                `json:"good"`
	Stale      bool                 `json:"stale"`
	Count      int                  `json:"count"`
	Bytes      int64                `json:"bytes"`
	Free       int64                `json:"free"`
	Attempt    int64                `json:"attempt"`
	Error      string               `json:"error,omitempty"`
	KeyID      string               `json:"key_id,omitempty"`
	Drill      *backupDrill         `json:"drill,omitempty"`
	Snapshots  []store.DBBackup     `json:"snapshots"`
	// Folder: the backup to a folder on this server, when one is set.
	Folder *folderStatus `json:"folder,omitempty"`
	// MachinesOn: this server links machines, so one could hold backups.
	MachinesOn bool `json:"machines_on"`
	// Recovery: the recovery sheet of the current backup.key (recovery.go).
	Recovery recoveryStatus `json:"recovery"`
	// Own: the operator's own backup job (-backup-stamp) is set.
	Own bool `json:"own,omitempty"`
}

func (s *server) backupState(ctx context.Context) backupStatus {
	p := s.backupPolicy(ctx)
	out := backupStatus{Policy: p, StaleAfter: int64(backupStaleAfter(p).Seconds()), Snapshots: []store.DBBackup{}}
	out.Folder = s.folderState(ctx)
	out.Restored = s.st.RestoredPaused(ctx)
	out.MachinesOn = len(s.machineAddrs) > 0
	out.Recovery, out.Own = s.recoveryState(ctx), s.backupStamp != ""
	if k, err := s.backupKey(false); err == nil {
		out.KeyID = k.ID()
	}
	id := s.classHolder("backups")
	if id == "" || s.backups == nil {
		return out
	}
	out.Configured, out.Machine, out.Name = true, id, s.machineNames(ctx)[id]
	if h := s.machines.hub(id); h != nil && h.HasBackups() {
		out.Connected = true
		out.Free = h.Status().BackupFree
	}
	if snaps, err := s.st.DBBackups(ctx, id); err == nil {
		out.Snapshots = snaps
		out.Count = len(snaps)
		for _, x := range snaps {
			out.Bytes += x.Bytes
		}
		if len(snaps) > 0 {
			out.Last = &snaps[0]
			out.Good = snaps[0].At
		}
	}
	b := s.backups
	b.mu.Lock()
	out.Running, out.Attempt, out.Error = b.running, b.lastAttempt, b.lastErr
	if b.drill.At > 0 {
		d := b.drill
		out.Drill = &d
	}
	b.mu.Unlock()
	out.Stale = s.now().Unix()-out.Good > out.StaleAfter
	return out
}

func (s *server) adminBackups(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	writeJSON(w, http.StatusOK, s.backupState(ctx))
}

// adminBackupRestored: "Dit is nu de server". The old host is off, so this
// server's backups to the folder and the machine resume.
func (s *server) adminBackupRestored(w http.ResponseWriter, r *http.Request) {
	if err := s.st.ConfirmRestored(r.Context(), s.actor(r)); err != nil {
		serverErr(w, err)
		return
	}
	if s.backups != nil {
		select {
		case s.backups.kick <- struct{}{}:
		default:
		}
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, s.backupState(r.Context()))
}

func (s *server) adminBackupRun(w http.ResponseWriter, r *http.Request) {
	if s.backups == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "machines are off", "reason": "no_machine"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Minute)
	defer cancel()
	key, err := s.backupNow(ctx)
	if err != nil {
		slog.Warn("database backup on request failed", "err", err)
		writeJSON(w, http.StatusConflict, map[string]any{"error": "backup failed", "reason": backupCode(err), "status": s.backupState(r.Context())})
		return
	}
	slog.Info("database backup on request", "key", key)
	writeJSON(w, http.StatusOK, map[string]any{"key": key, "status": s.backupState(r.Context())})
}

func (s *server) adminBackupDrill(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Key string `json:"key"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if s.backups == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "machines are off", "reason": "no_machine"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Minute)
	defer cancel()
	res := s.backupDrill(ctx, in.Key)
	code := http.StatusOK
	if !res.OK {
		code = http.StatusConflict
	}
	writeJSON(w, code, map[string]any{"drill": res, "status": s.backupState(r.Context())})
}

func (s *server) adminBackupPolicy(w http.ResponseWriter, r *http.Request) {
	var p dbbackup.Policy
	if !readJSON(w, r, &p) {
		return
	}
	if !p.Valid() {
		writeErr(w, http.StatusBadRequest, "interval 5..1440 min, keep 1..500, daily 0..400, weekly 0..260, budget 64 MiB..1 PiB")
		return
	}
	if err := s.st.SetBackupPolicy(r.Context(), s.actor(r), p); err != nil {
		serverErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, s.backupState(r.Context()))
}
