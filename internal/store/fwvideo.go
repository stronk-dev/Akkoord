package store

import (
	"context"
	"database/sql"
	"errors"
)

// The original receipt uses the same media_copies contract as local + S3.
// Only the durable connector lane may install or retire this target. A
// streaming copy has no receipt and is never a source of original bytes.
const FWTarget = "frameworks"

type FWVideo struct {
	FWObject
	Role, Policy, Ext, Stream, Digest string
	Size, Expires                     int64
	Local                             bool
}

// Resolve consent, location cleanup, sharing and ownership again at every
// boundary. Transfers between other targets pass through a local restore.
const videoWanted = `SELECT v.id,coalesce(v.workspace_id,0),coalesce(v.account,0),v.role,v.policy,v.ext,v.stream,
 coalesce(f.id,0),coalesce(f.remote_id,''),coalesce(f.remote_name,''),coalesce(f.video_role,''),coalesce(f.video_size,0),coalesce(f.video_digest,''),coalesce(f.only_copy,0),coalesce(f.expires_at,0),coalesce(c.local_ok,1),coalesce(f.aud_gen,0)
 FROM fw_video_wanted v
 LEFT JOIN fw_objects f ON f.media_id=v.id AND f.video_role!='' AND f.state IN ('ready','pending')
 LEFT JOIN media_copies c ON c.media_id=v.id `

func scanFWVideo(row *sql.Row) (v FWVideo, want string, err error) {
	err = row.Scan(&v.Media, &v.Workspace, &v.Account, &want, &v.Policy, &v.Ext, &v.Stream, &v.ID, &v.Remote, &v.Name, &v.Role, &v.Size, &v.Digest, &v.OnlyCopy, &v.Expires, &v.Local, &v.AudGen)
	v.Kind = "vod"
	return
}

// FWPlayable uses the same policy projection as upload and cleanup. An
// original at the provider does not imply consent to use it for playback.
// No private trays, expired copies or retiring objects issue viewer grants.
func (s *Store) FWPlayable(ctx context.Context, id int64) (FWVideo, bool) {
	v, _, err := scanFWVideo(s.DB.QueryRowContext(ctx, videoWanted+` WHERE v.id=? AND v.shared AND v.delivery AND f.aud_due IS NULL
 AND f.video_role=v.role AND f.state='ready' AND (f.expires_at=0 OR f.expires_at>?)`, id, s.clock()))
	if err != nil || v.Remote == "" || v.Name == "" {
		return FWVideo{}, false
	}
	b, err := s.LiveBudget(ctx, v.Workspace, v.Account)
	return v, err == nil && b.Video
}

// Returns one bounded unit of work. Expiration never causes an automatic
// rescue of a sole copy, and a delivery copy is never made from the original.
func (s *Store) NextFWVideo(ctx context.Context) (v FWVideo, action string, err error) {
	v, want, err := scanFWVideo(s.DB.QueryRowContext(ctx, videoWanted+`
 WHERE (SELECT fw_retry FROM media WHERE id=v.id)<=?1 AND (
 (f.id IS NULL AND v.role!='' AND
  ((v.role='original' AND c.media_id IS NULL) OR v.role='delivery'))
 OR (f.state='ready' AND (v.role!=f.video_role OR (f.video_role='original' AND f.only_copy!=(v.policy='frameworks'))
 OR (f.expires_at>0 AND f.expires_at<=?1 AND NOT f.only_copy))))
 ORDER BY f.id IS NULL,v.id LIMIT 1`, s.clock()))
	if errors.Is(err, sql.ErrNoRows) {
		return FWVideo{}, "", nil
	}
	if err != nil {
		return v, "", err
	}
	switch {
	case v.ID == 0:
		v.Role = want
		action = "upload"
		if want == "delivery" && v.Stream != "copy" {
			action = "encode"
		}
	case v.Role != want || v.Expires > 0 && v.Expires <= s.clock():
		action = "retire"
	case v.OnlyCopy:
		action = "restore"
	default:
		action = "prune"
	}
	return
}

