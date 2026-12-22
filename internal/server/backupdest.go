package server

// One backup scope for a folder and a machine (DESIGN §9; leader 22 Dec,
// "Alles"). A folder on this server and the machine with the duty Backups
// (class:backups) keep the same thing in the same format: a sealed database
// snapshot with the key files outside the database, and every recordings
// and media file (originals and derived files alike), each sealed on its own
// under backup.key and copied only when new or changed. The snapshot's
// manifest names the files it needs, so the destination and backup.key
// alone restore everything. backup.key never leaves this host.
//
// Hersteltest restores the newest snapshot into a disposable folder, opens
// every file it names, and then runs check-recordings on what it restored:
// the restored database's recordings against the files in the backup, by
// size and SHA-256. A missing or wrong original is named.

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// The two kinds of backup destination.
const (
	kindFolder  = "folder"
	kindMachine = "machine"
)

// backupTarget is where one kind of backup goes.
type backupTarget interface {
	// dest names it in db_backups.machine_id and the manifest tables: the
	// folder, or the machine's id.
	dest() string
	kind() string
	// ready: reachable and this key's, before anything is written.
	ready(k dbbackup.Key) error
	// free: how much may still be written (ok false: unknown).
	free() (uint64, bool)
	putSnapshot(ctx context.Context, key, src string, size int64, sum string) error
	// putObject seals the file at src into the destination (work: a
	// folder on this host for temporary files) and returns its size,
	// SHA-256 and object id; written says whether it wrote.
	putObject(ctx context.Context, k dbbackup.Key, src, work string) (n int64, sum, id string, written bool, err error)
	verifyObject(ctx context.Context, k dbbackup.Key, id string, size int64, sum string) error
	openSnapshot(ctx context.Context, key string) (io.ReadCloser, error)
	deleteSnapshot(ctx context.Context, key string) error
	deleteObject(ctx context.Context, id string) error
}

// ---------- a folder on this server ----------

type folderTarget struct{ path string }

func (t folderTarget) dest() string               { return folderDest }
func (t folderTarget) kind() string               { return kindFolder }
func (t folderTarget) ready(k dbbackup.Key) error { return backupdir.Check(t.path, k) }
func (t folderTarget) free() (uint64, bool) {
	// folderMargin stays free on the folder's disk.
	n, ok := diskFree(t.path)
	return n - min(n, folderMargin), ok
}
func (t folderTarget) deleteObject(_ context.Context, id string) error {
	return backupdir.DeleteObject(t.path, id)
}
func (t folderTarget) deleteSnapshot(_ context.Context, key string) error {
	return backupdir.DeleteSnapshot(t.path, key)
}
func (t folderTarget) putSnapshot(_ context.Context, key, src string, size int64, sum string) error {
	return backupdir.PutSnapshot(t.path, key, src, size, sum)
}
func (t folderTarget) putObject(_ context.Context, k dbbackup.Key, src, _ string) (int64, string, string, bool, error) {
	return backupdir.PutObject(t.path, k, src)
}
func (t folderTarget) verifyObject(_ context.Context, k dbbackup.Key, id string, size int64, sum string) error {
	return backupdir.VerifyObject(t.path, k, id, size, sum)
}
func (t folderTarget) openSnapshot(_ context.Context, key string) (io.ReadCloser, error) {
	f, err := os.Open(backupdir.SnapshotPath(t.path, key))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, store.ErrNotFound
	}
	return f, err
}

// ---------- the machine with the duty Backups ----------

// machineTarget keeps the same sealed files in the machine's backups pool:
// snapshots under their akb- key, files under backupdir.ObjectKey. The
// machine confirms each object's size and SHA-256 on commit; Hersteltest
// reads every one back.
type machineTarget struct {
	id    string
	pool  vaultlink.Objects
	space int64
}

