// Package restore brings a backup folder back into a server's own place
// (DESIGN §9, "Restoring into place"): the database at its -data path, the
// key files next to it, the recordings and media files in their folders.
// The CLI (`akkoord admin backup restore -dir … -in-place`) and the first
// start page of a fresh server (/herstel) both use it.
//
// A restore never overwrites a server in use. The place must be empty, or
// hold only what a first start makes: a database with no band, no account
// and no machine, and perhaps fresh key files. Those are moved aside into
// a folder next to the database, never deleted. The backup is first
// restored and checked in a staging folder next to the database (the same
// disk, so moving it into place is a rename); only a complete, verified
// copy is moved into place.
package restore

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/recovery"
)

// StagingName is the staging folder next to the database.
const StagingName = ".akkoord-restore"

// MarkerName is written next to the database after a restore into place;
// the next start reads and removes it (server: "restored from …").
const MarkerName = "restored.json"

// keyNames are the files next to the database a restore writes.
var keyNames = []string{dbbackup.KeyFile, "provider.key", "storage"}

// ErrInUse: the place holds a server in use (bands, accounts, machines or
// files) and is never overwritten.
var ErrInUse = errors.New("this server already holds data")

// Place is where a server keeps its data: the -data, -recordings and
// -media paths, absolute.
type Place struct {
	DB         string
	Recordings string
	Media      string
}

// NewPlace fills the default folders next to the database, as the server
// does.
func NewPlace(db, recordings, media string) (Place, error) {
	db, err := filepath.Abs(db)
	if err != nil {
		return Place{}, err
	}
	if recordings == "" {
		recordings = filepath.Join(filepath.Dir(db), "recordings")
	}
	if media == "" {
		media = filepath.Join(filepath.Dir(db), "media")
	}
	p := Place{DB: db}
	if p.Recordings, err = filepath.Abs(recordings); err != nil {
		return p, err
	}
	p.Media, err = filepath.Abs(media)
	return p, err
}

// Data is the folder of the database (the key files live here).
func (p Place) Data() string { return filepath.Dir(p.DB) }

// Staging is the staging folder.
func (p Place) Staging() string { return filepath.Join(p.Data(), StagingName) }

// InUse explains why a place may not be restored into.
type InUse struct {
	Bands, Accounts, Machines int
	Files                     []string // recordings or media files, a few
	Keys                      []string // key files without a fresh database
}

func (u *InUse) Error() string {
	var why []string
	if u.Bands+u.Accounts+u.Machines > 0 {
		why = append(why, fmt.Sprintf("the database has %d bands, %d accounts and %d machines", u.Bands, u.Accounts, u.Machines))
	}
	if len(u.Files) > 0 {
		why = append(why, "files are already there: "+strings.Join(u.Files, ", "))
	}
	if len(u.Keys) > 0 {
		why = append(why, "key files are there without a database: "+strings.Join(u.Keys, ", "))
	}
	return ErrInUse.Error() + ": " + strings.Join(why, "; ")
}

func (u *InUse) Unwrap() error { return ErrInUse }

// Counts reads how many bands, accounts and linked machines a database
// holds (read-only). A missing table counts as none.
func Counts(ctx context.Context, path string) (bands, accounts, machines int, err error) {
	conn, err := sql.Open("sqlite", "file:"+path+"?mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return 0, 0, 0, err
	}
	defer conn.Close()
	count := func(q string) (int, error) {
		var n int
		err := conn.QueryRowContext(ctx, q).Scan(&n)
		if err != nil && strings.Contains(err.Error(), "no such table") {
			return 0, nil
		}
		return n, err
	}
	if bands, err = count(`SELECT count(*) FROM workspaces`); err != nil {
		return
	}
	if accounts, err = count(`SELECT count(*) FROM accounts`); err != nil {
		return
	}
	machines, err = count(`SELECT count(*) FROM machines WHERE transport <> 'builtin' AND state <> 'revoked'`)
	return
}

