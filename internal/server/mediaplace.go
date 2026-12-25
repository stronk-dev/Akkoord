package server

// Session photo and video originals on the placement rules (DESIGN §9b,
// "Storage"). Photos follow recordings. Videos have a separate policy per
// server and band. Both share the target (the S3 bucket or the machine holding
// class:recordings, whose store is one pool of opaque keys), the same
// read-back verification and the same retirement. Only an original whose
// location was removed (state ready, warn '') ever leaves this server; one
// that could not be cleaned stays in the local media folder. Display
// copies, thumbnails, posters and video copies stay local as a cache, and
// so do uploads in progress.

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// mediaLocal is the local media folder as an object store (keys are the
// original's file names), or nil when media has no local folder.
func (s *server) mediaLocal() recstore.Storage {
	if l, ok := s.media.(localMedia); ok {
		return recstore.Local(l.dir)
	}
	return nil
}

// placeMedia schedules transfers for one item (or all with id 0).
func (j *jobRunner) placeMedia(id int64) {
	if j.s.transfers == nil || j.s.mediaLocal() == nil {
		return
	}
	if err := j.s.st.ScheduleMediaStorage(j.ctx, id); err != nil {
		if j.ctx.Err() == nil {
			slog.Error("scheduling media storage", "err", err)
		}
		return
	}
	j.s.transfers.signal()
}

// mediaOriginal opens a media original wherever its placement keeps it,
// for a caller that has checked access. Never a redirect to the target.
func (s *server) mediaOriginal(ctx context.Context, it store.Media) (io.ReadSeekCloser, error) {
	name := mOrig(it.ID, it.Ext)
	local := func() (io.ReadSeekCloser, error) { return s.media.Open(name) }
	l := s.mediaLocal()
	if l == nil {
		return local()
	}
	p, err := s.st.MediaPlacement(ctx, it.ID)
	if err != nil {
		return nil, err
	}
	if p.Target == store.FWTarget && p.Remote {
		if p.Local {
			if f, e := local(); e == nil {
				return f, nil
			}
		}
		tmp, e := s.stageMedia(ctx, p)
		if e != nil {
			return nil, recstore.ErrUnavailable
		}
		f, e := os.Open(tmp)
		os.Remove(tmp)
		return f, e
	}
	remote := s.storeAt(p.Target)
	if p.Key == "" || !p.Remote || remote == nil {
		if p.Local {
			return local()
		}
		if p.Remote || isVaultTarget(p.Target) {
			return nil, recstore.ErrUnavailable
		}
		return nil, os.ErrNotExist
	}
	preferLocal := p.Local && (isVaultTarget(p.Target) || strings.HasPrefix(p.Policy, "local"))
	if preferLocal {
		if f, err := local(); err == nil {
			return f, nil
		} else if errors.Is(err, os.ErrNotExist) && s.st.MissingLocalMedia(ctx, it.ID, p.Key) == nil {
			s.jobs.placeMedia(it.ID)
		}
	}
	f, err := remote.Get(ctx, p.Key)
	if err != nil && p.Local && !preferLocal {
		fallback, localErr := local()
		if localErr == nil && errors.Is(err, os.ErrNotExist) && s.st.MissingRemoteMedia(ctx, it.ID, p.Key) == nil {
			s.jobs.placeMedia(it.ID)
		}
		return fallback, localErr
	}
	return f, err
}

// mediaSource is a local path of the original for ffmpeg: the original
// itself, or a verified scratch copy from the target when it lives only
// there. done removes the scratch copy.
func (s *server) mediaSource(ctx context.Context, it store.Media) (path string, done func(), err error) {
	path = s.media.Path(mOrig(it.ID, it.Ext))
	if _, err = os.Stat(path); err == nil || s.mediaLocal() == nil {
		return path, func() {}, err
	}
	p, perr := s.st.MediaPlacement(ctx, it.ID)
	if perr != nil || !p.Remote {
		return path, func() {}, err
	}
	tmp, err := s.stageMedia(ctx, p)
	if err != nil {
		return "", func() {}, err
	}
	return tmp, func() { os.Remove(tmp) }, nil
}

