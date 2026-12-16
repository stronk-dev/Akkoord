// Package recstore stores complete recording originals. The incomplete
// upload, ffmpeg scratch files and derived cache always stay on disk.
package recstore

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type Storage interface {
	Put(context.Context, string, io.Reader, int64, string) error
	// Seek followed by Read maps to a Range request on an object store.
	Get(context.Context, string) (io.ReadSeekCloser, error)
	Stat(context.Context, string) (int64, error)
	Delete(context.Context, string) error
	List(context.Context) ([]string, error)
}

type Local string

func valid(k string) bool            { return len(k) > 0 && k[0] != '.' && !strings.ContainsAny(k, "/\\") }
func (l Local) path(k string) string { return filepath.Join(string(l), k) }
func (l Local) Get(_ context.Context, k string) (io.ReadSeekCloser, error) {
	if !valid(k) {
		return nil, os.ErrInvalid
	}
	return os.Open(l.path(k))
}
func (l Local) Stat(_ context.Context, k string) (int64, error) {
	if !valid(k) {
		return 0, os.ErrInvalid
	}
	st, err := os.Stat(l.path(k))
	if err != nil {
		return 0, err
	}
	return st.Size(), nil
}
func (l Local) Delete(_ context.Context, k string) error {
	if !valid(k) {
		return os.ErrInvalid
	}
	err := os.Remove(l.path(k))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
func (l Local) List(ctx context.Context) ([]string, error) {
	files, err := os.ReadDir(string(l))
	var out []string
	for _, f := range files {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if !f.IsDir() && valid(f.Name()) {
			out = append(out, f.Name())
		}
	}
	return out, err
}

// Put installs a local original only after a fully flushed write.
func (l Local) Put(ctx context.Context, k string, r io.Reader, size int64, _ string) error {
	if !valid(k) {
		return os.ErrInvalid
	}
	f, err := os.CreateTemp(string(l), ".copy-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	n, err := io.Copy(f, r)
	if err == nil && n != size {
		err = io.ErrUnexpectedEOF
	}
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return os.Rename(f.Name(), l.path(k))
}