func (t machineTarget) dest() string             { return t.id }
func (t machineTarget) kind() string             { return kindMachine }
func (t machineTarget) ready(dbbackup.Key) error { return nil }
func (t machineTarget) free() (uint64, bool)     { return uint64(max(t.space, 0)), t.space > 0 }
func (t machineTarget) deleteSnapshot(ctx context.Context, key string) error {
	return t.pool.Delete(ctx, key)
}
func (t machineTarget) deleteObject(ctx context.Context, id string) error {
	return t.pool.Delete(ctx, backupdir.ObjectKey(id))
}
func (t machineTarget) openSnapshot(ctx context.Context, key string) (io.ReadCloser, error) {
	r, err := t.pool.Get(ctx, key)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, store.ErrNotFound
	}
	return r, err
}
func (t machineTarget) putSnapshot(ctx context.Context, key, src string, size int64, sum string) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	return t.pool.Put(ctx, key, f, size, sum)
}

func (t machineTarget) verifyObject(ctx context.Context, k dbbackup.Key, id string, size int64, sum string) error {
	r, err := t.pool.Get(ctx, backupdir.ObjectKey(id))
	if err != nil {
		return err
	}
	defer r.Close()
	n, s, err := dbbackup.OpenObject(r, k, io.Discard)
	if err == nil && (n != size || s != sum) {
		err = dbbackup.ErrCorrupt
	}
	return err
}

func (t machineTarget) putObject(ctx context.Context, k dbbackup.Key, src, work string) (n int64, sum, id string, written bool, err error) {
	f, err := os.Open(src)
	if err != nil {
		return 0, "", "", false, err
	}
	defer f.Close()
	h := sha256.New()
	if n, err = io.Copy(h, f); err != nil {
		return 0, "", "", false, err
	}
	sum = hex.EncodeToString(h.Sum(nil))
	id = k.ObjectID(sum)
	key := backupdir.ObjectKey(id)
	if _, err := t.pool.Stat(ctx, key); err == nil {
		if t.verifyObject(ctx, k, id, n, sum) == nil {
			return n, sum, id, false, nil
		}
		// Damaged: the machine never overwrites an object, so delete it first.
		if err := t.pool.Delete(ctx, key); err != nil {
			return 0, "", "", false, err
		}
	}
	// The link needs the sealed size and SHA-256 before it sends: seal into
	// a temporary file on this host first.
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, "", "", false, err
	}
	if err := os.MkdirAll(work, 0o700); err != nil {
		return 0, "", "", false, err
	}
	if free, ok := diskFree(work); ok && uint64(n)+folderMargin > free {
		return 0, "", "", false, errWorkFull
	}
	tmp, err := os.CreateTemp(work, "object-*.part")
	if err != nil {
		return 0, "", "", false, err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	sh := sha256.New()
	m, s, err := dbbackup.SealObject(io.MultiWriter(tmp, sh), k, f)
	if err != nil {
		return 0, "", "", false, err
	}
	if m != n || s != sum {
		return 0, "", "", false, errors.New("backup: the file changed while it was copied")
	}
	size, err := tmp.Seek(0, io.SeekCurrent)
	if err != nil {
		return 0, "", "", false, err
	}
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		return 0, "", "", false, err
	}
	if err := t.pool.Put(ctx, key, tmp, size, hex.EncodeToString(sh.Sum(nil))); err != nil {
		return 0, "", "", false, err
	}
	return n, sum, id, true, nil
}

// backupTargetFor: the destination of kind, or why there is none now.
func (s *server) backupTargetFor(ctx context.Context, kind string) (backupTarget, error) {
	if kind == kindFolder {
		set := s.st.BackupFolder(ctx)
		if set.Path == "" {
			return nil, errFolderNone
		}
		return folderTarget{set.Path}, nil
	}
	id, pool, err := s.backupPool()
	if err != nil {
		return nil, err
	}
	t := machineTarget{id: id, pool: pool}
	if h := s.machines.hub(id); h != nil {
		t.space = h.Status().BackupFree
	}
	return t, nil
}

// ---------- the run ----------

// destRun is the state of one kind's background work.
type destRun struct {
	running, checking bool
	done, total       int
	bytes, totalBytes int64
	lastAttempt       int64
	lastErr           string
}

