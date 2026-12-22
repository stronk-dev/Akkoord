package server

// Backups on a machine (DESIGN §9, "Backups on a machine"). The machine
// with the duty class:backups keeps the same backups as a folder on this
// server (backupdest.go): every interval (default 15 minutes) a consistent
// snapshot with VACUUM INTO, sealed together with the key files outside the
// database (provider.key, the recordings storage settings and keys, the media link key), plus
// every new or changed recordings and media file sealed on its own, all
// under backup.key and shipped over the machine link into the backups/
// folder of its store. backup.key stays on this host. Retention keeps the
// newest few, one per day and one per week within a budget.
//
//	GET  /api/admin/backups                 status, policy, snapshots
//	POST /api/admin/backups/run             take a backup now (in the background)
//	POST /api/admin/backups/drill           Hersteltest (in the background)
//	PUT  /api/admin/backups/policy {…}      interval, retention, budget
//
// `akkoord admin backup run|restore` reach the running server through
// db_backup_requests: only the server holds the machine link.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type backupService struct {
	kick chan struct{}
	mu   sync.Mutex
	// running: a snapshot fetch for the CLI's restore.
	running bool
	// runs: the background work per backup slot (backupdest.go), the
	// folder on this server and the machine with the duty Backups today.
	runs map[string]*destRun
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

// backupRetry: seconds before a failed backup is tried again;
// backupLinkRetry: when the machine's link dropped during the attempt.
const (
	backupRetry     = 120
	backupLinkRetry = 10
)

// backupDutiesChanged: the duties changed, so the machine's lanes restart.
// A failure before the change says nothing about the new placement: the
// next pass tries again at once instead of after backupRetry.
func (s *server) backupDutiesChanged() {
	b := s.backups
	if b == nil {
		return
	}
	b.mu.Lock()
	if r := b.run(kindMachine); !r.running && r.lastErr != "" {
		r.lastAttempt = 0
	}
	b.mu.Unlock()
	select {
	case b.kick <- struct{}{}:
	default:
	}
}

// backupTick: how often the loop looks whether a backup is due.
// It also picks up CLI requests, so keep it short (one small query).
var backupTick = 5 * time.Second

func (s *server) startBackups() {
	b := &backupService{kick: make(chan struct{}, 1), runs: map[string]*destRun{}}
	for _, slot := range backupSlots {
		b.runs[slot] = &destRun{}
	}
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
			// A run request without a snapshot is `akkoord admin backup run`
			// (the machine); "before-update" is the Compose helper's.
			if req.Snapshot == BeforeUpdate {
				detail, err = s.backupBeforeUpdate(ctx)
			} else {
				detail, err = s.destNow(ctx, kindMachine)
			}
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
	if s.st.BackupFolder(ctx).Path != "" {
		s.destPass(ctx, kindFolder, folderDest)
	}
	id := s.classHolder("backups")
	if id == "" || ctx.Err() != nil {
		return
	}
	// Not reachable (yet): say so, and try again on the next tick without
	// counting it as a failed attempt.
	if _, _, err := s.backupPool(); err != nil {
		b := s.backups
		b.mu.Lock()
		if r := b.run(kindMachine); !r.running && !r.checking {
			r.lastErr = backupCode(err)
		}
		b.mu.Unlock()
		return
	}
	b := s.backups
	b.mu.Lock()
	// Reachable again: an attempt the link cut off is tried again after a
	// few seconds, not after a failure's backupRetry.
	if r := b.run(kindMachine); (r.lastErr == errBackupOffline.Error() || r.lastErr == errBackupNoMachine.Error()) && s.now().Unix()-r.lastAttempt >= backupLinkRetry {
		r.lastErr = ""
	}
	b.mu.Unlock()
	s.destPass(ctx, kindMachine, id)
}

