package store

import (
	"context"
	"database/sql"
	"errors"
)

// Personal material by the owner's consent (V14, DESIGN §9f). When a band
// moves to another server, a member's own private recordings, personal
// grip collecties and private pen stay behind unless that member ticked
// *Mijn eigen opnames, grepen en pen meenemen* themselves (members.
// carry_own_at). On the target the bundle's own items wait in seat_carry for
// their seat; nobody sees them until the seat's claim is settled, then they
// become that member's private material. Nobody else can tick for a member:
// there is no route, flag or admin action that sets another member's
// consent.

// Carry is one member's own material in a band and its consent, plus what
// a bundle brought for the member's seat that has not arrived yet.
type Carry struct {
	On         bool       `json:"on"`
	Recordings int        `json:"recordings"`
	Grips      int        `json:"grips"`
	Ink        int        `json:"ink"`
	Held       *CarryHeld `json:"held,omitempty"`
}

// CarryHeld is what waits for a claimed seat. From is the unix time it
// arrives (the end of the refusal day), 0 when it arrives at once.
type CarryHeld struct {
	Recordings int   `json:"recordings"`
	Grips      int   `json:"grips"`
	Ink        int   `json:"ink"`
	From       int64 `json:"from"`
}

// Own material of member in band ws, the scope export-band takes with
// consent. Args: ws, member.
const (
	carryRecordings = `SELECT count(*) FROM recordings r WHERE r.workspace_id = ?1 AND r.uploaded_by = ?2 AND r.visibility = 'private'
 AND r.parent_id IS NULL AND r.state != 'uploading' AND r.release_master = 0`
	carryGrips = `SELECT count(*) FROM voicing_sheets g WHERE g.workspace_id = ?1 AND g.song_id IS NULL
 AND (g.owner_id = ?2 OR g.owner_account = (SELECT account_id FROM members WHERE id = ?2))`
	carryInk = `SELECT count(*) FROM ink_private p JOIN songs s ON s.id = p.song_id WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL AND p.member_id = ?2`
)

// ErrCarry: not a signed-in member of this band.
var ErrCarry = errors.New("not a current member with an account")

// SetCarry records member's own choice to take their own material along
// when band ws moves (on) or to leave it (off).
func (s *Store) SetCarry(ctx context.Context, ws, member int64, on bool) error {
	var at any
	if on {
		at = now()
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE members SET carry_own_at = ? WHERE id = ? AND workspace_id = ? AND account_id IS NOT NULL AND removed_at IS NULL`, at, member, ws)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrCarry
	}
	return nil
}

// Carry reads member's own material in band ws, the consent and what is
// held for the member's seat.
func (s *Store) Carry(ctx context.Context, ws, member int64) (Carry, error) {
	var c Carry
	var at, until sql.NullInt64
	if err := s.DB.QueryRowContext(ctx, `SELECT carry_own_at, refuse_until FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, member, ws).Scan(&at, &until); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return c, ErrNotFound
		}
		return c, err
	}
	c.On = at.Valid
	for _, x := range []struct {
		q string
		n *int
	}{{carryRecordings + ` AND NOT EXISTS (SELECT 1 FROM seat_carry c WHERE c.recording_id = r.id)`, &c.Recordings}, {carryGrips, &c.Grips}, {carryInk, &c.Ink}} {
		if err := s.DB.QueryRowContext(ctx, x.q, ws, member).Scan(x.n); err != nil {
			return c, err
		}
	}
	var h CarryHeld
	if err := s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(kind = 'recording'), 0), coalesce(sum(kind = 'grips'), 0), coalesce(sum(kind = 'ink'), 0) FROM seat_carry WHERE member_id = ?`, member).
		Scan(&h.Recordings, &h.Grips, &h.Ink); err != nil {
		return c, err
	}
	if h.Recordings+h.Grips+h.Ink > 0 {
		if until.Valid && until.Int64 > now() {
			h.From = until.Int64
		}
		c.Held = &h
	}
	return c, nil
}

// settledSeat: the seat's claim can no longer be undone by anyone but
// the person (V12): it has an account, it does not wait for a second lid,
// and the refusal day is over or no other claimed lid could refuse. Args: now.
const settledSeat = `m.account_id IS NOT NULL AND m.claimed_at IS NOT NULL AND m.removed_at IS NULL AND m.tier <> 'wacht'
 AND (m.refuse_until IS NULL OR m.refuse_until <= ?1 OR NOT EXISTS (SELECT 1 FROM members l WHERE l.workspace_id = m.workspace_id
  AND l.id <> m.id AND l.tier = 'lid' AND l.account_id IS NOT NULL AND l.removed_at IS NULL))`

// SettleCarry gives every settled seat what a bundle held for it: the
// recordings become the member's private rounds, the grips their personal
// collecties, the pen their private layer (added to strokes they drew
// since). Returns how many seats got their material. A band fenced for a
// move to another server is skipped (moves.go): its seats settle there.
func (s *Store) SettleCarry(ctx context.Context) (int, error) {
	type seat struct{ id, ws, acct int64 }
	var seats []seat
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT m.id, m.workspace_id, m.account_id FROM seat_carry c JOIN members m ON m.id = c.member_id WHERE `+settledSeat+` AND `+notFenced("m"), now())
	if err != nil {
		return 0, err
	}
	for rows.Next() {
		var x seat
		if err := rows.Scan(&x.id, &x.ws, &x.acct); err != nil {
			rows.Close()
			return 0, err
		}
		seats = append(seats, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	done := 0
	for _, x := range seats {
		if err := s.settleSeat(ctx, x.id, x.ws, x.acct); err != nil {
			return done, err
		}
		done++
	}
	return done, nil
}

func (s *Store) settleSeat(ctx context.Context, member, ws, acct int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Still settled, inside the write (a refusal may have come in between).
	var ok bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m WHERE m.id = ?2 AND m.account_id = ?3 AND `+settledSeat+`)`, now(), member, acct).Scan(&ok); err != nil || !ok {
		return err
	}
	t := now()
	for _, q := range []struct {
		sql  string
		args []any
	}{
		// The owner trigger (0108) gives the row the seat's account.
		{`UPDATE recordings SET uploaded_by = ?1, updated_at = ?3 WHERE workspace_id = ?2 AND uploaded_by IS NULL AND visibility = 'private'
 AND id IN (SELECT recording_id FROM seat_carry WHERE member_id = ?1 AND kind = 'recording')`, []any{member, ws, t}},
		{`INSERT INTO voicing_sheets(workspace_id, owner_account, name, body_json, source_json, created_at, updated_at)
 SELECT ?2, ?3, name, body, '{}', at, ?4 FROM seat_carry WHERE member_id = ?1 AND kind = 'grips' ORDER BY id`, []any{member, ws, acct, t}},
		{`INSERT INTO ink_private(song_id, member_id, strokes, rev, updated_at)
 SELECT song_id, ?1, body, 1, ?2 FROM seat_carry WHERE member_id = ?1 AND kind = 'ink' ORDER BY id
 ON CONFLICT(song_id, member_id) DO UPDATE SET
  strokes = (SELECT json_group_array(json(j.value)) FROM (SELECT value FROM json_each(excluded.strokes) UNION ALL SELECT value FROM json_each(ink_private.strokes)) j),
  rev = ink_private.rev + 1, updated_at = excluded.updated_at`, []any{member, t}},
		{`DELETE FROM seat_carry WHERE member_id = ?`, []any{member}},
	} {
		if _, err := tx.ExecContext(ctx, q.sql, q.args...); err != nil {
			return err
		}
	}
	return tx.Commit()
}
