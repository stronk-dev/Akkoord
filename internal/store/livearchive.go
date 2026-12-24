package store

import (
	"context"
	"database/sql"
	"errors"
)

// The stream row and the private selections are the work queue. The single
// archive lane never holds a database transaction during media transfer.
type ArchiveWork struct {
	Stream, Moment, Account, Source int64
	Phase                           string
	LiveMoment
}

func (s *Store) NextArchive(ctx context.Context) (a ArchiveWork, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT stream_id,moment_id,account,source,phase,start,stop FROM (
 SELECT id stream_id,0 moment_id,streamer account,0 source,archive_state phase,0 start,0 stop,archive_due due
 FROM live_streams WHERE archive_state IN ('fetch','placing') AND archive_due<=?1
 UNION ALL
 SELECT m.stream_id,m.id,m.account_id,coalesce(m.source_media,0),'clip',m.from_ms,m.to_ms,m.render_due
 FROM live_moments m JOIN live_streams b ON b.id=m.stream_id WHERE m.to_ms>m.from_ms AND m.rendered_at IS NULL
 AND m.render_due<=?1 AND b.record AND NOT b.trial AND b.state IN ('live','interrupted','ended'))
 ORDER BY due,stream_id,moment_id LIMIT 1`, s.clock()).Scan(&a.Stream, &a.Moment, &a.Account, &a.Source, &a.Phase, &a.From, &a.To)
	return
}

func (s *Store) DeferArchive(ctx context.Context, a ArchiveWork, seconds int64, issue string) {
	if a.Moment != 0 {
		_, _ = s.DB.ExecContext(ctx, `UPDATE live_moments SET render_due=? WHERE id=? AND rendered_at IS NULL`, s.clock()+seconds, a.Moment)
	} else {
		_, _ = s.DB.ExecContext(ctx, `UPDATE live_streams SET archive_due=?,archive_error=? WHERE id=? AND archive_state=?`, s.clock()+seconds, issue, a.Stream, a.Phase)
	}
}

func (s *Store) CancelSelection(ctx context.Context, a ArchiveWork) {
	_, _ = s.DB.ExecContext(ctx, `UPDATE live_moments SET rendered_at=? WHERE id=? AND account_id=?`, s.clock(), a.Moment, a.Account)
}

// The player may show only the remaining playable parts. An archive must
// never silently skip a known part that failed, expired or was removed.
func (s *Store) ArchiveParts(ctx context.Context, stream int64) ([]BroadcastPart, error) {
	parts, err := s.BroadcastParts(ctx, stream)
	if err != nil {
		return nil, err
	}
	var total int
	if err := s.DB.QueryRowContext(ctx, "SELECT count(*) FROM live_recordings WHERE stream_id=?", stream).Scan(&total); err != nil {
		return nil, err
	}
	if len(parts) != total {
		return nil, ErrStale
	}
	return parts, nil
}

func (s *Store) ArchivedMedia(ctx context.Context, id int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.source_stream=? AND m.source_moment IS NULL ORDER BY m.source_part`, id)
}

