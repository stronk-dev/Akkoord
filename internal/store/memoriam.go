package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
)

// In memoriam (migration 0098, docs/DESIGN.md §10.2d). When a member dies,
// two lids mark them (one lid asks, another confirms; one is enough when
// the band has no other lid). From then on the member is oud-lid: their
// name, recordings, songs, messages and ink stay, their ink layers are kept
// as read-only parts, and nothing asks them anything any more (planner,
// reminders, approvals, the invallerlijst, the Muzikantkaart directory).
// Band → Leden shows a quiet "in memoriam" by their name.
//
// Against two lids "burying" a living member: the person's own devices get
// an account alert (kind memoriam) and can undo it for MemoriamUndo after it
// was set. Undoing restores the tier they had and removes the mark.

// MemoriamUndo: how long the person can undo it (seconds).
const MemoriamUndo = 30 * 86400

var (
	// ErrMemoriamSet: the member is already in memoriam.
	ErrMemoriamSet = errors.New("already in memoriam")
	// ErrMemoriamLate: the undo window is over (or it was never set).
	ErrMemoriamLate = errors.New("the 30 days to undo are over")
)

// Memoriam is one ask or mark in a band, as its lids see it.
type Memoriam struct {
	ID      int64  `json:"id"`
	Member  int64  `json:"member"`
	Name    string `json:"name"`
	AskedBy int64  `json:"asked_by,omitempty"`
	Asker   string `json:"asker,omitempty"`
	AskedAt int64  `json:"asked_at"`
	SetAt   int64  `json:"set_at,omitempty"` // 0: waiting for a second lid
	Need    int    `json:"need"`             // lids it takes (1 or 2)
}

// memoriamNeed: two lids, or one when the band has no other lid than the
// asker (the member themselves never counts).
func memoriamNeed(ctx context.Context, q queryer, ws, member int64) (int, error) {
	lids, err := otherLids(ctx, q, ws, member)
	if err != nil {
		return 0, err
	}
	return min(2, max(1, len(lids))), nil
}

// Memoriams lists the band's open asks and marks.
func (s *Store) Memoriams(ctx context.Context, ws int64) ([]Memoriam, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT x.id, x.member_id, m.display_name, coalesce(x.asked_by, 0), coalesce(a.display_name, ''), x.asked_at, coalesce(x.set_at, 0)
		FROM memoriam x JOIN members m ON m.id = x.member_id AND m.removed_at IS NULL LEFT JOIN members a ON a.id = x.asked_by
		WHERE x.workspace_id = ? ORDER BY x.id`, ws)
	if err != nil {
		return nil, err
	}
	out := []Memoriam{}
	for rows.Next() {
		var x Memoriam
		if err := rows.Scan(&x.ID, &x.Member, &x.Name, &x.AskedBy, &x.Asker, &x.AskedAt, &x.SetAt); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, x)
	}
	rows.Close()
	for i := range out {
		if out[i].Need, err = memoriamNeed(ctx, s.DB, ws, out[i].Member); err != nil {
			return nil, err
		}
	}
	return out, rows.Err()
}

// AskMemoriam: lid by asks to mark member in memoriam, or confirms another
// lid's ask. It is set once the lids it takes agree. set: it took effect now.
func (s *Store) AskMemoriam(ctx context.Context, by Member, member int64) (set bool, err error) {
	ws := by.Workspace.ID
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var byTier string
		if err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, by.ID, ws).Scan(&byTier); err != nil || byTier != TierLid {
			return ErrForbidden
		}
		var tier string
		err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, member, ws).Scan(&tier)
		if errors.Is(err, sql.ErrNoRows) || member == by.ID || tier == TierWacht {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		var id int64
		var asked sql.NullInt64
		var setAt sql.NullInt64
		err = tx.QueryRowContext(ctx, `SELECT id, asked_by, set_at FROM memoriam WHERE member_id = ?`, member).Scan(&id, &asked, &setAt)
		switch {
		case err == nil && setAt.Valid:
			return ErrMemoriamSet
		case err == nil && asked.Valid && asked.Int64 == by.ID:
			return nil // asked before: still waiting for another lid
		case err == nil:
			if _, err := tx.ExecContext(ctx, `UPDATE memoriam SET confirmed_by = ? WHERE id = ?`, by.ID, id); err != nil {
				return err
			}
			set = true
			return s.setMemoriam(ctx, tx, by, id)
		case !errors.Is(err, sql.ErrNoRows):
			return err
		}
		if err := tx.QueryRowContext(ctx, `INSERT INTO memoriam(workspace_id, member_id, prev_tier, asked_by, asked_at) VALUES (?,?,?,?,?) RETURNING id`,
			ws, member, tier, by.ID, s.clock()).Scan(&id); err != nil {
			return err
		}
		need, err := memoriamNeed(ctx, tx, ws, member)
		if err != nil || need > 1 {
			return err
		}
		set = true
		return s.setMemoriam(ctx, tx, by, id)
	})
	return set, err
}

// setMemoriam makes the marked member oud-lid (unless they already are),
// keeps their ink as read-only parts, drops what would still ask them
// something, and alerts the person's own devices.
func (s *Store) setMemoriam(ctx context.Context, tx *sql.Tx, by Member, id int64) error {
	var member, acct int64
	var name, tier, band string
	if err := tx.QueryRowContext(ctx, `SELECT m.id, coalesce(m.account_id, 0), m.display_name, m.tier, w.name FROM memoriam x JOIN members m ON m.id = x.member_id
		JOIN workspaces w ON w.id = x.workspace_id WHERE x.id = ?`, id).Scan(&member, &acct, &name, &tier, &band); err != nil {
		return err
	}
	at, ws := s.clock(), by.Workspace.ID
	if _, err := tx.ExecContext(ctx, `UPDATE memoriam SET prev_tier = ?, set_at = ? WHERE id = ?`, tier, at, id); err != nil {
		return err
	}
	if tier != TierOudLid {
		if _, err := tx.ExecContext(ctx, `INSERT INTO band_parts(workspace_id, song_id, member_id, label, kept_at)
			SELECT ?, i.song_id, ?, ?, ? FROM ink i JOIN songs s ON s.id = i.song_id AND s.workspace_id = ? WHERE i.layer = ? AND i.strokes != '[]'
			ON CONFLICT(song_id, member_id) DO NOTHING`, ws, member, PartLabel(name, ""), at*1000, ws, member); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = ? WHERE id = ?`, TierOudLid, member); err != nil {
			return err
		}
	}
	// Their own notes go to their own export (put back by an undo), then leave the band.
	if _, err := s.leaveOwnNotesTx(ctx, tx, member); err != nil {
		return err
	}
	for _, q := range []string{
		`DELETE FROM tier_requests WHERE member_id = ?`,
		`DELETE FROM departures WHERE member_id = ? AND done_at IS NULL`,
	} {
		if _, err := tx.ExecContext(ctx, q, member); err != nil {
			return err
		}
	}
	if acct != 0 {
		if err := s.AddAlert(ctx, tx, acct, "memoriam", strconv.FormatInt(id, 10), 0, ""); err != nil {
			return err
		}
	}
	return s.logTx(ctx, tx, Actor{Account: by.Account, Name: by.DisplayName}, "band_memoriam", fmt.Sprintf("%s (band %d)", band, ws), name+" in memoriam gezet")
}