func (b *backupService) run(kind string) *destRun {
	if kind == kindMachine {
		return &b.machine
	}
	return &b.folder
}

// destBegin claims kind's run or check slot.
func (b *backupService) destBegin(kind string, check bool) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	r := b.run(kind)
	if r.running || r.checking {
		return false
	}
	if check {
		r.checking = true
	} else {
		r.running = true
		r.done, r.total, r.bytes, r.totalBytes = 0, 0, 0, 0
	}
	return true
}

func (b *backupService) destEnd(kind string) {
	b.mu.Lock()
	r := b.run(kind)
	r.running, r.checking = false, false
	b.mu.Unlock()
}

func (b *backupService) busy(kind string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	r := b.run(kind)
	return r.running || r.checking
}

func backupErrCode(kind string, err error) string {
	if err == nil {
		return ""
	}
	if kind == kindFolder {
		return folderCode(err)
	}
	return backupCode(err)
}

// destKick starts a backup of kind in the background (false: one is
// already running).
func (s *server) destKick(kind string) bool {
	if s.backups == nil || !s.backups.destBegin(kind, false) {
		return false
	}
	s.background(func(ctx context.Context) { s.destClaimed(ctx, kind) })
	return true
}

// destNow takes one backup of kind in the caller's goroutine.
func (s *server) destNow(ctx context.Context, kind string) (string, error) {
	if !s.backups.destBegin(kind, false) {
		return "", errBackupBusy
	}
	return s.destClaimed(ctx, kind)
}

// destClaimed runs the backup once the slot is claimed, and frees it.
func (s *server) destClaimed(ctx context.Context, kind string) (string, error) {
	b := s.backups
	defer b.destEnd(kind)
	if err := s.st.AdmitActivity(ctx, "work"); err != nil {
		// An update is switching over: try again on the next pass.
		slog.Info("backup waits for the update", "kind", kind, "err", err)
		b.mu.Lock()
		b.run(kind).lastAttempt, b.run(kind).lastErr = s.now().Unix(), errBackupBusy.Error()
		b.mu.Unlock()
		return "", errBackupBusy
	}
	s.adminViewChanged()
	key, err := s.destOnceKind(ctx, kind)
	b.mu.Lock()
	b.run(kind).lastAttempt = s.now().Unix()
	b.run(kind).lastErr = backupErrCode(kind, err)
	b.mu.Unlock()
	if err != nil {
		slog.Warn("backup not made", "kind", kind, "reason", backupErrCode(kind, err), "err", err)
	}
	s.adminChanged()
	return key, err
}

func (s *server) destOnceKind(ctx context.Context, kind string) (string, error) {
	t, err := s.backupTargetFor(ctx, kind)
	if err != nil {
		return "", err
	}
	return s.destOnce(ctx, t)
}