// A tray item belongs to the member who made the selection. Only a
// full member can copy a shared band video. Personal items stay personal.
func (s *Store) SaveArchiveSelection(ctx context.Context, it Media, account int64, m LiveMoment) error {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO live_moments(stream_id,account_id,source_media,from_ms,to_ms)
 SELECT v.source_stream,?1,v.id,?2,?3 FROM media v
 WHERE v.id=?4 AND v.source_stream IS NOT NULL AND v.source_moment IS NULL AND v.state='ready' AND v.warn=''
 AND ?2>=0 AND ?3>?2 AND ?3<=round(v.duration*1000)
 AND ((v.card_video AND v.owner_account=?1) OR EXISTS(SELECT 1 FROM members p WHERE p.account_id=?1 AND p.workspace_id=v.workspace_id
 AND p.tier IN ('lid','invaller') AND p.removed_at IS NULL AND (p.id=v.uploader_id OR v.shared_at IS NOT NULL)))
 AND (SELECT count(*) FROM live_moments WHERE stream_id=v.source_stream AND account_id=?1 AND from_ms<to_ms)<50
 ON CONFLICT DO NOTHING`, account, m.From, m.To, it.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrBadChoice
	}
	return nil
}

// InstallArchive creates the complete set of rows together or none. It
// rechecks ownership, the source and the queue state before moving files
// into the media store. The callback only installs a prepared local file.
func (s *Store) InstallArchive(ctx context.Context, a ArchiveWork, items []Media, install func(int, Media) error) error {
	if len(items) == 0 {
		return ErrBadChoice
	}
	quota := s.CardQuota(ctx)
	return s.tx(ctx, func(tx *sql.Tx) error {
		var res sql.Result
		var err error
		if a.Moment != 0 {
			res, err = tx.ExecContext(ctx, `UPDATE live_moments SET rendered_at=? WHERE id=? AND stream_id=? AND account_id=? AND rendered_at IS NULL AND source_media IS ?`, s.clock(), a.Moment, a.Stream, a.Account, nullable(a.Source))
		} else {
			res, err = tx.ExecContext(ctx, `UPDATE live_streams SET archive_state='placing',archive_due=0,archive_error=''
   WHERE id=? AND streamer=? AND state='ended' AND record AND NOT trial AND archive_state='fetch'`, a.Stream, a.Account)
		}
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		for i, it := range items {
			var valid bool
			if err = tx.QueryRowContext(ctx, `SELECT
    (?1 IS NULL AND ?2 IS NULL OR EXISTS (SELECT 1 FROM members WHERE workspace_id=?1 AND id=?2 AND account_id=?3 AND removed_at IS NULL AND tier IN ('lid','invaller')))
    AND (?4=0 OR EXISTS (SELECT 1 FROM events WHERE id=?4 AND workspace_id=?1 AND day=?5 AND part=?6))
    AND EXISTS (SELECT 1 FROM live_streams b WHERE b.id=?7 AND b.record AND NOT b.trial AND
      ((?8 IS NULL AND b.workspace_id IS ?1 AND (?1 IS NOT NULL OR b.streamer=?3))
      OR EXISTS(SELECT 1 FROM media v WHERE v.id=?8 AND v.source_stream=b.id AND v.workspace_id IS ?1
       AND v.state='ready' AND v.warn='' AND (v.owner_account=?3 OR v.shared_at IS NOT NULL))))`,
				nullable(it.Workspace), nullable(it.Uploader), a.Account, it.Night.Event, it.Night.Day, it.Night.Part, a.Stream, nullable(a.Source)).Scan(&valid); err != nil {
				return err
			}
			if !valid {
				return ErrForbidden
			}
			at := nowMS()
			err = tx.QueryRowContext(ctx, `INSERT INTO media(workspace_id,owner_account,card_video,day,part,event_id,uploader_id,kind,state,name,ext,mime,size,received,bytes,sha256,taken_at,taken_src,width,height,duration,warn,created_at,updated_at,source_stream,source_moment,source_part)
    VALUES(?1,?2,?3,?4,?5,?6,?7,'video',?8,?9,?10,?11,?12,?12,?12,?13,?14,'file',?15,?16,?17,?18,?19,?19,?20,?21,?22) RETURNING id`,
				nullable(it.Workspace), a.Account, it.Workspace == 0, it.Night.Day, it.Night.Part, it.Night.Event, nullable(it.Uploader), it.State, it.Name, it.Ext, it.Mime, it.Size, it.SHA, it.TakenAt, it.Width, it.Height, it.Duration, it.Warn, at, a.Stream, nullable(a.Moment), it.SourcePart).Scan(&it.ID)
			if err != nil {
				return err
			}
			if it.Workspace == 0 {
				if err = linkCardVideo(ctx, tx, a.Account, it.ID, quota); err != nil {
					return err
				}
			} else if err = syncNights(ctx, tx, it.Workspace, it.Uploader, nightMedia.name); err != nil {
				return err
			}
			items[i] = it
		}
		for i, it := range items {
			if err := install(i, it); err != nil {
				return err
			}
		}
		return nil
	})
}

// Release DVR storage only after a confirmed home and after all selections
// relying directly on the DVR are complete. A fixed home encoder is reusable.
func (s *Store) CompleteArchive(ctx context.Context, b LiveStream) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE live_streams SET archive_state='done',archive_error='' WHERE id=? AND archive_state='placing'
  AND NOT EXISTS (SELECT 1 FROM live_moments WHERE stream_id=? AND source_media IS NULL AND rendered_at IS NULL AND from_ms<to_ms)`, b.ID, b.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		// The owner can withdraw a replay while placement is in flight.
		// Read its current term inside the write transaction.
		// A kijklink that lets its holders watch back keeps the recording
		// until it ends (ReleaseKijkHolds); the live object goes as before.
		_, err = tx.ExecContext(ctx, `UPDATE fw_objects SET state='deleting',due=0 WHERE state!='gone'
    AND EXISTS (SELECT 1 FROM live_streams WHERE id=?1 AND replay='none')
    AND ((id IN (SELECT object_id FROM live_recordings WHERE stream_id=?1) AND NOT `+kijkHeld("?1", "?4")+`)
    OR (id=?2 AND NOT ?3))`, b.ID, b.Object.ID, b.Encoder && b.Event == 0, s.clock())
		return err
	})
}

func (s *Store) ArchivePlaced(ctx context.Context, it Media) (bool, error) {
	p, err := s.MediaPlacement(ctx, it.ID)
	if err != nil {
		return false, err
	}
	if it.Warn != "" {
		return p.Local, nil
	}
	var policy string
	err = s.DB.QueryRowContext(ctx, `SELECT policy FROM fw_video_wanted WHERE id=?`, it.ID).Scan(&policy)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	if policy == "frameworks" {
		return p.Remote && p.Target == FWTarget, nil
	}
	if p.Policy != "local" {
		return p.Remote, nil
	}
	return p.Local, nil
}

// CleanupArchiveLink runs under BEGIN IMMEDIATE so the id cannot be
// reassigned between checking ownership and unlinking the staged inode.
func (s *Store) CleanupArchiveLink(ctx context.Context, id int64, remove func() error) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var claimed bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM media WHERE id=?)", id).Scan(&claimed); err != nil {
			return err
		}
		if claimed {
			return nil
		}
		return remove()
	})
}