// Check reports what a restore would move aside: nothing for an empty
// place, the first start's database and key files for a fresh one. A place
// in use is an *InUse error.
func (p Place) Check(ctx context.Context) (aside []string, err error) {
	use := &InUse{}
	fresh, used := false, false
	if _, err := os.Stat(p.DB); err == nil {
		b, a, m, err := Counts(ctx, p.DB)
		if err != nil {
			return nil, fmt.Errorf("the database at %s does not open: %w", p.DB, err)
		}
		use.Bands, use.Accounts, use.Machines = b, a, m
		fresh, used = b+a+m == 0, b+a+m > 0
		for _, sfx := range []string{"", "-wal", "-shm"} {
			if _, err := os.Stat(p.DB + sfx); err == nil {
				aside = append(aside, p.DB+sfx)
			}
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	for _, n := range keyNames {
		f := filepath.Join(p.Data(), n)
		if _, err := os.Stat(f); err == nil {
			if fresh {
				aside = append(aside, f)
			} else if !used {
				use.Keys = append(use.Keys, n)
			}
		}
	}
	for _, dir := range []string{p.Recordings, p.Media} {
		files, hidden, err := contents(dir, 3)
		if err != nil {
			return nil, err
		}
		use.Files = append(use.Files, files...)
		for _, h := range hidden {
			// A first start may make media/.urlkey; it goes aside with the
			// rest of a fresh install. Without a fresh database it is a key
			// file of a server in use.
			if fresh {
				aside = append(aside, h)
			} else if !used {
				rel, _ := filepath.Rel(filepath.Dir(dir), h)
				use.Keys = append(use.Keys, rel)
			}
		}
	}
	if !fresh && len(aside) > 0 || use.Bands+use.Accounts+use.Machines > 0 || len(use.Files) > 0 || len(use.Keys) > 0 {
		return nil, use
	}
	return aside, nil
}

// contents lists up to n regular files under dir (relative to dir's
// parent) and the hidden files right in dir. A missing dir is empty.
func contents(dir string, n int) (files, hidden []string, err error) {
	err = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if errors.Is(err, fs.ErrNotExist) && path == dir {
			return filepath.SkipAll
		}
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		if filepath.Dir(path) == dir && strings.HasPrefix(d.Name(), ".") {
			hidden = append(hidden, path)
			return nil
		}
		if len(files) < n {
			rel, _ := filepath.Rel(filepath.Dir(dir), path)
			files = append(files, rel)
			return nil
		}
		return filepath.SkipAll
	})
	return files, hidden, err
}

// Source is where a restore comes from: a backup folder (or From: the
// bucket's backups prefix, or a machine sending its backups folder) and
// its key (from backup.key, the recovery file's bundle or the code on the
// sheet).
type Source struct {
	Folder   string
	From     backupdir.Source // read instead of Folder when set
	Key      dbbackup.Key
	Bundle   *recovery.Bundle
	Snapshot string // "" for the newest
}

// Staged is a backup restored and checked in the staging folder.
type Staged struct {
	Place    Place
	Snapshot string
	Manifest dbbackup.Manifest
	Files    int
	Bytes    int64
	Bands    int
	Accounts int
	Machines int
	// Token, when set, goes into the marker: the first start page shows
	// its result only to the browser that asked for the restore.
	Token string
	// Skipped: newer snapshots that were damaged, when the newest was
	// asked for and an older one restored instead (newest first).
	Skipped []string
}

// Stage restores the source into the staging folder (an old one is
// removed first) and checks it: every file against its SHA-256, the
// database with integrity_check and the schema (latest: the newest this
// program knows). progress, when set, hears each file.
func Stage(ctx context.Context, p Place, src Source, latest int, progress func(done, total int)) (Staged, error) {
	st := Staged{Place: p}
	from := src.From
	if from == nil {
		from = backupdir.Folder(src.Folder)
	}
	if err := from.Check(ctx, src.Key); err != nil {
		return st, err
	}
	// The newest, unless one was named. A damaged newest snapshot (or a
	// damaged or missing file it names) is skipped for the one before, so
	// a target that kept older good copies still brings the server back;
	// the page says which were skipped.
	keys := []string{src.Snapshot}
	if src.Snapshot == "" {
		snaps, err := from.Snapshots(ctx)
		if err != nil {
			return st, err
		}
		if len(snaps) == 0 {
			return st, fmt.Errorf("%w: no snapshot in the backup", fs.ErrNotExist)
		}
		keys = keys[:0]
		for _, s := range snaps {
			keys = append(keys, s.Key)
		}
	}
	dir := p.Staging()
	var r backupdir.Restored
	var err error
	for i, key := range keys {
		st.Snapshot = key
		if err = os.RemoveAll(dir); err != nil {
			return st, err
		}
		r, err = backupdir.RestoreFrom(ctx, from, src.Key, key, dir, latest, progress)
		if err == nil {
			break
		}
		os.RemoveAll(dir)
		damaged := errors.Is(err, dbbackup.ErrCorrupt) || errors.Is(err, fs.ErrNotExist)
		if !damaged || i == len(keys)-1 || ctx.Err() != nil {
			return st, err
		}
		st.Skipped = append(st.Skipped, key)
	}
	st.Manifest, st.Files, st.Bytes = r.Manifest, r.Files, r.Bytes
	if src.Bundle != nil {
		// The recovery file's keys where the snapshot did not bring them;
		// a key that differs from the snapshot's own copy stops here.
		if _, err := recovery.Install(*src.Bundle, dir); err != nil {
			os.RemoveAll(dir)
			return st, err
		}
	}
	if err := writeKey(filepath.Join(dir, dbbackup.KeyFile), src.Key); err != nil {
		os.RemoveAll(dir)
		return st, err
	}
	if st.Bands, st.Accounts, st.Machines, err = Counts(ctx, filepath.Join(dir, dbbackup.DBName)); err != nil {
		os.RemoveAll(dir)
		return st, err
	}
	return st, nil
}

