package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"
)

// Personal invites (DESIGN §6.1). A lid makes a single-use link for one
// named person; it admits on use, without the number comparison. The band's
// lids get one notice (kind 'aanvraag', what "m<member id>") and may still
// refuse the newcomer for PersonalRefuseWindow: Toch weigeren removes the
// member and keeps the row as the trail. Multi-use links keep the request
// and the number comparison. With "Een tweede lid keurt goed" on, an
// invaller or lid from a personal link waits for a second lid as before
// (placeTier), and there is nothing to refuse.

// PersonalRefuseWindow: how long the lids may still refuse someone a
// personal invite let in.
const PersonalRefuseWindow = 24 * time.Hour

// ErrRefuseClosed: the window passed, the member was refused already, or
// they did not come in with a personal invite.
var ErrRefuseClosed = errors.New("refusing is no longer possible")

// personalNotice is the notice's what for a member let in by a personal invite.
func personalNotice(member int64) string { return "m" + strconv.FormatInt(member, 10) }

// admitAtOnce records that member id came in at once, with a personal
// invite made for name or (group) through the band's founding group link
// (M20), opens the refusal window and tells the band's other lids. A member
// waiting for a second lid (four eyes) gets no window: the approval notice
// already asks the lids.
func admitAtOnce(ctx context.Context, tx *sql.Tx, ws, id, creator int64, name string, group bool) error {
	if name == "" && !group {
		return nil
	}
	var tier string
	if err := tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ?`, id).Scan(&tier); err != nil {
		return err
	}
	var until any
	if tier != TierWacht {
		until = now() + int64(PersonalRefuseWindow/time.Second)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE members SET personal_for = ?, group_join = ?, refuse_until = ? WHERE id = ?`, name, group, until, id); err != nil {
		return err
	}
	if until == nil {
		return nil
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, what, by_member, created_at)
 SELECT id, 'aanvraag', ?, ?, ? FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' AND id <> ?`,
		personalNotice(id), nullable(creator), nowMS(), ws, id)
	return err
}

// PersonalJoin is someone a personal invite let in, while the lids may
// still refuse them.
type PersonalJoin struct {
	Member int64  `json:"member"`
	Name   string `json:"name"` // the name they gave
	For    string `json:"for"`  // the name on the link
	Tier   string `json:"tier"`
	By     string `json:"by,omitempty"` // the lid who made the link
	At     int64  `json:"at"`           // unix s, when they came in
	Until  int64  `json:"until"`        // unix s, the end of Toch weigeren
	// Seat: they claimed an existing seat (seatclaim.go); Toch weigeren
	// gives the seat back instead of removing it.
	Seat bool `json:"seat,omitempty"`
	// Group: they came in through the founding group link (M20), not a personal one.
	Group bool `json:"group,omitempty"`
}

