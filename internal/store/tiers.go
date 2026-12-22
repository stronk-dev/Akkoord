package store

import (
	"context"
	"database/sql"
	"errors"
)

// Membership tiers (migration 0025, docs/DESIGN.md §10 "Tiers").
//
//   lid       full member: everything, and band management (invites, tiers, removal)
//   invaller  fill-in: lyrics, setlists, planner, practice, recordings; not the
//             "Alleen leden" talk (scope internal, proposals) nor band management
//   aanhang   groupies, partners, crew: the Aanhang channel, gigs with setlist
//             titles, takes marked "Voor aanhang"; never lyrics (AGENTS rule 1)
//   wacht     joined with an invaller/lid invite, waiting for a second lid
//
// The approval rule is a band setting (workspaces.second_lid, migration 0051):
//
//   off (default) "Wie uitnodigt, beslist": the lid who invites or raises
//       decides; an invaller/lid invite admits after the number check.
//   on  "Een tweede lid keurt goed": becoming invaller or lid (by invite or by
//       a tier change) needs the OK of one lid other than the one who asked.
//       It is met at once
//         - when the join was let in (the check number) by a lid other than the inviter;
//         - when the band has no other lid who could give it (a one-lid band: that
//           lid decides alone; nobody else exists to ask).
//       Otherwise the member waits (a new member as tier 'wacht', an existing
//       one keeps their tier) and every other lid gets an 'approval' notice:
//       one of them approves (Goedkeuren) or rejects (Afwijzen). The asker can
//       withdraw it.
//
// Switching the setting on is immediate; switching it off needs another lid's
// OK the same way (a tier_requests row of kind 'one_lid'), unless no other lid
// exists. When it goes off, the open requests are approved: the band chose
// that one lid is enough, and each was asked by one. A request from the
// public band page (via 'page', store/home.go) was asked by no lid: it stays
// until a lid decides it. Lowering a tier (and
// inviting aanhang) needs nobody's OK. A band always keeps at least one lid.

var (
	ErrTier    = errors.New("unknown tier")
	ErrLastLid = errors.New("a band keeps at least one lid")
	ErrPending = errors.New("waits for approval")
)

// ValidTier: a tier a lid may give (wacht is never given, only reached).
func ValidTier(t string) bool { return t == TierLid || t == TierInvaller || t == TierAanhang }

// TierCoach is what the API and the client call an invaller with the coach
// label (DESIGN §10.2 "Coach", band leader's decision C25): never stored as
// a tier, always as tier invaller with members.coach (SplitTier).
const TierCoach = "coach"

// SplitTier: the tier and the coach label an API tier names. "coach" is an
// invaller with the label; any other tier has no label.
func SplitTier(t string) (string, bool) {
	if t == TierCoach {
		return TierInvaller, true
	}
	return t, false
}

// JoinTier: the API's name for a tier with or without the coach label.
func JoinTier(t string, coach bool) string {
	if coach && t == TierInvaller {
		return TierCoach
	}
	return t
}

// tierRank orders tiers by what they may do. A coach sits between aanhang
// and invaller: becoming one from invaller or lid lowers (immediate),
// becoming one from aanhang, or an invaller or lid from one, raises.
func tierRank(t string, coach bool) int {
	switch t {
	case TierLid:
		return 6
	case TierInvaller:
		if coach {
			return 3
		}
		return 4
	case TierAanhang:
		return 2
	}
	return 0
}

type queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// otherLids: the active lids of band ws except the given members. An
// unclaimed seat (no account, V06/V12) is nobody yet: it neither approves
// nor makes anyone wait.
func otherLids(ctx context.Context, q queryer, ws int64, except ...int64) ([]int64, error) {
	rows, err := q.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' AND account_id IS NOT NULL ORDER BY id`, ws)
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
		skip := false
		for _, x := range except {
			skip = skip || x == id
		}
		if !skip {
			out = append(out, id)
		}
	}
	return out, rows.Err()
}

