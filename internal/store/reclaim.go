package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Lid terugkoppelen (DESIGN §6.3): a person who lost every device, their
// phrase, passkeys and password gets their member in ONE band back with the
// help of that band's lids, after a wait the old account can stop.
//
//  1. A lid starts it for a member (Band → Leden). It needs two lids apart
//     from that member, or the only one when the band has a single other lid.
//  2. Once approved, the person gets a single-use code (24 hours) from a lid
//     and types it on their new device. That binds a new account (or the
//     account signed in there) to the reclaim and starts a 72-hour wait.
//  3. During the wait, the old account's devices and the lids of the old
//     account's other bands get a notice with "Dit ben ik niet, stoppen";
//     any of them, or any lid of this band, can stop it.
//  4. After the wait, only that member moves (name, roles, history, takes,
//     availability: everything hangs on the member id). The old account
//     keeps everything else: its other bands, personal collecties,
//     settings, phrase, passkeys and password.

const (
	ReclaimWait     = 72 * 3600 // seconds between typing the code and the move
	ReclaimCodeTTL  = 24 * 3600 // how long an approved code may be typed
	ReclaimApproval = 7 * 86400 // how long a started reclaim waits for its second lid
	reclaimPerWeek  = 3         // reclaims a band may start in 7 days
)

// ReclaimApproval is one lid's OK.
type ReclaimOK struct {
	Name string `json:"name"`
	At   int64  `json:"at"`
}

// ReclaimInfo is a reclaim as one person may see it (fields depend on who).
type ReclaimInfo struct {
	ID         int64       `json:"id"`
	State      string      `json:"state"` // approving | code | waiting | done | cancelled | expired
	Side       string      `json:"side"`  // who reads it: lid (of the band) | old | new (account) | peer (a lid of another band)
	Band       string      `json:"band,omitempty"`
	BandSlug   string      `json:"band_slug,omitempty"`
	Member     int64       `json:"member,omitempty"` // only for the band's own lids
	MemberName string      `json:"member_name"`
	StartedBy  string      `json:"started_by,omitempty"`
	Approvals  []ReclaimOK `json:"approvals,omitempty"`
	Need       int         `json:"need,omitempty"`
	Created    int64       `json:"created"`
	CodeUntil  int64       `json:"code_until,omitempty"`
	Redeemed   int64       `json:"redeemed,omitempty"`
	Due        int64       `json:"due,omitempty"`
	Ended      int64       `json:"ended,omitempty"`
	EndedBy    string      `json:"ended_by,omitempty"`
	EndedHow   string      `json:"ended_how,omitempty"`
	CanCancel  bool        `json:"can_cancel,omitempty"`
	CanApprove bool        `json:"can_approve,omitempty"`
	CanCode    bool        `json:"can_code,omitempty"` // an approving lid may make a new code
	// Asked: the person asked for it themself from the account another band
	// already moved their seat to ("Vraag je plek terug"): no code, the wait
	// starts when the lids approve.
	Asked bool `json:"asked,omitempty"`
	Code       string      `json:"code,omitempty"`     // only in the answer that made it
}

func reclaimOpen(state string) bool {
	return state == "approving" || state == "code" || state == "waiting"
}

type reclaimRow struct {
	id, ws, member, oldAcct, newAcct, startedBy int64
	memberName, state, endedBy, endedHow        string
	need                                        int
	created, codeUntil, redeemed, due, ended    int64
	asked                                       bool
}

func (s *Store) reclaimRow(ctx context.Context, q queryer, id int64) (reclaimRow, error) {
	var r reclaimRow
	var oldA, newA, by, cu, rd, due, end sql.NullInt64
	err := q.QueryRowContext(ctx, `SELECT id, workspace_id, member_id, member_name, old_account, new_account, state, need, started_by,
		code_until, redeemed_at, due_at, created_at, ended_at, ended_by, ended_how, asked_at IS NOT NULL FROM reclaims WHERE id = ?`, id).
		Scan(&r.id, &r.ws, &r.member, &r.memberName, &oldA, &newA, &r.state, &r.need, &by, &cu, &rd, &due, &r.created, &end, &r.endedBy, &r.endedHow, &r.asked)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	r.oldAcct, r.newAcct, r.startedBy, r.codeUntil, r.redeemed, r.due, r.ended = oldA.Int64, newA.Int64, by.Int64, cu.Int64, rd.Int64, due.Int64, end.Int64
	return r, err
}

