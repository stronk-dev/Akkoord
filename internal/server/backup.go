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
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

type backupService struct {
	kick chan struct{}
	mu   sync.Mutex
	// running: a snapshot fetch for the CLI's restore.
	running bool
	// runs: the background work per backup target (backupdest.go), keyed
	// by its dest.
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
	// errBackupNone: no backup target is chosen.
	errBackupNone = errors.New("no_target")
)

// backupRetry: seconds before a failed backup is tried again;
// backupLinkRetry: when the machine's link dropped during the attempt.
const (
	backupRetry     = 120
	backupLinkRetry = 10
)

// backupDutiesChanged: the duties changed, so the machines' lanes restart.
// A failure before the change says nothing about the new placement: the
// next pass tries again at once instead of after backupRetry.
func (s *server) backupDutiesChanged() {
	b := s.backups
	if b == nil {
		return
	}
	b.mu.Lock()
	for _, r := range b.runs {
		if !r.running && r.lastErr != "" {
			r.lastAttempt = 0
		}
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
	if pool := s.st.BackupPool(context.Background()); pool != "" {
		return pool // stable across hand-overs (keyrotate.go)
	}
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
	// One key set per store: the recordings machine's under storage/, the
	// S3 originals' under storage/s3/ (objectseal.go).
	pack := func(prefix, dir string) {
		out = append(out, dbbackup.File{Name: prefix + "config.json", Path: filepath.Join(dir, "config.json")})
		keys, _ := filepath.Glob(filepath.Join(dir, "keys", "*.key"))
		for _, k := range keys {
			out = append(out, dbbackup.File{Name: prefix + "keys/" + filepath.Base(k), Path: k})
		}
	}
	if s.vault != nil && s.vault.dir != "" {
		pack("storage/", s.vault.dir)
	}
	if s.s3seal != nil {
		pack("storage/s3/", s.s3seal.dir)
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

// backupPoolOf is the backups pool of machine id, which has the duty
// Backups.
func (s *server) backupPoolOf(id string) (vaultlink.Objects, error) {
	if id == "" {
		return vaultlink.Objects{}, errBackupNoMachine
	}
	if s.paused(id) {
		return vaultlink.Objects{}, errBackupOffline
	}
	// The hub keeps its last health for a few seconds after the link
	// drops: a closed lane says at once that the machine is gone.
	h := s.machines.hub(id)
	if h == nil || !h.HasBackups() || !s.machines.linked(id) {
		return vaultlink.Objects{}, errBackupOffline
	}
	return h.Backups(), nil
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

// backupPass answers queued CLI requests, then takes a backup to each
// chosen target when one is due there.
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
			// (every target); "before-update" is the Compose helper's.
			if req.Snapshot == BeforeUpdate {
				detail, err = s.backupBeforeUpdate(ctx)
			} else {
				detail, err = s.backupRunAll(ctx)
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
	for _, sl := range s.backupSlotList(ctx) {
		if ctx.Err() != nil {
			return
		}
		// A target that does not answer: say so at once (the card and
		// Basis turn red), and try again on the next tick without
		// counting it as a failed attempt. The copy stays chosen.
		if code := s.slotAnswers(ctx, sl); code != "" {
			s.backups.setUnreachable(sl.Key, code)
			continue
		}
		s.backups.clearUnreachable(sl.Key)
		s.destPass(ctx, sl.Key, sl.Key)
	}
}

// s3ProbeEvery: how often the loop asks an idle S3 target whether it
// answers (one small read).
const s3ProbeEvery = 30

// slotAnswers: the code why a target cannot be written now, or "". A
// machine answers while its link is up; an S3 bucket is asked every half
// minute, and between two asks its last answer stands.
func (s *server) slotAnswers(ctx context.Context, sl backupSlot) string {
	switch sl.Kind {
	case kindMachine:
		_, err := s.backupPoolOf(sl.Key)
		return backupErrCode(sl.Kind, err)
	case kindS3:
		t, err := s.backupTargetFor(ctx, sl.Key)
		if err != nil {
			return backupErrCode(sl.Kind, err)
		}
		b := s.backups
		now := s.now().Unix()
		b.mu.Lock()
		r := b.run(sl.Key)
		due, busy, last := now-r.lastProbe >= s3ProbeEvery, r.running || r.checking, r.lastErr
		if due && !busy {
			r.lastProbe = now
		}
		b.mu.Unlock()
		if !due || busy {
			if unreachable(last) {
				return last
			}
			return ""
		}
		k, err := s.backupKey(true)
		if err != nil {
			return backupErrCode(sl.Kind, err)
		}
		return backupErrCode(sl.Kind, s.targetReady(context.Background(), t, k))
	}
	return ""
}

func (b *backupService) setUnreachable(key, code string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if r := b.run(key); !r.running && !r.checking {
		r.lastErr = code
	}
}

// clearUnreachable: the target answers again; a failed run's own code stays.
func (b *backupService) clearUnreachable(key string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if r := b.run(key); unreachable(r.lastErr) || r.lastErr == errBackupNoMachine.Error() {
		r.lastErr = ""
	}
}

// unreachable: codes that mean nothing can be written to a target now.
// Such a target counts as stale at once (rule 7: never a silently dropped
// copy).
func unreachable(code string) bool {
	switch code {
	case "folder_missing", "not_mounted", "other_key", "full", "offline", "s3_down", "s3_access", "s3_missing", "s3_other":
		return true
	}
	return false
}

// backupRunAll takes a backup to every chosen target, one after the other
// (`akkoord admin backup run`): the snapshot keys, or the first error.
func (s *server) backupRunAll(ctx context.Context) (string, error) {
	slots := s.backupSlotList(ctx)
	if len(slots) == 0 {
		return "", errBackupNone
	}
	var keys []string
	var first error
	for _, sl := range slots {
		key, err := s.destNow(ctx, sl.Key)
		if err != nil && !errors.Is(err, errOriginalsAway) {
			if first == nil {
				first = fmt.Errorf("%s: %w", s.slotName(ctx, sl), err)
			}
			continue
		}
		keys = append(keys, s.slotName(ctx, sl)+" "+key)
	}
	if first != nil {
		return strings.Join(keys, ", "), first
	}
	return strings.Join(keys, ", "), nil
}

// slotName names a target for the CLI and the log.
func (s *server) slotName(ctx context.Context, sl backupSlot) string {
	switch sl.Kind {
	case kindFolder:
		return s.st.BackupFolder(ctx).Path
	case kindS3:
		return "s3:" + s.st.BackupS3(ctx).Where
	}
	if n := s.machineNames(ctx)[sl.Key]; n != "" {
		return n
	}
	return sl.Key
}

func backupCode(err error) string {
	for _, e := range []error{errBackupNoMachine, errBackupOffline, errBackupBusy, errBackupNoFile, errFolderFull, errFolderFiles, errRecordingsBad, errWorkFull, errOriginalsAway, errBackupRestored, errBackupNone, errS3None, errS3Missing, errS3Other} {
		if errors.Is(err, e) {
			return e.Error()
		}
	}
	switch {
	case errors.Is(err, recstore.ErrUnavailable):
		return "s3_down"
	case errors.Is(err, recstore.ErrAccess):
		return "s3_access"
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

// backupSnapshot: the named snapshot on any chosen target, or the newest
// of them all.
func (s *server) backupSnapshot(ctx context.Context, key string) (store.DBBackup, error) {
	slots := s.backupSlotList(ctx)
	if len(slots) == 0 {
		return store.DBBackup{}, errBackupNone
	}
	if key != "" {
		row, err := s.st.DBBackup(ctx, key)
		if err != nil {
			return row, err
		}
		for _, sl := range slots {
			if sl.Key == row.Machine {
				return row, nil
			}
		}
		return store.DBBackup{}, store.ErrNotFound
	}
	var best store.DBBackup
	for _, sl := range slots {
		if snaps, err := s.st.DBBackups(ctx, sl.Key); err == nil && len(snaps) > 0 && snaps[0].At > best.At {
			best = snaps[0]
		}
	}
	if best.Key == "" {
		return best, store.ErrNotFound
	}
	return best, nil
}

// backupFetch copies a snapshot from its target into the restore folder
// and checks it against the checksum recorded when it was made. It
// returns the file's path.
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
	t, err := s.backupTargetFor(ctx, row.Machine)
	if err != nil {
		return "", err
	}
	data, _ := s.backupPaths()
	dir := filepath.Join(data, "backup-restore")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	dst := filepath.Join(dir, row.Key+".akbak")
	r, err := t.openSnapshot(ctx, row.Key)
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
	Policy     dbbackup.Policy      `json:"policy"`
	StaleAfter int64                `json:"stale_after"`
	KeyID      string               `json:"key_id,omitempty"`
	Classes    []string             `json:"classes"`
	// The chosen targets (DESIGN §9, Backups as a policy): the folder on
	// this server, the S3 bucket, each machine with the duty Backups.
	Folder   *targetStatus  `json:"folder,omitempty"`
	S3       *targetStatus  `json:"s3,omitempty"`
	Machines []targetStatus `json:"machines"`
	// Copies: how many targets are chosen; Fresh: how many are in order.
	Copies int `json:"copies"`
	Fresh  int `json:"fresh"`
	// S3Can: the server has S3 settings, so its bucket can keep a copy
	// (S3Where: the bucket and the backups prefix).
	S3Can   bool   `json:"s3_can"`
	S3Where string `json:"s3_where,omitempty"`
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
	out := backupStatus{Policy: p, StaleAfter: int64(backupStaleAfter(p).Seconds()), Classes: s.backupClasses(), Machines: []targetStatus{}}
	out.Restored = s.st.RestoredPaused(ctx)
	out.MachinesOn = len(s.machineAddrs) > 0
	out.Recovery, out.Own = s.recoveryState(ctx), s.backupStamp != ""
	if s.backupS3 != nil {
		out.S3Can, out.S3Where = true, s.backupS3.Where()
	}
	if k, err := s.backupKey(false); err == nil {
		out.KeyID = k.ID()
	}
	if s.backups == nil {
		return out
	}
	for _, sl := range s.backupSlotList(ctx) {
		t := s.targetState(ctx, sl)
		out.Copies++
		if !t.Stale && t.Good > 0 {
			out.Fresh++
		}
		if sl.Kind == kindMachine && out.LeftBehind == nil {
			if lb, err := s.st.BackupsLeftBehind(ctx, sl.Key); err == nil && lb != nil {
				out.LeftBehind = &leftBehind{LeftBehind: *lb, FromName: s.machineNames(ctx)[lb.From], To: sl.Key}
			}
		}
		switch sl.Kind {
		case kindFolder:
			out.Folder = &t
		case kindS3:
			out.S3 = &t
		default:
			out.Machines = append(out.Machines, t)
		}
	}
	return out
}

// leftBehind names the machine the backups came from.
type leftBehind struct {
	store.LeftBehind
	FromName string `json:"from_name"`
	// To: the machine it moved to (the card it is named on).
	To string `json:"to"`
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

// backupTargetIn reads {"target": dest} (empty: every chosen target) and
// answers 409 when that target cannot take a run or check now.
func (s *server) backupTargetIn(w http.ResponseWriter, r *http.Request) ([]backupSlot, bool) {
	var in struct {
		Target string `json:"target"`
	}
	if r.ContentLength != 0 && !readJSON(w, r, &in) {
		return nil, false
	}
	ctx := r.Context()
	if s.backups == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "backups are off", "reason": "no_file"})
		return nil, false
	}
	var slots []backupSlot
	if in.Target == "" {
		slots = s.backupSlotList(ctx)
	} else if sl, ok := s.slotOf(ctx, in.Target); ok {
		slots = []backupSlot{sl}
	}
	if len(slots) == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no such backup target", "reason": errBackupNone.Error(), "status": s.backupState(ctx)})
		return nil, false
	}
	if len(slots) == 1 {
		if _, err := s.backupTargetFor(ctx, slots[0].Key); err != nil {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "the target cannot be reached", "reason": backupCode(err), "status": s.backupState(ctx)})
			return nil, false
		}
	}
	return slots, true
}

