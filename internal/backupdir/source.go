package backupdir

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

// Source is where a restore reads sealed backups from, key by key: a
// folder on this host (a backup folder, or a copy of a machine's backups/
// folder or of the bucket's akkoord/backups/ prefix), the bucket itself
// (FromStore) or a machine sending its backups/ folder over the link. A
// snapshot is read under its akb- key, a file under ObjectKey(id).
type Source interface {
	// Check reports whether the source holds backups of this key, as far
	// as it can tell before opening a snapshot (a store without a marker
	// says nothing; the snapshot then refuses another key).
	Check(ctx context.Context, k dbbackup.Key) error
	// Snapshots lists the snapshots, newest first.
	Snapshots(ctx context.Context) ([]Snapshot, error)
	// Open reads one sealed file whole; a missing one is fs.ErrNotExist.
	Open(ctx context.Context, key string) (io.ReadCloser, error)
}

// StoreMarker names the object in a store (the bucket's backups prefix)
// that holds the backup.key's id (Key.ID), written by the first backup.
const StoreMarker = "akkoord-backup-marker"

// Folder reads a folder on this host.
func Folder(path string) Source { return folderSource(path) }

type folderSource string

func (f folderSource) Check(_ context.Context, k dbbackup.Key) error {
	path := string(f)
	if !filepath.IsAbs(path) || !isDir(path) {
		return ErrMissing
	}
	if !copiedStore(path) {
		return Check(path, k)
	}
	// A copy of a store: the bucket's marker when it came along, else the
	// snapshot itself decides.
	if b, err := os.ReadFile(storeFile(path, StoreMarker)); err == nil && strings.TrimSpace(string(b)) != k.ID() {
		return ErrOtherKey
	}
	return nil
}

func (f folderSource) Snapshots(context.Context) ([]Snapshot, error) { return Snapshots(string(f)) }

func (f folderSource) Open(_ context.Context, key string) (io.ReadCloser, error) {
	path := string(f)
	if id, ok := strings.CutPrefix(key, "ako-"); ok {
		if !validObj.MatchString(id) {
			return nil, fs.ErrNotExist
		}
		return os.Open(objectFile(path, id))
	}
	if !validKey.MatchString(key) {
		return nil, fs.ErrNotExist
	}
	return os.Open(snapshotFile(path, key))
}

// copiedStore: path is a copy of a machine's backups/ folder or of the
// bucket's prefix (no db/ folder, and a snapshot or the marker in it). An
// empty folder is not one: it is a backup disk that is not mounted.
func copiedStore(path string) bool {
	if !machineStore(path) {
		return false
	}
	if _, err := os.Stat(storeFile(path, StoreMarker)); err == nil {
		return true
	}
	snaps, err := Snapshots(path)
	return err == nil && len(snaps) > 0
}

// Store is the part of an object store a restore reads: the bucket's
// backups prefix (recstore.S3) answers it.
type Store interface {
	List(ctx context.Context) ([]string, error)
	Stat(ctx context.Context, key string) (int64, error)
	Get(ctx context.Context, key string) (io.ReadSeekCloser, error)
}

// FromStore reads an object store directly: nothing is copied first.
func FromStore(s Store) Source { return storeSource{s} }

type storeSource struct{ s Store }

func (s storeSource) Check(ctx context.Context, k dbbackup.Key) error {
	r, err := s.s.Get(ctx, StoreMarker)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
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
		return ErrOtherKey
	}
	return nil
}

func (s storeSource) Snapshots(ctx context.Context) ([]Snapshot, error) {
	keys, err := s.s.List(ctx)
	if err != nil {
		return nil, err
	}
	var out []Snapshot
	for _, key := range keys {
		if !validKey.MatchString(key) {
			continue
		}
		n, err := s.s.Stat(ctx, key)
		if err != nil {
			return nil, err
		}
		out = append(out, Snapshot{Key: key, Bytes: n})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key > out[j].Key })
	return out, nil
}

func (s storeSource) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	return s.s.Get(ctx, key)
}

// RestoreFrom is RestoreWith for any source: snapshot key (the newest
// when "") into dir, every file checked against its SHA-256.
func RestoreFrom(ctx context.Context, src Source, k dbbackup.Key, key, dir string, latest int, progress func(done, total int)) (Restored, error) {
	var out Restored
	if key == "" {
		snaps, err := src.Snapshots(ctx)
		if err != nil {
			return out, err
		}
		if len(snaps) == 0 {
			return out, fmt.Errorf("%w: no snapshot", os.ErrNotExist)
		}
		key = snaps[0].Key
	}
	if !validKey.MatchString(key) {
		return out, fmt.Errorf("%w: no snapshot %q", os.ErrNotExist, key)
	}
	f, err := src.Open(ctx, key)
	if err != nil {
		return out, err
	}
	m, err := dbbackup.Restore(f, k, dir)
	f.Close()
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
		if err := restoreObjectFrom(ctx, src, k, o, dst); err != nil {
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

func restoreObjectFrom(ctx context.Context, src Source, k dbbackup.Key, o dbbackup.Object, dst string) error {
	r, err := src.Open(ctx, ObjectKey(o.ID))
	if err != nil {
		return err
	}
	defer r.Close()
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	n, sum, err := dbbackup.OpenObject(r, k, f)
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