// lidIn: acct's active lid member in band ws (0: none).
func lidIn(ctx context.Context, q queryer, acct, ws int64) (int64, string) {
	var id int64
	var name string
	q.QueryRowContext(ctx, `SELECT id, display_name FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL AND tier = 'lid'`, acct, ws).Scan(&id, &name)
	return id, name
}

// peerLid: acct is a lid in another band (not ws) where old also has an
// active member. Returns old's member name there (what that lid knows).
func peerLid(ctx context.Context, q queryer, acct, old, ws int64) (string, bool) {
	if old == 0 {
		return "", false
	}
	var name string
	err := q.QueryRowContext(ctx, `SELECT o.display_name FROM members l JOIN members o ON o.workspace_id = l.workspace_id
		WHERE l.account_id = ? AND l.tier = 'lid' AND l.removed_at IS NULL AND o.account_id = ? AND o.removed_at IS NULL AND l.workspace_id <> ? AND l.id <> o.id
		ORDER BY o.id LIMIT 1`, acct, old, ws).Scan(&name)
	return name, err == nil
}

// reclaimFor shapes a reclaim for acct (who reads it through an alert of kind).
func (s *Store) reclaimFor(ctx context.Context, acct, id int64, kind string) (ReclaimInfo, error) {
	r, err := s.reclaimRow(ctx, s.DB, id)
	if err != nil {
		return ReclaimInfo{}, err
	}
	info := ReclaimInfo{ID: r.id, State: r.state, Created: r.created, Due: r.due, Ended: r.ended, EndedHow: r.endedHow, Redeemed: r.redeemed, Asked: r.asked}
	open := reclaimOpen(r.state)
	lid, _ := lidIn(ctx, s.DB, acct, r.ws)
	switch {
	case lid != 0 && lid != r.member: // a lid of the band itself: everything
		return s.reclaimInfo(ctx, r, lid)
	case acct == r.oldAcct || acct == r.newAcct:
		s.DB.QueryRowContext(ctx, `SELECT name, coalesce(slug, '') FROM workspaces WHERE id = ?`, r.ws).Scan(&info.Band, &info.BandSlug)
		info.MemberName, info.EndedBy = r.memberName, r.endedBy
		info.CanCancel = open && acct == r.oldAcct
		info.Side = "new"
		if acct == r.oldAcct {
			info.Side = "old"
		}
	default:
		// Another band's lid: what they know is their own member's name; the
		// band that asks stays unnamed (bands do not learn each other's members).
		name, ok := peerLid(ctx, s.DB, acct, r.oldAcct, r.ws)
		if !ok && kind != "reclaim_peer" {
			return ReclaimInfo{}, ErrNotFound
		}
		info.MemberName, info.Side = name, "peer"
		info.CanCancel = open && ok
		if r.endedHow == "other_band" || r.endedHow == "old_account" {
			info.EndedBy = r.endedBy
		}
	}
	return info, nil
}

// reclaimInfo: the full record, for a lid (viewer: their member) of its band.
func (s *Store) reclaimInfo(ctx context.Context, r reclaimRow, viewer int64) (ReclaimInfo, error) {
	info := ReclaimInfo{ID: r.id, State: r.state, Side: "lid", Member: r.member, MemberName: r.memberName, Need: r.need, Created: r.created,
		CodeUntil: r.codeUntil, Redeemed: r.redeemed, Due: r.due, Ended: r.ended, EndedBy: r.endedBy, EndedHow: r.endedHow, Asked: r.asked}
	s.DB.QueryRowContext(ctx, `SELECT name, coalesce(slug, '') FROM workspaces WHERE id = ?`, r.ws).Scan(&info.Band, &info.BandSlug)
	s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT name FROM reclaim_approvals WHERE reclaim_id = ? AND member_id = ?), (SELECT display_name FROM members WHERE id = ?), '')`,
		r.id, r.startedBy, r.startedBy).Scan(&info.StartedBy)
	rows, err := s.DB.QueryContext(ctx, `SELECT member_id, name, at FROM reclaim_approvals WHERE reclaim_id = ? ORDER BY at, member_id`, r.id)
	if err != nil {
		return info, err
	}
	approved := false
	for rows.Next() {
		var ok ReclaimOK
		var mid int64
		if err := rows.Scan(&mid, &ok.Name, &ok.At); err != nil {
			rows.Close()
			return info, err
		}
		approved = approved || mid == viewer
		info.Approvals = append(info.Approvals, ok)
	}
	rows.Close()
	open := reclaimOpen(r.state)
	info.CanCancel = open
	info.CanApprove = r.state == "approving" && !approved && viewer != r.member
	info.CanCode = r.state == "code" && approved
	return info, rows.Err()
}

// Reclaims lists band ws's reclaims for its lid m: open ones first, then the
// last 20 that ended (the audit trail in Leden).
func (s *Store) Reclaims(ctx context.Context, m Member) ([]ReclaimInfo, error) {
	s.SettleReclaims(ctx)
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM reclaims WHERE workspace_id = ? ORDER BY state IN ('approving', 'code', 'waiting') DESC, id DESC LIMIT 20`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	out := []ReclaimInfo{}
	for _, id := range ids {
		r, err := s.reclaimRow(ctx, s.DB, id)
		if err != nil {
			return nil, err
		}
		info, err := s.reclaimInfo(ctx, r, m.ID)
		if err != nil {
			return nil, err
		}
		out = append(out, info)
	}
	return out, nil
}

