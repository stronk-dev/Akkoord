package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
)

var ErrRecordingBusy = errors.New("recording in use")

const storageSetting = "recording_storage"
const ruleSQL = `coalesce(p.policy,(SELECT value FROM server_settings WHERE key='recording_storage'),'local')`
const originalsSQL = `r.state!='uploading' AND r.parent_id IS NULL AND (r.source_rev=0 OR r.state='published')`

type Placement struct {
	Policy                          string
	Key, Target, Digest, LocalToken string
	Local, Remote                   bool
	// Store: the band's store choice (storechoice.go).
	Store string
}

func (s *Store) Placement(ctx context.Context, id int64) (p Placement, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT `+s.placementSQL()+`,coalesce(c.object_key,''),coalesce(c.target,''),coalesce(c.digest,''),coalesce(c.local_ok,1),coalesce(c.s3_ok,0),r.local_token,`+storeSQL("coalesce(r.workspace_id,0)")+`
 FROM recordings r LEFT JOIN recording_policies p ON p.workspace_id=r.workspace_id LEFT JOIN recording_copies c ON c.recording_id=r.id
 WHERE r.id=?`, id).Scan(&p.Policy, &p.Key, &p.Target, &p.Digest, &p.Local, &p.Remote, &p.LocalToken, &p.Store)
	return
}

type PlacementBand struct {
	ID                                         int64  `json:"id"`
	Band                                       string `json:"band"`
	Override                                   string `json:"override"`
	Total, Local, Remote, Failed               int64
	OriginalBytes, LocalBytes, RemoteBytes     int64
	Sets, LocalSets, RemoteSets                int64
	PartBytes, LocalPartBytes, RemotePartBytes int64
	MediaCopyStats
}
type TransferCounts struct {
	Queued     int64 `json:"queued"`
	Waiting    int64 `json:"waiting"`
	Running    int64 `json:"running"`
	Access     int64 `json:"access"`
	Checksum   int64 `json:"checksum"`
	Target     int64 `json:"target"`
	Generation int64 `json:"generation"`
	Other      int64 `json:"other"`
}
type PlacementReport struct {
	Transfers     TransferCounts  `json:"transfers"`
	Default       string          `json:"default"`
	S3            bool            `json:"s3"`
	Bands         []PlacementBand `json:"bands"`
	PendingDelete int64           `json:"pending_delete"`
	Foreign       int64           `json:"foreign"`
}

// also: the other open store (M65), whose copies are not foreign.
func (s *Store) PlacementReport(ctx context.Context, target string, also ...string) (PlacementReport, error) {
	report := PlacementReport{Bands: []PlacementBand{}, S3: target != ""}
	other := target
	if len(also) > 0 && also[0] != "" {
		other = also[0]
	}
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT value FROM server_settings WHERE key=?),'local'),
 (SELECT count(*) FROM recording_copies WHERE recording_id IS NULL) + (SELECT count(*) FROM media_copies WHERE media_id IS NULL) + (SELECT count(*) FROM part_retirements WHERE sweep_at<=unixepoch()) + (SELECT count(*) FROM take_file_cleanup WHERE due<=unixepoch()),
 (SELECT count(*) FROM recording_copies WHERE target NOT IN (?2,?3)) + (SELECT count(*) FROM media_copies WHERE target!='frameworks' AND target NOT IN (?2,?3)) + (SELECT count(*) FROM recording_parts WHERE target!='' AND target NOT IN (?2,?3)) + (SELECT count(*) FROM part_retirements WHERE target!='' AND target NOT IN (?2,?3))`, storageSetting, target, other).Scan(&report.Default, &report.PendingDelete, &report.Foreign)
	if err != nil {
		return report, err
	}
	// Only fixed categories leave the store. A job may refer to a private
	// recording, and diagnostics can contain internal object names.
	c := &report.Transfers
	err = s.DB.QueryRowContext(ctx, `SELECT
 count(*) FILTER(WHERE state='queued' AND not_before<=?1),
 count(*) FILTER(WHERE state='queued' AND not_before>?1),
 count(*) FILTER(WHERE state='leased'),
 count(*) FILTER(WHERE state='failed' AND error='storage access'),
 count(*) FILTER(WHERE state='failed' AND error='storage checksum'),
 count(*) FILTER(WHERE state='failed' AND error='storage target'),
 count(*) FILTER(WHERE state='failed' AND error='storage generation'),
 count(*) FILTER(WHERE state='failed' AND error NOT IN ('storage access','storage checksum','storage target','storage generation'))
 FROM jobs WHERE kind='storage'`, nowMS()).Scan(&c.Queued, &c.Waiting, &c.Running, &c.Access, &c.Checksum, &c.Target, &c.Generation, &c.Other)
	if err != nil {
		return report, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id,w.name,coalesce(p.policy,''),count(r.id),
 count(r.id) FILTER(WHERE coalesce(c.local_ok,1)), count(r.id) FILTER(WHERE c.s3_ok AND c.target=?),
 count(j.id) FILTER(WHERE j.state='failed'),
 coalesce(sum(r.size),0),coalesce(sum(r.size) FILTER(WHERE coalesce(c.local_ok,1)),0),
 coalesce(sum(r.size) FILTER(WHERE c.s3_ok AND c.target=?1),0),
 count(b.recording_id),count(b.recording_id) FILTER(WHERE b.policy!='s3'),
 count(b.recording_id) FILTER(WHERE b.policy!='local' AND b.target=?1),
 coalesce(sum(b.bytes),0),coalesce(sum(b.bytes) FILTER(WHERE b.policy!='s3'),0),
 coalesce(sum(b.bytes) FILTER(WHERE b.policy!='local' AND b.target=?1),0)
 FROM workspaces w
 LEFT JOIN recording_policies p ON p.workspace_id=w.id
 LEFT JOIN recordings r ON r.workspace_id=w.id AND `+originalsSQL+`
 LEFT JOIN recording_copies c ON c.recording_id=r.id
 LEFT JOIN recording_parts b ON b.recording_id=r.id AND b.audio_rev=r.audio_rev
 LEFT JOIN jobs j ON j.recording_id=r.id AND j.kind='storage'
 GROUP BY w.id ORDER BY w.name COLLATE NOCASE,w.id`, target)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	media, err := s.mediaCopyStats(ctx, target)
	if err != nil {
		return report, err
	}
	for rows.Next() {
		var b PlacementBand
		if err := rows.Scan(&b.ID, &b.Band, &b.Override, &b.Total, &b.Local, &b.Remote, &b.Failed,
			&b.OriginalBytes, &b.LocalBytes, &b.RemoteBytes, &b.Sets, &b.LocalSets, &b.RemoteSets, &b.PartBytes, &b.LocalPartBytes, &b.RemotePartBytes); err != nil {
			return report, err
		}
		b.MediaCopyStats = media[b.ID]
		report.Bands = append(report.Bands, b)
	}
	return report, rows.Err()
}
func (s *Store) SetPlacement(ctx context.Context, a Actor, ws int64, policy string) error {
	return s.SetPlannedPlacement(ctx, a, ws, policy, nil)
}

// SetPlannedPlacement rechecks the affected generations inside the write
// transaction. Unmanaged storage continues to use SetPlacement.
func (s *Store) SetPlannedPlacement(ctx context.Context, a Actor, ws int64, policy string, plan *PlacementPlan) error {
	if s.mirrorOnly.Load() && policy == "s3" || ws < 0 || policy != "local" && policy != "s3" && policy != "local+s3" && policy != "s3+local" && !(ws > 0 && policy == "") {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if plan != nil {
			if m := plan.Machine; m != nil {
				var ok bool
				if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machines m
               JOIN placement_machines d ON d.machine_id=m.id AND d.subject='class:recordings'
               WHERE m.id=? AND m.rev=? AND m.cert_fpr=? AND m.state='active' AND m.paused_at=0 AND m.cert_not_after>?)`,
					m.ID, m.Rev, m.Fingerprint, s.clock()).Scan(&ok); err != nil {
					return err
				}
				if !ok {
					return ErrConflict
				}
			}
			current, err := placementPlan(ctx, tx, plan.target, ws, policy, plan.also)
			if err != nil {
				return err
			}
			if current.Stamp != plan.Stamp {
				return ErrConflict
			}
		}
		var err error
		switch {
		case ws == 0:
			err = s.setSetting(ctx, tx, storageSetting, policy)
		case policy == "":
			_, err = tx.ExecContext(ctx, "DELETE FROM recording_policies WHERE workspace_id=?", ws)
		default:
			_, err = tx.ExecContext(ctx, `INSERT INTO recording_policies(workspace_id,policy) VALUES(?,?) ON CONFLICT(workspace_id) DO UPDATE SET policy=excluded.policy`, ws, policy)
		}
		if err != nil {
			return err
		}
		// Fence a running worker even if its old policy already matched its last
		// report. A worker must recheck the exact lease before changing files.
		if _, err = tx.ExecContext(ctx, `DELETE FROM jobs WHERE kind='storage' AND NOT EXISTS(SELECT 1 FROM media m WHERE m.id=jobs.media_id AND NOT `+followsRecordings+`) AND (?1=0 AND NOT EXISTS(SELECT 1 FROM recording_policies p WHERE p.workspace_id=jobs.workspace_id) OR workspace_id=?1)`, ws); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "storage", strconv.FormatInt(ws, 10), policy)
	})
}

