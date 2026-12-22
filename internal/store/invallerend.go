package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"
)

// Invaller until a date (migration 0096, docs/DESIGN.md §10.2c).
//
// A lid may give an invaller an end date: on the invite (Band → Leden →
// Iemand uitnodigen, "Invaller") or later on the member. The date is the
// last day they play along, in server time. From the next day on they are
// aanhang or oud-lid, as the lid chose (After). Oud-lid goes through the
// Overdracht with its defaults (every layer of ink stays as their part), so
// the afscheidsmap, the takeaway and the history work as after any leaving.
//
// Three days before (InvallerNoticeDays) the invaller and the band's lids
// get a notice, once per member and date; a lid can move the date (a new
// date reminds again) or remove it. The server enforces the end twice: a
// sweep (server/invallerend.go, every minute) and a check when a session
// resolves its member (SessionMemberBand), so no request is served with
// the old tier after the day ended, even before the sweep runs.

// InvallerNoticeDays: how long before the end date both sides hear of it.
const InvallerNoticeDays = 3

var (
	// ErrNotInvaller: an end date belongs only to an invaller (or someone
	// waiting to get in as one).
	ErrNotInvaller = errors.New("only an invaller has an end date")
	// ErrBadDate: not a date, or a date that has passed.
	ErrBadDate = errors.New("the end date must be today or later")
)

// InvallerEnd is an invaller's end date and what they become afterwards.
type InvallerEnd struct {
	Until string `json:"until"` // YYYY-MM-DD, the last day; "" = no end date
	After string `json:"after"` // aanhang | oud-lid
}

// today: the date in server time.
func (s *Store) today() string { return time.Unix(s.clock(), 0).Format(time.DateOnly) }

// CheckInvallerEnd normalises e: a valid date from today on (or none), and
// aanhang unless oud-lid was chosen.
func (s *Store) CheckInvallerEnd(e InvallerEnd) (InvallerEnd, error) {
	e.Until = strings.TrimSpace(e.Until)
	if e.After != TierOudLid {
		e.After = TierAanhang
	}
	if e.Until == "" {
		return e, nil
	}
	d, err := time.ParseInLocation(time.DateOnly, e.Until, time.Local)
	if err != nil || d.Format(time.DateOnly) != e.Until || e.Until < s.today() {
		return e, ErrBadDate
	}
	return e, nil
}

func nullDate(d string) any {
	if d == "" {
		return nil
	}
	return d
}

// SetInviteEnd puts an end date on invite ref of band ws (an invaller invite).
func (s *Store) SetInviteEnd(ctx context.Context, ws int64, ref string, e InvallerEnd) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE invites SET invaller_until=?, invaller_after=? WHERE workspace_id=? AND ref=? AND tier='invaller'`,
		nullDate(e.Until), e.After, ws, ref)
	return err
}

// SetInvallerEnd sets or removes (Until "") the end date of member id of
// m's band. Only an invaller, or someone waiting to get in as one, has one.
func (s *Store) SetInvallerEnd(ctx context.Context, m Member, id int64, e InvallerEnd) error {
	e, err := s.CheckInvallerEnd(e)
	if err != nil {
		return err
	}
	var tier string
	err = s.DB.QueryRowContext(ctx, `SELECT tier FROM members WHERE id=? AND workspace_id=? AND removed_at IS NULL`, id, m.Workspace.ID).Scan(&tier)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if tier != TierInvaller && tier != TierWacht {
		return ErrNotInvaller
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE members SET invaller_until=?, invaller_after=? WHERE id=?`, nullDate(e.Until), e.After, id)
	return err
}

