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
		remote := s.storeAt(p.Target)
		if remote == nil {
			if isVaultTarget(p.Target) {
				return nil, recstore.ErrUnavailable
			}
			return nil, os.ErrNotExist
		}
		return remote.Get(ctx, p.Key)
	}
	policy := p.Policy
	if isVaultTarget(p.Target) && policy == "s3+local" {
		policy = "local+s3"
	}
	switch policy {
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

func dualPolicy(policy string) bool { return policy == "local+s3" || policy == "s3+local" }

// A placement change uses the same verified install as a new model, keeping
// the previous generation readable until the entire set has been copied.
func (s *server) moveParts(ctx context.Context, q *job) error {
	p, err := s.st.Parts(ctx, q.ws, q.Recording, 0)
	if err != nil {
		return err
	}
	pending := p.Policy == "local" && p.Target != ""
	// A set in a store the band's choice no longer names is written again
	// where it points (stores.go); the old set stays playable until then.
	moved := p.Policy != "local" && p.Target != "" && !s.acceptsTarget(p.Store, p.Target)
	if p.Key == "" || p.Policy == p.WantedPolicy && !pending && !moved {
		return nil
	}
	f, err := s.openParts(ctx, p)
	if err != nil {
		return err
	}
	defer f.Close()
	if pending && dualPolicy(p.WantedPolicy) && s.acceptsTarget(p.Store, p.Target) {
		if s.storeAt(p.Target) == nil {
			return errTarget
		}
		if q.attempt > 1 {
			if err := s.probeMirror(ctx, p.Target, p.Key); err != nil {
				return err
			}
		}
		// The local generation owns this key on both targets until retirement.
		// Reuse a verified object if a previous PUT lost its acknowledgement.
		sum, err := digest(f, p.Bytes)
		if err != nil {
			return err
		}
		if sum != p.Digest {
			return errChecksum
		}
		if err := s.mirror(ctx, p.Target, p.Key, f, p.Bytes, p.Digest, true); err != nil {
			return err
		}
		return s.st.ConfirmPartMirror(ctx, p)
	}
	return s.writeParts(ctx, p, f, p.WantedPolicy)
}

func (s *server) saveParts(ctx context.Context, p store.PartSet, f io.ReadSeeker) error {
	policy := p.WantedPolicy
	if dualPolicy(policy) {
		policy = "local"
	}
	if err := s.writeParts(ctx, p, f, policy); err != nil {
		return err
	}
	if policy != p.WantedPolicy {
		s.jobs.place(p.Recording)
	}
	return nil
}

func (s *server) writeParts(ctx context.Context, p store.PartSet, f io.ReadSeeker, policy string) error {
	previous := p.Key
	target := s.pickTarget(p.Store, p.Bytes)
	p.Key, p.Policy, p.Target = rand.Text(), policy, ""
	if policy != p.WantedPolicy {
		p.Target = target
	}
	local, remote := strings.Contains(policy, "local"), strings.Contains(policy, "s3")
	if !remote && !local {
		return errors.New("invalid storage policy")
	}
	if remote {
		if target == "" {
			return errTarget
		}
		p.Target = target
	}
	if local {
		if err := s.roomFor(p.Bytes); err != nil {
			return err
		}
	}
	fresh := p.Key
	if err := s.st.ReserveParts(ctx, &p, previous); err != nil {
		return err
	}
	// For a dual migration stage the destination first. The existing set
	// stays playable, without filling the local disk on every failed retry.
	if remote {
		if err := s.mirror(ctx, p.Target, p.Key, f, p.Bytes, p.Digest, p.Key != fresh); err != nil {
			return err
		}
	}
	if local {
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return err
		}
		if err := s.localStore().Put(ctx, p.Key, f, p.Bytes, p.Digest); err != nil {
			return err
		}
		sum, err := checksum(ctx, s.localStore(), p.Key, p.Bytes)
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
	if s.jobs != nil && s.ffEnabled() {
		s.jobs.signal()
	}
	if previous != "" {
		s.cleanRetiredParts(ctx, false)
	}
	return nil
}

// Local-only sweeps are safe on request paths. Object-store cleanup runs
// in the background. Failed deletes remain queued, including on band purge.
func (s *server) cleanRetiredParts(ctx context.Context, remote bool) {
	if s.recDir == "" {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	targets := []string{""}
	if remote {
		targets = append(targets, s.storeTargets()...)
	}
	for _, target := range targets {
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
				if st := s.storeAt(p.Target); st != nil {
					err = st.Delete(ctx, p.Key)
				} else {
					err = errTarget
				}
			}
			_ = s.st.FinishRetiredPart(ctx, p.Key, err == nil)
		}
	}
}