// Reconcile at startup, policy change, upload completion and periodically.
// Jobs with an exhausted retry budget stay failed until an admin intervenes.
func (s *Store) ScheduleStorage(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO jobs(workspace_id,recording_id,kind,spec_json,created_at,updated_at)
 SELECT r.workspace_id,r.id,'storage','{}',?1,?1 FROM recordings r
 LEFT JOIN recording_policies p ON p.workspace_id=r.workspace_id
 LEFT JOIN recording_copies c ON c.recording_id=r.id
 WHERE (?2=0 OR r.id=?2) AND r.workspace_id IS NOT NULL AND `+originalsSQL+` AND
 (CASE `+s.placementSQL()+` WHEN 'local' THEN c.object_key IS NOT NULL
 WHEN 's3' THEN coalesce(c.local_ok,1) OR NOT coalesce(c.s3_ok,0)
 ELSE NOT coalesce(c.s3_ok,0) OR NOT coalesce(c.local_ok,1) END
 OR EXISTS (SELECT 1 FROM recording_parts rp WHERE rp.recording_id=r.id AND (rp.policy!=`+s.placementSQL()+` OR (rp.policy='local' AND rp.target!=''))))
 ON CONFLICT(recording_id,kind,chapter) DO UPDATE SET state='queued',failures=0,error='',not_before=0,updated_at=?1 WHERE jobs.state='done'`, nowMS(), id)
	return err
}

// Track the random key before the PUT, so even an interrupted attempt can
// be cleaned up on explicit user deletion. A key belongs to one generation.
func (s *Store) ReserveCopy(ctx context.Context, ws, id int64, p Placement) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO recording_copies(workspace_id,recording_id,object_key,target,digest) VALUES(?,?,?,?,?)`, ws, id, p.Key, p.Target, p.Digest)
		return err
	})
}
func (s *Store) UpdateCopy(ctx context.Context, id int64, p Placement, install func() error) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		var policy string
		err := tx.QueryRowContext(ctx, `SELECT `+s.placementSQL()+` FROM recordings r LEFT JOIN recording_policies p ON p.workspace_id=r.workspace_id
   JOIN recording_copies c ON c.recording_id=r.id WHERE r.id=? AND c.object_key=? AND c.digest=?`, id, p.Key, p.Digest).Scan(&policy)
		if err != nil {
			return err
		}
		if policy != p.Policy || !p.Local && !p.Remote || !p.Local && policy != "s3" {
			return ErrStale
		}
		// The transfer lane now runs beside ffmpeg. Never remove its input
		// between a local stat and the child opening the source. This check
		// and the removal run under the same writer lock as job claims.
		if !p.Local && install != nil {
			var busy bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM jobs WHERE recording_id=? AND kind!='storage' AND state='leased' AND lease_until>?)`, id, nowMS()).Scan(&busy); err != nil {
				return err
			}
			if busy {
				return ErrRecordingBusy
			}
		}
		if install != nil {
			if err := install(); err != nil {
				return err
			}
		}
		if policy == "local" {
			_, err = tx.ExecContext(ctx, "UPDATE recording_copies SET retired_id=recording_id,recording_id=NULL WHERE object_key=?", p.Key)
		} else {
			_, err = tx.ExecContext(ctx, "UPDATE recording_copies SET local_ok=?,s3_ok=?,verified_at=? WHERE object_key=?", p.Local, p.Remote, now(), p.Key)
		}
		return err
	})
}

// A failed local read of a dual placement requests a repair from the
// verified remote copy, even if the primary was expected to be local.
func (s *Store) MissingLocal(ctx context.Context, id int64, key string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recording_copies SET local_ok=0 WHERE recording_id=? AND object_key=? AND s3_ok=1`, id, key)
	return err
}

