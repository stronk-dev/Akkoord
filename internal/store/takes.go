package store

import (
	"context"
	"database/sql"
	"errors"
)

// Published takes (DESIGN §9): each selected chapter of a recording becomes
// its own small recording with its own file. The take is an ordinary
// recording row; source_id and source_chapter only let the source's own
// viewers find it again and let publishing the chapter again replace it.

// SourceTakes lists the complete takes published from source (all of them:
// the caller filters what a viewer may see).
func (s *Store) SourceTakes(ctx context.Context, ws, source int64) ([]Recording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+partsModelSQL+recFrom+`
		WHERE r.workspace_id = ? AND r.source_id = ? AND r.state != 'uploading' AND r.parent_id IS NULL ORDER BY r.id`, ws, source)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Recording
	for rows.Next() {
		var model string
		r, err := scanRecording(rows, &model)
		r.PartsModel = model
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// sourceAt fails with ErrNotFound when the source is gone and ErrStale when
// it is no longer at rev (rev 0: any revision).
func sourceAt(ctx context.Context, tx *sql.Tx, ws, source, rev int64) error {
	var cur int64
	err := tx.QueryRowContext(ctx, `SELECT rev FROM recordings WHERE workspace_id = ? AND id = ?`, ws, source).Scan(&cur)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if rev != 0 && cur != rev {
		return ErrStale
	}
	return nil
}

// CreateTake inserts a rendered take of a chapter of source (at revision rev,
// by its uploader by) shared with the band, and lets install move the file
// into place inside the same transaction: the row exists only with its file.
func (s *Store) CreateTake(ctx context.Context, ws, source, rev, by int64, t Recording, install func(int64, string) error) (int64, error) {
	return s.createRender(ctx, ws, t.Ext, func(tx *sql.Tx, id int64, token string) error {
		if err := sourceAt(ctx, tx, ws, source, rev); err != nil {
			return err
		}
		n := now()
		// A take sits at its source's night.
		res, err := tx.ExecContext(ctx, `INSERT INTO recordings(id, local_token, workspace_id, name, day, part, event_id, night_id, setlist_id, uploaded_by, ext, mime, size, received,
		state, duration, chapters_json, skips_json, visibility, shared_at, source_id, source_chapter, source_rev, source_spec, gain, norm, created_at, updated_at, batch_id, origin)
		SELECT ?, ?, workspace_id, ?, day, part, event_id, night_id, setlist_id, uploaded_by, ?, ?, ?, ?, 'published', ?, ?, '[]', 'band', ?, id, ?, rev, ?, ?, ?, ?, ?,
		  (SELECT b.id FROM publish_batches b WHERE b.source_id = recordings.id), origin
		FROM recordings WHERE workspace_id = ? AND id = ? AND uploaded_by = ? AND parent_id IS NULL AND state != 'uploading' AND NOT EXISTS (SELECT 1 FROM recordings other WHERE other.source_id=recordings.id AND other.source_chapter=? AND other.state!='uploading')`,
			id, token, t.Name, t.Ext, t.Mime, t.Size, t.Size, t.Duration, string(t.Chapters), n, t.SourceChapter, t.SourceSpec, t.Gain, t.Norm, n, n, ws, source, by, t.SourceChapter)
		if err != nil {
			return err
		}
		if k, _ := res.RowsAffected(); k != 1 {
			return ErrNotFound
		}
		if err := snapshotEdit(ctx, tx, ws, id, by, false); err != nil {
			return err
		}
		return noticeTakes(ctx, tx, ws, id)
	}, install)
}

// ReplaceTake gives take new audio in place: same id, new file and chapter,
// rev + 1, the server derivations reset. Its conversation, favourites and
// keeper flag stay; timed messages move by -shift (the change in the
// chapter's start) and those that fall outside the new length lose their
// time (they join the general discussion). rev: the source revision it was
// cut from. Also check the previous take's revision and visibility
// because either can change while a render is in progress.
func (s *Store) ReplaceTake(ctx context.Context, ws int64, old, t Recording, shift float64, drop int64, install func() error) error {
	take := old.ID
	c, closeConn, err := s.takeConn(ctx)
	if err != nil {
		return err
	}
	defer closeConn()
	tx, err := c.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := checkLease(ctx, tx); err != nil {
		return err
	}
	if t.Source != 0 {
		if err := sourceAt(ctx, tx, ws, t.Source, t.SourceRev); err != nil {
			return err
		}
	}
	if t.LocalToken == "" || t.LocalToken == old.LocalToken {
		return ErrConflict
	}
	reserved, err := tx.ExecContext(ctx, "DELETE FROM take_file_cleanup WHERE workspace_id=? AND reserved_for=? AND token=? AND ext=? AND due>unixepoch()", ws, take, t.LocalToken, t.Ext)
	if err != nil {
		return err
	}
	if n, _ := reserved.RowsAffected(); n != 1 {
		return ErrStale
	}
	if _, err = tx.ExecContext(ctx, `INSERT OR REPLACE INTO take_file_cleanup(workspace_id,recording_id,token,ext,due)
 SELECT workspace_id,id,local_token,ext,0 FROM recordings WHERE workspace_id=? AND id=?`, ws, take); err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `UPDATE recordings SET local_token=?, name = ?, ext = ?, mime = ?, size = ?, received = ?, duration = ?, chapters_json = ?, skips_json = '[]',
		peaks_json = ?, audio_rev = rev + 1, probed = 0, meta_json = '{}', proxy_ext = '', rlow=0, peak_rate = 0, source_rev = ?, source_spec = ?, gain = ?, norm = ?, peak_ref = NULL, rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND source_rev > 0 AND state != 'uploading' AND local_token=? AND rev=? AND visibility=?`,
		t.LocalToken, t.Name, t.Ext, t.Mime, t.Size, t.Size, t.Duration, string(t.Chapters), peaksOr(t), t.SourceRev, t.SourceSpec, t.Gain, t.Norm, now(), ws, take, old.LocalToken, old.Rev, old.Visibility)
	if err != nil {
		return err
	}
	if k, _ := res.RowsAffected(); k != 1 {
		return ErrStale
	}
	if old.Visibility == "private" {
		if _, err := tx.ExecContext(ctx, "UPDATE recordings SET visibility='band',shared_at=? WHERE id=?", now(), take); err != nil {
			return err
		}
		if err := inviteJudge(ctx, tx, ws, take); err != nil {
			return err
		}
		if err := noticeTakes(ctx, tx, ws, take); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM recording_seen WHERE recording_id=?", take); err != nil {
			return err
		}
	}
	// A condensed recording has a separate playable row. Detach it
	// atomically, even when the process dies before cleaning up its files.
	if _, err := tx.ExecContext(ctx, "DELETE FROM recordings WHERE workspace_id=? AND parent_id=?", ws, take); err != nil {
		return err
	}
	// A republished take has new bytes under the same id. Retire only the
	// previous generation's opaque key, inside the replacement transaction.
	if _, err := tx.ExecContext(ctx, `UPDATE recording_copies SET retired_id=NULL WHERE retired_id=?`, take); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE recording_copies SET recording_id=NULL WHERE recording_id=?`, take); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM jobs WHERE recording_id=?`, take); err != nil {
		return err
	}
	if err := snapshotEdit(ctx, tx, ws, take, 0, false); err != nil {
		return err
	}
	if err := shiftMessages(ctx, tx, take, shift, t.Duration); err != nil {
		return err
	}
	if drop != 0 {
		res, err := tx.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id=? AND id=? AND source_id=? AND source_rev=? AND source_chapter=? AND state='uploading' AND received=size`, ws, drop, t.Source, t.SourceRev, t.SourceChapter)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
	}
	if err := install(); err != nil {
		return err
	}
	return tx.Commit()
}

func peaksOr(t Recording) string {
	if t.Peaks != nil {
		return string(t.Peaks)
	}
	return "[]"
}

// shiftMessages moves the timed messages of recording rec by -shift; those
// outside [0, length] become untimed.
func shiftMessages(ctx context.Context, tx *sql.Tx, rec int64, shift, length float64) error {
	const conv = `conversation_id IN (SELECT id FROM conversations WHERE recording_id = ?3)`
	if shift != 0 {
		if _, err := tx.ExecContext(ctx, `UPDATE messages SET at = at - ?1, at_end = CASE WHEN at_end IS NULL THEN NULL ELSE at_end - ?1 END, updated_at = ?2
			WHERE at IS NOT NULL AND `+conv, shift, nowMS(), rec); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE messages SET at = NULL, at_end = NULL, updated_at = ?1
		WHERE at IS NOT NULL AND (at < 0 OR at > ?2) AND `+conv, nowMS(), length+0.001, rec); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `UPDATE messages SET at_end = ?1, updated_at = ?2 WHERE at_end > ?1 AND `+conv, length, nowMS(), rec)
	return err
}