// placeTier gives a member who just joined through an invite their tier
// (inside redeem's transaction). creator: who made the invite; approver: who
// let the join in (0 for invites without approval, e.g. the admin's setup code).
func placeTier(ctx context.Context, tx *sql.Tx, ws, id int64, tier string, coach bool, creator, approver int64, approval bool) error {
	if !ValidTier(tier) {
		tier = TierAanhang
	}
	coach = coach && tier == TierInvaller
	grant := tier
	if Full(tier) && approval && secondLid(ctx, tx, ws) {
		other := false
		if approver != 0 && approver != creator {
			var t string
			tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND removed_at IS NULL`, approver).Scan(&t)
			other = t == TierLid
		}
		if !other {
			lids, err := otherLids(ctx, tx, ws, creator, id)
			if err != nil {
				return err
			}
			if len(lids) > 0 {
				grant = TierWacht
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE members SET tier = ?, coach = ? WHERE id = ?`, grant, coach, id); err != nil {
		return err
	}
	if grant != TierWacht {
		return nil
	}
	_, err := askTier(ctx, tx, ws, id, tier, coach, creator, true)
	return err
}

// askTier records a request for member id to become tier (replacing an
// older one) and notifies every other lid. Returns its id.
func askTier(ctx context.Context, q queryer, ws, id int64, tier string, coach bool, by int64, joining bool) (int64, error) {
	if _, err := q.ExecContext(ctx, `DELETE FROM tier_requests WHERE member_id = ? AND kind = 'tier'`, id); err != nil {
		return 0, err
	}
	var req int64
	err := q.QueryRowContext(ctx, `INSERT INTO tier_requests(workspace_id, member_id, tier, coach, asked_by, joining, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id`,
		ws, id, tier, coach && tier == TierInvaller, nullable(by), joining, nowMS()).Scan(&req)
	if err != nil {
		return 0, err
	}
	lids, err := otherLids(ctx, q, ws, by, id)
	if err != nil {
		return 0, err
	}
	for _, l := range lids {
		if _, err := q.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, tier_request_id, created_at) VALUES (?, 'approval', ?, ?, ?)`,
			l, nullable(by), req, nowMS()); err != nil {
			return 0, err
		}
	}
	return req, nil
}

// TierRequest is a raise waiting for a second lid.
type TierRequest struct {
	ID        int64  `json:"id"`
	Member    int64  `json:"member"`
	Name      string `json:"name"`
	From      string `json:"from"` // the member's tier now (wacht for a new member)
	Tier      string `json:"tier"` // what they would become
	AskedBy   int64  `json:"asked_by,omitempty"`
	Asker     string `json:"asker,omitempty"`
	Joining   bool   `json:"joining,omitempty"`
	Kind      string `json:"kind"` // tier | one_lid (switch "Een tweede lid keurt goed" off; Member is the asker)
	At        int64  `json:"at"`
	Via       string `json:"via,omitempty"`        // page: asked on the public band page (Aanhang worden)
	Note      string `json:"note,omitempty"`       // what they wrote for the lids (via page)
	CanDecide bool   `json:"can_decide"`           // the viewer may approve or reject it
	Mine      bool   `json:"mine"`                 // the viewer asked (may withdraw)
	Coach     bool   `json:"coach,omitempty"`      // they would become Tier as a coach (DESIGN §10.2 "Coach")
	FromCoach bool   `json:"from_coach,omitempty"` // they are a coach now
}

const tierReqCols = `SELECT q.id, q.member_id, m.display_name, m.tier, q.tier, coalesce(q.asked_by, 0), coalesce(a.display_name, ''), q.joining, q.kind, q.created_at, q.via, q.note, q.coach, m.coach
	FROM tier_requests q JOIN members m ON m.id = q.member_id AND m.removed_at IS NULL LEFT JOIN members a ON a.id = q.asked_by`

func scanTierReq(row interface{ Scan(...any) error }) (TierRequest, error) {
	var r TierRequest
	err := row.Scan(&r.ID, &r.Member, &r.Name, &r.From, &r.Tier, &r.AskedBy, &r.Asker, &r.Joining, &r.Kind, &r.At, &r.Via, &r.Note, &r.Coach, &r.FromCoach)
	r.FromCoach = r.FromCoach && r.From == TierInvaller
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// TierRequests: for a lid every open request of the band; for anyone else
// only their own (a new member sees "wacht op goedkeuring").
func (s *Store) TierRequests(ctx context.Context, m Member) ([]TierRequest, error) {
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, tierReqCols+` WHERE q.workspace_id = ?1 AND (?3 = 'lid' OR q.member_id = ?2) ORDER BY q.id`, m.Workspace.ID, m.ID, tier)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TierRequest{}
	for rows.Next() {
		r, err := scanTierReq(rows)
		if err != nil {
			return nil, err
		}
		r.Mine = r.AskedBy == m.ID
		r.CanDecide = tier == TierLid && r.AskedBy != m.ID && r.Member != m.ID
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) tierRequest(ctx context.Context, ws, id int64) (TierRequest, error) {
	return scanTierReq(s.DB.QueryRowContext(ctx, tierReqCols+` WHERE q.workspace_id = ? AND q.id = ?`, ws, id))
}

// SetTier: lid m gives member id a tier. Lower takes effect at once; higher
// (invaller, lid) too, unless the band asks a second lid and another lid
// exists to approve it: then it becomes a request (pending = true; the
// member keeps their tier).
//
// tier may be TierCoach: an invaller with the coach label (SplitTier).
func (s *Store) SetTier(ctx context.Context, m Member, id int64, tier string) (pending bool, err error) {
	tier, coach := SplitTier(tier)
	if !ValidTier(tier) {
		return false, ErrTier
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	var cur string
	var curCoach bool
	err = tx.QueryRowContext(ctx, `SELECT tier, coach FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, id, m.Workspace.ID).Scan(&cur, &curCoach)
	if errors.Is(err, sql.ErrNoRows) {
		return false, ErrNotFound
	}
	if err != nil {
		return false, err
	}
	if cur == TierWacht {
		return false, ErrPending // decide the open approval instead
	}
	if cur == TierLid && tier != TierLid {
		lids, err := otherLids(ctx, tx, m.Workspace.ID, id)
		if err != nil {
			return false, err
		}
		if len(lids) == 0 {
			return false, ErrLastLid
		}
	}
	if tierRank(tier, coach) > tierRank(cur, curCoach) && secondLid(ctx, tx, m.Workspace.ID) {
		lids, err := otherLids(ctx, tx, m.Workspace.ID, m.ID, id)
		if err != nil {
			return false, err
		}
		if len(lids) > 0 {
			if _, err := askTier(ctx, tx, m.Workspace.ID, id, tier, coach, m.ID, false); err != nil {
				return false, err
			}
			if err := tx.Commit(); err != nil {
				return false, err
			}
			s.noticed(0, 0, m.Workspace.ID) // the other lids' approval notices
			return true, nil
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE members SET `+setTier+`, coach = ? WHERE id = ?`, tier, s.today(), coach, id); err != nil {
		return false, err
	}
	// Aanhang and wacht read no chart: their own notes go with them first (E93).
	if !ReadsCharts(tier) {
		if _, err := s.leaveOwnNotesTx(ctx, tx, id); err != nil {
			return false, err
		}
	}
	// A lower tier (or the same) settles an open raise of this member.
	if _, err := tx.ExecContext(ctx, `DELETE FROM tier_requests WHERE member_id = ? AND kind = 'tier'`, id); err != nil {
		return false, err
	}
	return false, tx.Commit()
}

// DecideTier approves or rejects request id. A lid other than the asker and
// the member decides; the asker may withdraw (approve = false). Rejecting a
// joining member's request takes them out of the band again (removed = true).
// Approving a 'one_lid' request switches the second lid off (and approves
// the open raises: settled lists who changed tier).
func (s *Store) DecideTier(ctx context.Context, m Member, id int64, approve bool) (req TierRequest, removed bool, settled []int64, err error) {
	req, err = s.tierRequest(ctx, m.Workspace.ID, id)
	if err != nil {
		return req, false, nil, err
	}
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return req, false, nil, err
	}
	decider := tier == TierLid && req.AskedBy != m.ID && req.Member != m.ID
	withdraw := !approve && req.AskedBy == m.ID
	if !decider && !withdraw {
		return req, false, nil, ErrForbidden
	}
	if !approve && req.Joining && s.claimedSeat(ctx, req.Member) {
		// A seat taken by a claim waited for a second lid: the seat comes
		// back unclaimed, with the tier it had; it is never removed.
		if err := s.ReleaseSeat(ctx, m.Workspace.ID, req.Member, req.Tier); err != nil {
			return req, false, nil, err
		}
		return req, false, nil, nil
	}
	if !approve && req.Joining {
		if err := s.RemoveMember(ctx, m.Workspace.ID, req.Member); err != nil {
			return req, false, nil, err
		}
		return req, true, nil, nil // the request went with the member (cascade)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return req, false, nil, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `DELETE FROM tier_requests WHERE id = ?`, id)
	if err != nil {
		return req, false, nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return req, false, nil, ErrNotFound
	}
	if approve && req.Kind == "one_lid" {
		if settled, err = oneLid(ctx, tx, m.Workspace.ID, s.today()); err != nil {
			return req, false, nil, err
		}
	} else if approve {
		if _, err := tx.ExecContext(ctx, `UPDATE members SET `+setTier+`, coach = ? WHERE id = ? AND removed_at IS NULL`, req.Tier, s.today(), req.Coach, req.Member); err != nil {
			return req, false, nil, err
		}
	}
	return req, false, settled, tx.Commit()
}

// SetForAanhang marks a published take for aanhang (or not).
func (s *Store) SetForAanhang(ctx context.Context, ws, id int64, on bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET for_aanhang = ? WHERE workspace_id = ? AND id = ? AND source_rev > 0 AND visibility = 'band' AND parent_id IS NULL`, on, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// LidCount: the band's lids (a one-lid band approves alone).
func (s *Store) LidCount(ctx context.Context, ws int64) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid'`, ws).Scan(&n)
	return n, err
}

// secondLid: does band ws ask a second lid's OK for invaller and lid?
func secondLid(ctx context.Context, q queryer, ws int64) bool {
	var on bool
	q.QueryRowContext(ctx, `SELECT second_lid FROM workspaces WHERE id = ?`, ws).Scan(&on)
	return on
}

// SecondLid: band ws's setting "Een tweede lid keurt goed".
func (s *Store) SecondLid(ctx context.Context, ws int64) bool { return secondLid(ctx, s.DB, ws) }

// setTier is the SET clause of a tier change (args: tier, today). The end
// date belongs to the invaller tier, and to someone waiting to get in as
// one; the trigger invaller_until_clear (migration 0096) drops it for any
// other tier. A date that already passed goes too: someone approved as
// invaller after their invite's last day, or raised again, starts without
// one, so the sweep (ExpireInvallers) never sends them straight back.
const setTier = `tier = ?, invaller_until = CASE WHEN invaller_until < ? THEN NULL ELSE invaller_until END`

// oneLid switches band ws to "Wie uitnodigt, beslist" (inside tx): the
// setting goes off, every open 'one_lid' request goes, and every open raise
// or join is approved (the band chose that one lid is enough; each was asked
// by one). Returns the members whose tier changed.
func oneLid(ctx context.Context, tx *sql.Tx, ws int64, today string) ([]int64, error) {
	if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET second_lid = 0 WHERE id = ?`, ws); err != nil {
		return nil, err
	}
	rows, err := tx.QueryContext(ctx, `DELETE FROM tier_requests WHERE workspace_id = ? AND via != 'page' RETURNING member_id, tier, kind, coach`, ws)
	if err != nil {
		return nil, err
	}
	type raise struct {
		id    int64
		tier  string
		coach bool
	}
	var raises []raise
	for rows.Next() {
		var r raise
		var kind string
		if err := rows.Scan(&r.id, &r.tier, &kind, &r.coach); err != nil {
			rows.Close()
			return nil, err
		}
		if kind == "tier" {
			raises = append(raises, r)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []int64
	for _, r := range raises {
		if _, err := tx.ExecContext(ctx, `UPDATE members SET `+setTier+`, coach = ? WHERE id = ? AND removed_at IS NULL`, r.tier, today, r.coach, r.id); err != nil {
			return nil, err
		}
		out = append(out, r.id)
	}
	return out, nil
}

// SetSecondLid: lid m changes the band's approval setting. On is immediate
// (an open request to switch it off goes). Off needs another lid's OK: it
// becomes a 'one_lid' request (pending = true) with notices to the other
// lids, unless no other lid exists (a one-lid band decides alone) or another
// lid already asked for it (m's ask is then that lid's second OK). settled:
// members whose open raise the switch to one lid approved.
func (s *Store) SetSecondLid(ctx context.Context, m Member, on bool) (pending bool, settled []int64, err error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return false, nil, err
	}
	defer tx.Rollback()
	ws := m.Workspace.ID
	if on {
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET second_lid = 1 WHERE id = ?`, ws); err != nil {
			return false, nil, err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM tier_requests WHERE workspace_id = ? AND kind = 'one_lid'`, ws); err != nil {
			return false, nil, err
		}
		return false, nil, tx.Commit()
	}
	if !secondLid(ctx, tx, ws) {
		return false, nil, nil
	}
	var other int64
	tx.QueryRowContext(ctx, `SELECT coalesce(asked_by, 0) FROM tier_requests WHERE workspace_id = ? AND kind = 'one_lid' AND coalesce(asked_by, 0) != ? ORDER BY id LIMIT 1`, ws, m.ID).Scan(&other)
	lids, err := otherLids(ctx, tx, ws, m.ID)
	if err != nil {
		return false, nil, err
	}
	if other == 0 && len(lids) > 0 {
		var mine bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM tier_requests WHERE workspace_id = ? AND kind = 'one_lid' AND asked_by = ?)`, ws, m.ID).Scan(&mine)
		if mine {
			return true, nil, nil
		}
		var req int64
		err := tx.QueryRowContext(ctx, `INSERT INTO tier_requests(workspace_id, member_id, tier, asked_by, kind, created_at) VALUES (?,?,'lid',?,'one_lid',?) RETURNING id`,
			ws, m.ID, m.ID, nowMS()).Scan(&req)
		if err != nil {
			return false, nil, err
		}
		for _, l := range lids {
			if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, tier_request_id, created_at) VALUES (?, 'approval', ?, ?, ?)`,
				l, m.ID, req, nowMS()); err != nil {
				return false, nil, err
			}
		}
		if err := tx.Commit(); err != nil {
			return false, nil, err
		}
		s.noticed(0, 0, ws)
		return true, nil, nil
	}
	if settled, err = oneLid(ctx, tx, ws, s.today()); err != nil {
		return false, nil, err
	}
	return false, settled, tx.Commit()
}