// MissingRemote invalidates only the dual copy that returned a confirmed
// not-found. A late response cannot demote a replacement's fresh key, or
// disable reads from a sole remote copy after an operator restores it.
func (s *Store) MissingRemote(ctx context.Context, id int64, key string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recording_copies SET s3_ok=0 WHERE recording_id=? AND object_key=? AND local_ok=1 AND s3_ok=1`, id, key)
	return err
}

type Retired struct {
	Key, Digest, Ext, LocalToken string
	ID, Size                     int64
}

func (s *Store) RetiredCopies(ctx context.Context, target string) ([]Retired, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,digest,coalesce(r.id,0),coalesce(r.ext,''),coalesce(r.size,0),coalesce(r.local_token,'') FROM recording_copies c LEFT JOIN recordings r ON r.id=c.retired_id WHERE c.recording_id IS NULL AND target=? AND recheck_at<=unixepoch() ORDER BY sweep_at,object_key LIMIT 8`, target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []Retired
	for rows.Next() {
		var key Retired
		if err := rows.Scan(&key.Key, &key.Digest, &key.ID, &key.Ext, &key.Size, &key.LocalToken); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}
func (s *Store) BeginRetirement(ctx context.Context, target, key string) bool {
	res, err := s.DB.ExecContext(ctx, `UPDATE recording_copies SET sweep_at=unixepoch() WHERE target=? AND object_key=? AND recording_id IS NULL`, target, key)
	if err != nil {
		return false
	}
	n, err := res.RowsAffected()
	return err == nil && n == 1
}
func (s *Store) ForgetRetired(ctx context.Context, target, key string) error {
	// A PUT that was still unverified during replacement or deletion can
	// finish late at the bucket. Sweep it again after the worker deadline.
	return s.tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM recording_copies WHERE target=? AND object_key=? AND recording_id IS NULL AND (s3_ok=1 OR recheck_at>0 AND recheck_at<=unixepoch())`, target, key)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE recording_copies SET recheck_at=unixepoch()+7*3600 WHERE target=? AND object_key=? AND recording_id IS NULL AND recheck_at=0`, target, key)
		return err
	})
}
