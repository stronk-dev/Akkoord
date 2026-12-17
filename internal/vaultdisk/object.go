package vaultdisk

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"io"
	"os"
)

const (
	magic      = "AKVAULT1"
	headerSize = int64(len(magic) + 8 + sha256.Size)
	maxObject  = 1 << 40
	maxChunk   = 1 << 20
	maxWrite   = 4 << 20
	ready      = ".object"
	pending    = ".part"
	creating   = ".creating"
)

// The immutable header travels with the payload. A listing after a crash can
// recover size, digest and resume offset without a database or extended attrs.
type object struct {
	size int64
	sum  [sha256.Size]byte
}

func expected(key string, size int64, digest string) (object, error) {
	o := object{size: size}
	if !validKey.MatchString(key) || size <= 0 || size > maxObject || len(digest) != 2*sha256.Size {
		return object{}, ErrConflict
	}
	if _, err := hex.Decode(o.sum[:], []byte(digest)); err != nil {
		return object{}, ErrConflict
	}
	return o, nil
}

func (o object) header() []byte {
	b := binary.BigEndian.AppendUint64([]byte(magic), uint64(o.size))
	return append(b, o.sum[:]...)
}

// Inspect only the header and logical length. An installed file must be whole.
func inspect(f *os.File, complete bool) (object, int64, error) {
	fi, err := f.Stat()
	if err != nil {
		return object{}, 0, ErrUnavailable
	}
	n := fi.Size() - headerSize
	if n < 0 {
		return object{}, 0, ErrConflict
	}
	var b [headerSize]byte
	if _, err := f.ReadAt(b[:], 0); err != nil {
		return object{}, 0, ErrUnavailable
	}
	o := object{size: int64(binary.BigEndian.Uint64(b[len(magic):]))}
	copy(o.sum[:], b[len(magic)+8:])
	if string(b[:len(magic)]) != magic || o.size <= 0 || o.size > maxObject || n > o.size || complete && n != o.size {
		return object{}, 0, ErrConflict
	}
	return o, n, nil
}

// Independently hash through a new descriptor after the writer closed. A lost
// acknowledgement is retried against the installed object, never overwritten.
func verify(f *os.File, o object) error {
	h := sha256.New()
	n, err := io.Copy(h, io.NewSectionReader(f, headerSize, o.size))
	if err != nil || n != o.size {
		return ErrUnavailable
	}
	if !bytes.Equal(h.Sum(nil), o.sum[:]) {
		return ErrConflict
	}
	return nil
}

// Begin returns the byte offset for the next Write. Always call Commit, even
// when Begin finds a whole payload left behind by an interrupted transaction.
func (d *Disk) Begin(key string, size int64, digest string) (int64, error) {
	o, err := expected(key, size, digest)
	if err != nil {
		return 0, err
	}
	d.writer.Lock()
	defer d.writer.Unlock()
	r, err := d.root()
	if err != nil {
		return 0, err
	}
	defer r.Close()
	for _, suffix := range []string{ready, pending} {
		f, err := regular(r, key+suffix, os.O_RDONLY)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return 0, err
		}
		defer f.Close()
		got, n, err := inspect(f, suffix == ready)
		if err != nil {
			return 0, err
		}
		if got != o {
			return 0, ErrConflict
		}
		if suffix == ready {
			if err := verify(f, o); err != nil {
				return 0, err
			}
		} else if f.Sync() != nil || syncDir(r) != nil {
			// A crash can leave bytes on disk ahead of the last acknowledgement.
			return 0, ErrUnavailable
		}
		return n, nil
	}
	if err := d.reserve(r, size); err != nil {
		return 0, err
	}
	// A crash or ENOSPC in the first few bytes must not expose a short
	// header to inventory or make all future reservations fail. Only the
	// scratch header is disposable. A .part already owns its reservation.
	tmp := key + creating
	if err := discard(r, tmp); err != nil {
		return 0, err
	}
	if err := create(r, tmp, o.header()); err != nil {
		return 0, err
	}
	if err := r.Rename(tmp, key+pending); err != nil {
		return 0, ErrUnavailable
	}
	return 0, syncDir(r)
}

