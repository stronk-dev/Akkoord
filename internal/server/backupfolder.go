package server

// Backups to a folder on this server (DESIGN §9, "Backups to a folder"; leader
// 22 Dec). Without a second machine, Deze server keeps the backups duty in a
// folder the admin picks: a second disk, a USB disk or a NAS share mounted
// here. Every interval it takes a database snapshot as a machine backup does
// and copies the recordings and media files, each sealed on its own under
// backup.key, only what is new or changed (backup_files, backup_objects).
// Every object is read back before it counts; Hersteltest restores the
// newest snapshot into a disposable folder and checks every file it names,
// and runs by itself once a week. A folder without its marker (a disk that
// is not mounted) is reported and never written to.
//
//	PUT    /api/admin/backups/folder {path}   pick the folder
//	DELETE /api/admin/backups/folder          stop (the files there stay)
//	POST   /api/admin/backups/folder/run      take a backup now (in the background)
//	POST   /api/admin/backups/folder/check    Hersteltest (in the background)

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/db"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
)

// folderDest names the folder in db_backups.machine_id and the manifest.
const folderDest = "folder"

// folderCheckEvery: Hersteltest runs by itself this often.
const folderCheckEvery = 7 * 24 * time.Hour

// folderMargin stays free on the folder's disk.
const folderMargin = 64 << 20

var (
	errFolderNone      = errors.New("no_folder")
	errFolderMissing   = errors.New("folder_missing")
	errFolderUnmounted = errors.New("not_mounted")
	errFolderOtherKey  = errors.New("other_key")
	errFolderFull      = errors.New("full")
	errFolderFiles     = errors.New("corrupt_files")
)

// folderRun is the state of the folder's background work.
type folderRun struct {
	running, checking bool
	done, total       int
	bytes, totalBytes int64
	lastAttempt       int64
	lastErr           string
}

func folderCode(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, backupdir.ErrMissing):
		return errFolderMissing.Error()
	case errors.Is(err, backupdir.ErrNotMounted):
		return errFolderUnmounted.Error()
	case errors.Is(err, backupdir.ErrOtherKey):
		return errFolderOtherKey.Error()
	}
	for _, e := range []error{errFolderNone, errFolderMissing, errFolderUnmounted, errFolderOtherKey, errFolderFull, errFolderFiles} {
		if errors.Is(err, e) {
			return e.Error()
		}
	}
	return backupCode(err)
}

// folderUnreachable: codes that mean nothing can be written now.
func folderUnreachable(code string) bool {
	switch code {
	case "folder_missing", "not_mounted", "other_key", "full":
		return true
	}
	return false
}

// folderSources are the live folders whose files the backup copies.
func (s *server) folderSources() map[string]string {
	out := map[string]string{}
	if s.recDir != "" {
		out["recordings"] = s.recDir
	}
	if m, ok := s.media.(localMedia); ok && m.dir != "" {
		out["media"] = m.dir
	}
	return out
}

// skipName: files and folders the backup leaves out (uploads in progress,
// temporary and hidden files).
func skipName(n string) bool {
	return strings.HasPrefix(n, ".") || strings.HasSuffix(n, ".part") || strings.HasSuffix(n, ".tmp")
}

type liveFile struct {
	class, name, path string
	bytes, mtime      int64
}

