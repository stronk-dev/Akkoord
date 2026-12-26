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
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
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
	// An original whose only copy is elsewhere (backupremote.go): its
	// SHA-256 from the database and how to read it. path is empty.
	digest string
	fetch  func(context.Context) (io.ReadCloser, error)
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

// destPass: the loop's share for one kind of backup. A backup when one is
// due, and Hersteltest once a week.
func (s *server) destPass(ctx context.Context, kind, dest string) {
	p := s.backupPolicy(ctx)
	now := s.now().Unix()
	b := s.backups
	b.mu.Lock()
	r := b.run(kind)
	attempt, failed, busy := r.lastAttempt, r.lastErr != "", r.running || r.checking
	b.mu.Unlock()
	if busy {
		return
	}
	var last int64
	if snaps, err := s.st.DBBackups(ctx, dest); err == nil && len(snaps) > 0 {
		last = snaps[0].At
	}
	if now-last >= int64(p.IntervalMin)*60 && (!failed || now-attempt >= backupRetry) {
		s.destKick(kind)
		return
	}
	if last == 0 || failed {
		return
	}
	if s.destCheckDue(ctx, kind) {
		s.destCheckKick(kind)
	}
}

// ---------- Beheer ----------

type folderProgress struct {
	Done       int   `json:"done"`
	Total      int   `json:"total"`
	Bytes      int64 `json:"bytes"`
	TotalBytes int64 `json:"total_bytes"`
}

// targetStatus is one chosen backup target as Beheer shows it: the folder
// on this server, the S3 bucket or a machine with the duty Backups.
type targetStatus struct {
	Kind string `json:"kind"`
	Dest string `json:"dest"`
	// Name: the machine's name; Where: the bucket and prefix (S3).
	Name  string `json:"name,omitempty"`
	Where string `json:"where,omitempty"`
	Path  string `json:"path,omitempty"`
	Since int64  `json:"since"`
	// SameDisk: the folder lies on the database's own disk.
	SameDisk bool `json:"same_disk"`
	// Ready: it can be written now (the folder is mounted and this key's,
	// the machine is linked, the bucket answers).
	Ready     bool            `json:"ready"`
	Connected bool            `json:"connected"`
	Error     string          `json:"error,omitempty"`
	Running   bool            `json:"running"`
	Checking  bool            `json:"checking"`
	Progress  *folderProgress `json:"progress,omitempty"`
	Attempt   int64           `json:"attempt"`
	Last      *store.DBBackup `json:"last"`
	Good      int64           `json:"good"`
	First     int64           `json:"first,omitempty"` // the oldest snapshot kept (unix s)
	Stale     bool            `json:"stale"`
	Count     int             `json:"count"`
	Files     int             `json:"files"`
	FileBytes int64           `json:"file_bytes"`
	Stored    int64           `json:"stored"`
	Free      int64           `json:"free"`
	Classes   []string        `json:"classes"`
	Check     *restoreCheck   `json:"check,omitempty"`
}

// folderState is nil when no folder is set.
func (s *server) folderState(ctx context.Context) *targetStatus {
	if s.st.BackupFolder(ctx).Path == "" {
		return nil
	}
	t := s.targetState(ctx, backupSlot{folderDest, kindFolder})
	return &t
}

// targetState: one target's state. A target that cannot be reached is
// stale at once, whatever the age of its last good copy.
func (s *server) targetState(ctx context.Context, sl backupSlot) targetStatus {
	p := s.backupPolicy(ctx)
	out := targetStatus{Kind: sl.Kind, Dest: sl.Key, Classes: s.backupClasses()}
	// The run state first, the results after: a run or Hersteltest that
	// ends while this answer is put together then shows as still busy,
	// never as idle beside the result of the one before (Beheer, and every
	// wait for "klaar", read the result in the answer that says idle).
	var f destRun
	if b := s.backups; b != nil {
		b.mu.Lock()
		f = *b.run(sl.Key)
		b.mu.Unlock()
	}
	switch sl.Kind {
	case kindFolder:
		set := s.st.BackupFolder(ctx)
		out.Path, out.Since = set.Path, set.At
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
	case kindS3:
		set := s.st.BackupS3(ctx)
		out.Where, out.Since = set.Where, set.At
		if _, err := s.backupTargetFor(ctx, sl.Key); err != nil {
			out.Error = backupCode(err)
		} else {
			out.Ready, out.Connected = true, true
		}
	case kindMachine:
		out.Name = s.machineNames(ctx)[sl.Key]
		if _, err := s.backupPoolOf(sl.Key); err != nil {
			out.Error = backupCode(err)
		} else {
			out.Ready, out.Connected = true, true
			if h := s.machines.hub(sl.Key); h != nil {
				out.Free = h.Status().BackupFree
			}
		}
	}
	if snaps, err := s.st.DBBackups(ctx, sl.Key); err == nil {
		out.Count = len(snaps)
		for _, x := range snaps {
			out.Stored += x.Bytes
		}
		if len(snaps) > 0 {
			out.Last = &snaps[0]
			out.Good = snaps[0].At
			out.First = snaps[len(snaps)-1].At
		}
	}
	if rows, err := s.st.BackupFiles(ctx, sl.Key); err == nil {
		out.Files = len(rows)
		for _, r := range rows {
			out.FileBytes += r.Bytes
		}
	}
	if objs, err := s.st.BackupObjects(ctx, sl.Key); err == nil {
		for _, o := range objs {
			out.Stored += o.Bytes
		}
	}
	out.Check = s.lastCheck(ctx, sl.Kind, sl.Key)
	if s.backups != nil {
		out.Running, out.Checking, out.Attempt = f.running, f.checking, f.lastAttempt
		if f.running {
			out.Progress = &folderProgress{Done: f.done, Total: f.total, Bytes: f.bytes, TotalBytes: f.totalBytes}
		}
		if out.Error == "" {
			out.Error = f.lastErr
		}
		if unreachable(f.lastErr) {
			out.Ready = false
		}
	}
	out.Stale = s.now().Unix()-out.Good > int64(backupStaleAfter(p).Seconds()) || unreachable(out.Error)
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
	b.run(kindFolder).lastErr, b.run(kindFolder).lastAttempt = "", 0
	b.mu.Unlock()
	s.adminChanged()
	s.destKick(kindFolder)
	writeJSON(w, http.StatusOK, s.backupState(ctx))
}

func (s *server) adminBackupFolderOff(w http.ResponseWriter, r *http.Request) {
	if s.backups == nil {
		writeJSON(w, http.StatusOK, s.backupState(r.Context()))
		return
	}
	b := s.backups
	b.mu.Lock()
	busy := b.run(kindFolder).running || b.run(kindFolder).checking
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
	*b.run(kindFolder) = destRun{}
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
	if !s.destKick(kindFolder) {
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
	if !s.destCheckKick(kindFolder) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "a backup is running", "reason": "busy", "status": s.backupState(ctx)})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"status": s.backupState(ctx)})
}
