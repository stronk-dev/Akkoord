package store

import (
	"context"
	"database/sql"
)

// Session photo and video originals follow the recording placement (DESIGN
// §9b): the same server and band policy, the same target and the same
// verified-copy rules. Only a ready original whose location was removed
// (warn = ”) is ever placed. Anything else stays in the local media folder.
const mediaPlacedSQL = `m.state='ready' AND m.warn='' AND m.kind!='file'`

// MediaPlacement is one media original's placement, like Placement.
type MediaPlacement struct {
	Policy              string
	Key, Target, Digest string
	Ext                 string
	Size                int64
	Local, Remote       bool
	// Store: the store choice for this item: its band's (storechoice.go),
	// or the one its video policy names ('worker' or 's3').
	Store string
}

func (s *Store) MediaPlacement(ctx context.Context, id int64) (p MediaPlacement, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT `+s.mediaPlacementSQL()+`,coalesce(c.object_key,''),coalesce(c.target,''),coalesce(c.digest,''),
 coalesce(c.ext,m.ext),coalesce(c.size,0),coalesce(c.local_ok,1),coalesce(c.s3_ok,0),`+mediaStoreSQL+`
 FROM media m LEFT JOIN recording_policies p ON p.workspace_id=m.workspace_id LEFT JOIN media_copies c ON c.media_id=m.id
 WHERE m.id=?`, id).Scan(&p.Policy, &p.Key, &p.Target, &p.Digest, &p.Ext, &p.Size, &p.Local, &p.Remote, &p.Store)
	return
}

// ScheduleMediaStorage queues a transfer for every placed original (or id)
// whose copies differ from its policy. Same reconciliation as recordings.
func (s *Store) ScheduleMediaStorage(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO jobs(workspace_id,media_id,kind,spec_json,created_at,updated_at)
 SELECT m.workspace_id,m.id,'storage','{}',?1,?1 FROM media m
 LEFT JOIN recording_policies p ON p.workspace_id=m.workspace_id
 LEFT JOIN media_copies c ON c.media_id=m.id
 WHERE coalesce(c.target,'')!='frameworks' AND (?2=0 OR m.id=?2) AND (m.workspace_id IS NOT NULL OR m.card_video) AND `+mediaPlacedSQL+` AND
 (CASE `+s.mediaPlacementSQL()+` WHEN 'local' THEN c.object_key IS NOT NULL
 WHEN 's3' THEN coalesce(c.local_ok,1) OR NOT coalesce(c.s3_ok,0)
 ELSE NOT coalesce(c.s3_ok,0) OR NOT coalesce(c.local_ok,1) END)
 ON CONFLICT(media_id,kind) DO UPDATE SET state='queued',failures=0,error='',not_before=0,updated_at=?1 WHERE jobs.state='done'`, nowMS(), id)
	return err
}

// ReserveMediaCopy records the random key before the PUT, so an interrupted
// attempt can still be cleaned up after the item is deleted.
func (s *Store) ReserveMediaCopy(ctx context.Context, ws, id int64, p MediaPlacement) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO media_copies(workspace_id,media_id,object_key,target,digest,ext,size) VALUES(?,?,?,?,?,?,?)`,
			ws, id, p.Key, p.Target, p.Digest, p.Ext, p.Size)
		return err
	})
}

// UpdateMediaCopy is UpdateCopy for a media original. The local original is
// never removed while a derivation (poster, video copy) reads it.
func (s *Store) UpdateMediaCopy(ctx context.Context, id int64, p MediaPlacement, install func() error) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		var policy string
		err := tx.QueryRowContext(ctx, `SELECT `+s.mediaPlacementSQL()+` FROM media m LEFT JOIN recording_policies p ON p.workspace_id=m.workspace_id
   JOIN media_copies c ON c.media_id=m.id WHERE m.id=? AND c.object_key=? AND c.digest=?`, id, p.Key, p.Digest).Scan(&policy)
		if err != nil {
			return err
		}
		if policy != p.Policy || !p.Local && !p.Remote || !p.Local && policy != "s3" {
			return ErrStale
		}
		if !p.Local && install != nil {
			var busy bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM jobs WHERE media_id=? AND kind!='storage' AND state='leased' AND lease_until>?)`, id, nowMS()).Scan(&busy); err != nil {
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
			_, err = tx.ExecContext(ctx, "UPDATE media_copies SET retired_id=media_id,media_id=NULL WHERE object_key=?", p.Key)
		} else {
			_, err = tx.ExecContext(ctx, "UPDATE media_copies SET local_ok=?,s3_ok=?,verified_at=? WHERE object_key=?", p.Local, p.Remote, now(), p.Key)
		}
		return err
	})
}

