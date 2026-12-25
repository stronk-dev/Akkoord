package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Claiming a seat (V12, DESIGN §9f). An imported band's people are seats:
// members with a tier, roles, ink and revisions but no account. A seat
// claim is a single-use invite bound to one seat (invites.seat_id, made by
// the operator's CLI or by a lid with a fresh session). Redeeming it binds
// the signed-in account, or a new one (with the 16+ declaration), to that
// member row, so everything the seat holds stays with it; the 0108 owner
// trigger gives its revisions the account. Nothing ever matches a seat by
// name or e-mail: only the code names it.
//
// The band's claimed lids get the personal-invite notice and may refuse
// for PersonalRefuseWindow; with "Een tweede lid keurt goed" on, a lid or
// invaller seat from a lid's code waits for a second claimed lid. Refusing
// or rejecting gives the seat back (account NULL, its tier) and never
// removes it. The code is the long setup format, stored hashed, returned
// once by the request that made it and never listed, logged or exported.

// SeatClaimTTL: how long a seat claim works (as a personal invite).
const SeatClaimTTL = 7 * 24 * time.Hour

// ErrSeat: not an unclaimed seat of this band.
var ErrSeat = errors.New("not an unclaimed seat of this band")

// Seat is an unclaimed seat, for the operator's list (claim-seat).
type Seat struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Tier string `json:"tier"`
}

// Seats lists band ws's unclaimed seats.
func (s *Store) Seats(ctx context.Context, ws int64) ([]Seat, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name, tier FROM members
 WHERE workspace_id = ? AND account_id IS NULL AND removed_at IS NULL AND tier <> 'wacht' ORDER BY id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Seat{}
	for rows.Next() {
		var x Seat
		if err := rows.Scan(&x.ID, &x.Name, &x.Tier); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// HasClaimedLid: does band ws have a lid someone signs in as?
func (s *Store) HasClaimedLid(ctx context.Context, ws int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' AND account_id IS NOT NULL)`, ws).Scan(&ok)
	return ok
}

// CreateSeatClaim makes the one open claim code for seat in band ws (an
// earlier one stops working). creator is the lid who made it, 0 for the
// operator's CLI. The token is returned once.
func (s *Store) CreateSeatClaim(ctx context.Context, ws, creator, seat int64, ttl time.Duration) (string, error) {
	var name string
	err := s.DB.QueryRowContext(ctx, `SELECT display_name FROM members
 WHERE id = ? AND workspace_id = ? AND account_id IS NULL AND removed_at IS NULL AND tier <> 'wacht'`, seat, ws).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrSeat
	}
	if err != nil {
		return "", err
	}
	if creator != 0 {
		var lid bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier = 'lid' AND account_id IS NOT NULL)`, creator, ws).Scan(&lid)
		if !lid {
			return "", ErrForbidden
		}
	}
	// direct: the long setup format, single use, no approval step; the
	// seat's name is the name on the link (the notice says whose seat).
	link, err := s.issue(ctx, ws, creator, ttl, false, true, TierLid, name)
	if err != nil {
		return "", err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE invites SET seat_id = ? WHERE workspace_id = ? AND ref = ?`, seat, ws, link.Ref); err != nil {
		return "", err
	}
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM invites WHERE seat_id = ? AND ref <> ?`, seat, link.Ref); err != nil {
		return "", err
	}
	return link.Token, nil
}

// SeatClaimWaits: would the seat, claimed through creator's code now, wait
// for a second lid ("Een tweede lid keurt goed")? For the lid's dialog.
func (s *Store) SeatClaimWaits(ctx context.Context, ws, creator, seat int64) bool {
	var tier string
	s.DB.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ?`, seat, ws).Scan(&tier)
	if creator == 0 || !Full(tier) || !secondLid(ctx, s.DB, ws) {
		return false
	}
	lids, err := otherLids(ctx, s.DB, ws, creator, seat)
	return err == nil && len(lids) > 0
}

