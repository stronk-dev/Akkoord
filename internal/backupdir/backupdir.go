// Package backupdir keeps sealed backups in a folder on the app host (DESIGN
// §9, "Backups to a folder"): a second disk, a USB disk or a NAS share
// mounted there. Everything in it is sealed under backup.key, which stays
// next to the database and never goes into the folder.
//
//	<folder>/.akkoord-backup         marker: format and the key's pool id
//	<folder>/db/<key>.akbak          sealed database snapshots (dbbackup)
//	<folder>/files/<xx>/<id>.akobj   recordings and media files, each sealed
//	                                 on its own, named by Key.ObjectID
//
// A machine with the duty class:backups keeps the same sealed files in the
// backups/ folder of its store, flat and each behind the store's own header
// (which dbbackup skips):
//
//	<store>/backups/akb-….object     sealed database snapshots
//	<store>/backups/ako-<id>.object  recordings and media files (ObjectKey)
//	akkoord/backups/akb-…, ako-<id>   the same in an S3 bucket (a downloaded
//	                                 copy of that prefix restores the same way)
//
// Snapshots and Restore read both layouts, so a copy of that folder and
// backup.key restore everything without a running server.
//
// The marker is written once, when the admin picks the folder. Every later
// run first checks it is there with this key's pool id, so a disk that is
// not mounted (an empty mount point on the root disk) is reported and never
// written to. A snapshot's manifest lists the objects it needs, so a restore
// needs only the folder and backup.key.
package backupdir

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

// Marker is the file that says a folder is this server's backup folder.
const Marker = ".akkoord-backup"

var (
	// ErrMissing: the folder does not exist (or is not a folder).
	ErrMissing = errors.New("backup folder is not there")
	// ErrNotMounted: the folder exists without the marker, as an empty
	// mount point does when its disk is not mounted.
	ErrNotMounted = errors.New("backup folder has no Akkoord marker: is its disk mounted?")
	// ErrOtherKey: the folder holds backups made with another backup.key.
	ErrOtherKey = errors.New("backup folder belongs to another backup.key")
)

type marker struct {
	Format  int    `json:"format"`
	Pool    string `json:"pool"`
	Created int64  `json:"created"`
}

func isDir(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && fi.IsDir()
}

// Check reports whether path is this key's backup folder, ready to write.
// It never creates anything.
func Check(path string, k dbbackup.Key) error {
	if !filepath.IsAbs(path) || !isDir(path) {
		return ErrMissing
	}
	raw, err := os.ReadFile(filepath.Join(path, Marker))
	if errors.Is(err, os.ErrNotExist) {
		return ErrNotMounted
	}
	if err != nil {
		return err
	}
	var m marker
	if json.Unmarshal(raw, &m) != nil || m.Format != 1 {
		return ErrNotMounted
	}
	if m.Pool != k.PoolID() {
		return ErrOtherKey
	}
	return nil
}

// Init makes path this key's backup folder. The folder must exist: a mount
// point is never created. A folder that already is this key's is taken as
// it is (its snapshots and objects are reused).
func Init(path string, k dbbackup.Key, now int64) error {
	if !filepath.IsAbs(path) || !isDir(path) {
		return ErrMissing
	}
	switch err := Check(path, k); {
	case err == nil:
	case errors.Is(err, ErrNotMounted):
		b, _ := json.Marshal(marker{Format: 1, Pool: k.PoolID(), Created: now})
		f, err := os.OpenFile(filepath.Join(path, Marker), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return err
		}
		_, err = f.Write(append(b, '\n'))
		if e := f.Sync(); err == nil {
			err = e
		}
		if e := f.Close(); err == nil {
			err = e
		}
		if err != nil {
			os.Remove(filepath.Join(path, Marker))
			return err
		}
	default:
		return err
	}
	for _, d := range []string{"db", "files"} {
		if err := os.MkdirAll(filepath.Join(path, d), 0o700); err != nil {
			return err
		}
	}
	return nil
}

