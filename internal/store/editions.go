package store

import "context"

// Editions (DESIGN §9): selected chapters of a recording published as an
// independent recording. The edition is an ordinary recording row with its
// own file; source_id only lets the source's own viewers find it again.

// EditionRef is an edition as listed on its source (for those who see both).
type EditionRef struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	Visibility string  `json:"visibility"`
	Duration   float64 `json:"duration"`
	Chapters   int     `json:"chapters"`
}

// Editions lists the complete editions cut from source that viewer may see.
func (s *Store) Editions(ctx context.Context, ws, source, viewer int64) ([]EditionRef, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.name, r.visibility, r.duration, json_array_length(r.chapters_json) FROM recordings r
		WHERE r.workspace_id = ?1 AND r.source_id = ?3 AND r.state != 'uploading' AND r.parent_id IS NULL AND `+visibleSQL("?2")+`
		ORDER BY r.id`, ws, viewer, source)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []EditionRef{}
	for rows.Next() {
		var e EditionRef
		if err := rows.Scan(&e.ID, &e.Name, &e.Visibility, &e.Duration, &e.Chapters); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// CreateEdition inserts a rendered edition of source (at revision rev, by its
// uploader by) shared with the band, and lets install move the file into
// place inside the same transaction: the row exists only with its file.
// ErrStale when the source changed since, ErrNotFound when it is gone.
func (s *Store) CreateEdition(ctx context.Context, ws, source, rev, by int64, out Recording, install func(id int64) error) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO recordings(workspace_id, name, day, part, event_id, setlist_id, uploaded_by, ext, mime, size, received,
		state, duration, chapters_json, skips_json, visibility, shared_at, source_id, source_rev, created_at, updated_at)
		SELECT workspace_id, name, day, part, event_id, setlist_id, uploaded_by, ?, ?, ?, ?, 'published', ?, ?, '[]', 'band', ?, id, rev, ?, ?
		FROM recordings WHERE workspace_id = ? AND id = ? AND rev = ? AND uploaded_by = ? AND parent_id IS NULL AND state != 'uploading'`,
		out.Ext, out.Mime, out.Size, out.Size, out.Duration, string(out.Chapters), t, t, t, ws, source, rev, by)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		var exists bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings WHERE workspace_id = ? AND id = ?)`, ws, source).Scan(&exists)
		if !exists {
			return 0, ErrNotFound
		}
		return 0, ErrStale
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err := install(id); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// PublishEdition shares an edition uploaded from the browser with the band
// once it is complete (an edition is published the moment it exists).
func (s *Store) PublishEdition(ctx context.Context, ws, id int64) error {
	t := now()
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET state = 'published', visibility = 'band', shared_at = ?, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND source_rev > 0 AND state = 'draft'`, t, t, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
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

// EditionAt is the edition already cut from source at revision rev, or 0:
// publishing the same selection twice gives the same edition.
func (s *Store) EditionAt(ctx context.Context, ws, source, rev int64) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(max(id), 0) FROM recordings WHERE workspace_id = ? AND source_id = ? AND source_rev = ? AND parent_id IS NULL`, ws, source, rev).Scan(&id)
	return id, err
}
