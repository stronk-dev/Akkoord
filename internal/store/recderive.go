package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

// What the server derived from a recording with ffmpeg (DESIGN §9). None of
// these bump the rev: they are not part of the edit document, so an editor
// saving at the same time is never told someone else changed it.

// SetMeta stores what ffprobe said about the file.
func (s *Store) SetMeta(ctx context.Context, id int64, meta json.RawMessage) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE recordings SET meta_json = ? WHERE id = ?`, string(meta), id)
		return err
	})
}

// SetMeasured stores the duration the server measured; from then on edits
// cannot change it. Chapters and skips are clamped to it by the caller.
func (s *Store) SetMeasured(ctx context.Context, id int64, duration float64) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE recordings SET probed = 1, duration = ? WHERE id = ?`, duration, id)
		return err
	})
}

// SetSpans replaces chapters and skips without bumping the rev (clamping to
// a measured duration), only while the rev is still rev.
func (s *Store) SetSpans(ctx context.Context, id, rev int64, chapters, skips json.RawMessage) (bool, error) {
	var ok bool
	err := CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE recordings SET chapters_json = ?, skips_json = ? WHERE id = ? AND rev = ?`, string(chapters), string(skips), id, rev)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		ok = n == 1
		return nil
	})
	return ok, err
}

// SetPeakRate records that the multi-resolution peak files exist (0: they do not).
func (s *Store) SetPeakRate(ctx context.Context, id int64, rate int, install func() error) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE recordings SET peak_rate = ? WHERE id = ?`, rate, id)
		if err != nil {
			return err
		}
		return install()
	})
}

// SetProxy records the listening proxy's extension ("" = none).
func (s *Store) SetProxy(ctx context.Context, id int64, ext string, install func() error) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `UPDATE recordings SET proxy_ext = ? WHERE id = ?`, ext, id)
		if err != nil {
			return err
		}
		return install()
	})
}

// SetLowCopy installs a 48 kb/s copy only if its source was not recut.
func (s *Store) SetLowCopy(ctx context.Context, rec Recording, install func() error) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE recordings SET rlow=1 WHERE id=? AND local_token=?`, rec.ID, rec.LocalToken)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n != 1 {
			return ErrStale
		}
		return install()
	})
}

// Underived is a complete recording that misses one of the server derivations.
type Underived struct {
	ID, Workspace int64
	Probed, Peaks bool
	Proxy, RLow   bool
}

// UnderivedRecordings lists complete recordings (not condensed versions)
// that still miss a probe, peaks or a proxy.
func (s *Store) UnderivedRecordings(ctx context.Context) ([]Underived, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, workspace_id, probed, peak_rate > 0, proxy_ext != '', rlow FROM recordings
		WHERE workspace_id IS NOT NULL AND state != 'uploading' AND parent_id IS NULL AND (probed = 0 OR peak_rate = 0 OR proxy_ext = '' OR rlow = 0) ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Underived
	for rows.Next() {
		var u Underived
		if err := rows.Scan(&u.ID, &u.Workspace, &u.Probed, &u.Peaks, &u.Proxy, &u.RLow); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// CompleteShort stores a condensed version the server rendered: a complete
// child recording of parent, uploaded by m.
func (s *Store) CompleteShort(ctx context.Context, ws, parent, by int64, r Recording, install func(int64, string) error) (int64, error) {
	return s.createRender(ctx, ws, r.Ext, func(tx *sql.Tx, id int64, token string) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO recordings(id,local_token,workspace_id, name, day, part, night_id, uploaded_by, ext, mime, size, received, state, duration,
		parent_id, cuts_json, visibility, probed, created_at, updated_at, origin)
		SELECT ?,?,workspace_id, name, day, part, night_id, ?, ?, ?, ?, ?, 'draft', ?, id, ?, 'private', 1, ?, ?, CASE WHEN kind = 'session' THEN origin ELSE 'repetitie' END FROM recordings WHERE workspace_id = ? AND id = ?`,
			id, token, nullable(by), r.Ext, r.Mime, r.Size, r.Size, r.Duration, string(r.Cuts), now(), now(), ws, parent)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	}, install)
}