// CancelMemoriam: a lid withdraws an ask that is still waiting.
func (s *Store) CancelMemoriam(ctx context.Context, ws, member int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM memoriam WHERE workspace_id = ? AND member_id = ? AND set_at IS NULL`, ws, member)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// UndoMemoriam: the person themselves (account acct) undoes mark id within
// MemoriamUndo. Their tier comes back and the kept parts go. Returns the
// member and band, for the live channel.
func (s *Store) UndoMemoriam(ctx context.Context, acct, id int64) (member, ws int64, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var prev, tier, name, band string
		var setAt sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT x.member_id, x.workspace_id, x.prev_tier, x.set_at, m.tier, m.display_name, w.name FROM memoriam x
			JOIN members m ON m.id = x.member_id AND m.account_id = ? AND m.removed_at IS NULL JOIN workspaces w ON w.id = x.workspace_id
			WHERE x.id = ?`, acct, id).Scan(&member, &ws, &prev, &setAt, &tier, &name, &band)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if !setAt.Valid || s.clock()-setAt.Int64 > MemoriamUndo {
			return ErrMemoriamLate
		}
		if tier == TierOudLid && prev != TierOudLid {
			if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = ? WHERE id = ?`, prev, member); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM band_parts WHERE member_id = ? AND kept_at >= ?`, member, setAt.Int64*1000); err != nil {
				return err
			}
		}
		if err := restoreOwnNotesTx(ctx, tx, member, setAt.Int64); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM memoriam WHERE id = ?`, id); err != nil {
			return err
		}
		return s.logTx(ctx, tx, Actor{Account: acct, Name: name}, "band_memoriam_undo", fmt.Sprintf("%s (band %d)", band, ws), name+" draaide In memoriam terug")
	})
	return member, ws, err
}

// MemoriamAlert is what the person's alert says about a mark.
type MemoriamAlert struct {
	ID     int64  `json:"id"`
	Band   string `json:"band"`
	Until  int64  `json:"until"`  // unix s: the undo window ends
	Active bool   `json:"active"` // still set and still undoable
}

// memoriamAlert: mark id as account acct's alert shows it (nil: not theirs).
func (s *Store) memoriamAlert(ctx context.Context, acct int64, detail string) *MemoriamAlert {
	id, err := strconv.ParseInt(detail, 10, 64)
	if err != nil {
		return nil
	}
	a := MemoriamAlert{ID: id}
	var setAt int64
	err = s.DB.QueryRowContext(ctx, `SELECT w.name, coalesce(x.set_at, 0) FROM memoriam x JOIN members m ON m.id = x.member_id AND m.account_id = ?
		JOIN workspaces w ON w.id = x.workspace_id WHERE x.id = ?`, acct, id).Scan(&a.Band, &setAt)
	if err != nil || setAt == 0 {
		return &a // undone meanwhile
	}
	a.Until = setAt + MemoriamUndo
	a.Active = s.clock() <= a.Until
	return &a
}

// InMemoriam: is the person behind acct marked in memoriam in some band?
// Scene-wide asks (the invallerlijst) and the Muzikantkaart directory skip them.
func (s *Store) InMemoriam(ctx context.Context, acct int64) bool {
	var in bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM memoriam x JOIN members m ON m.id = x.member_id WHERE m.account_id = ? AND x.set_at IS NOT NULL)`, acct).Scan(&in)
	return in
}

// AccountOf: the account behind member (ErrNotFound: none).
func (s *Store) AccountOf(ctx context.Context, member int64) (int64, error) {
	var a sql.NullInt64
	if err := s.DB.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ?`, member).Scan(&a); err != nil || !a.Valid {
		return 0, ErrNotFound
	}
	return a.Int64, nil
}
