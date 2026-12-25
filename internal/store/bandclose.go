package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"
)

// Band opheffen (docs/DESIGN.md §10.2e): closing a band for good.
//
//   - A lid proposes it after the band export was downloaded (by any lid,
//     within ExportFresh). The proposer agrees by proposing.
//   - Every lid agrees. Then the band is read-only (reason "opheffen") and
//     CloseWait runs: any lid, or the server admin (SetBandStatus), can undo.
//   - One "no" from a lid ends the proposal.
//   - After CloseWait the server deletes everything of the band through the
//     normal deletion paths (WipeBand, then the server's file sweeps).

// ReasonClose: read-only because the band is being closed.
const ReasonClose = "opheffen"

const (
	CloseWait   = 30 * 24 * time.Hour // the time to change their mind
	ExportFresh = 24 * time.Hour      // how recent the band export must be to propose
)

var (
	ErrExportFirst = errors.New("download the band export first")
	ErrClosing     = errors.New("the band is being closed")
)

// Closure is the band's closing state as a lid sees it.
type Closure struct {
	Phase      string   `json:"phase"` // "" | "voorstel" (lids agreeing) | "bedenktijd" (the 30 days)
	StartedBy  string   `json:"started_by,omitempty"`
	StartedAt  int64    `json:"started_at,omitempty"` // unix ms
	Agreed     []string `json:"agreed"`               // the lids who agreed
	Waiting    []string `json:"waiting"`              // the lids who did not yet
	Mine       bool     `json:"mine"`                 // m agreed
	AgreedAt   int64    `json:"agreed_at,omitempty"`  // unix ms
	WipeAt     int64    `json:"wipe_at,omitempty"`    // unix ms
	Exported   int64    `json:"exported,omitempty"`   // unix ms: the latest band export
	ExportedBy string   `json:"exported_by,omitempty"`
	Fresh      bool     `json:"fresh"`             // that export is recent enough to propose
	Blocked    bool     `json:"blocked,omitempty"` // read-only for another reason (the admin, the plan)
	Resting    bool     `json:"resting,omitempty"`
	Spaces     []string `json:"spaces"` // the shared spaces the band is in (with other bands)
}

// NoteBandExport records that member downloaded the band export.
func (s *Store) NoteBandExport(ctx context.Context, ws, member int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO band_exports(workspace_id, member_id, at) VALUES (?,?,?)
		ON CONFLICT(workspace_id) DO UPDATE SET member_id = excluded.member_id, at = excluded.at`, ws, member, s.clock())
	return err
}

// closeLids: the band's current lids with their names, in id order.
func closeLids(ctx context.Context, q queryer, ws int64) ([]int64, map[int64]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY id`, ws)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var ids []int64
	names := map[int64]string{}
	for rows.Next() {
		var id int64
		var n string
		if err := rows.Scan(&id, &n); err != nil {
			return nil, nil, err
		}
		ids, names[id] = append(ids, id), n
	}
	return ids, names, rows.Err()
}