// Write accepts only contiguous bytes. A repeated prefix must be identical,
// including after a broken connection or an interrupted write.
func (d *Disk) Write(key string, off int64, b []byte) (err error) {
	if !validKey.MatchString(key) || off < 0 || len(b) == 0 || len(b) > maxWrite {
		return ErrConflict
	}
	d.writer.Lock()
	defer d.writer.Unlock()
	r, err := d.root()
	if err != nil {
		return err
	}
	defer r.Close()
	f, err := regular(r, key+pending, os.O_RDWR)
	if err != nil {
		return err
	}
	defer func() {
		if e := f.Close(); e != nil && err == nil {
			err = ErrUnavailable
		}
	}()
	o, n, err := inspect(f, false)
	if err != nil {
		return err
	}
	if off > n || int64(len(b)) > o.size-off {
		return ErrConflict
	}
	if overlap := min(n-off, int64(len(b))); overlap > 0 {
		prior := make([]byte, overlap)
		if _, err := f.ReadAt(prior, headerSize+off); err != nil {
			return ErrUnavailable
		}
		if !bytes.Equal(prior, b[:overlap]) {
			return ErrConflict
		}
		b = b[overlap:]
	}
	if len(b) > 0 {
		if free, err := available(r); err != nil || free < int64(len(b)) {
			return ErrUnavailable
		}
		if _, err := f.WriteAt(b, headerSize+n); err != nil {
			return ErrUnavailable
		}
	}
	if f.Sync() != nil {
		return ErrUnavailable
	}
	return nil
}

// Commit verifies even on retry. A failed rename (including EXDEV) leaves a
// complete staged file for the next attempt. An install is acknowledged only
// after syncing the directory containing both names.
func (d *Disk) Commit(key string, size int64, digest string) error {
	o, err := expected(key, size, digest)
	if err != nil {
		return err
	}
	d.writer.Lock()
	defer d.writer.Unlock()
	r, err := d.root()
	if err != nil {
		return err
	}
	defer r.Close()
	f, err := regular(r, key+ready, os.O_RDONLY)
	installed := !errors.Is(err, os.ErrNotExist)
	if !installed {
		f, err = regular(r, key+pending, os.O_RDONLY)
	}
	if err != nil {
		return err
	}
	defer f.Close()
	got, _, err := inspect(f, true)
	if err != nil {
		return err
	}
	if got != o {
		return ErrConflict
	}
	if !installed && f.Sync() != nil {
		return ErrUnavailable
	}
	if err := verify(f, o); err != nil {
		// A corrupt partial can be re-transmitted. Never change published bytes.
		if !installed && errors.Is(err, ErrConflict) {
			if r.Remove(key+pending) != nil || syncDir(r) != nil {
				return ErrUnavailable
			}
		}
		return err
	}
	if !installed && d.rename(r, key+pending, key+ready) != nil {
		return ErrUnavailable
	}
	return d.flush(r)
}

func (d *Disk) Stat(key string) (int64, string, error) {
	if !validKey.MatchString(key) {
		return 0, "", ErrConflict
	}
	r, err := d.root()
	if err != nil {
		return 0, "", err
	}
	defer r.Close()
	f, err := regular(r, key+ready, os.O_RDONLY)
	if err != nil {
		return 0, "", err
	}
	defer f.Close()
	o, _, err := inspect(f, true)
	if err != nil {
		return 0, "", err
	}
	return o.size, hex.EncodeToString(o.sum[:]), nil
}

func (d *Disk) Read(key string, off, n int64) ([]byte, error) {
	if !validKey.MatchString(key) || off < 0 || n <= 0 || n > maxChunk {
		return nil, ErrConflict
	}
	r, err := d.root()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	f, err := regular(r, key+ready, os.O_RDONLY)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	o, _, err := inspect(f, true)
	if err != nil {
		return nil, err
	}
	if off > o.size-n {
		return nil, ErrConflict
	}
	b := make([]byte, n)
	if _, err = f.ReadAt(b, headerSize+off); err != nil {
		return nil, ErrUnavailable
	}
	return b, nil
}

// Delete is explicit and idempotent. Readers that already pinned the file
// keep their descriptor. A later Read must re-open the exact key.
func (d *Disk) Delete(key string) error {
	if !validKey.MatchString(key) {
		return ErrConflict
	}
	d.writer.Lock()
	defer d.writer.Unlock()
	r, err := d.root()
	if err != nil {
		return err
	}
	defer r.Close()
	for _, suffix := range []string{ready, pending, creating} {
		if err := discard(r, key+suffix); err != nil {
			return err
		}
	}
	return syncDir(r)
}

func discard(r *os.Root, name string) error {
	f, err := regular(r, name, os.O_RDONLY)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	f.Close()
	if err = r.Remove(name); err != nil {
		return ErrUnavailable
	}
	return nil
}
