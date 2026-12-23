package store

import (
	"context"
	"database/sql"
	"errors"
)

// One night, one identity (migration 0263, DESIGN §9 "A session is a
// night"). Every dagdeel the band did something in is one nights row; an
// afspraak is its plan (event_id), a night without one is a losse opname,
// and a losse opname added to an afspraak's night points at it with
// merged_into (its home). A night row carries no content: whether someone
// sees a night is still decided from its content (seesNight), and a night a
// viewer may not see answers like a missing one. Every change is a night
// revision. The legacy text keys (NightKey) stay written beside night_id
// until the cleanup migration; night_keys keeps every address forever.

// NightRow is one row of nights.
type NightRow struct {
	ID         int64  `json:"id"`
	Workspace  int64  `json:"-"`
	Day        string `json:"day"`
	Part       string `json:"part,omitempty"`
	Event      int64  `json:"event,omitempty"`
	MergedInto int64  `json:"merged_into,omitempty"`
	ArchivedAt int64  `json:"archived_at,omitempty"`
	ArchivedBy int64  `json:"-"`
	Rev        int64  `json:"rev"`
}

// Home is the night whose page shows this one: the night it was added to,
// or itself (one hop: merging re-points children).
func (n NightRow) Home() int64 {
	if n.MergedInto != 0 {
		return n.MergedInto
	}
	return n.ID
}

// Legacy is the night's address in the old key columns.
func (n NightRow) Legacy() Night { return Night{Day: n.Day, Part: n.Part, Event: n.Event} }

const nightCols = `id, workspace_id, day, part, coalesce(event_id,0), coalesce(merged_into,0), coalesce(archived_at,0), coalesce(archived_by,0), rev`

func scanNight(row *sql.Row) (NightRow, error) {
	var n NightRow
	err := row.Scan(&n.ID, &n.Workspace, &n.Day, &n.Part, &n.Event, &n.MergedInto, &n.ArchivedAt, &n.ArchivedBy, &n.Rev)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return n, err
}

func nightByID(ctx context.Context, q queryer, ws, id int64) (NightRow, error) {
	return scanNight(q.QueryRowContext(ctx, `SELECT `+nightCols+` FROM nights WHERE workspace_id=? AND id=?`, ws, id))
}

// NightByID reads one night of band ws. It says nothing about visibility.
func (s *Store) NightByID(ctx context.Context, ws, id int64) (NightRow, error) {
	return nightByID(ctx, s.DB, ws, id)
}

// nightRevision stores the night's current state under its current rev.
func nightRevision(ctx context.Context, q queryer, id, by int64) error {
	_, err := q.ExecContext(ctx, `INSERT INTO night_revisions(night_id, rev, event_id, merged_into, day, part, archived, by_member, at)
 SELECT id, rev, event_id, merged_into, day, part, archived_at IS NOT NULL, nullif(?2,0), ?3 FROM nights WHERE id=?1`, id, by, nowMS())
	return err
}

// addNightKey records an address of a night. An address already taken
// keeps its night: a fresh upload at an old address is its own night.
func addNightKey(ctx context.Context, q queryer, ws int64, key string, id int64) error {
	_, err := q.ExecContext(ctx, `INSERT INTO night_keys(workspace_id, key, night_id) VALUES (?,?,?) ON CONFLICT DO NOTHING`, ws, key, id)
	return err
}

func newNight(ctx context.Context, q queryer, ws int64, day, part string, event, merged, by int64) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `INSERT INTO nights(workspace_id, day, part, event_id, merged_into, created_at) VALUES (?,?,?,nullif(?,0),nullif(?,0),?) RETURNING id`,
		ws, day, part, event, merged, nowMS()).Scan(&id)
	if err != nil {
		return 0, err
	}
	if err := nightRevision(ctx, q, id, by); err != nil {
		return 0, err
	}
	return id, addNightKey(ctx, q, ws, NightKey(day, part, event), id)
}

// nightOf is the night of afspraak event of band ws, created with the
// afspraak's day and part when it has none yet.
func nightOf(ctx context.Context, q queryer, ws, event, by int64) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `SELECT id FROM nights WHERE workspace_id=? AND event_id=?`, ws, event).Scan(&id)
	if err == nil || !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	var day, part string
	if err := q.QueryRowContext(ctx, `SELECT day, part FROM events WHERE workspace_id=? AND id=?`, ws, event).Scan(&day, &part); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			err = ErrNotFound
		}
		return 0, err
	}
	return newNight(ctx, q, ws, day, part, event, 0, by)
}