// newReclaimCode gives an approved reclaim a fresh code (replacing any).
func (s *Store) newReclaimCode(ctx context.Context, q queryer, id int64) (string, int64, error) {
	for range 4 {
		code := invite.Reclaim()
		until := s.clock() + ReclaimCodeTTL
		_, err := q.ExecContext(ctx, `UPDATE reclaims SET state = 'code', code_hash = ?, code_until = ? WHERE id = ?`, HashToken("reclaim:"+code), until, id)
		if err == nil {
			return invite.GroupReclaim(code), until, nil
		}
	}
	return "", 0, ErrBusy
}

// StartReclaim: lid m starts reclaiming member target of their band. In a
// band where m is the only lid apart from target, m's OK is enough and the
// answer carries the code.
func (s *Store) StartReclaim(ctx context.Context, m Member, target int64) (ReclaimInfo, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return ReclaimInfo{}, err
	}
	defer tx.Rollback()
	var tier string
	tx.QueryRowContext(ctx, `SELECT tier FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, m.ID, m.Workspace.ID).Scan(&tier)
	if tier != TierLid || target == m.ID {
		return ReclaimInfo{}, ErrForbidden
	}
	var name string
	var old sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT display_name, account_id FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier <> 'wacht'`,
		target, m.Workspace.ID).Scan(&name, &old); err != nil {
		return ReclaimInfo{}, ErrNotFound
	}
	var open bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM reclaims WHERE member_id = ? AND state IN ('approving', 'code', 'waiting'))`, target).Scan(&open)
	if open {
		return ReclaimInfo{}, ErrPending // one open reclaim per member
	}
	var recent int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM reclaims WHERE workspace_id = ? AND created_at > ?`, m.Workspace.ID, s.clock()-7*86400).Scan(&recent)
	if recent >= reclaimPerWeek {
		return ReclaimInfo{}, ErrBusy
	}
	lids, err := otherLids(ctx, tx, m.Workspace.ID, target)
	if err != nil {
		return ReclaimInfo{}, err
	}
	need := min(2, len(lids))
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO reclaims(workspace_id, member_id, member_name, old_account, state, need, started_by, created_at)
		VALUES (?,?,?,?, 'approving', ?,?,?) RETURNING id`, m.Workspace.ID, target, name, old, need, m.ID, s.clock()).Scan(&id)
	if err != nil {
		if isUnique(err) {
			return ReclaimInfo{}, ErrPending // one open reclaim per member
		}
		return ReclaimInfo{}, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO reclaim_approvals(reclaim_id, member_id, name, at) VALUES (?,?,?,?)`, id, m.ID, m.DisplayName, s.clock()); err != nil {
		return ReclaimInfo{}, err
	}
	var code string
	var until int64
	if need <= 1 {
		if code, until, err = s.newReclaimCode(ctx, tx, id); err != nil {
			return ReclaimInfo{}, err
		}
	} else {
		for _, l := range lids {
			if l == m.ID {
				continue
			}
			var acct int64
			tx.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ?`, l).Scan(&acct)
			if err := s.AddAlert(ctx, tx, acct, "reclaim_ask", "", id, ""); err != nil {
				return ReclaimInfo{}, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return ReclaimInfo{}, err
	}
	r, err := s.reclaimRow(ctx, s.DB, id)
	if err != nil {
		return ReclaimInfo{}, err
	}
	info, err := s.reclaimInfo(ctx, r, m.ID)
	info.Code, info.CodeUntil = code, max(info.CodeUntil, until)
	return info, err
}

// ApproveReclaim: another lid of the band (not the member concerned) agrees.
// The approval that completes it gets the code.
func (s *Store) ApproveReclaim(ctx context.Context, m Member, id int64) (ReclaimInfo, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return ReclaimInfo{}, err
	}
	defer tx.Rollback()
	r, err := s.reclaimRow(ctx, tx, id)
	if err != nil || r.ws != m.Workspace.ID {
		return ReclaimInfo{}, ErrNotFound
	}
	if lid, _ := lidIn(ctx, tx, m.Account, r.ws); lid != m.ID || m.ID == r.member {
		return ReclaimInfo{}, ErrForbidden
	}
	if r.state != "approving" {
		return ReclaimInfo{}, ErrPending
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO reclaim_approvals(reclaim_id, member_id, name, at) VALUES (?,?,?,?)`, id, m.ID, m.DisplayName, s.clock()); err != nil {
		if isUnique(err) {
			return ReclaimInfo{}, ErrPending // already approved by m
		}
		return ReclaimInfo{}, err
	}
	// Approvals count only from lids who are still lids.
	var n int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM reclaim_approvals a JOIN members x ON x.id = a.member_id AND x.removed_at IS NULL AND x.tier = 'lid'
		WHERE a.reclaim_id = ?`, id).Scan(&n)
	var code string
	switch {
	case n >= r.need && r.asked:
		// The person asked from their new account: no code to hand over, the wait starts now.
		if _, err = s.startWaitTx(ctx, tx, r, r.newAcct); err != nil {
			return ReclaimInfo{}, err
		}
	case n >= r.need:
		if code, _, err = s.newReclaimCode(ctx, tx, id); err != nil {
			return ReclaimInfo{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return ReclaimInfo{}, err
	}
	r, _ = s.reclaimRow(ctx, s.DB, id)
	info, err := s.reclaimInfo(ctx, r, m.ID)
	info.Code = code
	return info, err
}

// ReclaimCode: an approving lid makes a new code (the old one stops working).
func (s *Store) ReclaimCode(ctx context.Context, m Member, id int64) (ReclaimInfo, error) {
	r, err := s.reclaimRow(ctx, s.DB, id)
	if err != nil || r.ws != m.Workspace.ID {
		return ReclaimInfo{}, ErrNotFound
	}
	info, err := s.reclaimInfo(ctx, r, m.ID)
	if err != nil {
		return info, err
	}
	if lid, _ := lidIn(ctx, s.DB, m.Account, r.ws); lid != m.ID || !info.CanCode {
		return ReclaimInfo{}, ErrForbidden
	}
	code, until, err := s.newReclaimCode(ctx, s.DB, id)
	info.Code, info.CodeUntil = code, until
	return info, err
}

// ReclaimNotice says who must hear about a change to a reclaim.
type ReclaimNotice struct {
	ID       int64
	Band     int64
	Member   int64
	Old, New int64 // accounts
	Peers    []int64
}

func (s *Store) notice(ctx context.Context, q queryer, r reclaimRow) ReclaimNotice {
	n := ReclaimNotice{ID: r.id, Band: r.ws, Member: r.member, Old: r.oldAcct, New: r.newAcct}
	if r.oldAcct == 0 {
		return n
	}
	rows, err := q.QueryContext(ctx, `SELECT DISTINCT l.account_id FROM members o JOIN members l ON l.workspace_id = o.workspace_id
		AND l.tier = 'lid' AND l.removed_at IS NULL AND l.account_id IS NOT NULL AND l.account_id <> o.account_id
		WHERE o.account_id = ? AND o.removed_at IS NULL AND o.workspace_id <> ?`, r.oldAcct, r.ws)
	if err != nil {
		return n
	}
	defer rows.Close()
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		n.Peers = append(n.Peers, a)
	}
	return n
}

// ReclaimNoticeOf: who hears about reclaim id (after an approval started its wait).
func (s *Store) ReclaimNoticeOf(ctx context.Context, id int64) ReclaimNotice {
	r, err := s.reclaimRow(ctx, s.DB, id)
	if err != nil {
		return ReclaimNotice{}
	}
	return s.notice(ctx, s.DB, r)
}

// bandLidAccounts: the accounts of band ws's lids except member skip.
func bandLidAccounts(ctx context.Context, q queryer, ws, skip int64) []int64 {
	rows, err := q.QueryContext(ctx, `SELECT account_id FROM members WHERE workspace_id = ? AND tier = 'lid' AND removed_at IS NULL AND id <> ? AND account_id IS NOT NULL`, ws, skip)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out = append(out, a)
	}
	return out
}

// RedeemReclaim: the person types the code on their new device. acct is the
// account signed in there (0: a new one is made, carrying the old account's
// "16 of ouder" declaration: it is the same person, vouched for by their
// band). Returns the ticket that
// device keeps to collect its session after the wait, and who to notify.
func (s *Store) RedeemReclaim(ctx context.Context, typed string, acct int64) (string, ReclaimInfo, ReclaimNotice, error) {
	code, ok := invite.CanonReclaim(typed)
	if !ok {
		return "", ReclaimInfo{}, ReclaimNotice{}, ErrNotFound
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", ReclaimInfo{}, ReclaimNotice{}, err
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRowContext(ctx, `SELECT id FROM reclaims WHERE code_hash = ? AND state = 'code' AND code_until > ?`, HashToken("reclaim:"+code), s.clock()).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ReclaimInfo{}, ReclaimNotice{}, ErrNotFound
	}
	if err != nil {
		return "", ReclaimInfo{}, ReclaimNotice{}, err
	}
	r, err := s.reclaimRow(ctx, tx, id)
	if err != nil {
		return "", ReclaimInfo{}, ReclaimNotice{}, err
	}
	if acct != 0 {
		if acct == r.oldAcct {
			return "", ReclaimInfo{}, ReclaimNotice{}, ErrSelf // still signed in as that account: nothing to reclaim
		}
		var in bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL)`, acct, r.ws).Scan(&in)
		if in {
			return "", ReclaimInfo{}, ReclaimNotice{}, ErrAlreadyMember
		}
	} else {
		res, err := tx.ExecContext(ctx, `INSERT INTO accounts(age16_at) VALUES ((SELECT age16_at FROM accounts WHERE id = ?))`, r.oldAcct)
		if err != nil {
			return "", ReclaimInfo{}, ReclaimNotice{}, err
		}
		acct, _ = res.LastInsertId()
	}
	ticket, th := NewToken()
	if _, err := tx.ExecContext(ctx, `UPDATE reclaims SET ticket_hash = ? WHERE id = ?`, th, id); err != nil {
		return "", ReclaimInfo{}, ReclaimNotice{}, err
	}
	n, err := s.startWaitTx(ctx, tx, r, acct)
	if err != nil {
		return "", ReclaimInfo{}, ReclaimNotice{}, err
	}
	if err := tx.Commit(); err != nil {
		return "", ReclaimInfo{}, ReclaimNotice{}, err
	}
	info, err := s.reclaimFor(ctx, acct, id, "reclaim_new")
	return ticket, info, n, err
}