func closeVotes(ctx context.Context, q queryer, ws int64) ([]int64, error) {
	rows, err := q.QueryContext(ctx, `SELECT member_id FROM band_closure_votes WHERE workspace_id = ? ORDER BY at, member_id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// ClosureOf: the band's closing state for m.
func (s *Store) ClosureOf(ctx context.Context, m Member) (Closure, error) {
	ws := m.Workspace.ID
	c := Closure{Agreed: []string{}, Waiting: []string{}, Spaces: []string{}}
	var exportedBy sql.NullString
	var exported sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT e.at, coalesce(x.display_name, '') FROM band_exports e LEFT JOIN members x ON x.id = e.member_id WHERE e.workspace_id = ?`, ws).Scan(&exported, &exportedBy)
	if exported.Valid {
		c.Exported, c.ExportedBy = exported.Int64*1000, exportedBy.String
		c.Fresh = s.clock()-exported.Int64 <= int64(ExportFresh/time.Second)
	}
	var started int64
	var agreed, wipe sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT started_name, started_at, agreed_at, wipe_at FROM band_closures WHERE workspace_id = ?`, ws).Scan(&c.StartedBy, &started, &agreed, &wipe)
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return c, err
	case wipe.Valid:
		c.Phase, c.StartedAt, c.AgreedAt, c.WipeAt = "bedenktijd", started*1000, agreed.Int64*1000, wipe.Int64*1000
	default:
		c.Phase, c.StartedAt = "voorstel", started*1000
	}
	c.Resting = s.Resting(ctx, ws)
	if c.Phase == "" {
		bs := s.BandStatusOf(ctx, ws)
		c.Blocked = bs.State == BandReadonly && bs.Reason != ReasonRest
	}
	lids, names, err := closeLids(ctx, s.DB, ws)
	if err != nil {
		return c, err
	}
	votes, err := closeVotes(ctx, s.DB, ws)
	if err != nil {
		return c, err
	}
	for _, id := range lids {
		if slices.Contains(votes, id) {
			c.Agreed = append(c.Agreed, names[id])
		} else {
			c.Waiting = append(c.Waiting, names[id])
		}
	}
	c.Mine = slices.Contains(votes, m.ID)
	rows, err := s.DB.QueryContext(ctx, `SELECT sp.name FROM space_bands b JOIN spaces sp ON sp.id = b.space_id
		WHERE b.workspace_id = ? AND NOT EXISTS (SELECT 1 FROM direct_pairs d WHERE d.space_id = sp.id)
		AND EXISTS (SELECT 1 FROM space_bands o WHERE o.space_id = sp.id AND o.workspace_id != b.workspace_id) ORDER BY sp.name`, ws)
	if err != nil {
		return c, err
	}
	defer rows.Close()
	for rows.Next() {
		var n string
		if err := rows.Scan(&n); err != nil {
			return c, err
		}
		c.Spaces = append(c.Spaces, n)
	}
	return c, rows.Err()
}

// AgreeClose: lid m proposes closing the band (needs a fresh band export)
// or agrees with the open proposal. When every current lid agreed, the band
// becomes read-only and the 30 days start (started = true).
func (s *Store) AgreeClose(ctx context.Context, m Member) (started bool, err error) {
	ws := m.Workspace.ID
	now := s.clock()
	var told []int64
	defer func() {
		for _, id := range told {
			s.noticed(0, id, 0)
		}
	}()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var tier, name string
		if err := tx.QueryRowContext(ctx, `SELECT tier, display_name FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, m.ID, ws).Scan(&tier, &name); err != nil || tier != TierLid {
			return ErrForbidden
		}
		var wipe sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT wipe_at FROM band_closures WHERE workspace_id = ?`, ws).Scan(&wipe)
		switch {
		case err == nil && wipe.Valid:
			return ErrClosing
		case errors.Is(err, sql.ErrNoRows):
			var status, reason string
			if err := tx.QueryRowContext(ctx, `SELECT status, status_reason FROM workspaces WHERE id = ?`, ws).Scan(&status, &reason); err != nil {
				return err
			}
			if status == BandReadonly && reason != ReasonRest {
				return ErrResting // paused by the admin or the plan: not this way out
			}
			var at int64
			if err := tx.QueryRowContext(ctx, `SELECT at FROM band_exports WHERE workspace_id = ?`, ws).Scan(&at); err != nil || now-at > int64(ExportFresh/time.Second) {
				return ErrExportFirst
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO band_closures(workspace_id, started_by, started_name, started_at) VALUES (?,?,?,?)`, ws, m.ID, name, now); err != nil {
				return err
			}
			// Every other lid gets it in the bell (and as a push under
			// requests) until they answer or the proposal ends.
			rows, err := tx.QueryContext(ctx, `INSERT INTO notices(member_id, kind, by_member, what, created_at)
				SELECT id, 'opheffen', ?, ?, ? FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' AND id != ? RETURNING member_id`,
				m.ID, strconv.FormatInt(now, 10), nowMS(), ws, m.ID)
			if err != nil {
				return err
			}
			for rows.Next() {
				var id int64
				if err := rows.Scan(&id); err != nil {
					rows.Close()
					return err
				}
				told = append(told, id)
			}
			rows.Close()
		case err != nil:
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO band_closure_votes(workspace_id, member_id, at) VALUES (?,?,?)`, ws, m.ID, now); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM notices WHERE kind = 'opheffen' AND member_id = ?`, m.ID); err != nil { // answered
			return err
		}
		lids, _, err := closeLids(ctx, tx, ws)
		if err != nil {
			return err
		}
		votes, err := closeVotes(ctx, tx, ws)
		if err != nil {
			return err
		}
		for _, id := range lids {
			if !slices.Contains(votes, id) {
				return nil
			}
		}
		started = true
		if err := dropCloseNotices(ctx, tx, ws); err != nil {
			return err
		}
		wipeAt := now + int64(CloseWait/time.Second)
		if _, err := tx.ExecContext(ctx, `UPDATE band_closures SET agreed_at = ?, wipe_at = ? WHERE workspace_id = ?`, now, wipeAt, ws); err != nil {
			return err
		}
		// A resting band keeps its rest underneath (undoing returns to it);
		// its wake votes go.
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`UPDATE workspaces SET status = 'readonly', status_reason = 'opheffen', status_note = '', status_at = ? WHERE id = ?`, []any{now, ws}},
			{`DELETE FROM rest_votes WHERE workspace_id = ?`, []any{ws}},
		} {
			if _, err := tx.ExecContext(ctx, q.sql, q.args...); err != nil {
				return err
			}
		}
		return nil
	})
	return started, err
}

