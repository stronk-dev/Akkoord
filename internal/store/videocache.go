package store

import (
	"context"
	"database/sql"
)

// VideoCopies answers for the item, with the current band's override.
// A processing machine never sees a band or its preference, just the recipe.
func (s *Store) VideoCopies(ctx context.Context, id int64) (keep, small bool) {
	if err := s.DB.QueryRowContext(ctx, `SELECT `+videoCache+`,`+videoSmall+` FROM media m WHERE m.id=?`, id).Scan(&keep, &small); err != nil {
		return false, false
	}
	return keep, small
}

// PlayVideo counts at most one access per hour, without a viewer id. A
// cold cache must be allowed to recreate completed derivatives on demand.
func (s *Store) PlayVideo(ctx context.Context, id int64) (bool, error) {
	var rebuild bool
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var used int64
		var temporary bool
		err := tx.QueryRowContext(ctx, `SELECT video_used_at,`+videoTemporary+` FROM media m WHERE id=? AND kind='video'`, id).Scan(&used, &temporary)
		if err != nil {
			return err
		}
		if used > s.clock()-3600 {
			return nil
		}
		if _, err := tx.ExecContext(ctx, `UPDATE media SET video_used_at=unixepoch() WHERE id=?`, id); err != nil {
			return err
		}
		if temporary && used <= s.clock()-30*86400 {
			rebuild = true
			_, err = tx.ExecContext(ctx, `DELETE FROM jobs WHERE media_id=? AND kind IN ('mprep','mstream') AND state='done'`, id)
		}
		return err
	})
	return rebuild, err
}

// ExpireVideoCopies only offers derived files to the callback. Never a
// photo or original. Serialize against a playback touch and a current job.
func (s *Store) ExpireVideoCopies(ctx context.Context, remove func(Media, bool) (int64, error)) error {
	const cold = `(m.workspace_id IS NOT NULL OR m.card_video) AND m.kind='video' AND m.state='ready' AND
 ((NOT ` + videoCache + ` AND (m.stream='copy' OR m.poster OR m.low_copy)) OR (m.low_copy AND NOT ` + videoSmall + `))
 AND NOT EXISTS(SELECT 1 FROM jobs WHERE media_id=m.id AND state IN ('queued','leased') AND kind IN ('mprep','mstream','mclean'))`
	candidates, err := s.mediaWhere(ctx, cold+` ORDER BY m.id LIMIT 32`)
	if err != nil || len(candidates) == 0 {
		return err
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		for _, item := range candidates {
			var expire bool
			if err := tx.QueryRowContext(ctx, `SELECT NOT `+videoCache+` FROM media m WHERE id=? AND `+cold, item.ID).Scan(&expire); err == sql.ErrNoRows {
				continue
			} else if err != nil {
				return err
			}
			bytes, err := remove(item, expire)
			if err != nil {
				return err
			}
			if _, err = tx.ExecContext(ctx, `UPDATE media SET low_copy=0,stream=CASE WHEN ?1 AND stream='copy' THEN '' ELSE stream END,
 poster=CASE WHEN ?1 THEN 0 ELSE poster END,bytes=max(0,bytes-?2) WHERE id=?3`, expire, bytes, item.ID); err != nil {
				return err
			}
			if _, err = tx.ExecContext(ctx, `DELETE FROM jobs WHERE media_id=? AND kind IN ('mprep','mstream') AND state='done'`, item.ID); err != nil {
				return err
			}
		}
		return nil
	})
}