func walkSources(src map[string]string) ([]liveFile, error) {
	var out []liveFile
	for _, class := range backupdir.Classes {
		root := src[class]
		if root == "" {
			continue
		}
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				if p == root && errors.Is(err, fs.ErrNotExist) {
					return fs.SkipDir
				}
				return err
			}
			if p == root {
				return nil
			}
			if skipName(d.Name()) {
				if d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			if d.IsDir() || !d.Type().IsRegular() {
				return nil
			}
			fi, err := d.Info()
			if err != nil {
				return nil // gone meanwhile
			}
			rel, err := filepath.Rel(root, p)
			if err != nil {
				return nil
			}
			name := filepath.ToSlash(rel)
			if !backupdir.SafeName(name) {
				return nil
			}
			out = append(out, liveFile{class: class, name: name, path: p, bytes: fi.Size(), mtime: fi.ModTime().UnixNano()})
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

// inside: p is dir or below it.
func inside(p, dir string) bool {
	if dir == "" {
		return false
	}
	rel, err := filepath.Rel(dir, p)
	return err == nil && (rel == "." || filepath.IsLocal(rel))
}

// folderPick checks a folder the admin typed: it must exist (a mount point
// is never made), be writable, and lie outside the data, recordings and
// media folders. It returns the cleaned path or a reason code.
func (s *server) folderPick(raw string) (string, string) {
	p := strings.TrimSpace(raw)
	if !filepath.IsAbs(p) {
		return "", "not_absolute"
	}
	p = filepath.Clean(p)
	if real, err := filepath.EvalSymlinks(p); err == nil {
		p = real
	}
	fi, err := os.Stat(p)
	if err != nil {
		return "", "folder_missing"
	}
	if !fi.IsDir() {
		return "", "not_dir"
	}
	data, _ := s.backupPaths()
	for _, d := range append([]string{data}, mapValues(s.folderSources())...) {
		if d == "" {
			continue
		}
		if real, err := filepath.EvalSymlinks(d); err == nil {
			d = real
		}
		if inside(p, d) {
			return "", "inside_data"
		}
	}
	return p, ""
}

func mapValues(m map[string]string) []string {
	out := make([]string, 0, len(m))
	for _, v := range m {
		out = append(out, v)
	}
	return out
}

// folderBegin claims the folder's run or check slot.
func (b *backupService) folderBegin(check bool) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.folder.running || b.folder.checking {
		return false
	}
	if check {
		b.folder.checking = true
	} else {
		b.folder.running = true
		b.folder.done, b.folder.total, b.folder.bytes, b.folder.totalBytes = 0, 0, 0, 0
	}
	return true
}

func (b *backupService) folderEnd() {
	b.mu.Lock()
	b.folder.running, b.folder.checking = false, false
	b.mu.Unlock()
}

// folderNow takes one folder backup and records the outcome.
func (s *server) folderNow(ctx context.Context) (string, error) {
	if !s.backups.folderBegin(false) {
		return "", errBackupBusy
	}
	return s.folderClaimed(ctx)
}

// folderClaimed runs the backup once the slot is claimed, and frees it.
func (s *server) folderClaimed(ctx context.Context) (string, error) {
	b := s.backups
	defer b.folderEnd()
	if err := s.st.AdmitActivity(ctx, "work"); err != nil {
		// An update is switching over: try again on the next pass.
		slog.Info("folder backup waits for the update", "err", err)
		b.mu.Lock()
		b.folder.lastAttempt, b.folder.lastErr = s.now().Unix(), errBackupBusy.Error()
		b.mu.Unlock()
		return "", errBackupBusy
	}
	s.adminViewChanged()
	key, err := s.folderOnce(ctx)
	b.mu.Lock()
	b.folder.lastAttempt = s.now().Unix()
	b.folder.lastErr = folderCode(err)
	b.mu.Unlock()
	if err != nil {
		slog.Warn("folder backup not made", "reason", folderCode(err), "err", err)
	}
	s.adminChanged()
	return key, err
}

func (s *server) folderOnce(ctx context.Context) (string, error) {
	if s.st.RestoredPaused(ctx) != nil {
		return "", errBackupRestored
	}
	set := s.st.BackupFolder(ctx)
	if set.Path == "" {
		return "", errFolderNone
	}
	k, err := s.backupKey(true)
	if err != nil {
		return "", err
	}
	if err := backupdir.Check(set.Path, k); err != nil {
		return "", err
	}
	_, work := s.backupPaths()
	if work == "" {
		return "", errBackupNoFile
	}
	if err := os.MkdirAll(work, 0o700); err != nil {
		return "", err
	}
	snap := filepath.Join(work, "folder-snapshot.db")
	sealed := filepath.Join(work, "folder-snapshot.akbak")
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
	if snaps, err := s.st.DBBackups(ctx, folderDest); err == nil && len(snaps) > 0 && now.Unix() <= snaps[0].At {
		now = time.Unix(snaps[0].At+1, 0)
	}
	if err := s.folderFiles(ctx, set.Path, k, snap, now.Unix()); err != nil {
		return "", err
	}
	rows, err := s.st.BackupFiles(ctx, folderDest)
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
	if err := backupdir.PutSnapshot(set.Path, key, sealed, fi.Size(), sum); err != nil {
		return "", err
	}
	if err := s.st.AddDBBackup(ctx, store.DBBackup{Key: key, Machine: folderDest, At: now.Unix(), Bytes: fi.Size(), SHA256: sum, DBBytes: m.DBBytes, DBSHA256: m.DBSHA256, Schema: schema}); err != nil {
		return "", err
	}
	slog.Info("folder backup made", "key", key, "bytes", fi.Size(), "files", len(objs))
	s.folderPrune(ctx, set.Path)
	return key, nil
}

// folderFiles copies what is new or changed since the last run.
func (s *server) folderFiles(ctx context.Context, path string, k dbbackup.Key, snap string, now int64) error {
	live, err := walkSources(s.folderSources())
	if err != nil {
		return err
	}
	rows, err := s.st.BackupFiles(ctx, folderDest)
	if err != nil {
		return err
	}
	objs, err := s.st.BackupObjects(ctx, folderDest)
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
	if free, ok := diskFree(path); ok && uint64(need)+folderMargin > free {
		return errFolderFull
	}
	b := s.backups
	b.mu.Lock()
	b.folder.total, b.folder.totalBytes = len(todo), need
	b.mu.Unlock()
	for _, f := range todo {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		n, sum, id, written, err := backupdir.PutObject(path, k, f.path)
		switch {
		case errors.Is(err, fs.ErrNotExist):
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
			if err := s.st.AddBackupObject(ctx, folderDest, store.BackupObject{Obj: id, Bytes: n, SHA256: sum, Created: now, Verified: now}); err != nil {
				return err
			}
			have[id] = true
		}
		if err := s.st.PutBackupFile(ctx, folderDest, store.BackupFile{Class: f.class, Name: f.name, Bytes: n, Mtime: f.mtime, SHA256: sum, Obj: id}); err != nil {
			return err
		}
		b.mu.Lock()
		b.folder.done++
		b.folder.bytes += f.bytes
		b.mu.Unlock()
	}
	for id, r := range known {
		if !seen[id] {
			if err := s.st.DeleteBackupFile(ctx, folderDest, r.Class, r.Name); err != nil {
				return err
			}
		}
	}
	return s.st.MarkBackupOrphans(ctx, folderDest, now)
}

// folderPrune applies the retention policy to the snapshots, then deletes
// the objects no kept snapshot can refer to.
func (s *server) folderPrune(ctx context.Context, path string) {
	rows, err := s.st.DBBackups(ctx, folderDest)
	if err != nil || len(rows) == 0 {
		return
	}
	snaps := make([]dbbackup.Snap, len(rows))
	for i, r := range rows {
		snaps[i] = dbbackup.Snap{Key: r.Key, At: r.At, Bytes: r.Bytes}
	}
	keep, drop := dbbackup.Prune(snaps, s.backupPolicy(ctx), time.Local)
	for _, d := range drop {
		if err := backupdir.DeleteSnapshot(path, d.Key); err != nil {
			slog.Warn("old folder backup not deleted; trying again after the next backup", "key", d.Key, "err", err)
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
	gone, err := s.st.BackupOrphansBefore(ctx, folderDest, oldest)
	if err != nil {
		return
	}
	for _, id := range gone {
		if err := backupdir.DeleteObject(path, id); err != nil {
			continue
		}
		s.st.DropBackupObject(ctx, folderDest, id)
	}
}

// folderCheck is Hersteltest on the folder: the newest snapshot restores
// into a disposable folder and passes integrity_check, and every file it
// names opens with backup.key and matches its SHA-256. A damaged file is
// named, dropped from the manifest and copied again by the next run.
type folderCheck struct {
	At     int64    `json:"at"`
	Key    string   `json:"key"`
	OK     bool     `json:"ok"`
	Files  int      `json:"files"`
	Bytes  int64    `json:"bytes"`
	Bad    []string `json:"bad,omitempty"`
	Error  string   `json:"error,omitempty"`
	Schema int      `json:"schema,omitempty"`
}

func (s *server) folderCheckNow(ctx context.Context) folderCheck {
	if !s.backups.folderBegin(true) {
		return folderCheck{At: s.now().Unix(), Error: errBackupBusy.Error()}
	}
	return s.folderCheckClaimed(ctx)
}

func (s *server) folderCheckClaimed(ctx context.Context) folderCheck {
	b := s.backups
	ended := false
	end := func() {
		if !ended {
			ended = true
			b.folderEnd()
		}
	}
	defer end()
	s.adminViewChanged()
	res := s.folderCheckOnce(ctx, folderCheck{At: s.now().Unix()})
	s.st.SetBackupCheck(ctx, res)
	if !res.OK {
		slog.Warn("folder restore check failed", "reason", res.Error, "bad", len(res.Bad))
	}
	end()
	if len(res.Bad) > 0 {
		// Copy the damaged files again now, not at the next interval.
		s.folderKick()
	}
	s.adminChanged()
	return res
}

func (s *server) folderCheckOnce(ctx context.Context, res folderCheck) folderCheck {
	fail := func(err error) folderCheck { res.Error = folderCode(err); return res }
	set := s.st.BackupFolder(ctx)
	if set.Path == "" {
		return fail(errFolderNone)
	}
	k, err := s.backupKey(false)
	if err != nil {
		return fail(err)
	}
	if err := backupdir.Check(set.Path, k); err != nil {
		return fail(err)
	}
	rows, err := s.st.DBBackups(ctx, folderDest)
	if err != nil || len(rows) == 0 {
		return fail(store.ErrNotFound)
	}
	row := rows[0]
	res.Key = row.Key
	if n, sum, err := dbbackup.FileSum(backupdir.SnapshotPath(set.Path, row.Key)); err != nil {
		return fail(store.ErrNotFound)
	} else if n != row.Bytes || sum != row.SHA256 {
		return fail(dbbackup.ErrCorrupt)
	}
	_, work := s.backupPaths()
	os.MkdirAll(work, 0o700)
	dir, err := os.MkdirTemp(work, "drill-")
	if err != nil {
		return fail(err)
	}
	defer os.RemoveAll(dir)
	f, err := os.Open(backupdir.SnapshotPath(set.Path, row.Key))
	if err != nil {
		return fail(err)
	}
	m, err := dbbackup.Restore(f, k, dir)
	f.Close()
	if err == nil {
		err = dbbackup.Verify(ctx, dir, m, db.Latest())
	}
	if err == nil && (m.DBSHA256 != row.DBSHA256 || m.Schema != row.Schema) {
		err = dbbackup.ErrCorrupt
	}
	if err != nil {
		return fail(err)
	}
	res.Schema = m.Schema
	now := s.now().Unix()
	dropped := map[string]bool{}
	for _, o := range m.Objects {
		if ctx.Err() != nil {
			return fail(ctx.Err())
		}
		if err := backupdir.VerifyObject(set.Path, k, o.ID, o.Bytes, o.SHA256); err != nil {
			res.Bad = append(res.Bad, o.Class+"/"+o.Name)
			if !dropped[o.ID] {
				dropped[o.ID] = true
				backupdir.DeleteObject(set.Path, o.ID)
				s.st.DropBackupObject(ctx, folderDest, o.ID)
			}
			continue
		}
		s.st.VerifiedBackupObject(ctx, folderDest, o.ID, now)
		res.Files++
		res.Bytes += o.Bytes
	}
	if len(res.Bad) > 0 {
		res.Error = errFolderFiles.Error()
		if len(res.Bad) > 20 {
			res.Bad = res.Bad[:20]
		}
		return res
	}
	res.OK = true
	return res
}

// folderPass: the loop's share for the folder. A backup when one is due,
// and Hersteltest once a week.
func (s *server) folderPass(ctx context.Context) {
	set := s.st.BackupFolder(ctx)
	if set.Path == "" {
		return
	}
	p := s.backupPolicy(ctx)
	now := s.now().Unix()
	b := s.backups
	b.mu.Lock()
	attempt, failed, busy := b.folder.lastAttempt, b.folder.lastErr != "", b.folder.running || b.folder.checking
	b.mu.Unlock()
	if busy {
		return
	}
	var last int64
	if snaps, err := s.st.DBBackups(ctx, folderDest); err == nil && len(snaps) > 0 {
		last = snaps[0].At
	}
	if now-last >= int64(p.IntervalMin)*60 && (!failed || now-attempt >= 120) {
		s.folderKick()
		return
	}
	if last == 0 {
		return
	}
	var c folderCheck
	if raw := s.st.BackupCheck(ctx); raw != "" {
		json.Unmarshal([]byte(raw), &c)
	}
	if now-c.At >= int64(folderCheckEvery.Seconds()) && s.backups.folderBegin(true) {
		s.background(func(ctx context.Context) { s.folderCheckClaimed(ctx) })
	}
}

// ---------- Beheer ----------

type folderProgress struct {
	Done       int   `json:"done"`
	Total      int   `json:"total"`
	Bytes      int64 `json:"bytes"`
	TotalBytes int64 `json:"total_bytes"`
}

type folderStatus struct {
	Path      string          `json:"path"`
	Since     int64           `json:"since"`
	SameDisk  bool            `json:"same_disk"`
	Ready     bool            `json:"ready"`
	Error     string          `json:"error,omitempty"`
	Running   bool            `json:"running"`
	Checking  bool            `json:"checking"`
	Progress  *folderProgress `json:"progress,omitempty"`
	Attempt   int64           `json:"attempt"`
	Last      *store.DBBackup `json:"last"`
	Good      int64           `json:"good"`
	Stale     bool            `json:"stale"`
	Count     int             `json:"count"`
	Files     int             `json:"files"`
	FileBytes int64           `json:"file_bytes"`
	Stored    int64           `json:"stored"`
	Free      int64           `json:"free"`
	Classes   []string        `json:"classes"`
	Check     *folderCheck    `json:"check,omitempty"`
}

// folderState is nil when no folder is set.
func (s *server) folderState(ctx context.Context) *folderStatus {
	set := s.st.BackupFolder(ctx)
	if set.Path == "" {
		return nil
	}
	p := s.backupPolicy(ctx)
	out := &folderStatus{Path: set.Path, Since: set.At, Classes: []string{}}
	for _, c := range backupdir.Classes {
		if s.folderSources()[c] != "" {
			out.Classes = append(out.Classes, c)
		}
	}
	data, _ := s.backupPaths()
	if a, ok := diskDevice(set.Path); ok {
		if d, ok := diskDevice(data); ok && a == d {
			out.SameDisk = true
		}
	}
	if free, ok := diskFree(set.Path); ok {
		out.Free = int64(free)
	}
	if k, err := s.backupKey(false); err != nil {
		out.Error = "key"
	} else if err := backupdir.Check(set.Path, k); err != nil {
		out.Error = folderCode(err)
	} else {
		out.Ready = true
	}
	if snaps, err := s.st.DBBackups(ctx, folderDest); err == nil {
		out.Count = len(snaps)
		for _, x := range snaps {
			out.Stored += x.Bytes
		}
		if len(snaps) > 0 {
			out.Last = &snaps[0]
			out.Good = snaps[0].At
		}
	}
	if rows, err := s.st.BackupFiles(ctx, folderDest); err == nil {
		out.Files = len(rows)
		for _, r := range rows {
			out.FileBytes += r.Bytes
		}
	}
	if objs, err := s.st.BackupObjects(ctx, folderDest); err == nil {
		for _, o := range objs {
			out.Stored += o.Bytes
		}
	}
	if raw := s.st.BackupCheck(ctx); raw != "" {
		var c folderCheck
		if json.Unmarshal([]byte(raw), &c) == nil {
			out.Check = &c
		}
	}
	if b := s.backups; b != nil {
		b.mu.Lock()
		f := b.folder
		b.mu.Unlock()
		out.Running, out.Checking, out.Attempt = f.running, f.checking, f.lastAttempt
		if f.running {
			out.Progress = &folderProgress{Done: f.done, Total: f.total, Bytes: f.bytes, TotalBytes: f.totalBytes}
		}
		if out.Error == "" {
			out.Error = f.lastErr
		}
	}
	out.Stale = s.now().Unix()-out.Good > int64(backupStaleAfter(p).Seconds()) || folderUnreachable(out.Error)
	return out
}

func (s *server) adminBackupFolder(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Path string `json:"path"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	if s.backups == nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "backups are off", "reason": "no_file"})
		return
	}
	p, why := s.folderPick(in.Path)
	if why == "" {
		k, err := s.backupKey(true)
		if err != nil {
			why = backupCode(err)
		} else if err := backupdir.Init(p, k, s.now().Unix()); err != nil {
			why = folderCode(err)
			if why == "failed" {
				why = "not_writable"
			}
		}
	}
	if why != "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "folder not usable", "reason": why})
		return
	}
	if err := s.st.SetBackupFolder(ctx, s.actor(r), p); err != nil {
		serverErr(w, err)
		return
	}
	b := s.backups
	b.mu.Lock()
	b.folder.lastErr, b.folder.lastAttempt = "", 0
	b.mu.Unlock()
	s.adminChanged()
	s.folderKick()
	writeJSON(w, http.StatusOK, s.backupState(ctx))
}

func (s *server) adminBackupFolderOff(w http.ResponseWriter, r *http.Request) {
	if s.backups == nil {
		writeJSON(w, http.StatusOK, s.backupState(r.Context()))
		return
	}
	b := s.backups
	b.mu.Lock()
	busy := b.folder.running || b.folder.checking
	b.mu.Unlock()
	if busy {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy"})
		return
	}
	if err := s.st.SetBackupFolder(r.Context(), s.actor(r), ""); err != nil {
		serverErr(w, err)
		return
	}
	b.mu.Lock()
	b.folder = folderRun{}
	b.mu.Unlock()
	s.adminChanged()
	writeJSON(w, http.StatusOK, s.backupState(r.Context()))
}

// background runs f on the job runner's context.
func (s *server) background(f func(context.Context)) {
	s.jobs.wg.Add(1)
	go func() {
		defer s.jobs.wg.Done()
		f(s.jobs.ctx)
	}()
}

// folderKick starts a folder backup in the background (false: one is
// already running).
func (s *server) folderKick() bool {
	if s.backups == nil || !s.backups.folderBegin(false) {
		return false
	}
	s.background(func(ctx context.Context) { s.folderClaimed(ctx) })
	return true
}

func (s *server) adminBackupFolderRun(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if s.backups == nil || s.st.BackupFolder(ctx).Path == "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no backup folder", "reason": "no_folder"})
		return
	}
	if s.st.RestoredPaused(ctx) != nil {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "paused after a restore", "reason": errBackupRestored.Error(), "status": s.backupState(ctx)})
		return
	}
	if !s.folderKick() {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(ctx)})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(ctx)})
}

func (s *server) adminBackupFolderCheck(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if s.backups == nil || s.st.BackupFolder(ctx).Path == "" {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "no backup folder", "reason": "no_folder"})
		return
	}
	if !s.backups.folderBegin(true) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(ctx)})
		return
	}
	s.background(func(ctx context.Context) { s.folderCheckClaimed(ctx) })
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(ctx)})
}