// adminBackupRun: Nu back-up maken, on one target or all of them.
func (s *server) adminBackupRun(w http.ResponseWriter, r *http.Request) {
	slots, ok := s.backupTargetIn(w, r)
	if !ok {
		return
	}
	if s.st.RestoredPaused(r.Context()) != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "paused after a restore", "reason": errBackupRestored.Error(), "status": s.backupState(r.Context())})
		return
	}
	started := 0
	for _, sl := range slots {
		if s.destKick(sl.Key) {
			started++
		}
	}
	if started == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(r.Context())})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(r.Context())})
}

// adminBackupDrill: Hersteltest, on one target or all of them.
func (s *server) adminBackupDrill(w http.ResponseWriter, r *http.Request) {
	slots, ok := s.backupTargetIn(w, r)
	if !ok {
		return
	}
	started := 0
	for _, sl := range slots {
		if s.destCheckKick(sl.Key) {
			started++
		}
	}
	if started == 0 {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(r.Context())})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(r.Context())})
}

// adminBackupS3 chooses the server's S3 bucket as a backup target (PUT) or
// stops it (DELETE; the objects there stay). The bucket is asked first:
// it must answer and carry no other key's backups.
func (s *server) adminBackupS3(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if s.backups == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "backups are off", "reason": "no_file"})
		return
	}
	set := s.st.BackupS3(ctx)
	if r.Method == http.MethodDelete {
		if set.Dest != "" && s.backups.busy(set.Dest) {
			writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy"})
			return
		}
		if err := s.st.SetBackupS3(ctx, s.actor(r), "", set.Where); err != nil {
			serverErr(w, err)
			return
		}
		if set.Dest != "" {
			s.backups.mu.Lock()
			delete(s.backups.runs, set.Dest)
			s.backups.mu.Unlock()
		}
		s.adminChanged()
		writeJSON(w, http.StatusOK, s.backupState(ctx))
		return
	}
	if s.backupS3 == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no S3 settings on this server", "reason": errS3Missing.Error()})
		return
	}
	k, err := s.backupKey(true)
	if err == nil {
		err = s.targetReady(r.Context(), s3Target(s.backupS3), k)
	}
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "the bucket cannot be used", "reason": folderCode(err)})
		return
	}
	dest := s3Dest(s.backupS3)
	if err := s.st.SetBackupS3(ctx, s.actor(r), dest, s.backupS3.Where()); err != nil {
		serverErr(w, err)
		return
	}
	s.backups.mu.Lock()
	*s.backups.run(dest) = destRun{lastProbe: s.now().Unix()}
	s.backups.mu.Unlock()
	s.adminChanged()
	s.destKick(dest)
	writeJSON(w, http.StatusOK, s.backupState(ctx))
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
// before it switches the app to another release: to every chosen target.
// Without a target there is no backup, and the helper does not update.
func (s *server) backupBeforeUpdate(ctx context.Context) (string, error) {
	if len(s.backupSlotList(ctx)) == 0 {
		return "", errors.New("no_backup")
	}
	return s.backupRunAll(ctx)
}
