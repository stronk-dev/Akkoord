package store

import (
	"context"
	"database/sql"
)

// Achter de hand (W74, I15; DESIGN §4 "Achter de hand"; migration
// band_reserve): the band's one reserve list. A song there is one the band
// can play when the evening needs it and that is not on the fixed set: band
// data beside the song, like its labels, so no revision (AGENTS rules 3 and
// 4 untouched). Any member who plays (lid or invaller; aanhang reaches no
// setlist route) puts a song there or takes it off, with their name and the
// day shown: there is no silent "liever niet". Akkoord never adds or removes
// a song by itself. Never on public pages or share codes; in the band's move.

// ReserveSong is one song of the band's reserve list: who put it there (""
// when that member is gone) and when (unix ms).
type ReserveSong struct {
	Song int64  `json:"song"`
	By   string `json:"by,omitempty"`
	At   int64  `json:"at"`
}

// Reserve lists the band's reserve, oldest first; songs in the trash and
// arrangements (a version row never carries the mark) are left out.
func (s *Store) Reserve(ctx context.Context, ws int64) ([]ReserveSong, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.song_id, coalesce(m.display_name, ''), r.created_at
		FROM band_reserve r JOIN songs s ON s.id = r.song_id LEFT JOIN members m ON m.id = r.member_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL ORDER BY r.created_at, r.song_id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ReserveSong{}
	for rows.Next() {
		var x ReserveSong
		if err := rows.Scan(&x.Song, &x.By, &x.At); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// SetReserve puts a song of the band on its reserve list (on) or takes it
// off. Putting it there twice keeps the first name and day. ErrNotFound when
// the song is not a live song of this band.
func (s *Store) SetReserve(ctx context.Context, m Member, song int64, on bool) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := labelSong(ctx, tx, m.Workspace.ID, song); err != nil {
		return err
	}
	if on {
		_, err = tx.ExecContext(ctx, `INSERT INTO band_reserve(song_id, member_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING`, song, m.ID, nowMS())
	} else {
		_, err = tx.ExecContext(ctx, `DELETE FROM band_reserve WHERE song_id = ?`, song)
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}

// moveReserve: a merged song's mark joins the song it now belongs to (the
// old row keeps its own, for an undo), like its labels.
func moveReserve(ctx context.Context, tx *sql.Tx, into, from int64) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO band_reserve(song_id, member_id, created_at) SELECT ?, member_id, created_at FROM band_reserve WHERE song_id = ? ON CONFLICT DO NOTHING`, into, from)
	return err
}