var (
	validKey = regexp.MustCompile(`^akb-[0-9TZ]{16}-[a-z0-9]{8}$`)
	validObj = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

// SnapshotPath is where a snapshot lives.
func SnapshotPath(path, key string) string { return filepath.Join(path, "db", key+".akbak") }

// ObjectPath is where an object lives.
func ObjectPath(path, id string) string {
	return filepath.Join(path, "files", id[:2], id+".akobj")
}

// ObjectKey names an object in a machine's backups pool.
func ObjectKey(id string) string { return "ako-" + id }

// machineStore: path is a copy of a machine's backups/ folder (no db/
// folder of its own, the store's .object files instead).
func machineStore(path string) bool { return !isDir(filepath.Join(path, "db")) }

func snapshotFile(path, key string) string {
	if machineStore(path) {
		return storeFile(path, key)
	}
	return SnapshotPath(path, key)
}

func objectFile(path, id string) string {
	if machineStore(path) {
		return storeFile(path, ObjectKey(id))
	}
	return ObjectPath(path, id)
}

// storeFile: an object in a copy of a store: "<key>.object" from a
// machine's backups/ folder, or "<key>" as an S3 tool downloads the
// bucket's akkoord/backups/ prefix.
func storeFile(path, key string) string {
	p := filepath.Join(path, key+".object")
	if _, err := os.Stat(p); err != nil {
		if _, err := os.Stat(filepath.Join(path, key)); err == nil {
			return filepath.Join(path, key)
		}
	}
	return p
}

// Snapshot is one sealed database snapshot in the folder.
type Snapshot struct {
	Key   string
	Bytes int64
}

// Snapshots lists the folder's snapshots, newest first (keys carry their
// time, so they sort).
func Snapshots(path string) ([]Snapshot, error) {
	dir, ext := filepath.Join(path, "db"), ".akbak"
	if machineStore(path) {
		dir, ext = path, ".object"
	}
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var out []Snapshot
	for _, e := range ents {
		key, ok := strings.CutSuffix(e.Name(), ext)
		if !ok && ext == ".object" {
			// A copy of the S3 prefix: the bare key.
			key, ok = e.Name(), true
		}
		if !ok || !validKey.MatchString(key) || !e.Type().IsRegular() {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, Snapshot{Key: key, Bytes: fi.Size()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key > out[j].Key })
	return out, nil
}

// NewKey names a snapshot taken at stamp (UTC, 20060102T150405Z).
func NewKey(stamp string) string { return "akb-" + stamp + "-" + strings.ToLower(rand.Text()[:8]) }

// write puts the contents of fill into dst through a temporary file in the
// same folder: synced, checked with check, then renamed into place.
func write(dst string, fill func(io.Writer) error, check func(string) error) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	tmp := dst + ".part"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	err = fill(f)
	if e := f.Sync(); err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		err = check(tmp)
	}
	if err == nil {
		err = os.Rename(tmp, dst)
	}
	if err != nil {
		os.Remove(tmp)
	}
	return err
}

// PutSnapshot copies a sealed snapshot file into the folder and reads it
// back against its size and SHA-256.
func PutSnapshot(path, key, src string, size int64, sum string) error {
	if !validKey.MatchString(key) {
		return fmt.Errorf("backup: bad snapshot key %q", key)
	}
	return write(SnapshotPath(path, key), func(w io.Writer) error {
		f, err := os.Open(src)
		if err != nil {
			return err
		}
		defer f.Close()
		_, err = io.Copy(w, f)
		return err
	}, func(tmp string) error {
		n, s, err := dbbackup.FileSum(tmp)
		if err == nil && (n != size || s != sum) {
			err = dbbackup.ErrCorrupt
		}
		return err
	})
}

// PutObject seals the file at src into the folder. It returns the file's
// size, SHA-256 and object id. When the object is already there it is read
// back instead of written again (the same contents, or a folder taken over
// from before); a damaged one is replaced. written says whether it wrote.
func PutObject(path string, k dbbackup.Key, src string) (n int64, sum, id string, written bool, err error) {
	f, err := os.Open(src)
	if err != nil {
		return 0, "", "", false, err
	}
	defer f.Close()
	// Hash first: the id names the object, and an object already there
	// need not be sealed again.
	h := sha256.New()
	if n, err = io.Copy(h, f); err != nil {
		return 0, "", "", false, err
	}
	sum = hex.EncodeToString(h.Sum(nil))
	id = k.ObjectID(sum)
	dst := ObjectPath(path, id)
	if _, err := os.Stat(dst); err == nil && VerifyObject(path, k, id, n, sum) == nil {
		return n, sum, id, false, nil
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, "", "", false, err
	}
	err = write(dst, func(w io.Writer) error {
		m, s, err := dbbackup.SealObject(w, k, f)
		if err == nil && (m != n || s != sum) {
			err = errors.New("backup: the file changed while it was copied")
		}
		return err
	}, func(tmp string) error { return verifyFile(tmp, k, n, sum) })
	return n, sum, id, err == nil, err
}

