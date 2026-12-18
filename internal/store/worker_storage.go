package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"
)

const workerBinding = "recording_worker_target"

// CheckTarget keeps a previous installation's policy from implicitly
// enrolling a new filesystem worker (or sending its data to an S3 bucket).
// A backend transition requires an explicit return to local storage first.
func (s *Store) CheckTarget(ctx context.Context, target string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var bound string
		if err := tx.QueryRowContext(ctx, "SELECT coalesce((SELECT value FROM server_settings WHERE key=?),'')", workerBinding).Scan(&bound); err != nil {
			return err
		}
		if bound == target {
			return nil
		}
		if bound == "" && !strings.HasPrefix(target, "worker-") {
			return nil
		}
		var inUse bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM server_settings WHERE key=? AND value!='local')
 OR EXISTS(SELECT 1 FROM recording_policies WHERE policy!='local')
 OR EXISTS(SELECT 1 FROM recording_copies)
 OR EXISTS(SELECT 1 FROM media_copies)
 OR EXISTS(SELECT 1 FROM recording_parts WHERE target!='')
 OR EXISTS(SELECT 1 FROM part_retirements WHERE target!='')`, storageSetting).Scan(&inUse); err != nil {
			return err
		}
		if inUse {
			return ErrConflict
		}
		if !strings.HasPrefix(target, "worker-") {
			target = ""
		}
		return s.setSetting(ctx, tx, workerBinding, target)
	})
}

func (s *Store) placementSQL() string {
	rule := ruleSQL
	if s.MirrorOnly {
		rule = "(CASE WHEN " + rule + "='s3' THEN 'local+s3' ELSE " + rule + " END)"
	}
	return rule
}

// Inventory is a snapshot, never proof that a recording was deleted. An
// absent object must also return an authoritative missing result. A new
// generation cannot be invalidated by an old inventory scan.
func (s *Store) ReconcileInventory(ctx context.Context, target string, keys []string, stat func(context.Context, string) (int64, error)) (missing, unknown int, err error) {
	present := make(map[string]bool, len(keys))
	for _, k := range keys {
		present[k] = true
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,coalesce(recording_id,0),s3_ok AND recording_id IS NOT NULL,0 FROM recording_copies WHERE target=?1
 UNION ALL SELECT object_key,recording_id,policy!='local',1 FROM recording_parts WHERE target=?1
 UNION ALL SELECT object_key,0,0,0 FROM part_retirements WHERE target=?1
 UNION ALL SELECT object_key,coalesce(media_id,0),s3_ok AND media_id IS NOT NULL,2 FROM media_copies WHERE target=?1`, target)
	if err != nil {
		return 0, 0, err
	}
	defer rows.Close()
	type object struct {
		key  string
		id   int64
		kind int // 0 recording original, 1 Partijen, 2 media original
	}
	var absent []object
	for rows.Next() {
		var o object
		var required bool
		if err = rows.Scan(&o.key, &o.id, &required, &o.kind); err != nil {
			return 0, 0, err
		}
		if !present[o.key] && required {
			absent = append(absent, o)
		}
		delete(present, o.key)
		// Staging receipts explain interrupted transfers, never a playable copy.
		delete(present, "~"+o.key)
	}
	if err = rows.Err(); err != nil {
		return 0, 0, err
	}
	for _, o := range absent {
		if _, e := stat(ctx, o.key); e == nil {
			continue
		} else if !errors.Is(e, os.ErrNotExist) {
			return 0, 0, e
		}
		missing++
		switch o.kind {
		case 1:
			_, err = s.DB.ExecContext(ctx, `UPDATE recording_parts SET policy='local' WHERE recording_id=? AND object_key=? AND target=? AND policy IN ('local+s3','s3+local')`, o.id, o.key, target)
		case 2:
			if err = s.MissingRemoteMedia(ctx, o.id, o.key); err == nil {
				err = s.ScheduleMediaStorage(ctx, o.id)
			}
			if err != nil {
				return 0, 0, err
			}
			continue
		default:
			err = s.MissingRemote(ctx, o.id, o.key)
		}
		if err != nil {
			return 0, 0, err
		}
		if err = s.ScheduleStorage(ctx, o.id); err != nil {
			return 0, 0, err
		}
	}
	return missing, len(present), nil
}

func (s *Store) LogStorageRevocation(ctx context.Context, a Actor) error {
	return s.logTx(ctx, nil, a, "storage_revoke", "worker", "")
}