// NightOf is the night of an afspraak, created on first content.
func (s *Store) NightOf(ctx context.Context, ws, event, by int64) (id int64, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		id, err = nightOf(ctx, tx, ws, event, by)
		return err
	})
	return id, err
}

// soleAfspraak is the afspraak a loose night on day/part joins by itself
// (leader 23 Dec, S96 Q1): the day's only afspraak for that part, and
// confirmed. The same rule as matchedRounds, which shows such audio on the
// afspraak today; Loshalen undoes it.
func soleAfspraak(ctx context.Context, q queryer, ws int64, day, part string) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `SELECT e.id FROM events e WHERE e.workspace_id=?1 AND e.day=?2 AND e.state='bevestigd'
 AND (?3='' OR e.part=?3)
 AND NOT EXISTS (SELECT 1 FROM events o WHERE o.workspace_id=e.workspace_id AND o.day=e.day AND o.id!=e.id AND (?3='' OR o.part=?3))`,
		ws, day, part).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return id, err
}

// looseNight is where content without an afspraak goes: on a day whose only
// afspraak (for that part) is confirmed, a loose night added to that
// afspraak's night; otherwise the newest loose, unmerged, unarchived night
// of that day part. Either is created when there is none.
func looseNight(ctx context.Context, q queryer, ws int64, day, part string, by int64) (int64, error) {
	// A night someone took loose (Loshalen) keeps what arrives for it later.
	var kept int64
	err := q.QueryRowContext(ctx, `SELECT n.id FROM nights n WHERE n.workspace_id=? AND n.day=? AND n.part=? AND n.event_id IS NULL
 AND n.merged_into IS NULL AND n.archived_at IS NULL
 AND EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id=n.id AND r.merged_into IS NOT NULL) ORDER BY n.id DESC LIMIT 1`, ws, day, part).Scan(&kept)
	if err == nil || !errors.Is(err, sql.ErrNoRows) {
		return kept, err
	}
	ev, err := soleAfspraak(ctx, q, ws, day, part)
	if err != nil {
		return 0, err
	}
	var home int64
	if ev != 0 {
		if home, err = nightOf(ctx, q, ws, ev, by); err != nil {
			return 0, err
		}
	}
	var id int64
	err = q.QueryRowContext(ctx, `SELECT id FROM nights WHERE workspace_id=? AND day=? AND part=? AND event_id IS NULL
 AND coalesce(merged_into,0)=? AND archived_at IS NULL ORDER BY id DESC LIMIT 1`, ws, day, part, home).Scan(&id)
	if err == nil || !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	return newNight(ctx, q, ws, day, part, 0, home, by)
}

// LooseNight is the night content without an afspraak belongs to (above).
func (s *Store) LooseNight(ctx context.Context, ws int64, day, part string, by int64) (id int64, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		id, err = looseNight(ctx, tx, ws, day, part, by)
		return err
	})
	return id, err
}

// ResolveNightKey finds the night behind an old address for viewer m, with
// today's rule (visibleTarget): an afspraak's address is that afspraak's
// night. At a loose address that Afspraak van maken converted, the loose
// night there now wins when the viewer sees it, else the newest converted
// night they see, else the loose night (or ErrNotFound when there is none).
// An old link never reveals that a private upload existed. ErrNotFound when
// the address never had a night. The caller still checks that the viewer
// sees the night (seesNight).
func (s *Store) ResolveNightKey(ctx context.Context, m Member, key string, media NightMediaAccess) (NightRow, error) {
	k, ok := ParseNight(key)
	if !ok {
		return NightRow{}, ErrNotFound
	}
	var out NightRow
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		ws := m.Workspace.ID
		own, err := scanNight(tx.QueryRowContext(ctx, `SELECT `+nightCols+` FROM nights WHERE id=(SELECT night_id FROM night_keys WHERE workspace_id=? AND key=?)`, ws, key))
		if err != nil {
			if errors.Is(err, ErrNotFound) && k.Event == 0 {
				own = NightRow{}
			} else {
				return err
			}
		}
		if k.Event != 0 {
			out = own
			return nil
		}
		rows, err := tx.QueryContext(ctx, `SELECT n.id FROM night_links l JOIN nights n ON n.event_id=l.event_id AND n.workspace_id=l.workspace_id
 WHERE l.workspace_id=? AND l.old_key=? ORDER BY l.event_id DESC`, ws, key)
		if err != nil {
			return err
		}
		var ids []int64
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			ids = append(ids, id)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		fresh := own.ID != 0 && own.Event == 0
		if len(ids) == 0 {
			if own.ID == 0 {
				return ErrNotFound
			}
			out = own
			return nil
		}
		if fresh {
			if ok, err := seesNight(ctx, tx, m, own.Legacy(), media); err != nil || ok {
				out = own
				return err
			}
		}
		for _, id := range ids {
			n, err := nightByID(ctx, tx, ws, id)
			if err != nil {
				return err
			}
			if ok, err := seesNight(ctx, tx, m, n.Legacy(), media); err != nil || ok {
				out = n
				return err
			}
		}
		if !fresh {
			return ErrNotFound
		}
		out = own
		return nil
	})
	return out, err
}

