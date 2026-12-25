package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"slices"
	"strings"
)

const workerBinding = "recording_worker_target"

// CheckTarget keeps a previous installation's policy from implicitly
// enrolling a new filesystem worker (or sending its data to an S3 bucket).
// A backend transition requires an explicit return to local storage first.
// also: the other store still configured beside this one (the S3 bucket
// beside the recordings machine, or the machine beside the bucket; M65):
// its copies stay readable where they are and are no conflict.
func (s *Store) CheckTarget(ctx context.Context, target string, also ...string) error {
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
		// The bucket beside the machine that holds the binding.
		if !strings.HasPrefix(target, "worker-") && slices.Contains(also, bound) {
			return nil
		}
		known := append([]string{target}, also...)
		marks := strings.TrimSuffix(strings.Repeat("?,", len(known)), ",")
		args := []any{storageSetting}
		for range 5 {
			for _, k := range known {
				args = append(args, k)
			}
		}
		// Without another store, any remote policy is a transition; beside
		// one, only a policy left by a previous machine is.
		policies := len(also) == 0 || strings.HasPrefix(bound, "worker-")
		var inUse bool
		if err := tx.QueryRowContext(ctx, `SELECT (?2 AND (EXISTS(SELECT 1 FROM server_settings WHERE key=?1 AND value!='local')
 OR EXISTS(SELECT 1 FROM recording_policies WHERE policy!='local')
 OR EXISTS(SELECT 1 FROM video_policies WHERE policy NOT IN ('local','follow','frameworks','frameworks+local'))))
 OR EXISTS(SELECT 1 FROM recording_copies WHERE target NOT IN (`+marks+`))
 OR EXISTS(SELECT 1 FROM media_copies WHERE target!='frameworks' AND target NOT IN (`+marks+`))
 OR EXISTS(SELECT 1 FROM recording_parts WHERE target!='' AND target NOT IN (`+marks+`))
 OR EXISTS(SELECT 1 FROM part_retirements WHERE target!='' AND target NOT IN (`+marks+`))
 OR EXISTS(SELECT 1 FROM card_recordings WHERE object_key<>'' AND target<>'' AND target NOT IN (`+marks+`))`, append([]any{args[0], policies}, args[1:]...)...).Scan(&inUse); err != nil {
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

// WorkerBinding: the machine target this server's recordings are bound to
// ("" when none).
func (s *Store) WorkerBinding(ctx context.Context) string {
	return s.Setting(ctx, workerBinding)
}

func (s *Store) placementSQL() string {
	rule := ruleSQL
	if s.mirrorOnly.Load() {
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

// LogRemoteOnly records an admin switching "only on the machine" on or off.
func (s *Store) LogRemoteOnly(ctx context.Context, a Actor, on bool) error {
	detail := "off"
	if on {
		detail = "on"
	}
	return s.logTx(ctx, nil, a, "storage_remote_only", "worker", detail)
}

// LogEncryption records an admin switching encryption of new objects for
// a store ("machine on", "s3 off"). Never a key or key id.
func (s *Store) LogEncryption(ctx context.Context, a Actor, detail string) error {
	return s.logTx(ctx, nil, a, "storage_encryption", "storage", detail)
}

// RemoteOnlyInUse: the server default or a band keeps originals only on
// the remote target.
func (s *Store) RemoteOnlyInUse(ctx context.Context) (bool, error) {
	var inUse bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM server_settings WHERE key=? AND value='s3')
 OR EXISTS(SELECT 1 FROM recording_policies WHERE policy='s3')
 OR EXISTS(SELECT 1 FROM video_policies WHERE policy='worker')`, storageSetting).Scan(&inUse)
	return inUse, err
}

// ServerPolicy is the server-wide recording placement ("local" when unset).
func (s *Store) ServerPolicy(ctx context.Context) string {
	if v := s.Setting(ctx, storageSetting); v != "" {
		return v
	}
	return "local"
}

// SetMirrorOnly: originals keep a verified local copy; a policy "s3" acts
// as "local+s3" and cannot be chosen.
func (s *Store) SetMirrorOnly(on bool) { s.mirrorOnly.Store(on) }

// MirrorOnly reports SetMirrorOnly.
func (s *Store) MirrorOnly() bool { return s.mirrorOnly.Load() }

// RemoteObjects counts this app's live objects on the target: copies of
// originals and of photos and videos, and Partijen bundles.
func (s *Store) RemoteObjects(ctx context.Context, target string) int64 {
	var n int64
	s.DB.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM recording_copies WHERE target=?1 AND recording_id IS NOT NULL)
 + (SELECT count(*) FROM media_copies WHERE target=?1 AND media_id IS NOT NULL)
 + (SELECT count(*) FROM recording_parts WHERE target=?1)
 + (SELECT count(*) FROM card_recordings WHERE target=?1 AND object_key<>'')`, target).Scan(&n)
	return n
}

// RemoteCleanup counts retired keys on the target that still wait for
// their deletion or its recheck (Partijen wait 7 hours for open readers).
func (s *Store) RemoteCleanup(ctx context.Context, target string) int64 {
	var n int64
	s.DB.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM recording_copies WHERE target=?1 AND recording_id IS NULL)
 + (SELECT count(*) FROM media_copies WHERE target=?1 AND media_id IS NULL)
 + (SELECT count(*) FROM part_retirements WHERE target=?1)`, target).Scan(&n)
	return n
}

const returnSetting = "recordings_return"

// SetReturning remembers the machine whose recordings are coming back
// ("Niet hier" chosen while objects were still on it); "" clears it.
func (s *Store) SetReturning(ctx context.Context, id string) error {
	if id == "" {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM server_settings WHERE key=?`, returnSetting)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO server_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, returnSetting, id)
	return err
}

// Returning is the machine SetReturning named, or "".
func (s *Store) Returning(ctx context.Context) string { return s.Setting(ctx, returnSetting) }