func backupCode(err error) string {
	for _, e := range []error{errBackupNoMachine, errBackupOffline, errBackupBusy, errBackupNoFile, errFolderFull, errFolderFiles, errRecordingsBad, errWorkFull, errOriginalsAway, errBackupRestored} {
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
	Checking   bool                 `json:"checking"`
	Progress   *folderProgress      `json:"progress,omitempty"`
	Policy     dbbackup.Policy      `json:"policy"`
	StaleAfter int64                `json:"stale_after"`
	Last       *store.DBBackup      `json:"last"`
	Good       int64                `json:"good"`
	Stale      bool                 `json:"stale"`
	Count      int                  `json:"count"`
	Bytes      int64                `json:"bytes"`
	Files      int                  `json:"files"`
	FileBytes  int64                `json:"file_bytes"`
	Free       int64                `json:"free"`
	Attempt    int64                `json:"attempt"`
	Error      string               `json:"error,omitempty"`
	KeyID      string               `json:"key_id,omitempty"`
	Check      *restoreCheck        `json:"check,omitempty"`
	Classes    []string             `json:"classes"`
	Snapshots  []store.DBBackup     `json:"snapshots"`
	// Folder: the backup to a folder on this server, when one is set.
	Folder *folderStatus `json:"folder,omitempty"`
	// MachinesOn: this server links machines, so one could hold backups.
	MachinesOn bool `json:"machines_on"`
	// Recovery: the recovery sheet of the current backup.key (recovery.go).
	Recovery recoveryStatus `json:"recovery"`
	// Own: the operator's own backup job (-backup-stamp) is set.
	Own bool `json:"own,omitempty"`
	// LeftBehind: what Vervangen door could not take along to this machine
	// (machinereplace.go), named until the next move.
	LeftBehind *leftBehind `json:"left_behind,omitempty"`
}

// backupClasses: the live folders this server backs up.
func (s *server) backupClasses() []string {
	out := []string{}
	for _, c := range backupdir.Classes {
		if s.folderSources()[c] != "" {
			out = append(out, c)
		}
	}
	return out
}

func (s *server) backupState(ctx context.Context) backupStatus {
	p := s.backupPolicy(ctx)
	out := backupStatus{Policy: p, StaleAfter: int64(backupStaleAfter(p).Seconds()), Snapshots: []store.DBBackup{}, Classes: s.backupClasses()}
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
	names := s.machineNames(ctx)
	out.Configured, out.Machine, out.Name = true, id, names[id]
	if lb, err := s.st.BackupsLeftBehind(ctx, id); err == nil && lb != nil {
		out.LeftBehind = &leftBehind{LeftBehind: *lb, FromName: names[lb.From]}
	}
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
	if rows, err := s.st.BackupFiles(ctx, id); err == nil {
		out.Files = len(rows)
		for _, r := range rows {
			out.FileBytes += r.Bytes
		}
	}
	if objs, err := s.st.BackupObjects(ctx, id); err == nil {
		for _, o := range objs {
			out.Bytes += o.Bytes
		}
	}
	out.Check = s.lastCheck(ctx, kindMachine, id)
	b := s.backups
	b.mu.Lock()
	r := *b.run(kindMachine)
	b.mu.Unlock()
	out.Running, out.Checking, out.Attempt, out.Error = r.running, r.checking, r.lastAttempt, r.lastErr
	if r.running {
		out.Progress = &folderProgress{Done: r.done, Total: r.total, Bytes: r.bytes, TotalBytes: r.totalBytes}
	}
	out.Stale = s.now().Unix()-out.Good > out.StaleAfter
	return out
}

// leftBehind names the machine the backups came from.
type leftBehind struct {
	store.LeftBehind
	FromName string `json:"from_name"`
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

// machineReady answers 409 when no machine can take a backup now.
func (s *server) machineReady(w http.ResponseWriter, r *http.Request) bool {
	if s.backups == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "machines are off", "reason": "no_machine"})
		return false
	}
	if _, _, err := s.backupPool(); err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no machine for backups", "reason": backupCode(err), "status": s.backupState(r.Context())})
		return false
	}
	return true
}

func (s *server) adminBackupRun(w http.ResponseWriter, r *http.Request) {
	if !s.machineReady(w, r) {
		return
	}
	if s.st.RestoredPaused(r.Context()) != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "paused after a restore", "reason": errBackupRestored.Error(), "status": s.backupState(r.Context())})
		return
	}
	if !s.destKick(kindMachine) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(r.Context())})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(r.Context())})
}

func (s *server) adminBackupDrill(w http.ResponseWriter, r *http.Request) {
	if !s.machineReady(w, r) {
		return
	}
	if !s.destCheckKick(kindMachine) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(r.Context())})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(r.Context())})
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

// BeforeUpdate marks the run request of `akkoord admin backup before-update`.
const BeforeUpdate = "before-update"

// backupBeforeUpdate takes the backup the Compose helper asks for right
// before it switches the app to another release: to the folder on this
// server when one is set, else to the machine with the backups duty. Without
// either there is no backup, and the helper does not update.
func (s *server) backupBeforeUpdate(ctx context.Context) (string, error) {
	if s.st.BackupFolder(ctx).Path != "" {
		return s.destNow(ctx, kindFolder)
	}
	if s.classHolder("backups") != "" {
		return s.destNow(ctx, kindMachine)
	}
	return "", errors.New("no_backup")
}