// claimSeatTx binds acct (0: a new account, already age-checked by Join) to
// seat inside redeem's transaction, after the code's use was counted.
// Returns a session for a new account ("" for a signed-in one).
func (s *Store) claimSeatTx(ctx context.Context, tx *sql.Tx, ws, seat, acct, creator int64) (string, error) {
	newAcct := acct == 0
	if newAcct {
		res, err := tx.ExecContext(ctx, "INSERT INTO accounts(age16_at) VALUES (?)", s.clock())
		if err != nil {
			return "", err
		}
		acct, _ = res.LastInsertId()
	} else {
		var in bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id=? AND workspace_id=? AND removed_at IS NULL)`, acct, ws).Scan(&in)
		if in {
			return "", ErrAlreadyMember
		}
	}
	t := now()
	var tier, name string
	var coach bool
	err := tx.QueryRowContext(ctx, `UPDATE members SET account_id = ?, claimed_at = ?, refused_at = NULL, refused_by = NULL, refuse_until = NULL
 WHERE id = ? AND workspace_id = ? AND account_id IS NULL AND removed_at IS NULL AND tier <> 'wacht'
 RETURNING tier, coach, display_name`, acct, t, seat, ws).Scan(&tier, &coach, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if !newAcct {
		if err := copyAvatar(ctx, tx, acct, seat); err != nil {
			return "", err
		}
	}
	// Four eyes: a lid's code for a lid or invaller seat waits for a second
	// claimed lid when the band asks for one. The operator's code does not
	// (as the CLI's setup code), so the first person can get in at all.
	wait := false
	if creator != 0 && Full(tier) && secondLid(ctx, tx, ws) {
		lids, err := otherLids(ctx, tx, ws, creator, seat)
		if err != nil {
			return "", err
		}
		wait = len(lids) > 0
	}
	if wait {
		if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = 'wacht', personal_for = ? WHERE id = ?`, name, seat); err != nil {
			return "", err
		}
		if _, err := askTier(ctx, tx, ws, seat, tier, coach, creator, true); err != nil {
			return "", err
		}
	} else {
		// The band's claimed lids are told and may refuse for a day.
		if _, err := tx.ExecContext(ctx, `UPDATE members SET personal_for = ?, refuse_until = ? WHERE id = ?`,
			name, t+int64(PersonalRefuseWindow/time.Second), seat); err != nil {
			return "", err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, what, by_member, created_at)
 SELECT id, 'aanvraag', ?, ?, ? FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' AND account_id IS NOT NULL AND id <> ?
 ON CONFLICT(member_id, what) WHERE kind = 'aanvraag' DO UPDATE SET by_member = excluded.by_member, created_at = excluded.created_at, read_at = NULL`,
			personalNotice(seat), nullable(creator), nowMS(), ws, seat); err != nil { // a seat claimed again after a refusal: the lids' notice is new again
			return "", err
		}
	}
	if !newAcct {
		return "", nil
	}
	return newSession(ctx, tx, acct, ws, true) // a new account, as any join (DESIGN §6.3)
}

// claimedSeat: was member id bound by a seat claim (and still is)?
func claimedSeat(ctx context.Context, q queryer, id int64) bool {
	var ok bool
	q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND claimed_at IS NOT NULL AND account_id IS NOT NULL AND removed_at IS NULL)`, id).Scan(&ok)
	return ok
}

func (s *Store) claimedSeat(ctx context.Context, id int64) bool { return claimedSeat(ctx, s.DB, id) }

// ReleaseSeat gives a claimed seat back (unclaimed, with tier when given).
func (s *Store) ReleaseSeat(ctx context.Context, ws, id int64, tier string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := releaseSeatTx(ctx, tx, s, ws, id, tier, false); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.noticed(0, 0, ws)
	return nil
}

