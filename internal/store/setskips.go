package store

import (
	"context"
	"encoding/json"
)

// Songs skipped tonight on Podium (S55, migration 0255). Overslaan skips a
// song of a set for one night only (E90, S43): the set keeps it for the next
// gig, and the stage tells the band which songs of the set it skipped on
// which session day. Gespeeld afterwards does not propose them as played,
// and a confirmed gig whose set held them does not make them Klaar
// (statusFacts). An undo takes a skip back.

// SetSkips lists the songs of set id skipped on day, in the order skipped.
// ErrNotFound when the set is not band ws's.
func (s *Store) SetSkips(ctx context.Context, ws, id int64, day string) ([]int64, error) {
	if _, err := s.Setlist(ctx, ws, id); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT song_id FROM set_skips WHERE setlist_id = ? AND day = ? ORDER BY at, song_id`, id, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []int64{}
	for rows.Next() {
		var n int64
		if err := rows.Scan(&n); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// SkipSongs records skip and takes back unskip for set id on day. A song to
// skip must be on the set (ErrBadChoice otherwise); taking back a skip that
// is not there is a no-op. ErrNotFound when the set is not band ws's.
func (s *Store) SkipSongs(ctx context.Context, ws, id int64, day string, skip, unskip []int64) error {
	sl, err := s.Setlist(ctx, ws, id)
	if err != nil {
		return err
	}
	var body struct {
		Items []struct {
			Song int64 `json:"song"`
		} `json:"items"`
	}
	if err := json.Unmarshal(sl.Body, &body); err != nil {
		return err
	}
	on := map[int64]bool{}
	for _, it := range body.Items {
		if it.Song > 0 {
			on[it.Song] = true
		}
	}
	for _, n := range skip {
		if !on[n] {
			return ErrBadChoice
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, n := range unskip {
		if _, err := tx.ExecContext(ctx, `DELETE FROM set_skips WHERE setlist_id = ? AND day = ? AND song_id = ?`, id, day, n); err != nil {
			return err
		}
	}
	for _, n := range skip {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO set_skips(setlist_id, day, song_id) VALUES (?, ?, ?)`, id, day, n); err != nil {
			return err
		}
	}
	return tx.Commit()
}
