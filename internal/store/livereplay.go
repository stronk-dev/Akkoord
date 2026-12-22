package store

import (
	"context"
	"database/sql"
	"errors"
)

// Watching a band night's stream back (P0-34). The archived video stays a
// private tray item of the streamer; the stream's own audience may play it
// until the streamer withdraws it (live_streams.members_replay).

// MembersReplay: whether the stream's audience may still watch it back.
func (s *Store) MembersReplay(ctx context.Context, stream int64) bool {
	var on bool
	if err := s.DB.QueryRowContext(ctx, `SELECT members_replay FROM live_streams WHERE id=?`, stream).Scan(&on); err != nil {
		return false
	}
	return on
}

// SetMembersReplay: only the streamer withdraws or restores it.
func (s *Store) SetMembersReplay(ctx context.Context, stream, streamer int64, on bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE live_streams SET members_replay=? WHERE id=? AND streamer=? AND workspace_id IS NOT NULL AND event_id IS NOT NULL AND record AND NOT trial`, on, stream, streamer)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ArchiveState is the archive queue's state ('', fetch, placing, done).
func (s *Store) ArchiveState(ctx context.Context, stream int64) string {
	var state string
	_ = s.DB.QueryRowContext(ctx, `SELECT archive_state FROM live_streams WHERE id=?`, stream).Scan(&state)
	return state
}

// StreamArchive is the whole archived video of a band stream while it is
// still the streamer's own at that night: not a clip, not a raw chapter,
// not moved to another band or account. ErrNotFound otherwise.
func (s *Store) StreamArchive(ctx context.Context, b LiveStream) (Media, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT m.id FROM media m JOIN members p ON p.id=m.uploader_id
 WHERE m.source_stream=? AND m.source_moment IS NULL AND m.source_part=0 AND m.kind='video' AND m.warn=''
 AND m.workspace_id=? AND m.event_id=? AND p.account_id=? AND m.state<>'uploading'
 ORDER BY m.id LIMIT 1`, b.ID, b.Workspace, b.Event, b.Streamer).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return Media{}, ErrNotFound
	}
	if err != nil {
		return Media{}, err
	}
	return s.MediaByIDAny(ctx, id)
}

// EventReplays: the recorded, finished band streams of a night, newest first.
func (s *Store) EventReplays(ctx context.Context, event int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM live_streams WHERE event_id=? AND workspace_id IS NOT NULL
 AND record AND NOT trial AND started_at>0 AND state IN ('stopping','ended') ORDER BY started_at DESC, id DESC LIMIT 10`, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// ReplayCandidates: the band's current lids, invallers and aanhang other
// than the streamer; the server narrows them to the stream's audience.
func (s *Store) ReplayCandidates(ctx context.Context, ws, streamer int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM members WHERE workspace_id=? AND removed_at IS NULL
 AND tier IN ('lid','invaller','aanhang') AND account_id IS NOT NULL AND account_id<>?`, ws, streamer)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		if rows.Scan(&a) == nil {
			out = append(out, a)
		}
	}
	return out
}

// TellReplay: "Terugkijken klaar" in the bell of each account, at most once
// per stream and person. It replaces the stream's live notice row with a new
// one, so push and mail (which go by notice id) see a new notice. The row
// holds no title; the bell and every delivery recheck access
// (ReplayVisible). It returns who was newly told.
func (s *Store) TellReplay(ctx context.Context, b LiveStream, accounts []int64) []int64 {
	var told []int64
	for _, acct := range accounts {
		err := s.tx(ctx, func(tx *sql.Tx) error {
			var done bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM scene_notices WHERE stream_id=? AND account_id=? AND what='replay')`, b.ID, acct).Scan(&done); err != nil || done {
				return ErrStale
			}
			// Without AUTOINCREMENT a freed top id would come back: take the
			// next id before the old row goes, so it is always a higher one.
			var next int64
			if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(id),0)+1 FROM scene_notices`).Scan(&next); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM scene_notices WHERE stream_id=? AND account_id=?`, b.ID, acct); err != nil {
				return err
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO scene_notices(id,account_id,kind,band_name,what,count,created_at,stream_id,workspace_id)
 VALUES(?,?,'live','','replay',1,?,?,?)`, next, acct, nowMS(), b.ID, b.Workspace)
			return err
		})
		if err == nil {
			told = append(told, acct)
		}
	}
	s.liveNoticeChanged(told, true)
	return told
}