// startWaitTx starts the 72-hour wait of reclaim r for account acct (the
// code was typed there, or the lids approved what acct asked for) and tells
// the old account, the old account's other bands, this band's lids and acct.
func (s *Store) startWaitTx(ctx context.Context, tx *sql.Tx, r reclaimRow, acct int64) (ReclaimNotice, error) {
	at := s.clock()
	if _, err := tx.ExecContext(ctx, `UPDATE reclaims SET state = 'waiting', code_hash = NULL, new_account = ?, redeemed_at = ?, due_at = ? WHERE id = ?`,
		acct, at, at+ReclaimWait, r.id); err != nil {
		return ReclaimNotice{}, err
	}
	r.state, r.newAcct, r.redeemed, r.due = "waiting", acct, at, at+ReclaimWait
	n := s.notice(ctx, tx, r)
	if r.oldAcct != 0 {
		if err := s.AddAlert(ctx, tx, r.oldAcct, "reclaim_target", "", r.id, ""); err != nil {
			return n, err
		}
	}
	for _, p := range n.Peers {
		if err := s.AddAlert(ctx, tx, p, "reclaim_peer", "", r.id, ""); err != nil {
			return n, err
		}
	}
	for _, l := range bandLidAccounts(ctx, tx, r.ws, r.member) {
		if err := s.AddAlert(ctx, tx, l, "reclaim_wait", "", r.id, ""); err != nil {
			return n, err
		}
	}
	return n, s.AddAlert(ctx, tx, acct, "reclaim_new", "", r.id, "")
}