// CancelClose: lid m says no to the proposal, or undoes the closure within
// the 30 days (undone = true). An undone band is as before: resting if it
// rested, else active.
func (s *Store) CancelClose(ctx context.Context, m Member) (undone bool, err error) {
	ws := m.Workspace.ID
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var tier string
		if err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, m.ID, ws).Scan(&tier); err != nil || tier != TierLid {
			return ErrForbidden
		}
		var wipe sql.NullInt64
		var draft int
		if err := tx.QueryRowContext(ctx, `SELECT c.wipe_at, w.draft FROM band_closures c JOIN workspaces w ON w.id = c.workspace_id WHERE c.workspace_id = ?`, ws).Scan(&wipe, &draft); err != nil {
			return ErrNotFound
		}
		if draft == 2 {
			return ErrForbidden // a refused draft (M36): the admin decided, no lid undoes it
		}
		undone = wipe.Valid
		return s.dropClosure(ctx, tx, ws, undone)
	})
	return undone, err
}

// dropClosure removes the proposal or closure of ws; restore: give the band
// back its state from before (resting or active).
func (s *Store) dropClosure(ctx context.Context, tx *sql.Tx, ws int64, restore bool) error {
	for _, q := range []string{`DELETE FROM band_closures WHERE workspace_id = ?`, `DELETE FROM band_closure_votes WHERE workspace_id = ?`} {
		if _, err := tx.ExecContext(ctx, q, ws); err != nil {
			return err
		}
	}
	if err := dropCloseNotices(ctx, tx, ws); err != nil {
		return err
	}
	if !restore {
		return nil
	}
	_, err := tx.ExecContext(ctx, `UPDATE workspaces SET
		status = CASE WHEN EXISTS (SELECT 1 FROM band_rest WHERE workspace_id = ?1) THEN 'readonly' ELSE 'active' END,
		status_reason = CASE WHEN EXISTS (SELECT 1 FROM band_rest WHERE workspace_id = ?1) THEN 'rustend' ELSE '' END,
		status_note = '', status_at = CASE WHEN EXISTS (SELECT 1 FROM band_rest WHERE workspace_id = ?1) THEN status_at END
		WHERE id = ?1 AND status_reason = 'opheffen'`, ws)
	return err
}

// dropCloseNotices: the proposal ended (agreed, refused, undone): its bell
// notices go.
func dropCloseNotices(ctx context.Context, q queryer, ws int64) error {
	_, err := q.ExecContext(ctx, `DELETE FROM notices WHERE kind = 'opheffen' AND member_id IN (SELECT id FROM members WHERE workspace_id = ?)`, ws)
	return err
}

// currentCloseNotice: a proposal notice still stands for m: m is lid, the
// proposal it names is open and m did not answer yet.
func (s *Store) currentCloseNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	if tier != TierLid {
		return false
	}
	var open bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_closures c WHERE c.workspace_id = ? AND c.wipe_at IS NULL AND CAST(c.started_at AS TEXT) = ?
		AND NOT EXISTS (SELECT 1 FROM band_closure_votes v WHERE v.workspace_id = c.workspace_id AND v.member_id = ?))`, m.Workspace.ID, n.What, m.ID).Scan(&open)
	return open
}

// Closing: is band ws in its 30 days?
func (s *Store) Closing(ctx context.Context, ws int64) bool {
	var one int
	return s.DB.QueryRowContext(ctx, `SELECT 1 FROM band_closures WHERE workspace_id = ? AND wipe_at IS NOT NULL`, ws).Scan(&one) == nil
}

// DueClosures: the bands whose 30 days are over.
func (s *Store) DueClosures(ctx context.Context) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id FROM band_closures WHERE wipe_at IS NOT NULL AND wipe_at <= ? ORDER BY wipe_at`, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// Wiped is what WipeBand removed, for the server's follow-up (streams,
// refreshes): every member id with its account (0 for none).
type Wiped struct {
	Name    string
	Members map[int64]int64
	Media   []int64
}