func (s *Store) RetryFWVideo(ctx context.Context, id int64) {
	_, _ = s.DB.ExecContext(ctx, "UPDATE media SET fw_retry=? WHERE id=?", s.clock()+300, id)
}
func (s *Store) ReserveFWVideo(ctx context.Context, c FWConfig, v FWVideo) (int64, error) {
	// Reserve before the first PUT so concurrent source deletion also queues
	// cleanup of an interrupted multipart upload.
	now := s.clock()
	expires := int64(0)
	if c.VideoDays > 0 {
		expires = now + int64(c.VideoDays)*86400
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO fw_objects(workspace_id,owner_account,media_id,kind,remote_id,remote_name,state,video_role,video_digest,video_size,bytes,created_at,changed_at,expires_at)
 SELECT v.workspace_id,v.account,v.id,'vod',?1,?2,'pending',v.role,?3,?4,?4,?5,?5,?6 FROM fw_video_wanted v
 WHERE v.id=?7 AND v.workspace_id IS ?8 AND v.account IS ?9 AND v.role=?10 AND v.policy=?11
 AND EXISTS(SELECT 1 FROM fw_connector WHERE rev=?12 AND enabled AND NOT disconnecting)
 AND (v.role='delivery' AND v.stream='copy' OR v.role='original' AND NOT EXISTS(SELECT 1 FROM media_copies WHERE media_id=v.id))`,
		v.Remote, v.Name, v.Digest, v.Size, now, expires, v.Media, nullable(v.Workspace), nullable(v.Account), v.Role, v.Policy, c.Rev)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return 0, ErrStale
	}
	return res.LastInsertId()
}

func (s *Store) PendingFWVideo(ctx context.Context, id int64) (FWVideo, error) {
	v, want, err := scanFWVideo(s.DB.QueryRowContext(ctx, videoWanted+` WHERE f.id=? AND f.state='pending'`, id))
	if errors.Is(err, sql.ErrNoRows) || err == nil && v.Role != want {
		return v, ErrStale
	}
	return v, err
}

// Register a verified, dual receipt first. The next pass may consider
// dropping local bytes, never while a job is reading them.
func (s *Store) VerifyFWVideo(ctx context.Context, v FWVideo, bytes int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE fw_objects SET state='ready',bytes=?,expires_at=?,issue='',changed_at=? WHERE id=? AND state='pending' AND video_digest=?
   AND EXISTS(SELECT 1 FROM fw_video_wanted v WHERE v.id=fw_objects.media_id AND v.role=fw_objects.video_role AND v.policy=?)`, bytes, v.Expires, s.clock(), v.ID, v.Digest, v.Policy)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		if v.Role == "original" {
			_, err = tx.ExecContext(ctx, `INSERT INTO media_copies(media_id,workspace_id,object_key,target,ext,size,digest,verified_at,local_ok,s3_ok)
    VALUES(?,?,?,'frameworks',?,?,?,?,1,1)`, v.Media, v.Workspace, v.Name, v.Ext, v.Size, v.Digest, s.clock())
		}
		return err
	})
}

// Before crossing to another target or retiring a receipt, the server has
// verified a complete local original. Before local pruning the verified
// remote receipt is already committed and an expired object is ineligible.
func (s *Store) UpdateFWVideo(ctx context.Context, v FWVideo, action string, install func() error) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		cur, want, err := scanFWVideo(tx.QueryRowContext(ctx, videoWanted+` WHERE f.id=? AND f.state='ready'`, v.ID))
		if err != nil {
			return err
		}
		if cur.Policy != v.Policy || cur.Name != v.Name || cur.Workspace != v.Workspace || cur.Account != v.Account || cur.Digest != v.Digest {
			return ErrStale
		}
		sole := action == "prune"
		if sole {
			var on bool
			if err := tx.QueryRowContext(ctx, "SELECT enabled AND verified AND NOT disconnecting AND failures<3 FROM fw_connector WHERE id=1").Scan(&on); err != nil {
				return err
			}
			if !on {
				return ErrStale
			}
			if want != "original" || cur.Policy != "frameworks" || cur.Expires != 0 && cur.Expires <= s.clock()+60 {
				return ErrStale
			}
			var busy bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM jobs WHERE media_id=? AND state='leased' AND lease_until>?)`, v.Media, nowMS()).Scan(&busy); err != nil {
				return err
			}
			if busy {
				return ErrRecordingBusy
			}
		}
		state := "ready"
		if action == "retire" {
			if want == v.Role && (cur.Expires == 0 || cur.Expires > s.clock()) {
				return ErrStale
			}
			state = "deleting"
		}
		if v.Role == "original" {
			if install != nil {
				if err := install(); err != nil {
					return err
				}
			}
			query := `UPDATE media_copies SET local_ok=?1 WHERE media_id=?2 AND target='frameworks' AND object_key=?3 AND s3_ok=1`
			if action == "retire" {
				query = `DELETE FROM media_copies WHERE ?1 AND media_id=?2 AND target='frameworks' AND object_key=?3 AND s3_ok=1`
			}
			res, err := tx.ExecContext(ctx, query, !sole, v.Media, v.Name)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return ErrStale
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE fw_objects SET only_copy=?,state=?,due=0,changed_at=? WHERE id=?`, sole, state, s.clock(), v.ID)
		return err
	})
}

func (s *Store) FWOriginal(ctx context.Context, name string) (id string, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT f.remote_id FROM fw_objects f JOIN media_copies c ON c.object_key=f.remote_name AND c.media_id=f.media_id
 WHERE f.remote_name=? AND f.video_role='original' AND f.state='ready' AND c.s3_ok AND c.target='frameworks'`, name).Scan(&id)
	return
}

func (s *Store) FWNeedsCopy(ctx context.Context, id int64) bool {
	var needed bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM fw_video_wanted WHERE id=? AND role='delivery')
 AND EXISTS(SELECT 1 FROM fw_connector WHERE enabled AND NOT disconnecting)
 AND NOT EXISTS(SELECT 1 FROM fw_objects WHERE media_id=? AND video_role='delivery' AND state IN ('ready','pending'))`, id, id).Scan(&needed)
	return err == nil && needed
}
func (s *Store) RequestFWCopy(ctx context.Context, id int64) {
	_, _ = s.DB.ExecContext(ctx, `DELETE FROM jobs WHERE media_id=? AND kind='mstream' AND state='done'`, id)
	_, _ = s.DB.ExecContext(ctx, "UPDATE media SET fw_retry=? WHERE id=?", s.clock()+10, id)
}
