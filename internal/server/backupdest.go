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
	"bytes"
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
	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/internal/vaultlink"
)

// Backup targets as a policy (DESIGN §9, *Backups as a policy*; leader 22
// Dec: local or S3, this server or a storage machine, one copy or several).
// The engine below knows nothing of a target's kind: a slot is one chosen
// destination with its own run state, Hersteltest result and manifest, all
// keyed by its dest. The admin picks any mix: the folder on this server
// ("folder"), the S3 bucket the server is configured with (its dest
// "s3-…", under a prefix of its own) and every machine with the duty
// Backups (its id). Each keeps the same scope, sealed under backup.key, and
// Basis counts a backup only when every chosen target is fresh.
const (
	kindFolder  = "folder"
	kindMachine = "machine"
	kindS3      = "s3"
)

// backupSlot is one chosen backup target.
type backupSlot struct {
	Key  string // the dest: "folder", the bucket's "s3-…" or a machine id
	Kind string // folder, s3, machine
}

// backupSlotList: the chosen targets, in the order Beheer shows them: the
// folder, the S3 bucket, then each machine with the duty Backups in the
// order it got it.
func (s *server) backupSlotList(ctx context.Context) []backupSlot {
	var out []backupSlot
	if s.st.BackupFolder(ctx).Path != "" {
		out = append(out, backupSlot{folderDest, kindFolder})
	}
	if d := s.st.BackupS3(ctx).Dest; d != "" {
		out = append(out, backupSlot{d, kindS3})
	}
	ids, _ := s.st.ClassHolders(ctx, "backups")
	for _, id := range ids {
		out = append(out, backupSlot{id, kindMachine})
	}
	return out
}

// slotOf resolves a target name: a dest, or the kind alone ("machine": the
// first machine with the duty; "s3": the bucket).
func (s *server) slotOf(ctx context.Context, key string) (backupSlot, bool) {
	list := s.backupSlotList(ctx)
	for _, sl := range list {
		if sl.Key == key {
			return sl, true
		}
	}
	for _, sl := range list {
		if sl.Kind == key && key != kindFolder {
			return sl, true
		}
	}
	return backupSlot{}, false
}

