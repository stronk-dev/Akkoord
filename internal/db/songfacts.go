package db

import (
	"context"
	"database/sql"

	"github.com/stronk-dev/akkoord/internal/songfacts"
)

// backfillSongFacts fills songs.tempo and songs.duration (migration
// song_tags, E87) from each song's head text; later saves keep them.
func backfillSongFacts(ctx context.Context, tx *sql.Conn) error {
	rows, err := tx.QueryContext(ctx, `SELECT s.id, r.body FROM songs s JOIN revisions r ON r.id = s.head_revision_id`)
	if err != nil {
		return err
	}
	type fact struct{ id, tempo, duration int64 }
	var out []fact
	for rows.Next() {
		var id int64
		var body string
		if err := rows.Scan(&id, &body); err != nil {
			rows.Close()
			return err
		}
		if t, d := songfacts.Facts(body); t != 0 || d != 0 {
			out = append(out, fact{id, int64(t), int64(d)})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, f := range out {
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET tempo = ?, duration = ? WHERE id = ?`, f.tempo, f.duration, f.id); err != nil {
			return err
		}
	}
	return nil
}