// invallerEnded: member id is an invaller whose end date has passed.
func (s *Store) invallerEnded(ctx context.Context, id int64) bool {
	var ended bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id=? AND removed_at IS NULL AND tier='invaller'
 AND invaller_until IS NOT NULL AND invaller_until<?)`, id, s.today()).Scan(&ended)
	return ended
}

// Ended is a member whose invaller period ended.
type Ended struct {
	Member, Workspace int64
	Tier              string // aanhang | oud-lid
}

// ExpireInvallers moves every invaller whose end date has passed to their
// next tier. Returns who changed.
func (s *Store) ExpireInvallers(ctx context.Context) ([]Ended, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE removed_at IS NULL AND tier='invaller'
 AND invaller_until IS NOT NULL AND invaller_until<? ORDER BY id`, s.today())
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []Ended
	for _, id := range ids {
		e, ok, err := s.expireInvaller(ctx, id)
		if err != nil {
			return out, err
		}
		if ok {
			out = append(out, e)
		}
	}
	return out, nil
}

// expireInvaller ends member id's invaller period if its date has passed.
// ok: it changed now (false when it was not due, or another caller was first).
func (s *Store) expireInvaller(ctx context.Context, id int64) (Ended, bool, error) {
	e := Ended{Member: id}
	var tier, until, after string
	err := s.DB.QueryRowContext(ctx, `SELECT workspace_id, tier, coalesce(invaller_until,''), invaller_after FROM members WHERE id=? AND removed_at IS NULL`, id).
		Scan(&e.Workspace, &tier, &until, &after)
	if errors.Is(err, sql.ErrNoRows) {
		return e, false, nil
	}
	if err != nil {
		return e, false, err
	}
	if tier != TierInvaller || until == "" || until >= s.today() {
		return e, false, nil
	}
	e.Tier = after
	if after == TierOudLid {
		ok, err := s.invallerLeaves(ctx, e.Workspace, id)
		if err != nil || !ok {
			return e, false, err
		}
	} else {
		ok := false
		err := s.tx(ctx, func(tx *sql.Tx) error {
			res, err := tx.ExecContext(ctx, `UPDATE members SET tier=? WHERE id=? AND tier='invaller' AND invaller_until=?`, TierAanhang, id, until)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil
			}
			ok = true
			if _, err := tx.ExecContext(ctx, `DELETE FROM tier_requests WHERE member_id=?`, id); err != nil {
				return err
			}
			// Aanhang reads no chart: their own notes go with them (E93).
			if _, err := s.leaveOwnNotesTx(ctx, tx, id); err != nil {
				return err
			}
			// A resting band wakes with this tier, not the old one.
			_, err = tx.ExecContext(ctx, `UPDATE rest_members SET tier=? WHERE member_id=?`, TierAanhang, id)
			return err
		})
		if err != nil || !ok {
			return e, false, err
		}
	}
	s.tellLidsEnded(ctx, e.Workspace, id, until, after)
	s.tierChanged(id, e.Workspace)
	return e, true, nil
}

// tellLidsEnded gives every lid of band ws one notice that member id's
// invaller period ended (what "ended:<member>:<date>:<tier>").
func (s *Store) tellLidsEnded(ctx context.Context, ws, id int64, until, tier string) {
	what := "ended:" + strconv.FormatInt(id, 10) + ":" + until + ":" + tier
	rows, err := s.DB.QueryContext(ctx, `INSERT OR IGNORE INTO notices(member_id,kind,day,what,created_at)
 SELECT id,'invaller',?,?,? FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier='lid' AND id!=? RETURNING member_id`,
		until, what, nowMS(), ws, id)
	if err != nil {
		return
	}
	var ids []int64
	for rows.Next() {
		var x int64
		if rows.Scan(&x) == nil {
			ids = append(ids, x)
		}
	}
	rows.Close()
	for _, x := range ids {
		s.noticed(0, x, 0)
	}
}

