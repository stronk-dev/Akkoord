package server

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"os"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Always read by the installed placement, including during a policy change.
// A replacement bucket is never an alias for the original target.
func (s *server) openParts(ctx context.Context, p store.PartSet) (io.ReadSeekCloser, error) {
	local := func() (io.ReadSeekCloser, error) { return s.localStore().Get(ctx, p.Key) }
	remote := func() (io.ReadSeekCloser, error) {
		if s.remote == nil || s.target != p.Target {
			return nil, os.ErrNotExist
		}
		return s.remote.Get(ctx, p.Key)
	}
	switch p.Policy {
	case "local":
		return local()
	case "s3":
		return remote()
	case "local+s3":
		if f, err := local(); err == nil {
			return f, nil
		}
		return remote()
	case "s3+local":
		if f, err := remote(); err == nil {
			return f, nil
		}
		return local()
	}
	return nil, os.ErrNotExist
}

// A placement change uses the same verified install as a new model, keeping
// the previous generation readable until the entire set has been copied.
func (s *server) moveParts(ctx context.Context, q *job) error {
	p, err := s.st.Parts(ctx, q.ws, q.Recording, 0)
	if err != nil {
		return err
	}
	if p.Key == "" || p.Policy == p.WantedPolicy {
		return nil
	}
	f, err := s.openParts(ctx, p)
	if err != nil {
		return err
	}
	defer f.Close()
	return s.saveParts(ctx, p, f)
}

func (s *server) saveParts(ctx context.Context, p store.PartSet, f io.ReadSeeker) error {
	previous := p.Key
	p.Key, p.Policy, p.Target = rand.Text(), p.WantedPolicy, ""
	var targets []recstore.Storage
	if strings.Contains(p.Policy, "local") {
		if err := s.roomFor(p.Bytes); err != nil {
			return err
		}
		targets = append(targets, s.localStore())
	}
	if strings.Contains(p.Policy, "s3") {
		if s.remote == nil || s.target == "" {
			return errors.New("S3 unavailable")
		}
		p.Target = s.target
		targets = append(targets, s.remote)
	}
	if len(targets) == 0 {
		return errors.New("invalid storage policy")
	}
	if err := s.st.ReserveParts(ctx, p); err != nil {
		return err
	}
	for _, t := range targets {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return err
		}
		if err := t.Put(ctx, p.Key, f, p.Bytes, p.Digest); err != nil {
			return err
		}
		sum, err := checksum(ctx, t, p.Key, p.Bytes)
		if err != nil {
			return err
		}
		if sum != p.Digest {
			return errChecksum
		}
	}
	if err := s.st.InstallParts(ctx, p, previous); err != nil {
		return err
	}
	if previous != "" {
		s.cleanRetiredParts(ctx, true)
	}
	return nil
}

// Local-only sweeps are safe on request paths. Object-store cleanup runs
// in the background. Failed deletes remain queued, including on band purge.
func (s *server) cleanRetiredParts(ctx context.Context, remote bool) {
	if s.recDir == "" {
		return
	}
	target := ""
	if remote && s.remote != nil {
		target = s.target
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	retired, err := s.st.RetiredParts(ctx, target)
	if err != nil {
		return
	}
	for _, p := range retired {
		if ctx.Err() != nil {
			return
		}
		err := s.localStore().Delete(ctx, p.Key)
		if err == nil && p.Target != "" {
			err = s.remote.Delete(ctx, p.Key)
		}
		_ = s.st.FinishRetiredPart(ctx, p.Key, err == nil)
	}
}
