package store

import (
	"context"
	"database/sql"
	"errors"
)

// SongView is a member's personal view of a song (Bekijken, docs/UX.md §4b3 (edit model)):
// a transpose in semitones of sounding pitch and an optional capo. It never
// changes the band's song; only that member sees it, and a bandmate who
// prints for them (Voor wie, PrintProfile) prints with it.
type SongView struct {
	Song  int64 `json:"song,omitempty"`
	Semis int   `json:"semis"`
	Capo  *int  `json:"capo"`
}

// MySongView returns the member's view of a song in the band (zero if none).
func (s *Store) MySongView(ctx context.Context, workspaceID, memberID, songID int64) (SongView, error) {
	v := SongView{}
	var capo sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT v.semis, v.capo FROM song_views v JOIN songs s ON s.id = v.song_id
		WHERE v.member_id = ? AND v.song_id = ? AND s.workspace_id = ?`, memberID, songID, workspaceID).Scan(&v.Semis, &capo)
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := s.Song(ctx, workspaceID, songID); err != nil {
			return v, err
		}
		return v, nil
	}
	if capo.Valid {
		c := int(capo.Int64)
		v.Capo = &c
	}
	return v, err
}

// MySongViews lists the member's views of the band's songs (only non-zero ones).
func (s *Store) MySongViews(ctx context.Context, workspaceID, memberID int64) ([]SongView, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT v.song_id, v.semis, v.capo FROM song_views v JOIN songs s ON s.id = v.song_id
		WHERE v.member_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL ORDER BY v.song_id`, memberID, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SongView{}
	for rows.Next() {
		var v SongView
		var capo sql.NullInt64
		if err := rows.Scan(&v.Song, &v.Semis, &capo); err != nil {
			return nil, err
		}
		if capo.Valid {
			c := int(capo.Int64)
			v.Capo = &c
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// SetMySongView stores (or, when it is the plain song, clears) the member's view.
func (s *Store) SetMySongView(ctx context.Context, workspaceID, memberID, songID int64, v SongView) error {
	if _, err := s.Song(ctx, workspaceID, songID); err != nil {
		return err
	}
	if v.Semis == 0 && v.Capo == nil {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM song_views WHERE member_id = ? AND song_id = ?`, memberID, songID)
		return err
	}
	var capo any
	if v.Capo != nil {
		capo = *v.Capo
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO song_views(member_id, song_id, semis, capo, updated_at) VALUES (?,?,?,?,?)
		ON CONFLICT(member_id, song_id) DO UPDATE SET semis = excluded.semis, capo = excluded.capo, updated_at = excluded.updated_at`,
		memberID, songID, v.Semis, capo, now())
	return err
}