// writeKey writes backup.key (base64, 0600) unless the same key is there.
func writeKey(p string, k dbbackup.Key) error {
	if have, err := dbbackup.LoadKey(p, false); err == nil {
		if string(have) == string(k) {
			return nil
		}
		return fmt.Errorf("%s is already there with another key", p)
	}
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	_, err = f.WriteString(base64.StdEncoding.EncodeToString(k) + "\n")
	if e := f.Close(); err == nil {
		err = e
	}
	return err
}

// Marker is what MarkerName holds.
type Marker struct {
	At       int64  `json:"at"`
	Snapshot string `json:"snapshot"`
	Taken    int64  `json:"taken"`
	Version  string `json:"version"`
	Aside    string `json:"aside,omitempty"`
	Machines int    `json:"machines,omitempty"`
	Token    string `json:"token,omitempty"`
}

// Install moves the staged copy into place. The server must not have the
// database open. It checks the place again; a fresh install's files go
// into a folder next to the database (returned), never deleted.
func (st Staged) Install(ctx context.Context, now time.Time) (aside string, err error) {
	p := st.Place
	dir := p.Staging()
	if _, err := os.Stat(filepath.Join(dir, dbbackup.DBName)); err != nil {
		return "", errors.New("restore: nothing staged")
	}
	old, err := p.Check(ctx)
	if err != nil {
		return "", err
	}
	if len(old) > 0 {
		aside = filepath.Join(p.Data(), "replaced-"+now.UTC().Format("20060102T150405Z"))
		if err := os.MkdirAll(aside, 0o700); err != nil {
			return "", err
		}
		for _, f := range old {
			name := strings.NewReplacer(string(filepath.Separator), "_").Replace(strings.TrimPrefix(f, p.Data()+string(filepath.Separator)))
			if err := move(f, filepath.Join(aside, name)); err != nil {
				return aside, err
			}
		}
	}
	// The data folder's own files first, the database last: a server that
	// starts half-way finds no database and starts fresh, never with the
	// wrong keys.
	ents, err := os.ReadDir(dir)
	if err != nil {
		return aside, err
	}
	for _, e := range ents {
		switch n := e.Name(); n {
		case dbbackup.DBName:
		case "recordings":
			err = merge(filepath.Join(dir, n), p.Recordings)
		case "media":
			err = merge(filepath.Join(dir, n), p.Media)
		default:
			if !slices.Contains(keyNames, n) {
				err = fmt.Errorf("restore: unexpected %s in the staging folder", n)
				break
			}
			err = move(filepath.Join(dir, n), filepath.Join(p.Data(), n))
		}
		if err != nil {
			return aside, err
		}
	}
	if err := move(filepath.Join(dir, dbbackup.DBName), p.DB); err != nil {
		return aside, err
	}
	m := Marker{At: now.Unix(), Snapshot: st.Snapshot, Taken: st.Manifest.Created, Version: st.Manifest.Version, Aside: aside, Machines: st.Machines, Token: st.Token}
	b, _ := json.Marshal(m)
	if err := os.WriteFile(filepath.Join(p.Data(), MarkerName), b, 0o600); err != nil {
		return aside, err
	}
	return aside, os.RemoveAll(dir)
}

// ReadMarker reads and removes the marker of a restore into place.
func ReadMarker(data string) (Marker, bool) {
	var m Marker
	p := filepath.Join(data, MarkerName)
	b, err := os.ReadFile(p)
	if err != nil || json.Unmarshal(b, &m) != nil {
		return m, false
	}
	os.Remove(p)
	return m, true
}

// merge moves every file under src into dst (which may exist, without
// these files).
func merge(src, dst string) error {
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		return move(path, filepath.Join(dst, rel))
	})
}

// move renames, or copies and removes across disks. It never replaces a
// file that is there.
func move(src, dst string) error {
	if _, err := os.Lstat(dst); err == nil {
		return fmt.Errorf("restore: %s is already there", dst)
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	if info.IsDir() {
		if err := merge(src, dst); err != nil {
			return err
		}
		return os.RemoveAll(src)
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if e := out.Sync(); err == nil {
		err = e
	}
	if e := out.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(dst)
		return err
	}
	return os.Remove(src)
}