// CancelReclaim stops an open reclaim. Who may: the old account (any of its
// devices), a lid of the band (not the member concerned), or a lid of
// another band the old account is in.
func (s *Store) CancelReclaim(ctx context.Context, acct, id int64) (ReclaimNotice, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return ReclaimNotice{}, err
	}
	defer tx.Rollback()
	r, err := s.reclaimRow(ctx, tx, id)
	if err != nil {
		return ReclaimNotice{}, err
	}
	var by, how string
	if lid, name := lidIn(ctx, tx, acct, r.ws); lid != 0 && lid != r.member {
		by, how = name, "band_lid"
	} else if acct == r.oldAcct && acct != 0 {
		by, how = "het oude account", "old_account"
	} else if _, ok := peerLid(ctx, tx, acct, r.oldAcct, r.ws); ok {
		by, how = "een lid van een andere band", "other_band"
	} else {
		return ReclaimNotice{}, ErrNotFound
	}
	if !reclaimOpen(r.state) {
		return ReclaimNotice{}, ErrPending
	}
	if _, err := tx.ExecContext(ctx, `UPDATE reclaims SET state = 'cancelled', code_hash = NULL, ticket_hash = NULL, ended_at = ?, ended_by = ?, ended_how = ? WHERE id = ?`,
		s.clock(), by, how, id); err != nil {
		return ReclaimNotice{}, err
	}
	n := s.notice(ctx, tx, r)
	if err := s.endAlerts(ctx, tx, r, n, "reclaim_stopped"); err != nil {
		return ReclaimNotice{}, err
	}
	return n, tx.Commit()
}

