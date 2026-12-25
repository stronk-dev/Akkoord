package store

import (
	"context"
	"database/sql"
	"strings"

	"github.com/stronk-dev/akkoord/internal/dbbackup"
)

// A new backup.key at every hand-over (band leader's decision, 25 Dec 2026,
// M66: "Nieuwe sleutel, nieuw blad"). The previous admin's recovery sheet
// opens only what was sealed before: from the hand-over on, every target
// gets its snapshots and files sealed under the new key, and the successor
// keeps the new sheet (server/keyrotate.go).
//
// Settings:
//   - backup_key_prev: "{id} {pool}" of the key before the last rotation, so
//     a target still marked for it is marked again for the new one (a
//     folder or bucket that was offline at the hand-over heals at its next
//     backup);
//   - backup_pool: the id a machine's backups folder carries. It stays the
//     first key's pool id, since a machine refuses a folder of another id.

// BackupKeyPrev is the key before the last rotation (zero: none).
func (s *Store) BackupKeyPrev(ctx context.Context) (id, pool string) {
	id, pool, _ = strings.Cut(s.Setting(ctx, "backup_key_prev"), " ")
	return
}

// BackupPool is the stable pool id for machines ("" before any rotation:
// the key's own).
func (s *Store) BackupPool(ctx context.Context) string { return s.Setting(ctx, "backup_pool") }

// RotateBackupKey records a rotation before the new key file is written.
// Every file is sealed again under the new key: the registry of what each
// target holds is cleared, and the objects there are orphaned, so they go
// once every snapshot made before the rotation has aged out (retention),
// as other orphans do. Until then the previous sheet still opens those
// snapshots.
func (s *Store) RotateBackupKey(ctx context.Context, a Actor, old dbbackup.Key, now int64) error {
	prevID, prevPool := old.ID(), old.PoolID()
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, "backup_key_prev", prevID+" "+prevPool); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES ('backup_pool', ?) ON CONFLICT(key) DO NOTHING`, prevPool); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM backup_files`); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE backup_objects SET orphaned_at=? WHERE orphaned_at IS NULL`, now); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "backup_key", "rotated", prevID)
	})
}
