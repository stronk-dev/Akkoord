package store

import (
	"context"
	"database/sql"
	"time"
)

// ChartRejection is one chord chart the band turned down for a song.
type ChartRejection struct {
	Chart string `json:"chart"`
	By    string `json:"by,omitempty"` // display name; "" once the member is gone
	At    int64  `json:"at"`           // unix s
}

// ChartRejections lists the charts the band turned down for a song, newest
// first. ErrNotFound when the song is not the band's.
func (s *Store) ChartRejections(ctx context.Context, workspaceID, songID int64) ([]ChartRejection, error) {
	if err := s.bandSong(ctx, workspaceID, songID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT c.chart, coalesce(m.display_name, ''), c.created_at FROM chart_rejections c
		LEFT JOIN members m ON m.id = c.created_by
		WHERE c.workspace_id = ? AND c.song_id = ? ORDER BY c.created_at DESC, c.chart LIMIT 200`, workspaceID, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChartRejection{}
	for rows.Next() {
		var c ChartRejection
		if err := rows.Scan(&c.Chart, &c.By, &c.At); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// RejectChart records that the band turned a chart down for a song. Turning
// the same chart down again keeps the first record.
func (s *Store) RejectChart(ctx context.Context, workspaceID, songID, memberID int64, chart string) error {
	if err := s.bandSong(ctx, workspaceID, songID); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO chart_rejections(workspace_id, song_id, chart, created_by, created_at)
		VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING`, workspaceID, songID, chart, memberID, time.Now().Unix())
	return err
}

// UnrejectChart takes a rejection back (the undo of "Klopt niet").
func (s *Store) UnrejectChart(ctx context.Context, workspaceID, songID int64, chart string) error {
	if err := s.bandSong(ctx, workspaceID, songID); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM chart_rejections WHERE workspace_id = ? AND song_id = ? AND chart = ?`, workspaceID, songID, chart)
	return err
}

func (s *Store) bandSong(ctx context.Context, workspaceID, songID int64) error {
	var one int
	err := s.DB.QueryRowContext(ctx, `SELECT 1 FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`, workspaceID, songID).Scan(&one)
	if err == sql.ErrNoRows {
		return ErrNotFound
	}
	return err
}