// stageMedia copies a verified remote original to an unguessable scratch
// name in the media folder and checks it before anyone uses it.
func (s *server) stageMedia(ctx context.Context, p store.MediaPlacement) (string, error) {
	l := s.mediaLocal()
	if !p.Remote || p.Target != store.FWTarget && s.storeAt(p.Target) == nil || l == nil {
		return "", os.ErrNotExist
	}
	if free, ok := s.media.Free(); ok && free < uint64(p.Size)+diskReserve {
		return "", errDiskFull
	}
	var f io.ReadCloser
	var err error
	if p.Target == store.FWTarget {
		f, err = s.fwDownload(ctx, p)
	} else {
		f, err = s.storeAt(p.Target).Get(ctx, p.Key)
	}
	if err != nil {
		return "", err
	}
	defer f.Close()
	key := "restore-" + rand.Text() + ".tmp"
	if err = l.Put(ctx, key, io.LimitReader(f, p.Size+1), p.Size, p.Digest); err != nil {
		return "", err
	}
	path := s.media.Path(key)
	if sum, err := checksum(ctx, l, key, p.Size); err != nil || sum != p.Digest {
		os.Remove(path)
		return "", errChecksum
	}
	return path, nil
}

// runMediaStorage brings one media original in line with its policy, like
// runOriginalStorage: hash and upload the same open file, read the copy
// back, and only then retire the other side. A missing or corrupt local
// original never overwrites a verified copy; it is restored from it.
func (s *server) runMediaStorage(ctx context.Context, q *job) error {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Hour)
	defer cancel()
	l := s.mediaLocal()
	if l == nil {
		return errGone
	}
	it, err := s.st.MediaForJob(ctx, q.ws, q.media)
	if errors.Is(err, store.ErrNotFound) {
		return errGone
	}
	if err != nil {
		return err
	}
	// The location rule: only a cleaned, ready original is ever placed.
	if it.State != "ready" || it.Warn != "" {
		return errGone
	}
	p, err := s.st.MediaPlacement(ctx, it.ID)
	if err != nil {
		return err
	}
	if p.Key != "" && s.storeAt(p.Target) == nil {
		return errTarget
	}
	// A copy in a store the choice no longer names moves (stores.go).
	if p.Key != "" && p.Policy != "local" && !s.acceptsTarget(p.Store, p.Target) {
		if err := s.rehomeMedia(ctx, it, &p); err != nil {
			return err
		}
	}
	if p.Local && p.Remote && dualPolicy(p.Policy) || p.Remote && !p.Local && p.Policy == "s3" {
		return nil
	}
	if p.Policy == "local" && p.Key == "" {
		return nil
	}
	if p.Key != "" && p.Policy != "local" && !p.Remote {
		if err := s.probeMirror(ctx, p.Target, p.Key); err != nil {
			return err
		}
	}
	key := mOrig(it.ID, it.Ext)
	f, err := l.Get(ctx, key)
	var sum string
	var size int64
	if err == nil {
		defer f.Close()
		if size, err = f.Seek(0, io.SeekEnd); err == nil {
			if _, err = f.Seek(0, io.SeekStart); err == nil {
				sum, err = digest(f, size)
			}
		}
	}
	if err != nil || p.Digest != "" && (sum != p.Digest || size != p.Size) {
		if !p.Remote {
			return errChecksum
		}
		if p.Policy == "s3" {
			verified, e := checksum(ctx, s.storeAt(p.Target), p.Key, p.Size)
			if e != nil {
				return e
			}
			if verified != p.Digest {
				return errChecksum
			}
			p.Local = false
			return s.st.UpdateMediaCopy(ctx, it.ID, p, func() error { return l.Delete(ctx, key) })
		}
		// Restore: the local original went missing or changed.
		tmp, err := s.stageMedia(ctx, p)
		if err != nil {
			return err
		}
		defer os.Remove(tmp)
		p.Local = true
		return s.st.UpdateMediaCopy(ctx, it.ID, p, func() error { return installSynced(tmp, s.media.Path(key)) })
	}
	p.Local = true
	if p.Policy == "local" {
		return s.st.UpdateMediaCopy(ctx, it.ID, p, nil)
	}
	newKey := p.Key == ""
	if newKey {
		p.Key, p.Digest, p.Target, p.Size, p.Ext = rand.Text(), sum, s.pickTarget(p.Store, size), size, it.Ext
		if err := s.st.ReserveMediaCopy(ctx, q.ws, it.ID, p); err != nil {
			return err
		}
	}
	if !p.Remote {
		if err = s.mirror(ctx, p.Target, p.Key, f, p.Size, p.Digest, !newKey); err != nil {
			return err
		}
	} else {
		remoteSum, err := checksum(ctx, s.storeAt(p.Target), p.Key, p.Size)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				if e := s.st.MissingRemoteMedia(ctx, it.ID, p.Key); e != nil {
					return e
				}
			}
			return err
		}
		if remoteSum != p.Digest {
			return errChecksum
		}
	}
	p.Remote = true
	if err = s.st.UpdateMediaCopy(ctx, it.ID, p, nil); err != nil {
		return err
	}
	if p.Policy != "s3" {
		return nil
	}
	p.Local = false
	return s.st.UpdateMediaCopy(ctx, it.ID, p, func() error { return l.Delete(ctx, key) })
}