// backupTarget is one destination of a backup slot.
type backupTarget interface {
	// dest names it in db_backups.machine_id and the manifest tables: the
	// folder, the machine's id or the bucket's id.
	dest() string
	// kind is the slot it serves.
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

// ---------- an object store: the machine with the duty Backups, or S3 ----------

// objectStore is the part of an object store a backup needs: the backups
// pool of a machine (vaultlink.Objects) and an S3 client (recstore.S3)
// both are one. The store must check size and SHA-256 on Put.
type objectStore interface {
	Put(ctx context.Context, key string, src io.Reader, size int64, sum string) error
	Get(ctx context.Context, key string) (io.ReadSeekCloser, error)
	Stat(ctx context.Context, key string) (int64, error)
	Delete(ctx context.Context, key string) error
}

var (
	_ objectStore = vaultlink.Objects{}
	_ objectStore = (*recstore.S3)(nil)
)

// storeTarget keeps the same sealed files in an object store: snapshots
// under their akb- key, files under backupdir.ObjectKey. The store
// confirms each object's size and SHA-256 on commit; Hersteltest reads
// every one back.
type storeTarget struct {
	slot  string
	id    string
	pool  objectStore
	space int64 // usable bytes, 0: unknown
	// marker: the store carries a marker naming the backup.key (S3, like
	// the folder's): another key's backups are never written over.
	marker bool
}

// machineTarget: the machine with the duty Backups.
func machineTarget(id string, pool vaultlink.Objects, space int64) storeTarget {
	return storeTarget{slot: kindMachine, id: id, pool: pool, space: space}
}

// s3Target: the server's S3 bucket under the backups prefix
// (recstore.S3.Backups), never mixed with the originals.
func s3Target(c *recstore.S3) storeTarget {
	return storeTarget{slot: kindS3, id: s3Dest(c), pool: c, marker: true}
}

// s3Dest names the bucket in the manifest: another bucket is another dest.
func s3Dest(c *recstore.S3) string { return "s3-" + c.ID[:16] }

func (t storeTarget) dest() string { return t.id }
func (t storeTarget) kind() string { return t.slot }
func (t storeTarget) ready(k dbbackup.Key) error {
	if !t.marker {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	key := backupMarkerKey
	r, err := t.pool.Get(ctx, key)
	if errors.Is(err, fs.ErrNotExist) {
		// The first backup there: mark it as this key's.
		b := []byte(k.ID() + "\n")
		sum := sha256.Sum256(b)
		return t.pool.Put(ctx, key, bytes.NewReader(b), int64(len(b)), hex.EncodeToString(sum[:]))
	}
	if err != nil {
		return err
	}
	defer r.Close()
	b, err := io.ReadAll(io.LimitReader(r, 256))
	if err != nil {
		return err
	}
	if strings.TrimSpace(string(b)) != k.ID() {
		return errFolderOtherKey
	}
	return nil
}

// backupMarkerKey names the marker object in a store target.
const backupMarkerKey = "akkoord-backup-marker"

func (t storeTarget) free() (uint64, bool) { return uint64(max(t.space, 0)), t.space > 0 }
func (t storeTarget) deleteSnapshot(ctx context.Context, key string) error {
	return t.pool.Delete(ctx, key)
}
func (t storeTarget) deleteObject(ctx context.Context, id string) error {
	return t.pool.Delete(ctx, backupdir.ObjectKey(id))
}
func (t storeTarget) openSnapshot(ctx context.Context, key string) (io.ReadCloser, error) {
	r, err := t.pool.Get(ctx, key)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, store.ErrNotFound
	}
	return r, err
}
func (t storeTarget) putSnapshot(ctx context.Context, key, src string, size int64, sum string) error {
	f, err := os.Open(src)
	if err != nil {
		return err
	}
	defer f.Close()
	return t.pool.Put(ctx, key, f, size, sum)
}

func (t storeTarget) verifyObject(ctx context.Context, k dbbackup.Key, id string, size int64, sum string) error {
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

func (t storeTarget) putObject(ctx context.Context, k dbbackup.Key, src, work string) (n int64, sum, id string, written bool, err error) {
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

// backupTargetFor: the destination of a target (a dest, or a kind alone:
// see slotOf), or why there is none now. A chosen target that cannot be
// reached is an error here, never a dropped copy.
func (s *server) backupTargetFor(ctx context.Context, key string) (backupTarget, error) {
	sl, ok := s.slotOf(ctx, key)
	if !ok {
		switch key {
		case kindFolder:
			return nil, errFolderNone
		case kindS3:
			return nil, errS3None
		}
		return nil, errBackupNoMachine
	}
	switch sl.Kind {
	case kindFolder:
		return folderTarget{s.st.BackupFolder(ctx).Path}, nil
	case kindS3:
		if s.backupS3 == nil {
			return nil, errS3Missing
		}
		if s3Dest(s.backupS3) != sl.Key {
			return nil, errS3Other
		}
		return s3Target(s.backupS3), nil
	}
	pool, err := s.backupPoolOf(sl.Key)
	if err != nil {
		return nil, err
	}
	var space int64
	if h := s.machines.hub(sl.Key); h != nil {
		space = h.Status().BackupFree
	}
	return machineTarget(sl.Key, pool, space), nil
}

var (
	// errS3None: S3 is not chosen as a backup target.
	errS3None = errors.New("no_s3")
	// errS3Missing: S3 is chosen, but the server started without its S3
	// settings (-s3-endpoint …).
	errS3Missing = errors.New("s3_missing")
	// errS3Other: the server's S3 settings name another bucket than the
	// one chosen; choose it again to start a new copy there.
	errS3Other = errors.New("s3_other")
)

// ---------- the run ----------

// destRun is the state of one target's background work.
type destRun struct {
	running, checking bool
	done, total       int
	bytes, totalBytes int64
	lastAttempt       int64
	lastErr           string
	// lastProbe: when the loop last asked an S3 target whether it answers.
	lastProbe int64
}

// run is slot's state (b.mu held, or a read that may race harmlessly).
func (b *backupService) run(slot string) *destRun {
	if b.runs == nil {
		b.runs = map[string]*destRun{}
	}
	r := b.runs[slot]
	if r == nil {
		r = &destRun{}
		b.runs[slot] = r
	}
	return r
}

// anyBusy: some slot runs or checks (b.mu held).
func (b *backupService) anyBusy() bool {
	for _, r := range b.runs {
		if r.running || r.checking {
			return true
		}
	}
	return false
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

// destCheckToRun turns kind's claimed check into a claimed run.
func (b *backupService) destCheckToRun(kind string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	r := b.run(kind)
	r.checking, r.running = false, true
	r.done, r.total, r.bytes, r.totalBytes = 0, 0, 0, 0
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

// backupErrCode: the code Beheer words, for any target.
func backupErrCode(kind string, err error) string {
	if err == nil {
		return ""
	}
	if kind == kindMachine && errors.Is(err, recstore.ErrUnavailable) {
		// A machine's link dropped (a duty change restarts its lanes):
		// not a failed backup; tried again once it is back
		// (backupLinkRetry).
		return errBackupOffline.Error()
	}
	return folderCode(err)
}

// slotKey resolves a target name to its dest (a kind alone: see slotOf);
// a name without a chosen target stays as it is.
func (s *server) slotKey(ctx context.Context, name string) string {
	if sl, ok := s.slotOf(ctx, name); ok {
		return sl.Key
	}
	return name
}

// destKick starts a backup to a target in the background (false: one is
// already running there).
func (s *server) destKick(name string) bool {
	if s.backups == nil {
		return false
	}
	key := s.slotKey(context.Background(), name)
	if !s.backups.destBegin(key, false) {
		return false
	}
	s.background(func(ctx context.Context) { s.destClaimed(ctx, key) })
	return true
}

// destNow takes one backup to a target in the caller's goroutine.
func (s *server) destNow(ctx context.Context, name string) (string, error) {
	key := s.slotKey(ctx, name)
	if !s.backups.destBegin(key, false) {
		return "", errBackupBusy
	}
	return s.destClaimed(ctx, key)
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
	// Paused after a restore into place until an admin confirms.
	if s.st.RestoredPaused(ctx) != nil {
		return "", errBackupRestored
	}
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
	if err := s.targetReady(ctx, t, k); err != nil {
		return "", err
	}
	_, work := s.backupPaths()
	if work == "" {
		return "", errBackupNoFile
	}
	if err := os.MkdirAll(work, 0o700); err != nil {
		return "", err
	}
	snap := filepath.Join(work, t.dest()+"-snapshot.db")
	sealed := filepath.Join(work, t.dest()+"-snapshot.akbak")
	defer os.Remove(snap)
	defer os.Remove(sealed)
	// The snapshot comes first: every file it refers to exists by then, so
	// the copy below covers it.
	var schema int
	if err := s.st.DB.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&schema); err != nil {
		return "", err
	}
	// Digests of new media originals go in before the snapshot, so this
	// backup's Hersteltest already checks them.
	if err := s.recordMediaDigests(ctx, s.now().Unix()); err != nil {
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
	if backupAfterSnapshot != nil {
		backupAfterSnapshot()
	}
	away, err := s.destFiles(ctx, t, k, snap, work, now.Unix())
	if err != nil {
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
	if away > 0 {
		// Made, but some originals kept elsewhere could not be read: the
		// next run tries them again; Hersteltest names the ones still
		// missing.
		slog.Warn("backup made without some originals kept elsewhere", "kind", t.kind(), "originals", away)
		return key, errOriginalsAway
	}
	return key, nil
}

// destFiles copies what is new or changed since the last run: the files
// on this host and the originals whose only copy is elsewhere. away counts
// those that could not be read now.
func (s *server) destFiles(ctx context.Context, t backupTarget, k dbbackup.Key, snap, work string, now int64) (away int, err error) {
	dest := t.dest()
	live, err := walkSources(s.folderSources())
	if err != nil {
		return 0, err
	}
	remote, err := s.remoteOriginals(ctx)
	if err != nil {
		return 0, err
	}
	live = append(live, remote...)
	rows, err := s.st.BackupFiles(ctx, dest)
	if err != nil {
		return 0, err
	}
	objs, err := s.st.BackupObjects(ctx, dest)
	if err != nil {
		return 0, err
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
		if r, ok := known[id]; ok && r.Bytes == f.bytes && have[r.Obj] && (f.fetch == nil && r.Mtime == f.mtime || f.fetch != nil && r.SHA256 == f.digest) {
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
		return 0, errFolderFull
	}
	b := s.backups
	b.mu.Lock()
	b.run(dest).total, b.run(dest).totalBytes = len(todo), need
	b.mu.Unlock()
	for _, f := range todo {
		if ctx.Err() != nil {
			return away, ctx.Err()
		}
		src, done, err := s.fetchOriginal(ctx, f, work)
		if errors.Is(err, errWorkFull) {
			return away, err
		}
		if err != nil {
			// Unreachable or not as recorded: keep what the backup has.
			slog.Warn("original kept elsewhere not read for the backup", "kind", t.kind(), "name", f.class+"/"+f.name, "err", err)
			away++
			continue
		}
		n, sum, id, written, err := t.putObject(ctx, k, src, work)
		done()
		switch {
		case errors.Is(err, fs.ErrNotExist) && f.fetch == nil && !fileThere(f.path):
			// Gone since the walk: forgotten below.
			delete(seen, f.class+"/"+f.name)
			continue
		case err != nil && strings.Contains(err.Error(), "changed while"):
			// Being written: the next run takes it.
			continue
		case err != nil:
			return away, err
		}
		if written || !have[id] {
			if err := s.st.AddBackupObject(ctx, dest, store.BackupObject{Obj: id, Bytes: n, SHA256: sum, Created: now, Verified: now}); err != nil {
				return away, err
			}
			have[id] = true
		}
		if err := s.st.PutBackupFile(ctx, dest, store.BackupFile{Class: f.class, Name: f.name, Bytes: n, Mtime: f.mtime, SHA256: sum, Obj: id}); err != nil {
			return away, err
		}

		b.mu.Lock()
		b.run(dest).done++
		b.run(dest).bytes += f.bytes
		b.mu.Unlock()
	}
	for id, r := range known {
		if !seen[id] {
			if err := s.st.DeleteBackupFile(ctx, dest, r.Class, r.Name); err != nil {
				return away, err
			}
		}
	}
	return away, s.st.MarkBackupOrphans(ctx, dest, now)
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
// in dir (opened read-only, never migrated) against all, the files the
// backup holds that opened whole ("class/name" → size and SHA-256). Every
// original counts, also one whose only copy was on another machine or in
// S3: the backup is its second copy. Photos, videos and a musician's own
// recordings with a placed copy are checked against that copy's digest.
func checkRecordings(ctx context.Context, dir string, all map[string]auditFile) (*recordingsCheck, error) {
	files := map[string]auditFile{}
	for n, f := range all {
		if name, ok := strings.CutPrefix(n, "recordings/"); ok && !strings.Contains(name, "/") {
			files[name] = f
		}
	}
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
	if err := checkPlacedCopies(ctx, conn, all, out); err != nil {
		return nil, err
	}
	// Name the band of each finding, from the restored database.
	for i, f := range out.Bad {
		if f.Band != "" || strings.Contains(f.Name, "/") {
			continue
		}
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

// backupAfterSnapshot: a test hook between the snapshot and the copy.
var backupAfterSnapshot func()

// checkPlacedCopies: the photo and video originals and a musician's own
// recordings that have a placed copy (and so a recorded SHA-256), against
// the files of the backup.
func checkPlacedCopies(ctx context.Context, conn *sql.DB, all map[string]auditFile, out *recordingsCheck) error {
	var hasCard bool
	if err := conn.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='card_recordings')").Scan(&hasCard); err != nil {
		return err
	}
	query := `SELECT 'media/'||m.id||'.o.'||c.ext,c.size,c.digest,coalesce(w.name,'')
 FROM media m JOIN media_copies c ON c.media_id=m.id LEFT JOIN workspaces w ON w.id=m.workspace_id`
	var hasDigests bool
	if err := conn.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='media_digests')").Scan(&hasDigests); err != nil {
		return err
	}
	if hasDigests {
		// Without a placed copy: the digest the first backup recorded.
		query += ` UNION ALL SELECT 'media/'||d.name,d.size,d.digest,coalesce(w.name,'')
 FROM media_digests d JOIN media m ON m.id=d.media_id LEFT JOIN workspaces w ON w.id=m.workspace_id
 WHERE NOT EXISTS(SELECT 1 FROM media_copies c WHERE c.media_id=m.id)`
	}
	if hasCard {
		query += ` UNION ALL SELECT 'recordings/card/'||id||'.'||ext,size,digest,'' FROM card_recordings
 WHERE state='ready' AND object_key!='' AND (local_ok=1 OR remote_ok=1)`
	}
	rows, err := conn.QueryContext(ctx, query)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var name, sum, band string
		var size int64
		if err := rows.Scan(&name, &size, &sum, &band); err != nil {
			return err
		}
		out.Originals++
		issue := ""
		switch f, ok := all[name]; {
		case !ok:
			issue = "missing"
		case f.size != size:
			issue = "size_mismatch"
		case sum == "":
			out.NoDigest++
		case f.sum != sum:
			issue = "digest_mismatch"
		default:
			out.Verified++
		}
		if issue == "" {
			continue
		}
		if len(out.Bad) >= recordingFindingsShown {
			out.More++
			continue
		}
		out.Bad = append(out.Bad, recordingFinding{Name: name, Issue: issue, Band: band})
	}
	return rows.Err()
}

func (s *server) destCheckKick(name string) bool {
	if s.backups == nil {
		return false
	}
	kind := s.slotKey(context.Background(), name)
	if !s.backups.destBegin(kind, true) {
		return false
	}
	s.background(func(ctx context.Context) { s.destCheckClaimed(ctx, kind) })
	return true
}

func (s *server) destCheckNow(ctx context.Context, name string) restoreCheck {
	kind := s.slotKey(ctx, name)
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
	s.opsKick() // a failed Hersteltest is news at once; a passing one ends it (opsnotices.go)
	if len(res.Bad) > 0 || res.Recordings != nil && len(res.Recordings.Bad) > 0 {
		// Copy the damaged or missing files again now, not at the next
		// interval. The slot goes from the check to the run without a
		// moment in between where Beheer would show the target idle.
		b.destCheckToRun(kind)
		ended = true
		s.background(func(ctx context.Context) { s.destClaimed(ctx, kind) })
	}
	end()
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
	if err := s.targetReady(ctx, t, k); err != nil {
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
	all := map[string]auditFile{}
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
		all[o.Class+"/"+o.Name] = auditFile{size: o.Bytes, sum: o.SHA256}
	}
	rc, err := checkRecordings(ctx, dir, all)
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
	// errOriginalsAway: the backup was made, but some originals whose only
	// copy is on another machine or in S3 could not be read for it.
	errOriginalsAway = errors.New("originals_away")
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

// lastCheck is a target's stored Hersteltest, when it was about dest. The
// single machine of before kept its result under "machine".
func (s *server) lastCheck(ctx context.Context, kind, dest string) *restoreCheck {
	raw := s.st.BackupCheck(ctx, dest)
	if raw == "" && kind == kindMachine {
		raw = s.st.BackupCheck(ctx, kindMachine)
	}
	if raw == "" {
		return nil
	}
	var c restoreCheck
	if json.Unmarshal([]byte(raw), &c) != nil || c.Dest != "" && c.Dest != dest {
		return nil
	}
	return &c
}