func (s *server) destOnce(ctx context.Context, t backupTarget) (string, error) {
	k, err := s.backupKey(true)
	if err != nil {
		return "", err
	}
	if err := t.ready(k); err != nil {
		return "", err
	}
	_, work := s.backupPaths()
	if work == "" {
		return "", errBackupNoFile
	}
	if err := os.MkdirAll(work, 0o700); err != nil {
		return "", err
	}
	snap := filepath.Join(work, t.kind()+"-snapshot.db")
	sealed := filepath.Join(work, t.kind()+"-snapshot.akbak")
	defer os.Remove(snap)
	defer os.Remove(sealed)
	// The snapshot comes first: every file it refers to exists by then, so
	// the copy below covers it.
	var schema int
	if err := s.st.DB.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&schema); err != nil {
		return "", err
	}
	if err := dbbackup.Snapshot(ctx, s.st.DB, snap); err != nil {
		return "", err
	}
	now := s.now()
	// Snapshots sort by their second: two in one second (a run right after
	// another) still come out in order.
	if snaps, err := s.st.DBBackups(ctx, t.dest()); err == nil && len(snaps) > 0 && now.Unix() <= snaps[0].At {
		now = time.Unix(snaps[0].At+1, 0)
	}
	if err := s.destFiles(ctx, t, k, snap, work, now.Unix()); err != nil {
		return "", err
	}
	rows, err := s.st.BackupFiles(ctx, t.dest())
	if err != nil {
		return "", err
	}
	objs := make([]dbbackup.Object, len(rows))
	for i, r := range rows {
		objs[i] = dbbackup.Object{Class: r.Class, Name: r.Name, Bytes: r.Bytes, SHA256: r.SHA256, ID: r.Obj}
	}
	f, err := os.OpenFile(sealed, os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	m, err := dbbackup.SealWith(io.MultiWriter(f, h), k, snap, schema, appVersion(), now.Unix(), s.backupFiles(), objs)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return "", err
	}
	fi, err := os.Stat(sealed)
	if err != nil {
		return "", err
	}
	sum := hex.EncodeToString(h.Sum(nil))
	key := backupdir.NewKey(now.UTC().Format("20060102T150405Z"))
	if err := t.putSnapshot(ctx, key, sealed, fi.Size(), sum); err != nil {
		return "", err
	}
	if err := s.st.AddDBBackup(ctx, store.DBBackup{Key: key, Machine: t.dest(), At: now.Unix(), Bytes: fi.Size(), SHA256: sum, DBBytes: m.DBBytes, DBSHA256: m.DBSHA256, Schema: schema}); err != nil {
		return "", err
	}
	slog.Info("backup made", "kind", t.kind(), "key", key, "bytes", fi.Size(), "files", len(objs))
	s.destPrune(ctx, t)
	return key, nil
}

// destFiles copies what is new or changed since the last run.
func (s *server) destFiles(ctx context.Context, t backupTarget, k dbbackup.Key, snap, work string, now int64) error {
	dest := t.dest()
	live, err := walkSources(s.folderSources())
	if err != nil {
		return err
	}
	rows, err := s.st.BackupFiles(ctx, dest)
	if err != nil {
		return err
	}
	objs, err := s.st.BackupObjects(ctx, dest)
	if err != nil {
		return err
	}
	have := map[string]bool{}
	for _, o := range objs {
		have[o.Obj] = true
	}
	known := map[string]store.BackupFile{}
	for _, r := range rows {
		known[r.Class+"/"+r.Name] = r
	}
	var todo []liveFile
	var need int64
	seen := map[string]bool{}
	for _, f := range live {
		id := f.class + "/" + f.name
		seen[id] = true
		if r, ok := known[id]; ok && r.Bytes == f.bytes && r.Mtime == f.mtime && have[r.Obj] {
			continue
		}
		todo = append(todo, f)
		need += f.bytes
	}
	// Room for the changed files and the snapshot, checked before anything
	// is written: a full disk is reported, not filled.
	if fi, err := os.Stat(snap); err == nil {
		need += fi.Size()
	}
	if free, ok := t.free(); ok && uint64(need) > free {
		return errFolderFull
	}
	b := s.backups
	b.mu.Lock()
	b.run(t.kind()).total, b.run(t.kind()).totalBytes = len(todo), need
	b.mu.Unlock()
	for _, f := range todo {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		n, sum, id, written, err := t.putObject(ctx, k, f.path, work)
		switch {
		case errors.Is(err, fs.ErrNotExist) && !fileThere(f.path):
			// Gone since the walk: forgotten below.
			delete(seen, f.class+"/"+f.name)
			continue
		case err != nil && strings.Contains(err.Error(), "changed while"):
			// Being written: the next run takes it.
			continue
		case err != nil:
			return err
		}
		if written || !have[id] {
			if err := s.st.AddBackupObject(ctx, dest, store.BackupObject{Obj: id, Bytes: n, SHA256: sum, Created: now, Verified: now}); err != nil {
				return err
			}
			have[id] = true
		}
		if err := s.st.PutBackupFile(ctx, dest, store.BackupFile{Class: f.class, Name: f.name, Bytes: n, Mtime: f.mtime, SHA256: sum, Obj: id}); err != nil {
			return err
		}
		b.mu.Lock()
		b.run(t.kind()).done++
		b.run(t.kind()).bytes += f.bytes
		b.mu.Unlock()
	}
	for id, r := range known {
		if !seen[id] {
			if err := s.st.DeleteBackupFile(ctx, dest, r.Class, r.Name); err != nil {
				return err
			}
		}
	}
	return s.st.MarkBackupOrphans(ctx, dest, now)
}