// PersonalJoins lists the band's members whose refusal window is open, for
// a lid (Band → Leden → Wacht op jullie).
func (s *Store) PersonalJoins(ctx context.Context, m Member) ([]PersonalJoin, error) {
	list := []PersonalJoin{}
	if t, err := s.MemberTier(ctx, m); err != nil || t != TierLid {
		return list, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, m.personal_for, m.tier, coalesce(c.display_name, ''), coalesce(m.claimed_at, m.created_at), m.refuse_until, m.claimed_at IS NOT NULL, m.group_join
 FROM members m LEFT JOIN members c ON c.id = m.invited_by
 WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.refuse_until > ? AND m.id <> ? ORDER BY m.created_at, m.id`, m.Workspace.ID, now(), m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var j PersonalJoin
		if err := rows.Scan(&j.Member, &j.Name, &j.For, &j.Tier, &j.By, &j.At, &j.Until, &j.Seat, &j.Group); err != nil {
			return nil, err
		}
		list = append(list, j)
	}
	return list, rows.Err()
}

// RefusePersonal is Toch weigeren: a lid removes a member a personal invite
// or the founding group link (M20) let in, within the window. The member
// row stays with who refused and when (the trail). The person's devices
// stay signed in, so the app can tell them in one line (RecentRefusal);
// when this was their only band they are in no band, and the home that
// join gave them goes again unless the server let them in some other way.
func (s *Store) RefusePersonal(ctx context.Context, m Member, id int64) error {
	if id == m.ID {
		return ErrRefuseClosed
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	t := now()
	// Only a current lid of this band refuses, checked in the same write.
	res, err := tx.ExecContext(ctx, `UPDATE members SET refused_by = ?, refused_at = ?, refuse_until = NULL
 WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND refuse_until > ?
 AND EXISTS (SELECT 1 FROM members l WHERE l.id = ? AND l.workspace_id = ? AND l.removed_at IS NULL AND l.tier = 'lid')`,
		m.ID, t, id, m.Workspace.ID, t, m.ID, m.Workspace.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrRefuseClosed
	}
	// A claimed seat (seatclaim.go) goes back to being a seat; anyone else
	// a personal invite let in leaves the band.
	// The account, read before a seat's release clears it.
	var acct sql.NullInt64
	tx.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ?`, id).Scan(&acct)
	if claimedSeat(ctx, tx, id) {
		err = releaseSeatTx(ctx, tx, s, m.Workspace.ID, id, "", true)
	} else {
		err = s.removeMemberTx(ctx, tx, m.Workspace.ID, id, false)
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE accounts SET let_in_at = NULL WHERE id = ?2
 AND invited_by IS NULL AND NOT EXISTS (SELECT 1 FROM members o WHERE o.account_id = accounts.id AND o.id <> ?1 AND o.tier <> 'wacht' AND o.refused_at IS NULL)`, id, acct); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.noticed(0, 0, m.Workspace.ID)
	return nil
}

// currentPersonalNotice fills an 'aanvraag' notice about a member a personal
// invite let in: who, as what, the name on the link, and whether the lids
// may still refuse (What "binnen", Until), someone refused (What
// "geweigerd", By), or the window passed (What "binnen", no Until).
func (s *Store) currentPersonalNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	id, err := strconv.ParseInt(strings.TrimPrefix(n.What, "m"), 10, 64)
	if err != nil || tier != TierLid || !strings.HasPrefix(n.What, "m") {
		return false
	}
	var until, refusedAt sql.NullInt64
	var refuser string
	var joined int64
	err = s.DB.QueryRowContext(ctx, `SELECT m.display_name, m.personal_for, m.tier, coalesce(m.claimed_at, m.created_at), m.refuse_until, m.refused_at, coalesce(r.display_name, ''),
 m.claimed_at IS NOT NULL OR (m.account_id IS NULL AND m.refused_at IS NOT NULL), m.group_join
 FROM members m LEFT JOIN members r ON r.id = m.refused_by
 WHERE m.id = ? AND m.workspace_id = ? AND (m.personal_for <> '' OR m.group_join = 1)`, id, m.Workspace.ID).Scan(&n.Subject, &n.For, &n.Tier, &joined, &until, &refusedAt, &refuser, &n.Seat, &n.Group)
	if err != nil {
		return false
	}
	n.Request, n.Joining, n.What = id, true, "binnen"
	n.Day = time.Unix(joined, 0).Format(time.DateOnly)
	switch {
	case refusedAt.Valid:
		n.What, n.Refuser = "geweigerd", refuser
	case until.Valid && until.Int64 > now():
		n.Until = until.Int64
	}
	return true
}

// Refusal is what a refused newcomer is told (M20): the band that refused
// them after a personal invite or the founding group link let them in.
type Refusal struct {
	Band string `json:"band"`
	At   int64  `json:"at"` // unix s
}

// RecentRefusal: acct's newest refusal of the last RefusalShown, if any.
func (s *Store) RecentRefusal(ctx context.Context, acct int64) *Refusal {
	var r Refusal
	if err := s.DB.QueryRowContext(ctx, `SELECT w.name, m.refused_at FROM members m JOIN workspaces w ON w.id = m.workspace_id
 WHERE (m.account_id = ?1 OR m.account_id IS NULL AND m.refused_account = ?1) AND m.refused_at > ?2 AND m.claimed_at IS NULL ORDER BY m.refused_at DESC LIMIT 1`, acct, s.clock()-int64(RefusalShown/time.Second)).Scan(&r.Band, &r.At); err != nil {
		return nil
	}
	return &r
}

// RefusalShown: how long the app still tells a refused newcomer.
const RefusalShown = 7 * 24 * time.Hour

// FoundingUntil: the end of band ws's founding week (unix s, M20), 0 when
// it was not founded in the app or the week is over.
func (s *Store) FoundingUntil(ctx context.Context, ws int64) int64 {
	var end int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(fw.live_at, fw.created_at) + ? FROM workspaces fw WHERE fw.id = ? AND `+foundingBand, int64(FoundingWeek/time.Second), ws).Scan(&end)
	return end
}