// endAlerts tells everyone the reclaim concerned that it ended.
func (s *Store) endAlerts(ctx context.Context, q queryer, r reclaimRow, n ReclaimNotice, kind string) error {
	seen := map[int64]bool{}
	accts := append([]int64{r.oldAcct, r.newAcct}, bandLidAccounts(ctx, q, r.ws, r.member)...)
	if kind == "reclaim_stopped" && r.state == "waiting" {
		accts = append(accts, n.Peers...)
	}
	for _, a := range accts {
		if a == 0 || seen[a] {
			continue
		}
		seen[a] = true
		if err := s.AddAlert(ctx, q, a, kind, "", r.id, ""); err != nil {
			return err
		}
	}
	return nil
}

// SettleReclaims moves the members whose wait is over, and lets unused codes
// and unapproved requests expire. Returns what changed (for live notices).
func (s *Store) SettleReclaims(ctx context.Context) ([]ReclaimNotice, error) {
	now := s.clock()
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM reclaims WHERE state = 'waiting' AND due_at <= ?1
		OR state = 'code' AND code_until <= ?1 OR state = 'approving' AND created_at <= ?1 - ?2`, now, ReclaimApproval)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	var out []ReclaimNotice
	for _, id := range ids {
		n, err := s.settle(ctx, id, now)
		if err != nil {
			return out, err
		}
		if n.ID != 0 {
			out = append(out, n)
		}
	}
	return out, nil
}

func (s *Store) settle(ctx context.Context, id, now int64) (ReclaimNotice, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return ReclaimNotice{}, err
	}
	defer tx.Rollback()
	r, err := s.reclaimRow(ctx, tx, id)
	if err != nil {
		return ReclaimNotice{}, err
	}
	end := func(state, how string) (ReclaimNotice, error) {
		if _, err := tx.ExecContext(ctx, `UPDATE reclaims SET state = ?, code_hash = NULL, ticket_hash = CASE WHEN ? = 'done' THEN ticket_hash END,
			ended_at = ?, ended_how = ? WHERE id = ?`, state, state, now, how, id); err != nil {
			return ReclaimNotice{}, err
		}
		n := s.notice(ctx, tx, r)
		kind := "reclaim_stopped"
		if state == "done" {
			kind = "reclaim_done"
		}
		if err := s.endAlerts(ctx, tx, r, n, kind); err != nil {
			return ReclaimNotice{}, err
		}
		return n, tx.Commit()
	}
	switch {
	case r.state == "approving" && r.created <= now-ReclaimApproval, r.state == "code" && r.codeUntil <= now:
		return end("expired", "expired")
	case r.state != "waiting" || r.due > now:
		return ReclaimNotice{}, nil
	}
	// The member must still be the old account's, in the band, and the new
	// account not in the band already (it may have joined meanwhile).
	var cur sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, r.member, r.ws).Scan(&cur)
	var in bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL)`, r.newAcct, r.ws).Scan(&in)
	if err != nil || cur.Int64 != r.oldAcct || in || r.newAcct == 0 {
		return end("cancelled", "moved")
	}
	// Only this member moves. Its device links (made by the old account's
	// devices) go; everything else hangs on the member id and comes along.
	for _, q := range []string{
		`UPDATE members SET account_id = ?2 WHERE id = ?1`,
		`DELETE FROM invites WHERE member_id = ?1`,
		`DELETE FROM tier_requests WHERE member_id = ?1 AND joining = 1`,
	} {
		if _, err := tx.ExecContext(ctx, q, r.member, r.newAcct); err != nil {
			return ReclaimNotice{}, err
		}
	}
	// Devices of the old account that had this band as their default move on.
	if _, err := tx.ExecContext(ctx, `UPDATE sessions SET last_ws = NULL WHERE account_id = ? AND last_ws = ?`, r.oldAcct, r.ws); err != nil {
		return ReclaimNotice{}, err
	}
	return end("done", "moved")
}

