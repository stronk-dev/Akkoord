package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// The jam board (DESIGN §7.0.3, migration night_places): a place the host
// set by hand on the night's board. A step is a round ("r0", "r1", …) or a
// pool song of the suggested line-up ("s<poolID>"); per step and instrument
// the host may put one player in (a sign-up going on that instrument, or a
// walk-in with it), or leave it open for the house band. Every place
// without one follows the rotation, which the client derives (hostnight.ts).
//
// Nobody has to keep places up to date: a player who signs off or is taken
// off, or a walk-in taken off the list, is no longer read as placed (the
// rotation fills the place again), and places go with the night and its
// walk-ins (PurgeWalkIns).

// MaxNightPlaces: places set by hand on one night.
const MaxNightPlaces = 400

// MaxNightRound: the highest round number a place may name.
const MaxNightRound = 199

// ErrNightPlace: the player, step or instrument does not fit this night.
var ErrNightPlace = errors.New("not a player of this night on that instrument, or no such step")

// NightPlace is one place set by hand. Player: an RSVP id, minus a walk-in
// id (as in the suggested line-up), or 0 for "Open laten".
type NightPlace struct {
	Step       string `json:"step"`
	Instrument string `json:"instrument"`
	Player     int64  `json:"player"`
}

// NightPlaces lists the places set by hand that still hold: a placed sign-up
// still going on that instrument, a placed walk-in still on the list with it.
func (s *Store) NightPlaces(ctx context.Context, ev int64) ([]NightPlace, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.step, p.instrument, coalesce(p.rsvp_id, -p.walkin_id, 0)
		FROM event_places p
		LEFT JOIN event_rsvps r ON r.id = p.rsvp_id
		LEFT JOIN event_walkins w ON w.id = p.walkin_id
		WHERE p.event_id = ?
		  AND (p.rsvp_id IS NULL OR r.status = 'going' AND r.category = ? AND r.instrument = p.instrument)
		  AND (p.walkin_id IS NULL OR w.instrument = p.instrument)
		ORDER BY p.step, p.instrument`, ev, CatPlay)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []NightPlace{}
	for rows.Next() {
		var p NightPlace
		if err := rows.Scan(&p.Step, &p.Instrument, &p.Player); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// validStep: "r<N>" with 0 ≤ N ≤ MaxNightRound, or "s<poolID>" of a song
// in this night's pool.
func (s *Store) validStep(ctx context.Context, tx *sql.Tx, ev int64, step string) bool {
	if len(step) < 2 || len(step) > 21 {
		return false
	}
	n, err := strconv.ParseInt(step[1:], 10, 64)
	if err != nil || n < 0 || strconv.FormatInt(n, 10) != step[1:] {
		return false
	}
	switch step[0] {
	case 'r':
		return n <= MaxNightRound
	case 's':
		var ok int
		return tx.QueryRowContext(ctx, `SELECT 1 FROM jam_pool WHERE id = ? AND event_id = ?`, n, ev).Scan(&ok) == nil
	}
	return false
}

// SetNightPlace puts player in the place (step, instrument) of night ev, by
// acct. player: an RSVP id, minus a walk-in id, or 0 to leave it open.
func (s *Store) SetNightPlace(ctx context.Context, ev, acct int64, step, instrument string, player int64) error {
	instrument = strings.TrimSpace(instrument)
	if instrument == "" {
		return ErrNightPlace
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if !s.validStep(ctx, tx, ev, step) {
			return ErrNightPlace
		}
		var rsvp, walkin any
		var ok int
		switch {
		case player > 0:
			if tx.QueryRowContext(ctx, `SELECT 1 FROM event_rsvps WHERE id = ? AND event_id = ? AND category = ? AND status = 'going' AND instrument = ?`,
				player, ev, CatPlay, instrument).Scan(&ok) != nil {
				return ErrNightPlace
			}
			rsvp = player
		case player < 0:
			if tx.QueryRowContext(ctx, `SELECT 1 FROM event_walkins WHERE id = ? AND event_id = ? AND instrument = ?`,
				-player, ev, instrument).Scan(&ok) != nil {
				return ErrNightPlace
			}
			walkin = -player
		}
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM event_places WHERE event_id = ? AND NOT (step = ? AND instrument = ?)`,
			ev, step, instrument).Scan(&n); err != nil {
			return err
		}
		if n >= MaxNightPlaces {
			return ErrLimit
		}
		var by any
		if acct != 0 {
			by = acct
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO event_places(event_id, step, instrument, rsvp_id, walkin_id, set_by, set_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(event_id, step, instrument) DO UPDATE SET rsvp_id = excluded.rsvp_id, walkin_id = excluded.walkin_id,
				set_by = excluded.set_by, set_at = excluded.set_at`,
			ev, step, instrument, rsvp, walkin, by, s.clock())
		return err
	})
}

// ClearNightPlace gives the place back to the rotation ("Automatisch").
// Clearing a place that was never set is fine.
func (s *Store) ClearNightPlace(ctx context.Context, ev int64, step, instrument string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM event_places WHERE event_id = ? AND step = ? AND instrument = ?`, ev, step, strings.TrimSpace(instrument))
	return err
}