func verifyFile(p string, k dbbackup.Key, size int64, sum string) error {
	f, err := os.Open(p)
	if err != nil {
		return err
	}
	defer f.Close()
	n, s, err := dbbackup.OpenObject(f, k, io.Discard)
	if err == nil && (n != size || s != sum) {
		err = dbbackup.ErrCorrupt
	}
	return err
}

// VerifyObject opens an object and checks its contents against size and
// SHA-256. A missing object is os.ErrNotExist.
func VerifyObject(path string, k dbbackup.Key, id string, size int64, sum string) error {
	if !validObj.MatchString(id) {
		return dbbackup.ErrCorrupt
	}
	return verifyFile(ObjectPath(path, id), k, size, sum)
}

// DeleteObject removes an object (gone already is fine).
func DeleteObject(path, id string) error {
	if !validObj.MatchString(id) {
		return nil
	}
	err := os.Remove(ObjectPath(path, id))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// DeleteSnapshot removes a snapshot (gone already is fine).
func DeleteSnapshot(path, key string) error {
	if !validKey.MatchString(key) {
		return nil
	}
	err := os.Remove(SnapshotPath(path, key))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// Classes are the folders a backup's files go back into.
var Classes = []string{"recordings", "media"}

// SafeName reports whether name may be written under a class folder on
// restore: relative, clean, slash-separated, no hidden or parent parts.
func SafeName(name string) bool {
	if name == "" || len(name) > 512 || strings.Contains(name, "\\") || !filepath.IsLocal(filepath.FromSlash(name)) {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || strings.HasPrefix(part, ".") {
			return false
		}
	}
	return true
}

// Restored is what Restore wrote.
type Restored struct {
	Manifest dbbackup.Manifest
	Files    int
	Bytes    int64
}

// Restore restores snapshot key (the newest when "") from the folder, or a
// copy of a machine's backups/ folder, into
// dir, which must be empty or new: the database and the key files as in
// dbbackup.Restore, and every recordings and media file under
// dir/recordings and dir/media. Each file is checked against its SHA-256
// and the database with dbbackup.Verify (latest: the newest schema this
// program knows). backup.key itself is not in the folder.
func Restore(ctx context.Context, path string, k dbbackup.Key, key, dir string, latest int) (Restored, error) {
	return RestoreWith(ctx, path, k, key, dir, latest, nil)
}

// RestoreWith is Restore; progress, when set, hears each restored file
// (done of total).
func RestoreWith(ctx context.Context, path string, k dbbackup.Key, key, dir string, latest int, progress func(done, total int)) (Restored, error) {
	var out Restored
	if key == "" {
		snaps, err := Snapshots(path)
		if err != nil {
			return out, err
		}
		if len(snaps) == 0 {
			return out, fmt.Errorf("%w: no snapshot in %s", os.ErrNotExist, path)
		}
		key = snaps[0].Key
	}
	if !validKey.MatchString(key) {
		return out, fmt.Errorf("%w: no snapshot %q", os.ErrNotExist, key)
	}
	f, err := os.Open(snapshotFile(path, key))
	if err != nil {
		return out, err
	}
	defer f.Close()
	m, err := dbbackup.Restore(f, k, dir)
	out.Manifest = m
	if err != nil {
		return out, err
	}
	if err := dbbackup.Verify(ctx, dir, m, latest); err != nil {
		return out, err
	}
	for _, o := range m.Objects {
		if ctx.Err() != nil {
			return out, ctx.Err()
		}
		if !SafeName(o.Name) || (o.Class != "recordings" && o.Class != "media") || !validObj.MatchString(o.ID) {
			return out, fmt.Errorf("%w: bad file entry %q", dbbackup.ErrCorrupt, o.Name)
		}
		dst := filepath.Join(dir, o.Class, filepath.FromSlash(o.Name))
		if err := restoreObject(path, k, o, dst); err != nil {
			return out, fmt.Errorf("%s/%s: %w", o.Class, o.Name, err)
		}
		out.Files++
		out.Bytes += o.Bytes
		if progress != nil {
			progress(out.Files, len(m.Objects))
		}
	}
	return out, nil
}

func restoreObject(path string, k dbbackup.Key, o dbbackup.Object, dst string) error {
	src, err := os.Open(objectFile(path, o.ID))
	if err != nil {
		return err
	}
	defer src.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	n, sum, err := dbbackup.OpenObject(src, k, f)
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil && (n != o.Bytes || sum != o.SHA256) {
		err = dbbackup.ErrCorrupt
	}
	if err != nil {
		os.Remove(dst)
	}
	return err
}
