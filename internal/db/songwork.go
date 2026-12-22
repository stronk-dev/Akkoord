package db

import (
	"context"
	"database/sql"

	"github.com/stronk-dev/akkoord/internal/wordfold"
)

// SQLite's built-in NOCASE compares ASCII only. Do the final inference
// here, without disturbing explicit own-work declarations.
func backfillSongArtists(ctx context.Context, tx *sql.Conn) error {
	rows, err := tx.QueryContext(ctx, `SELECT s.id,s.artist,w.name FROM songs s
 JOIN workspaces w ON w.id=s.workspace_id WHERE s.work='' AND s.artist<>''`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		var artist, band string
		if err := rows.Scan(&id, &artist, &band); err != nil {
			return err
		}
		if a := wordfold.Name(artist); a != "" && a != wordfold.Name(band) {
			ids = append(ids, id)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, "UPDATE songs SET work='cover',makers=substr(trim(artist),1,200) WHERE id=?", id); err != nil {
			return err
		}
	}
	return nil
}