// moveEventNight: the afspraak's night follows its day and part (S96 M2),
// as a night revision, and keeps its old address.
func moveEventNight(ctx context.Context, q queryer, ws, event, by int64, next Night) error {
	var id int64
	err := q.QueryRowContext(ctx, `UPDATE nights SET day=?, part=?, rev=rev+1 WHERE workspace_id=? AND event_id=? RETURNING id`, next.Day, next.Part, ws, event).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // no content yet: no night
	}
	if err != nil {
		return err
	}
	if err := nightRevision(ctx, q, id, by); err != nil {
		return err
	}
	return addNightKey(ctx, q, ws, next.Key(), id)
}

// carryEventNight moves an afspraak's evening from old to next (S96 M2):
// its night row, as a night revision. Recordings are not rewritten: they
// are read at their night's day and part (recDaySQL), and a recording's own
// day stays what it was. Rows still without a night get it first, so none
// is left on the old day. The cheap legacy columns of photos, kladblok and
// album settings and the text keys of the archive, judging, public page
// and consent links are still moved along (dual write until the cleanup),
// so an older binary reads the same evening. Public photos follow their
// media row (trigger media_public_night).
func carryEventNight(ctx context.Context, tx *sql.Tx, m Member, event int64, old, next Night) error {
	ws := m.Workspace.ID
	if err := syncNights(ctx, tx, ws, m.ID); err != nil {
		return err
	}
	for _, stmt := range []string{
		`UPDATE media SET day=?1, part=?2 WHERE workspace_id=?3 AND event_id=?4`,
		`UPDATE pad_lines SET day=?1, part=?2 WHERE workspace_id=?3 AND event_id=?4`,
		`UPDATE OR IGNORE media_nights SET day=?1, part=?2 WHERE workspace_id=?3 AND event_id=?4`,
	} {
		if _, err := tx.ExecContext(ctx, stmt, next.Day, next.Part, ws, event); err != nil {
			return err
		}
	}
	if err := rekeyNight(ctx, tx, ws, old.Key(), next.Key()); err != nil {
		return err
	}
	return moveEventNight(ctx, tx, ws, event, m.ID, next)
}

// rekeyNight moves the rows keyed by a night's text from one key to
// another. A row already at the destination wins (UPDATE OR IGNORE).
func rekeyNight(ctx context.Context, tx *sql.Tx, ws int64, from, to string) error {
	if from == to {
		return nil
	}
	for _, stmt := range []string{
		`UPDATE OR IGNORE archived_nights SET night=?1 WHERE workspace_id=?2 AND night=?3`,
		`UPDATE OR IGNORE judge_progress SET night=?1 WHERE member_id IN (SELECT id FROM members WHERE workspace_id=?2) AND night=?3`,
		`UPDATE OR IGNORE notices SET what=?1 WHERE member_id IN (SELECT id FROM members WHERE workspace_id=?2) AND kind='judge' AND what=?3`,
		`UPDATE OR IGNORE public_nights SET night=?1 WHERE workspace_id=?2 AND night=?3`,
		`UPDATE photo_asks SET night=?1 WHERE workspace_id=?2 AND night=?3`,
		`UPDATE media_public SET night=?1 WHERE workspace_id=?2 AND night=?3`,
	} {
		if _, err := tx.ExecContext(ctx, stmt, to, ws, from); err != nil {
			return err
		}
	}
	return nil
}
