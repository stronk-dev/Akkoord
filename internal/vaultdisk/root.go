// Package vaultdisk stores immutable recording objects for the private storage
// worker. Only the operator configures a path. All requests name opaque keys.
package vaultdisk

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
)

var (
	ErrUnavailable = errors.New("storage unavailable")
	ErrConflict    = errors.New("object or parameter conflict")
	validID        = regexp.MustCompile(`^[a-f0-9]{32}$`)
	validKey       = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,96}$`)
)

const marker = ".akkoord-vault"

// BackupsDir is the subfolder of a machine's store that holds database
// backups, a pool of its own with its own marker. It may exist before the
// store itself is marked, and inventory skips it (it is no object name).
const BackupsDir = "backups"

// CheckPrefix starts the name of the short-lived file a machine writes to
// learn that a folder is writable (its offers on every heartbeat, a folder
// it prepares). Such a probe may sit in a store that is still empty while
// Init marks it, so Init does not count it as content.
const CheckPrefix = ".akkoord-check-"

type Config struct {
	Root, Mount, ID string
	Backing         []string
	Budget          int64 // bytes of payload, including pending objects. Zero means no cap.
}

type Disk struct {
	cfg    Config
	writer sync.Mutex
	rename func(*os.Root, string, string) error
	flush  func(*os.Root) error
}

// Open validates the configuration without requiring an online mount. A worker
// started before the pool is mounted can recover on its very next operation.
func Open(c Config) (*Disk, error) {
	if !validID.MatchString(c.ID) || c.Budget < 0 || !clean(c.Root) {
		return nil, ErrConflict
	}
	c.Backing = slices.Clone(c.Backing)
	slices.Sort(c.Backing)
	if c.Mount != "" || len(c.Backing) > 0 {
		if !clean(c.Mount) || !strings.HasPrefix(c.Root, c.Mount+"/") || len(c.Backing) == 0 {
			return nil, ErrConflict
		}
		for i, path := range c.Backing {
			if !clean(path) || path == c.Mount || i > 0 && c.Backing[i-1] == path {
				return nil, ErrConflict
			}
		}
	}
	return &Disk{cfg: c, rename: (*os.Root).Rename, flush: syncDir}, nil
}

func clean(s string) bool {
	return filepath.IsAbs(s) && filepath.Clean(s) == s && s != "/" && !strings.ContainsAny(s, "\x00\r\n")
}

// Init is the only operation allowed to mark a pre-existing, empty directory.
func Init(c Config) error {
	d, err := Open(c)
	if err != nil {
		return err
	}
	root, err := d.openRoot(true)
	if err != nil {
		return err
	}
	defer root.Close()
	return syncDir(root)
}

func (d *Disk) root() (*os.Root, error) {
	return d.openRoot(false)
}

// Re-open and re-check the marker on every operation. Pin that same directory
// by descriptor so a late unmount can never redirect a write to the OS disk.
func (d *Disk) openRoot(init bool) (*os.Root, error) {
	c := d.cfg
	fi, err := os.Lstat(c.Root)
	if err != nil || !fi.IsDir() || fi.Mode().Perm()&0022 != 0 {
		return nil, ErrUnavailable
	}
	r, err := os.OpenRoot(c.Root)
	if err != nil {
		return nil, ErrUnavailable
	}
	ok := false
	defer func() {
		if !ok {
			r.Close()
		}
	}()
	dir, err := r.Stat(".")
	if err != nil || !os.SameFile(dir, fi) {
		return nil, ErrUnavailable
	}
	// The no-mount mode is reserved for isolated synthetic fixtures.
	identity := "synthetic"
	if c.Mount != "" {
		identity, err = mounts(c, dir)
		if err != nil {
			return nil, ErrUnavailable
		}
	}
	want := []byte(fmt.Sprintf("akkoord-vault-v1 %s %x\n", c.ID, sha256.Sum256([]byte(identity))))
	f, err := regular(r, marker, os.O_RDONLY)
	if init && errors.Is(err, os.ErrNotExist) {
		names, err := namesIn(r)
		names = slices.DeleteFunc(names, func(n string) bool { return n == BackupsDir || strings.HasPrefix(n, CheckPrefix) })
		if err != nil || len(names) != 0 {
			return nil, ErrUnavailable
		}
		if err = create(r, marker, want); err != nil {
			return nil, err
		}
	} else {
		if err != nil {
			return nil, ErrUnavailable
		}
		var b [128]byte
		n, err := io.ReadFull(f, b[:])
		f.Close()
		if !errors.Is(err, io.ErrUnexpectedEOF) || !bytes.Equal(b[:n], want) {
			return nil, ErrUnavailable
		}
	}
	ok = true
	return r, nil
}

func namesIn(r *os.Root) ([]string, error) {
	dir, err := r.Open(".")
	if err != nil {
		return nil, ErrUnavailable
	}
	defer dir.Close()
	names, err := dir.Readdirnames(-1)
	if err != nil {
		return nil, ErrUnavailable
	}
	return names, nil
}

// No symlinks, device nodes or hard links, even within the managed root.
func regular(r *os.Root, name string, flags int) (*os.File, error) {
	fi, err := r.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil, os.ErrNotExist
	}
	if err != nil {
		return nil, ErrUnavailable
	}
	if !fi.Mode().IsRegular() || !singleLink(fi) {
		return nil, ErrConflict
	}
	f, err := r.OpenFile(name, flags, 0)
	if errors.Is(err, os.ErrNotExist) {
		return nil, os.ErrNotExist
	}
	if err != nil {
		return nil, ErrUnavailable
	}
	actual, err := f.Stat()
	if err != nil || !os.SameFile(fi, actual) || !singleLink(actual) {
		f.Close()
		return nil, ErrUnavailable
	}
	return f, nil
}

func create(r *os.Root, name string, data []byte) error {
	f, err := r.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return ErrUnavailable
	}
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err != nil || e != nil {
		return ErrUnavailable
	}
	return syncDir(r)
}

func syncDir(r *os.Root) error {
	dir, err := r.Open(".")
	if err != nil {
		return ErrUnavailable
	}
	err = dir.Sync()
	if e := dir.Close(); err != nil || e != nil {
		return ErrUnavailable
	}
	return nil
}