// ReclaimStatus is what the waiting device sees (its ticket). It settles
// the reclaim first when its wait is over.
func (s *Store) ReclaimStatus(ctx context.Context, ticket string) (ReclaimInfo, ReclaimNotice, error) {
	var id, acct int64
	err := s.DB.QueryRowContext(ctx, `SELECT id, coalesce(new_account, 0) FROM reclaims WHERE ticket_hash = ?`, HashToken(ticket)).Scan(&id, &acct)
	if errors.Is(err, sql.ErrNoRows) {
		return ReclaimInfo{}, ReclaimNotice{}, ErrNotFound
	}
	if err != nil {
		return ReclaimInfo{}, ReclaimNotice{}, err
	}
	n, err := s.settle(ctx, id, s.clock())
	if err != nil {
		return ReclaimInfo{}, n, err
	}
	info, err := s.reclaimFor(ctx, acct, id, "reclaim_new")
	return info, n, err
}

// ReclaimStatusFor: the same for a signed-in new account (no ticket needed).
func (s *Store) ReclaimStatusFor(ctx context.Context, acct, id int64) (ReclaimInfo, error) {
	return s.reclaimFor(ctx, acct, id, "")
}

// ClaimReclaim: after the move, the waiting device exchanges its ticket
// (once) for a session of the new account. old: the cookie it had.
func (s *Store) ClaimReclaim(ctx context.Context, ticket, old string) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var acct, ws int64
	err = tx.QueryRowContext(ctx, `UPDATE reclaims SET ticket_hash = NULL WHERE ticket_hash = ? AND state = 'done' RETURNING new_account, workspace_id`, HashToken(ticket)).Scan(&acct, &ws)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if old != "" {
		tx.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ? AND account_id = ?`, HashToken(old), acct)
	}
	// Not a fresh sign-in: the person proved no credential of their own. An
	// account without credentials may still add its first one (Fresh).
	tok, err := newSession(ctx, tx, acct, ws, false)
	if err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

func isUnique(err error) bool {
	return err != nil && (errors.Is(err, ErrDuplicate) || strings.Contains(err.Error(), "UNIQUE"))
}

// ---------- "Vraag je plek terug": each other band decides about its own seat ----------

// OtherSeat is a seat of the person's earlier account in a band the new
// account is not in, after another band moved their seat ("Vraag je plek terug").
type OtherSeat struct {
	Band    int64        `json:"band"`
	Name    string       `json:"name"`
	Member  string       `json:"member"` // the earlier account's name there
	Reclaim *ReclaimInfo `json:"reclaim,omitempty"`
}

// otherSeatRows: (band, member, old account) of acct's earlier accounts, in
// bands acct is not in. An earlier account is one whose seat a band moved
// to acct (a finished reclaim).
func otherSeatRows(ctx context.Context, q queryer, acct int64) ([][4]any, error) {
	rows, err := q.QueryContext(ctx, `SELECT DISTINCT o.workspace_id, o.id, o.account_id, w.name, o.display_name FROM reclaims r
		JOIN members o ON o.account_id = r.old_account AND o.removed_at IS NULL AND o.tier <> 'wacht'
		JOIN workspaces w ON w.id = o.workspace_id
		WHERE r.new_account = ? AND r.state = 'done' AND r.old_account IS NOT NULL
		AND NOT EXISTS(SELECT 1 FROM members x WHERE x.account_id = ? AND x.workspace_id = o.workspace_id AND x.removed_at IS NULL)
		ORDER BY w.name`, acct, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out [][4]any
	for rows.Next() {
		var ws, mem, old int64
		var band, name string
		if err := rows.Scan(&ws, &mem, &old, &band, &name); err != nil {
			return nil, err
		}
		out = append(out, [4]any{ws, mem, old, [2]string{band, name}})
	}
	return out, rows.Err()
}

// OtherSeats lists them for acct, each with the reclaim acct last asked for there.
func (s *Store) OtherSeats(ctx context.Context, acct int64) ([]OtherSeat, error) {
	s.SettleReclaims(ctx)
	rs, err := otherSeatRows(ctx, s.DB, acct)
	if err != nil {
		return nil, err
	}
	out := []OtherSeat{}
	for _, x := range rs {
		names := x[3].([2]string)
		o := OtherSeat{Band: x[0].(int64), Name: names[0], Member: names[1]}
		var id int64
		s.DB.QueryRowContext(ctx, `SELECT id FROM reclaims WHERE member_id = ? AND new_account = ? AND asked_at IS NOT NULL ORDER BY id DESC LIMIT 1`, x[1].(int64), acct).Scan(&id)
		if id != 0 {
			if info, err := s.reclaimFor(ctx, acct, id, "reclaim_new"); err == nil {
				o.Reclaim = &info
			}
		}
		out = append(out, o)
	}
	return out, nil
}

// AskReclaim: acct asks band ws for the seat of their earlier account there.
// It is that band's own reclaim: its lids approve it (two, or the only
// other lid), then the 72-hour wait with the usual notices; the old account,
// any lid of that band and any lid of the old account's other bands can stop
// it. Nothing of the account itself moves.
func (s *Store) AskReclaim(ctx context.Context, acct, ws int64) (ReclaimInfo, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return ReclaimInfo{}, err
	}
	defer tx.Rollback()
	rs, err := otherSeatRows(ctx, tx, acct)
	if err != nil {
		return ReclaimInfo{}, err
	}
	var target, old int64
	var name string
	for _, x := range rs {
		if x[0].(int64) == ws {
			target, old, name = x[1].(int64), x[2].(int64), x[3].([2]string)[1]
		}
	}
	if target == 0 {
		return ReclaimInfo{}, ErrNotFound
	}
	var open bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM reclaims WHERE member_id = ? AND state IN ('approving', 'code', 'waiting'))`, target).Scan(&open)
	if open {
		return ReclaimInfo{}, ErrPending
	}
	var recent int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM reclaims WHERE workspace_id = ? AND created_at > ?`, ws, s.clock()-7*86400).Scan(&recent)
	if recent >= reclaimPerWeek {
		return ReclaimInfo{}, ErrBusy
	}
	lids, err := otherLids(ctx, tx, ws, target)
	if err != nil {
		return ReclaimInfo{}, err
	}
	if len(lids) == 0 {
		return ReclaimInfo{}, ErrForbidden // nobody in that band can say yes
	}
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO reclaims(workspace_id, member_id, member_name, old_account, new_account, state, need, created_at, asked_at)
		VALUES (?,?,?,?,?, 'approving', ?,?,?) RETURNING id`, ws, target, name, old, acct, min(2, len(lids)), s.clock(), s.clock()).Scan(&id)
	if err != nil {
		if isUnique(err) {
			return ReclaimInfo{}, ErrPending
		}
		return ReclaimInfo{}, err
	}
	for _, l := range lids {
		var la int64
		tx.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ?`, l).Scan(&la)
		if la == 0 {
			continue
		}
		if err := s.AddAlert(ctx, tx, la, "reclaim_ask", "", id, ""); err != nil {
			return ReclaimInfo{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return ReclaimInfo{}, err
	}
	return s.reclaimFor(ctx, acct, id, "reclaim_new")
}
