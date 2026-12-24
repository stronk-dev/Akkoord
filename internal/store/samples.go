package store

import (
	"context"
	"database/sql"
)

// Sample songs and recordings ("Voorbeeld", migration 0045, internal/samples,
// server/samples.go). A sample row carries its key; adding skips the keys the
// band already has, removing takes every row that has one.

// SampleSongs maps the band's live sample songs' keys to their ids.
func (s *Store) SampleSongs(ctx context.Context, ws int64) (map[string]int64, error) {
	return sampleKeys(ctx, s.DB, `SELECT sample, id FROM songs WHERE workspace_id = ? AND sample IS NOT NULL AND deleted_at IS NULL AND version_of IS NULL`, ws)
}

// SampleRecordings maps the band's sample recordings' keys to their ids.
func (s *Store) SampleRecordings(ctx context.Context, ws int64) (map[string]int64, error) {
	return sampleKeys(ctx, s.DB, `SELECT sample, id FROM recordings WHERE workspace_id = ? AND sample IS NOT NULL`, ws)
}

func sampleKeys(ctx context.Context, db *sql.DB, q string, ws int64) (map[string]int64, error) {
	rows, err := db.QueryContext(ctx, q, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var k string
		var id int64
		if err := rows.Scan(&k, &id); err != nil {
			return nil, err
		}
		out[k] = id
	}
	return out, rows.Err()
}

// CreateSampleSong adds a sample song: a song with its first revision (rule
// 4: every save is a revision), marked with its key.
func (s *Store) CreateSampleSong(ctx context.Context, ws, author int64, key, body string) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	id, err := createSong(ctx, tx, ws, author, body)
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET sample = ? WHERE id = ?`, key, id); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// CreateSampleRecording adds a finished recording that is the band's at once
// (published, shared): its file is written by the caller (ext webm). r carries
// name, day, duration, chapters, peaks, peak_ref, kind and song.
func (s *Store) CreateSampleRecording(ctx context.Context, m Member, key string, r Recording) (Recording, error) {
	chapters, peaks := "[]", "[]"
	if r.Chapters != nil {
		chapters = string(r.Chapters)
	}
	if r.Peaks != nil {
		peaks = string(r.Peaks)
	}
	if r.Kind == "" {
		r.Kind = KindSession
	}
	t := now()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO recordings(id,workspace_id, name, day, uploaded_by, ext, mime, size, received, state, duration,
		visibility, shared_at, chapters_json, peaks_json, peak_ref, norm, kind, song_id, sample, created_at, updated_at, origin)
		VALUES ((SELECT last_id+1 FROM recording_id_clock),?,?,?,?,'webm','audio/webm',?,?,'published',?,'band',?,?,?,?,1,?,?,?,?,?,?)`,
		m.Workspace.ID, r.Name, r.Day, m.ID, r.Size, r.Size, r.Duration, t, chapters, peaks, r.PeakRef, r.Kind, nullable(r.SongID), key, t, t, DefaultOrigin(r.Kind, r.SongID != 0, ""))
	if err != nil {
		return Recording{}, err
	}
	id, _ := res.LastInsertId()
	if err := syncNights(ctx, s.DB, m.Workspace.ID, m.ID, nightRecordings.name); err != nil {
		return Recording{}, err
	}
	// Seen by the one who added it: nothing "Nieuw" for them.
	s.MarkRecordingSeen(ctx, m, id)
	return s.Recording(ctx, m.Workspace.ID, id)
}

// RemoveSamples soft-deletes every sample song (as DeleteSong does, share
// links included) and deletes every sample recording, returning those so the
// caller can remove their files.
func (s *Store) RemoveSamples(ctx context.Context, ws int64) (songs int, recs []Recording, err error) {
	ids, err := s.SampleRecordings(ctx, ws)
	if err != nil {
		return 0, nil, err
	}
	for _, id := range ids {
		r, err := s.DeleteRecording(ctx, ws, id)
		if err != nil && err != ErrNotFound {
			return 0, recs, err
		}
		if err == nil {
			recs = append(recs, r)
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, recs, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM share_links WHERE workspace_id = ? AND kind = 'song'
		AND target_id IN (SELECT id FROM songs WHERE workspace_id = ? AND sample IS NOT NULL AND version_of IS NULL AND deleted_at IS NULL)`, ws, ws); err != nil {
		return 0, recs, err
	}
	// A sample's versions go with it; a sample merged into a song of the
	// band (a version of it now) is the band's and stays.
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET deleted_at = ?1 WHERE workspace_id = ?2 AND deleted_at IS NULL
		AND version_of IN (SELECT id FROM songs WHERE workspace_id = ?2 AND sample IS NOT NULL AND version_of IS NULL)`, now(), ws); err != nil {
		return 0, recs, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE songs SET deleted_at = ? WHERE workspace_id = ? AND sample IS NOT NULL AND version_of IS NULL AND deleted_at IS NULL`, now(), ws)
	if err != nil {
		return 0, recs, err
	}
	n, _ := res.RowsAffected()
	return int(n), recs, tx.Commit()
}