// UpdateTakeMeta saves a take's new name and chapter (title, song, markers)
// when only those changed at the source: no new audio, rev + 1.
func (s *Store) UpdateTakeMeta(ctx context.Context, ws, take, baseRev int64, t Recording) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := sourceAt(ctx, tx, ws, t.Source, t.SourceRev); err != nil {
		return err
	}
	if err := snapshotEdit(ctx, tx, ws, take, 0, true); err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `UPDATE recordings SET name = ?, chapters_json = ?, source_rev = ?, source_spec = ?, rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND source_rev > 0 AND rev=?`, t.Name, string(t.Chapters), t.SourceRev, t.SourceSpec, now(), ws, take, baseRev)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return ErrStale
	}
	if err := snapshotEdit(ctx, tx, ws, take, 0, false); err != nil {
		return err
	}
	return tx.Commit()
}

// PublishTake shares a take uploaded from the browser with the band once it
// is complete (a take is published the moment it exists).
func (s *Store) PublishTake(ctx context.Context, ws, id int64) error {
	t := now()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE recordings SET state = 'published', rev=rev+1, visibility = 'band', shared_at = ?, updated_at = ?,
		batch_id = coalesce(batch_id, (SELECT b.id FROM publish_batches b WHERE b.source_id = recordings.source_id))
		WHERE workspace_id = ? AND id = ? AND source_rev > 0 AND state='uploading' AND received=size
 AND EXISTS (SELECT 1 FROM recordings src WHERE src.workspace_id=recordings.workspace_id AND src.id=recordings.source_id AND src.rev=recordings.source_rev)
 AND NOT EXISTS (SELECT 1 FROM recordings other WHERE other.source_id=recordings.source_id AND other.source_chapter=recordings.source_chapter AND other.state!='uploading')`, t, t, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	if err := snapshotEdit(ctx, tx, ws, id, 0, false); err != nil {
		return err
	}
	if err := noticeTakes(ctx, tx, ws, id); err != nil {
		return err
	}
	return tx.Commit()
}

// SetKept marks a recording "Bewaard" (or not). Not part of the edit
// document: no rev bump.
func (s *Store) SetKept(ctx context.Context, ws, id int64, kept bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET kept = ? WHERE workspace_id = ? AND id = ? AND parent_id IS NULL`, kept, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