// MissingLocalMedia asks for a repair from the verified remote copy.
func (s *Store) MissingLocalMedia(ctx context.Context, id int64, key string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE media_copies SET local_ok=0 WHERE media_id=? AND object_key=? AND s3_ok=1`, id, key)
	return err
}

// MissingRemoteMedia invalidates only a dual copy that returned a confirmed
// not-found, never the sole copy.
func (s *Store) MissingRemoteMedia(ctx context.Context, id int64, key string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE media_copies SET s3_ok=0 WHERE media_id=? AND object_key=? AND local_ok=1 AND s3_ok=1`, id, key)
	return err
}

// RetiredMedia is a media copy waiting for removal from the target. ID is
// set for a policy retirement: the item's local original must check out
// before the copy goes.
type RetiredMedia struct {
	Key, Digest, Ext string
	ID, Size         int64
}

func (s *Store) RetiredMediaCopies(ctx context.Context, target string) ([]RetiredMedia, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,digest,ext,size,coalesce(retired_id,0) FROM media_copies
 WHERE media_id IS NULL AND target=? AND recheck_at<=unixepoch() ORDER BY sweep_at,object_key LIMIT 8`, target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RetiredMedia
	for rows.Next() {
		var r RetiredMedia
		if err := rows.Scan(&r.Key, &r.Digest, &r.Ext, &r.Size, &r.ID); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) BeginMediaRetirement(ctx context.Context, target, key string) bool {
	res, err := s.DB.ExecContext(ctx, `UPDATE media_copies SET sweep_at=unixepoch() WHERE target=? AND object_key=? AND media_id IS NULL`, target, key)
	if err != nil {
		return false
	}
	n, err := res.RowsAffected()
	return err == nil && n == 1
}

// ForgetRetiredMedia drops a removed copy. An unverified PUT may still land
// late, so such a key is swept once more after the worker deadline.
func (s *Store) ForgetRetiredMedia(ctx context.Context, target, key string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM media_copies WHERE target=? AND object_key=? AND media_id IS NULL AND (s3_ok=1 OR recheck_at>0 AND recheck_at<=unixepoch())`, target, key)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE media_copies SET recheck_at=unixepoch()+7*3600 WHERE target=? AND object_key=? AND media_id IS NULL AND recheck_at=0`, target, key)
		return err
	})
}

// MediaCopyStats is one band's media originals and their copies.
type MediaCopyStats struct {
	Media, LocalMedia, RemoteMedia, KeptMedia int64
	MediaBytes, LocalMediaBytes               int64
	RemoteMediaBytes                          int64
}

func (s *Store) mediaCopyStats(ctx context.Context, target string) (map[int64]MediaCopyStats, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT coalesce(m.workspace_id, 0),
 count(*) FILTER(WHERE `+mediaPlacedSQL+`),
 count(*) FILTER(WHERE `+mediaPlacedSQL+` AND coalesce(c.local_ok,1)),
 count(*) FILTER(WHERE `+mediaPlacedSQL+` AND c.s3_ok AND c.target=?1),
 count(*) FILTER(WHERE m.state='ready' AND m.warn!=''),
 coalesce(sum(coalesce(c.size,m.size)) FILTER(WHERE `+mediaPlacedSQL+`),0),
 coalesce(sum(coalesce(c.size,m.size)) FILTER(WHERE `+mediaPlacedSQL+` AND coalesce(c.local_ok,1)),0),
 coalesce(sum(c.size) FILTER(WHERE `+mediaPlacedSQL+` AND c.s3_ok AND c.target=?1),0)
 FROM media m LEFT JOIN media_copies c ON c.media_id=m.id WHERE `+followsRecordings+` GROUP BY coalesce(m.workspace_id, 0)`, target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]MediaCopyStats{}
	for rows.Next() {
		var ws int64
		var m MediaCopyStats
		if err := rows.Scan(&ws, &m.Media, &m.LocalMedia, &m.RemoteMedia, &m.KeptMedia, &m.MediaBytes, &m.LocalMediaBytes, &m.RemoteMediaBytes); err != nil {
			return nil, err
		}
		out[ws] = m
	}
	return out, rows.Err()
}