// invallerLeaves runs the Overdracht for an invaller whose period ended:
// the open one with the choices they made, else a new one with the
// defaults (every layer stays as their part). Also in a resting band.
func (s *Store) invallerLeaves(ctx context.Context, ws, id int64) (bool, error) {
	d, err := s.StartDeparture(ctx, Member{ID: id, Workspace: Workspace{ID: ws}}, id, "")
	if errors.Is(err, ErrConflict) || errors.Is(err, ErrNotLeaving) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if _, err := s.finishDeparture(ctx, ws, d.ID, true); err != nil {
		if errors.Is(err, ErrConflict) {
			return false, nil
		}
		return false, err
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE rest_members SET tier=? WHERE member_id=?`, TierOudLid, id)
	return true, err
}

// tierChanged tells the server that member id's tier changed outside a
// request of theirs (open streams filter by the new tier).
func (s *Store) tierChanged(id, ws int64) {
	if s.TierChanged != nil {
		s.TierChanged(id, ws)
	}
}

// RemindInvallerEnds gives the invaller and the lids of their band a notice
// when an end date is InvallerNoticeDays away or closer, once per member
// and date. Returns who got one.
func (s *Store) RemindInvallerEnds(ctx context.Context) ([]int64, error) {
	now := time.Unix(s.clock(), 0)
	rows, err := s.DB.QueryContext(ctx, `SELECT id, workspace_id, invaller_until FROM members WHERE removed_at IS NULL AND tier='invaller'
 AND invaller_until IS NOT NULL AND invaller_until>=? AND invaller_until<=?`, now.Format(time.DateOnly), now.AddDate(0, 0, InvallerNoticeDays).Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	type due struct {
		id, ws int64
		until  string
	}
	var all []due
	for rows.Next() {
		var d due
		if err := rows.Scan(&d.id, &d.ws, &d.until); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []int64
	for _, d := range all {
		what := strconv.FormatInt(d.id, 10) + ":" + d.until
		got, err := s.DB.QueryContext(ctx, `INSERT OR IGNORE INTO notices(member_id,kind,day,what,created_at)
 SELECT id,'invaller',?,?,? FROM members WHERE workspace_id=? AND removed_at IS NULL AND (id=? OR tier='lid') RETURNING member_id`,
			d.until, what, nowMS(), d.ws, d.id)
		if err != nil {
			return out, err
		}
		for got.Next() {
			var id int64
			if got.Scan(&id) == nil {
				out = append(out, id)
			}
		}
		got.Close()
	}
	for _, id := range out {
		s.noticed(0, id, 0)
	}
	return out, nil
}

// currentInvallerNotice fills in an end-date notice for viewer m: only while
// the member is still an invaller with that date, and for the invaller
// themselves or a lid. What becomes "self" or "member"; Subject the name,
// Tier what they become, Day the last day. After the end the lids keep an
// "ended" notice (Tier: what they became).
func (s *Store) currentInvallerNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	if rest, ok := strings.CutPrefix(n.What, "ended:"); ok {
		// The period ended: for the lids, while the member is in the band.
		parts := strings.Split(rest, ":")
		id, err := strconv.ParseInt(parts[0], 10, 64)
		if err != nil || len(parts) != 3 || tier != TierLid {
			return false
		}
		if s.DB.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id=? AND workspace_id=? AND removed_at IS NULL`, id, m.Workspace.ID).Scan(&n.Subject) != nil {
			return false
		}
		n.What, n.Day, n.Tier = "ended", parts[1], parts[2]
		return true
	}
	ref, until, _ := strings.Cut(n.What, ":")
	id, err := strconv.ParseInt(ref, 10, 64)
	if err != nil {
		return false
	}
	if id != m.ID && tier != TierLid {
		return false
	}
	err = s.DB.QueryRowContext(ctx, `SELECT display_name, invaller_after FROM members WHERE id=? AND workspace_id=? AND removed_at IS NULL
 AND tier='invaller' AND invaller_until=?`, id, m.Workspace.ID, until).Scan(&n.Subject, &n.Tier)
	if err != nil {
		return false
	}
	n.Day = until
	n.What = "member"
	if id == m.ID {
		n.What = "self"
	}
	return true
}
