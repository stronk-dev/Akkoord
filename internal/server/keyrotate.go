package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"path/filepath"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/backupdir"
	"github.com/stronk-dev/akkoord/internal/dbbackup"
	"github.com/stronk-dev/akkoord/internal/store"
)

// Hand-over rotates backup.key (M66, store/keyrotate.go). The new key is
// written next to the database the moment the hand-over succeeds; the
// first backup after it seals everything again on every target, and the
// successor opens and confirms the new recovery sheet. The old key is not
// kept: the previous admin's sheet opens only the snapshots made before the
// hand-over, until retention removes them.

// rotateBackupKey: false when there was no key yet (nothing to rotate).
// The database is told first: a key file that fails to change leaves a
// registry that seals again under the old key, never a target that no
// longer matches the key.
func (s *server) rotateBackupKey(ctx context.Context, a store.Actor) (bool, error) {
	data, _ := s.backupPaths()
	if data == "" {
		return false, nil
	}
	done, err := dbbackup.RotateKey(filepath.Join(data, dbbackup.KeyFile), func(old dbbackup.Key) error {
		return s.st.RotateBackupKey(ctx, a, old, s.now().Unix())
	})
	// Every target makes its first backup under the new key now, not at
	// its next interval.
	if done && s.backups != nil && s.st.RestoredPaused(ctx) == nil {
		for _, sl := range s.backupSlotList(ctx) {
			s.destKick(sl.Key)
		}
	}
	return done, err
}

// targetReady is t.ready, after marking a target that still carries the
// key before the last rotation for the current one.
func (s *server) targetReady(ctx context.Context, t backupTarget, k dbbackup.Key) error {
	err := t.ready(k)
	if !errors.Is(err, backupdir.ErrOtherKey) && !errors.Is(err, errFolderOtherKey) {
		return err
	}
	prevID, prevPool := s.st.BackupKeyPrev(ctx)
	if prevID == "" {
		return err
	}
	switch t := t.(type) {
	case folderTarget:
		if e := backupdir.Remark(t.path, prevPool, k, s.now().Unix()); e != nil {
			return err
		}
	case storeTarget:
		if e := t.remark(prevID, k); e != nil {
			return err
		}
	default:
		return err
	}
	return t.ready(k)
}

// remark replaces a marker object of the key prevID with k's.
func (t storeTarget) remark(prevID string, k dbbackup.Key) error {
	if !t.marker {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	r, err := t.pool.Get(ctx, backupMarkerKey)
	if err != nil {
		return err
	}
	b, err := io.ReadAll(io.LimitReader(r, 256))
	r.Close()
	if err != nil {
		return err
	}
	if strings.TrimSpace(string(b)) != prevID {
		return errFolderOtherKey
	}
	if err := t.pool.Delete(ctx, backupMarkerKey); err != nil {
		return err
	}
	nb := []byte(k.ID() + "\n")
	sum := sha256.Sum256(nb)
	return t.pool.Put(ctx, backupMarkerKey, bytes.NewReader(nb), int64(len(nb)), hex.EncodeToString(sum[:]))
}