func fileThere(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

// destPrune applies the retention policy to the snapshots, then deletes
// the objects no kept snapshot can refer to.
func (s *server) destPrune(ctx context.Context, t backupTarget) {
	dest := t.dest()
	rows, err := s.st.DBBackups(ctx, dest)
	if err != nil || len(rows) == 0 {
		return
	}
	snaps := make([]dbbackup.Snap, len(rows))
	for i, r := range rows {
		snaps[i] = dbbackup.Snap{Key: r.Key, At: r.At, Bytes: r.Bytes}
	}
	keep, drop := dbbackup.Prune(snaps, s.backupPolicy(ctx), time.Local)
	for _, d := range drop {
		if err := t.deleteSnapshot(ctx, d.Key); err != nil {
			slog.Warn("old backup not deleted; trying again after the next backup", "kind", t.kind(), "key", d.Key, "err", err)
			continue
		}
		s.st.DeleteDBBackup(ctx, d.Key)
	}
	oldest := int64(0)
	for _, k := range keep {
		if oldest == 0 || k.At < oldest {
			oldest = k.At
		}
	}
	if oldest == 0 {
		return
	}
	gone, err := s.st.BackupOrphansBefore(ctx, dest, oldest)
	if err != nil {
		return
	}
	for _, id := range gone {
		if err := t.deleteObject(ctx, id); err != nil {
			continue
		}
		s.st.DropBackupObject(ctx, dest, id)
	}
}

// ---------- Hersteltest ----------

// restoreCheck is Hersteltest: the newest snapshot restores into a
// disposable folder and passes integrity_check, every file it names opens
// with backup.key and matches its SHA-256, and check-recordings on the
// restored database finds every recording file in the backup. A damaged
// file is named, dropped from the manifest and copied again by the next run.
type restoreCheck struct {
	At     int64    `json:"at"`
	Key    string   `json:"key"`
	Dest   string   `json:"dest,omitempty"`
	OK     bool     `json:"ok"`
	Files  int      `json:"files"`
	Bytes  int64    `json:"bytes"`
	Bad    []string `json:"bad,omitempty"`
	Error  string   `json:"error,omitempty"`
	Schema int      `json:"schema,omitempty"`
	// Recordings: check-recordings on what was restored.
	Recordings *recordingsCheck `json:"recordings,omitempty"`
}

// recordingsCheck is what check-recordings found in a restored backup.
// Bad names each original (or Partijen bundle) that is missing from the
// backup or does not match its size or SHA-256 in the database; derived
// files (listening copies, waveforms, condensed takes) are only counted.
type recordingsCheck struct {
	Originals  int                `json:"originals"`
	Verified   int                `json:"verified"`
	NoDigest   int                `json:"no_digest"`
	Derived    int                `json:"derived"`
	Bad        []recordingFinding `json:"bad,omitempty"`
	More       int                `json:"more,omitempty"`
	DerivedBad int                `json:"derived_bad,omitempty"`
}

type recordingFinding struct {
	Name  string `json:"name"`
	Issue string `json:"issue"` // missing, size_mismatch, digest_mismatch, unavailable
	Band  string `json:"band,omitempty"`
}

// recordingFindingsShown: Beheer names at most this many.
const recordingFindingsShown = 20

// checkRecordings runs check-recordings on a restored backup: the database
// in dir (opened read-only, never migrated) against files, the recordings
// the backup holds that opened whole (name → size and SHA-256).
func checkRecordings(ctx context.Context, dir string, files map[string]auditFile) (*recordingsCheck, error) {
	u := url.URL{Scheme: "file", Path: filepath.Join(dir, dbbackup.DBName), RawQuery: "mode=ro"}
	conn, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	out := &recordingsCheck{}
	a := storageAudit{Checks: &IntegrityCounts{}, files: files}
	a.heard = func(name, issue string, derived bool) {
		switch issue {
		case "missing", "size_mismatch", "digest_mismatch", "unavailable":
		default:
			return
		}
		if derived {
			out.DerivedBad++
			return
		}
		if len(out.Bad) >= recordingFindingsShown {
			out.More++
			return
		}
		out.Bad = append(out.Bad, recordingFinding{Name: name, Issue: issue})
	}
	if err := a.scan(ctx, &server{st: &store.Store{DB: conn}}); err != nil {
		return nil, err
	}
	out.Originals = int(a.Originals.Files + a.Parts.Files)
	out.Derived = int(a.Derived.Files)
	out.Verified, out.NoDigest = a.Checks.Verified, a.Checks.NoDigest
	// Name the band of each finding, from the restored database.
	for i, f := range out.Bad {
		prefix, _, _ := strings.Cut(f.Name, ".")
		id, err := strconv.ParseInt(prefix, 10, 64)
		if err != nil || id <= 0 {
			conn.QueryRowContext(ctx, `SELECT coalesce(w.name,'') FROM recording_parts p JOIN workspaces w ON w.id=p.workspace_id WHERE p.object_key=?`, f.Name).Scan(&out.Bad[i].Band)
			continue
		}
		conn.QueryRowContext(ctx, `SELECT coalesce(w.name,'') FROM recordings r JOIN workspaces w ON w.id=r.workspace_id WHERE r.id=?`, id).Scan(&out.Bad[i].Band)
	}
	return out, nil
}

func (s *server) destCheckKick(kind string) bool {
	if s.backups == nil || !s.backups.destBegin(kind, true) {
		return false
	}
	s.background(func(ctx context.Context) { s.destCheckClaimed(ctx, kind) })
	return true
}

func (s *server) destCheckNow(ctx context.Context, kind string) restoreCheck {
	if !s.backups.destBegin(kind, true) {
		return restoreCheck{At: s.now().Unix(), Error: errBackupBusy.Error()}
	}
	return s.destCheckClaimed(ctx, kind)
}

func (s *server) destCheckClaimed(ctx context.Context, kind string) restoreCheck {
	b := s.backups
	ended := false
	end := func() {
		if !ended {
			ended = true
			b.destEnd(kind)
		}
	}
	defer end()
	s.adminViewChanged()
	res := restoreCheck{At: s.now().Unix()}
	t, err := s.backupTargetFor(ctx, kind)
	if err != nil {
		res.Error = backupErrCode(kind, err)
	} else {
		res = s.destCheckOnce(ctx, t, res)
	}
	s.st.SetBackupCheck(ctx, kind, res)
	if !res.OK {
		slog.Warn("restore check failed", "kind", kind, "reason", res.Error, "bad", len(res.Bad))
	}
	end()
	if len(res.Bad) > 0 {
		// Copy the damaged files again now, not at the next interval.
		s.destKick(kind)
	}
	s.adminChanged()
	return res
}

func (s *server) destCheckOnce(ctx context.Context, t backupTarget, res restoreCheck) restoreCheck {
	code := func(err error) string { return backupErrCode(t.kind(), err) }
	fail := func(err error) restoreCheck { res.Error = code(err); return res }
	res.Dest = t.dest()
	k, err := s.backupKey(false)
	if err != nil {
		return fail(err)
	}
	if err := t.ready(k); err != nil {
		return fail(err)
	}
	rows, err := s.st.DBBackups(ctx, t.dest())
	if err != nil || len(rows) == 0 {
		return fail(store.ErrNotFound)
	}
	row := rows[0]
	res.Key = row.Key
	_, work := s.backupPaths()
	os.MkdirAll(work, 0o700)
	dir, err := os.MkdirTemp(work, "drill-")
	if err != nil {
		return fail(err)
	}
	defer os.RemoveAll(dir)
	// Restore straight from the destination, hashing what is read: the
	// sealed file must be the one that was made.
	r, err := t.openSnapshot(ctx, row.Key)
	if err != nil {
		return fail(err)
	}
	h := sha256.New()
	cnt := &countWriter{}
	tee := io.TeeReader(r, io.MultiWriter(h, cnt))
	m, err := dbbackup.Restore(tee, k, dir)
	if err == nil {
		_, err = io.Copy(io.Discard, tee)
	}
	r.Close()
	if err == nil && (cnt.n != row.Bytes || hex.EncodeToString(h.Sum(nil)) != row.SHA256) {
		err = dbbackup.ErrCorrupt
	}
	if err == nil {
		err = dbbackup.Verify(ctx, dir, m, db.Latest())
	}
	if err == nil && (m.DBSHA256 != row.DBSHA256 || m.Schema != row.Schema) {
		err = dbbackup.ErrCorrupt
	}
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			err = store.ErrNotFound
		}
		return fail(err)
	}
	res.Schema = m.Schema
	now := s.now().Unix()
	dropped := map[string]bool{}
	recs := map[string]auditFile{}
	for _, o := range m.Objects {
		if ctx.Err() != nil {
			return fail(ctx.Err())
		}
		if err := t.verifyObject(ctx, k, o.ID, o.Bytes, o.SHA256); err != nil {
			res.Bad = append(res.Bad, o.Class+"/"+o.Name)
			if !dropped[o.ID] {
				dropped[o.ID] = true
				t.deleteObject(ctx, o.ID)
				s.st.DropBackupObject(ctx, t.dest(), o.ID)
			}
			continue
		}
		s.st.VerifiedBackupObject(ctx, t.dest(), o.ID, now)
		res.Files++
		res.Bytes += o.Bytes
		if o.Class == "recordings" && !strings.Contains(o.Name, "/") {
			recs[o.Name] = auditFile{size: o.Bytes, sum: o.SHA256}
		}
	}
	rc, err := checkRecordings(ctx, dir, recs)
	if err != nil {
		slog.Warn("check-recordings on the restored backup failed", "kind", t.kind(), "err", err)
		return fail(err)
	}
	res.Recordings = rc
	if len(res.Bad) > 0 {
		res.Error = errFolderFiles.Error()
		if len(res.Bad) > 20 {
			res.Bad = res.Bad[:20]
		}
		return res
	}
	if len(rc.Bad) > 0 || rc.More > 0 {
		res.Error = errRecordingsBad.Error()
		return res
	}
	res.OK = true
	return res
}

var (
	// errRecordingsBad: check-recordings found missing or wrong originals.
	errRecordingsBad = errors.New("recordings_bad")
	// errWorkFull: no room next to the database to seal a file before it
	// goes to the machine.
	errWorkFull = errors.New("work_full")
)

type countWriter struct{ n int64 }

func (c *countWriter) Write(p []byte) (int, error) { c.n += int64(len(p)); return len(p), nil }

// destCheckDue: Hersteltest runs by itself once a week after a backup.
func (s *server) destCheckDue(ctx context.Context, kind string) bool {
	var c restoreCheck
	if raw := s.st.BackupCheck(ctx, kind); raw != "" {
		json.Unmarshal([]byte(raw), &c)
	}
	return s.now().Unix()-c.At >= int64(folderCheckEvery.Seconds())
}

// lastCheck is kind's stored Hersteltest, when it was about dest.
func (s *server) lastCheck(ctx context.Context, kind, dest string) *restoreCheck {
	raw := s.st.BackupCheck(ctx, kind)
	if raw == "" {
		return nil
	}
	var c restoreCheck
	if json.Unmarshal([]byte(raw), &c) != nil || c.Dest != "" && c.Dest != dest {
		return nil
	}
	return &c
}