// rehomeMedia frees a media original from a store the choice no longer
// names, like rehomeOriginal: this server's verified original first, then
// the old copy retired for the cleanup.
func (s *server) rehomeMedia(ctx context.Context, it store.Media, p *store.MediaPlacement) error {
	l := s.mediaLocal()
	key := mOrig(it.ID, it.Ext)
	good := false
	if p.Local {
		if sum, err := checksum(ctx, l, key, p.Size); err == nil && sum == p.Digest {
			good = true
		}
	}
	if !good {
		if !p.Remote {
			return errChecksum
		}
		tmp, err := s.stageMedia(ctx, *p)
		if err != nil {
			return err
		}
		defer os.Remove(tmp)
		p.Local = true
		if err := s.st.UpdateMediaCopy(ctx, it.ID, *p, func() error { return installSynced(tmp, s.media.Path(key)) }); err != nil {
			return err
		}
	}
	if err := s.st.RetireMediaCopy(ctx, it.ID, p.Key); err != nil {
		return err
	}
	p.Key, p.Target, p.Digest, p.Remote, p.Local = "", "", "", false, true
	return nil
}

// cleanRetiredMedia removes retired copies from each store. A policy
// retirement waits until the local original checks out; a deleted item's
// copy has nothing left to protect.
func (s *server) cleanRetiredMedia(ctx context.Context) {
	l := s.mediaLocal()
	if l == nil || s.remote == nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	for _, target := range s.storeTargets() {
		s.cleanRetiredMediaOn(ctx, l, target)
	}
}

func (s *server) cleanRetiredMediaOn(ctx context.Context, l recstore.Storage, target string) {
	st := s.storeAt(target)
	keys, err := s.st.RetiredMediaCopies(ctx, target)
	if err != nil || st == nil {
		return
	}
	for _, key := range keys {
		if ctx.Err() != nil {
			return
		}
		if !s.st.BeginMediaRetirement(ctx, target, key.Key) {
			continue
		}
		if key.ID != 0 {
			sum, err := checksum(ctx, l, filepath.Base(mOrig(key.ID, key.Ext)), key.Size)
			if err != nil || sum != key.Digest {
				// A later policy change may have placed it again under a new key.
				p, e := s.st.MediaPlacement(ctx, key.ID)
				next := s.storeAt(p.Target)
				if e != nil || !p.Remote || p.Key == key.Key || next == nil || p.Digest != key.Digest {
					continue
				}
				if got, e := checksum(ctx, next, p.Key, key.Size); e != nil || got != key.Digest {
					continue
				}
			}
		}
		if err := st.Delete(ctx, key.Key); err == nil {
			_ = s.st.ForgetRetiredMedia(ctx, target, key.Key)
		}
	}
}