// WipeBand deletes band ws for good, if its 30 days are over. Before the
// workspace row goes (and its foreign keys cascade through the band's
// tables), the members' words outside the band lose their band context and
// stay, under the writer's name (route C): in a shared space's channels,
// and anything still marked with the band in a Gesprek or on a plein (a
// Gesprek and a person's own plein posts have none since 0116). Posts as
// the band and cards (band material) go with the band. The caller removes
// only the files of the deleted rows, after commit.
func (s *Store) WipeBand(ctx context.Context, ws int64) (Wiped, error) {
	w := Wiped{Members: map[int64]int64{}}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT w.name FROM workspaces w JOIN band_closures c ON c.workspace_id = w.id
			WHERE w.id = ? AND c.wipe_at IS NOT NULL AND c.wipe_at <= ?`, ws, s.clock()).Scan(&w.Name); err != nil {
			return ErrNotFound
		}
		if err := s.wipeBandTx(ctx, tx, ws, &w); err != nil {
			return err
		}
		return s.logTx(ctx, tx, Actor{Name: "Akkoord"}, "band_closed", fmt.Sprintf("%s (band %d)", w.Name, ws), "alle leden waren akkoord; na 30 dagen gewist")
	})
	return w, err
}

// wipeBandTx deletes band ws and everything of it in tx (WipeBand, and a
// band that moved away or a received copy that was declined, moves.go).
func (s *Store) wipeBandTx(ctx context.Context, tx *sql.Tx, ws int64, w *Wiped) error {
	{
		rows, err := tx.QueryContext(ctx, `SELECT id, coalesce(account_id, 0) FROM members WHERE workspace_id = ?`, ws)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id, acct int64
			if err := rows.Scan(&id, &acct); err != nil {
				rows.Close()
				return err
			}
			w.Members[id] = acct
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if err := detachOwnTx(ctx, tx, ws, 0); err != nil {
			return err
		}
		// Every member's own notes go to them before the songs go (E93).
		for id := range w.Members {
			if _, err := s.leaveOwnNotesTx(ctx, tx, id); err != nil {
				return err
			}
			// The membership goes: nothing to put them back on (and its id may be reused).
			if _, err := tx.ExecContext(ctx, `UPDATE own_notes_left SET member_id = 0 WHERE member_id = ?`, id); err != nil {
				return err
			}
		}
		if w.Media, err = deleteMediaTx(ctx, tx, `workspace_id=?`, ws); err != nil {
			return err
		}
		for _, q := range []string{
			// Words outside the band stay without it (the member row goes, the
			// author's account and name stay on the message).
			`UPDATE messages SET workspace_id = NULL WHERE workspace_id = ?1 AND as_band = 0 AND card_json = '' AND author_account IS NOT NULL
			AND conversation_id IN (SELECT id FROM conversations WHERE workspace_id IS NULL)`,
			// An open contact request keeps going from the requester's other band.
			`UPDATE contact_requests SET from_member = (
				SELECT o.id FROM members a JOIN members o ON o.account_id = a.account_id AND o.workspace_id != ?1
				WHERE a.id = contact_requests.from_member ORDER BY o.removed_at IS NOT NULL, o.tier = 'wacht', o.id LIMIT 1)
			WHERE from_member IN (SELECT id FROM members WHERE workspace_id = ?1)
			AND EXISTS (SELECT 1 FROM members a JOIN members o ON o.account_id = a.account_id AND o.workspace_id != ?1 WHERE a.id = contact_requests.from_member)`,
			// Crew jobs end first, so helpers from other bands get their
			// generic "ended" notice and none goes to a member being deleted.
			`DELETE FROM crew_helpers WHERE job_id IN (SELECT id FROM crew_jobs WHERE workspace_id = ?1) AND member_id IN (SELECT id FROM members WHERE workspace_id = ?1)`,
			`DELETE FROM crew_jobs WHERE workspace_id = ?1`,
			`UPDATE sessions SET last_ws = NULL WHERE last_ws = ?1`,
			`DELETE FROM workspaces WHERE id = ?1`,
		} {
			if _, err := tx.ExecContext(ctx, q, ws); err != nil {
				return err
			}
		}
	}
	return nil
}