// releaseSeatTx undoes a claim: the account's own private material leaves
// with it (as when a member is removed), the history made before the claim
// no longer names the account, device links and links it made go, and its
// devices are signed out when this was its only band. The seat keeps its
// name, roles, ink and revisions for the right person's claim.
func releaseSeatTx(ctx context.Context, tx *sql.Tx, s *Store, ws, id int64, tier string, refused bool) error {
	var acct, claimed sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT account_id, claimed_at FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, id, ws).Scan(&acct, &claimed)
	if errors.Is(err, sql.ErrNoRows) || !acct.Valid || !claimed.Valid {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err := detachOwnTx(ctx, tx, ws, id); err != nil {
		return err
	}
	if _, err := s.leaveOwnNotesTx(ctx, tx, id); err != nil {
		return err
	}
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`UPDATE members SET account_id = NULL, claimed_at = NULL, refuse_until = NULL, tier = coalesce(nullif(?, ''), tier) WHERE id = ?`, []any{tier, id}},
		{`UPDATE revisions SET author_account = NULL WHERE author_id = ? AND created_at < ?`, []any{id, claimed.Int64}},
		// The seat's uploads from before the claim are no longer that account's either
		// (its data export and storage figures must not list them).
		{`UPDATE recordings SET owner_account = NULL WHERE uploaded_by = ? AND created_at < ?`, []any{id, claimed.Int64}},
		{`UPDATE media SET owner_account = NULL WHERE uploader_id = ? AND created_at < ?`, []any{id, claimed.Int64 * 1000}},
		{`DELETE FROM tier_requests WHERE member_id = ? AND kind = 'tier'`, []any{id}},
		{`DELETE FROM invites WHERE member_id = ? OR created_by = ?`, []any{id, id}},
		{`DELETE FROM member_avatars WHERE member_id = ?`, []any{id}},
		{`DELETE FROM sessions WHERE account_id = ? AND NOT EXISTS (SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL)`, []any{acct.Int64, acct.Int64}},
	} {
		// Refused after all (Toch weigeren): the devices stay signed in, so the
		// app can tell the person once (M20, leader 25 Dec 2026); the seat
		// remembers whose claim it refused (refused_account, RecentRefusal).
		if refused && strings.HasPrefix(q.sql, "DELETE FROM sessions") {
			q.sql, q.args = `UPDATE members SET refused_account = ? WHERE id = ?`, []any{acct.Int64, id}
		}
		if _, err := tx.ExecContext(ctx, q.sql, q.args...); err != nil {
			return err
		}
	}
	return nil
}

// ErrSeatTier: a seat is a lid, an invaller or aanhang.
var ErrSeatTier = errors.New("not a seat tier")

// ErrSeatName: another member of the band already has that name (A2 M39).
var ErrSeatName = errors.New("a member has that name")

// AddSeat: a lid (by) adds someone without an account to band ws by name
// and tier (A2 M39, FT-2): a seat like an imported band's people. Lids
// answer for it (via), the date's group link lists it, and it counts once
// it has an answer; its claim link (CreateSeatClaim) is that person's own
// invite. Names are unique in the band, case aside: the seat is found by
// name on the group link page and in "via".
func (s *Store) AddSeat(ctx context.Context, ws, by int64, name, tier string) (Member, error) {
	if tier != TierLid && tier != TierInvaller && tier != TierAanhang {
		return Member{}, ErrSeatTier
	}
	var m Member
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var taken bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE workspace_id = ? AND removed_at IS NULL AND display_name = ? COLLATE NOCASE)`, ws, name).Scan(&taken)
		if taken {
			return ErrSeatName
		}
		t := s.clock()
		res, err := tx.ExecContext(ctx, `INSERT INTO members(workspace_id, display_name, tier, created_at) VALUES (?, ?, ?, ?)`, ws, name, tier, t)
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()
		m = Member{ID: id, DisplayName: name, Tier: tier, Joined: t, Seat: true}
		return nil
	})
	if err != nil {
		return Member{}, err
	}
	s.noticed(0, 0, ws)
	return m, nil
}
