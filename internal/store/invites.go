package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

type Issued struct{ Token, Ref string }

// CreateInvite makes a band invite that grants tier (lid, invaller or
// aanhang; tiers.go decides when a second lid must agree).
func (s *Store) CreateInvite(ctx context.Context, ws, creator int64, ttl time.Duration, tier string) (Issued, error) {
	if !ValidTier(tier) {
		return Issued{}, ErrTier
	}
	return s.issue(ctx, ws, creator, ttl, false, false, tier)
}

// CreateSetup is reserved for the admin CLI. Long, single-use codes allow
// entry to an empty band or recovery if all devices have been lost.
func (s *Store) CreateSetup(ctx context.Context, ws int64, ttl time.Duration) (string, error) {
	link, err := s.issue(ctx, ws, 0, ttl, false, true, TierLid)
	return link.Token, err
}

func (s *Store) CreateDeviceLink(ctx context.Context, ws, member int64, ttl time.Duration) (Issued, error) {
	return s.issue(ctx, ws, member, ttl, true, false, TierLid)
}

func (s *Store) issue(ctx context.Context, ws, creator int64, ttl time.Duration, device, direct bool, tier string) (Issued, error) {
	var name string
	if err := s.DB.QueryRowContext(ctx, "SELECT name FROM workspaces WHERE id=?", ws).Scan(&name); err != nil {
		return Issued{}, err
	}
	var exp, by, bound, limit any
	if ttl > 0 {
		exp = now() + int64(ttl/time.Second)
	}
	if creator != 0 {
		by = creator
	}
	if device {
		bound = creator
	}
	if device || direct {
		limit = 1
	}
	for range 4 {
		var tok string
		switch {
		case device:
			tok = invite.Pair() // short and typeable; no approval step (single use, 5 minutes)
		case direct:
			tok = invite.Slug(name) + "/" + invite.Setup()
		default:
			tok = invite.Slug(name) + "/" + invite.Band()
		}
		var ref string
		err := s.DB.QueryRowContext(ctx, `INSERT INTO invites
    (token_hash,workspace_id,created_by,member_id,expires_at,max_uses,approval,ref,tier)
    VALUES(?,?,?,?,?,?,?,lower(hex(randomblob(12))),?) ON CONFLICT(token_hash) DO NOTHING RETURNING ref`,
			HashToken(tok), ws, by, bound, exp, limit, !direct && !device, tier).Scan(&ref)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return Issued{}, err
		}
		return Issued{tok, ref}, nil
	}
	return Issued{}, errors.New("could not allocate a unique code")
}

type InviteInfo struct {
	Workspace Workspace `json:"workspace"`
	Member    string    `json:"member,omitempty"`
	Approval  bool      `json:"approval"`
	Device    bool      `json:"device"`
	Tier      string    `json:"tier,omitempty"` // what a band invite makes you (lid, invaller, aanhang)
	// An invaller invite with an end date (invallerend.go): the last day, and what follows.
	Until string `json:"until,omitempty"`
	After string `json:"after,omitempty"`
}

// inviteAlive: not expired, not used up, its device owner still in the band.
const inviteAlive = `(i.expires_at IS NULL OR i.expires_at>unixepoch())
 AND (i.max_uses IS NULL OR i.uses<i.max_uses)
 AND (i.member_id IS NULL OR EXISTS (SELECT 1 FROM members m WHERE m.id=i.member_id
 AND m.workspace_id=i.workspace_id AND m.removed_at IS NULL))`

// Use the same eligibility check at lookup, approval and redemption: alive
// and not held for an admin (a band on invite review, trust.go).
const validInvite = inviteAlive + ` AND i.held=0`

func (s *Store) Invite(ctx context.Context, token string) (InviteInfo, error) {
	token, _ = invite.Canon(token) // a pairing code as typed: k7qm 3xpa
	var in InviteInfo
	err := s.DB.QueryRowContext(ctx, `SELECT w.id,w.name,coalesce(m.display_name,''),i.approval,i.member_id IS NOT NULL,i.tier,
 CASE WHEN i.tier='invaller' THEN coalesce(i.invaller_until,'') ELSE '' END,i.invaller_after
 FROM invites i JOIN workspaces w ON w.id=i.workspace_id LEFT JOIN members m ON m.id=i.member_id
 WHERE i.token_hash=? AND `+validInvite, HashToken(token)).Scan(&in.Workspace.ID, &in.Workspace.Name, &in.Member, &in.Approval, &in.Device, &in.Tier, &in.Until, &in.After)
	if in.Until == "" {
		in.After = ""
	}
	if errors.Is(err, sql.ErrNoRows) {
		return in, ErrNotFound
	}
	// A short pairing code must not identify its owner to strangers.
	if in.Device {
		in.Member = ""
		in.Workspace = Workspace{}
		in.Tier = ""
	}
	return in, err
}

type Pending struct {
	Ticket  string `json:"ticket"`
	Check   string `json:"check"`
	Expires int64  `json:"expires"`
}

var ErrBusy = errors.New("too many pending requests")

// Join never issues a session for an approval-required code. The returned
// ticket belongs only to the requesting browser. Its check number is public
// to the approver and cannot be used to redeem the request.
//
// acct is the signed-in account asking (0: signed out). A signed-in join adds a
// member to that account and returns no new session (the device keeps its
// login); a signed-out join makes a new account, which needs age16, the
// "Ik ben 16 of ouder" declaration (ErrAge16 without). The member id is
// returned.
func (s *Store) Join(ctx context.Context, token, name string, acct int64, age16 bool) (string, int64, *Pending, error) {
	token, _ = invite.Canon(token)
	info, err := s.Invite(ctx, token)
	if err != nil {
		return "", 0, nil, err
	}
	if !info.Device && name == "" {
		return "", 0, nil, ErrNameRequired
	}
	if info.Device {
		name = ""
		acct = 0 // pairing signs this device in as the link's owner
	} else if acct == 0 && !age16 {
		return "", 0, nil, ErrAge16
	}
	hash := HashToken(token)
	if !info.Approval {
		session, id, err := s.redeem(ctx, hash, name, nil, acct)
		return session, id, nil, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, nil, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "DELETE FROM join_requests WHERE expires_at<=unixepoch()"); err != nil {
		return "", 0, nil, err
	}
	ticket, h := NewToken()
	p := &Pending{Ticket: ticket}
	// The cleanup write above holds the SQLite writer lock. Do not display
	// the same check number for two concurrent requests in the same band.
	for range 8 {
		p.Check = invite.Check()
		var taken bool
		err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM join_requests r
     JOIN invites i ON i.token_hash=r.invite_hash
     WHERE r.check_code=? AND i.workspace_id=(SELECT workspace_id FROM invites WHERE token_hash=?))`,
			p.Check, hash).Scan(&taken)
		if err != nil {
			return "", 0, nil, err
		}
		if !taken {
			break
		}
		p.Check = ""
	}
	if p.Check == "" {
		return "", 0, nil, ErrBusy
	}
	err = tx.QueryRowContext(ctx, `INSERT INTO join_requests(invite_hash,ticket_hash,display_name,check_code,expires_at,account_id)
 SELECT i.token_hash,?,?,?,min(coalesce(i.expires_at,unixepoch()+900),unixepoch()+900),nullif(?,0)
 FROM invites i WHERE i.token_hash=? AND i.approval=1 AND `+validInvite+`
 AND (SELECT count(*) FROM join_requests WHERE invite_hash=i.token_hash)<10 RETURNING expires_at`,
		h, name, p.Check, acct, hash).Scan(&p.Expires)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, nil, ErrBusy
	}
	if err != nil {
		return "", 0, nil, err
	}
	return "", 0, p, tx.Commit()
}

var ErrWaiting = errors.New("waiting for approval")

// Claim exchanges an approved ticket. acct is the account signed in on the
// claiming device (0: none); it must be the one that asked.
func (s *Store) Claim(ctx context.Context, ticket string, acct int64) (string, int64, error) {
	// Poll without taking the SQLite writer lock until there is an approval.
	h := HashToken(ticket)
	var ready bool
	err := s.DB.QueryRowContext(ctx, `SELECT r.approved_by IS NOT NULL FROM join_requests r
 JOIN invites i ON i.token_hash=r.invite_hash WHERE r.ticket_hash=? AND r.expires_at>unixepoch() AND `+validInvite, h).Scan(&ready)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	if !ready {
		return "", 0, ErrWaiting
	}
	return s.redeem(ctx, nil, "", h, acct)
}

// ErrAlreadyMember: the signed-in account is already in that band.
var ErrAlreadyMember = errors.New("already a member")

// Atomically consume the approved ticket, count the use and open the
// session. Never trust a client-supplied member, workspace or approval.
// acct (signed in) gets a member in the band and no new session.
func (s *Store) redeem(ctx context.Context, hash []byte, name string, ticket []byte, acct int64) (string, int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback()
	var approver sql.NullInt64 // who let the join in (approval invites)
	if ticket != nil {
		var asked sql.NullInt64
		err = tx.QueryRowContext(ctx, `DELETE FROM join_requests WHERE ticket_hash=? AND expires_at>unixepoch()
   AND approved_by IN (SELECT id FROM members WHERE removed_at IS NULL)
   RETURNING invite_hash,display_name,account_id,approved_by`, ticket).Scan(&hash, &name, &asked, &approver)
		if errors.Is(err, sql.ErrNoRows) {
			return "", 0, ErrNotFound
		}
		if err != nil {
			return "", 0, err
		}
		if asked.Int64 != acct { // asked signed in as someone else (or signed out): say nothing
			return "", 0, ErrNotFound
		}
	}
	var ws int64
	var bound, creator sql.NullInt64
	var tier string
	var until sql.NullString // an invaller invite's end date (invallerend.go)
	var after string
	var date dateInvite // an invaller invited for one date (eventlineup.go)
	err = tx.QueryRowContext(ctx, `UPDATE invites AS i SET uses=uses+1
 WHERE token_hash=? AND approval=? AND `+validInvite+` RETURNING workspace_id,member_id,tier,created_by,invaller_until,invaller_after,coalesce(event_id,0),event_role`, hash, ticket != nil).Scan(&ws, &bound, &tier, &creator, &until, &after, &date.event, &date.role)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	id := bound.Int64
	if bound.Valid { // pairing: this device signs in as the link owner's account
		var owner int64
		if err := tx.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ? AND removed_at IS NULL`, id).Scan(&owner); err != nil {
			return "", 0, ErrNotFound
		}
		tok, err := newSession(ctx, tx, owner, ws, false) // a device link is not a fresh sign-in (DESIGN §6.3)
		if err != nil {
			return "", 0, err
		}
		return tok, id, tx.Commit()
	}
	if name == "" {
		return "", 0, ErrNameRequired
	}
	if acct != 0 {
		var in bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id=? AND workspace_id=? AND removed_at IS NULL)`, acct, ws).Scan(&in)
		if in {
			return "", 0, ErrAlreadyMember
		}
		res, err := tx.ExecContext(ctx, "INSERT INTO members(workspace_id,display_name,account_id,invited_by) VALUES(?,?,?,?)", ws, name, acct, creator)
		if err != nil {
			return "", 0, err
		}
		id, _ = res.LastInsertId()
		if err := copyAvatar(ctx, tx, acct, id); err != nil {
			return "", 0, err
		}
		if err := placeTier(ctx, tx, ws, id, tier, creator.Int64, approver.Int64, ticket != nil); err != nil {
			return "", 0, err
		}
		if err := setJoinEnd(ctx, tx, id, tier, until, after); err != nil {
			return "", 0, err
		}
		if err := joinDate(ctx, tx, ws, id, creator.Int64, tier, date); err != nil {
			return "", 0, err
		}
		if err := tx.Commit(); err != nil {
			return "", 0, err
		}
		s.noticed(0, 0, ws) // a joining member waiting for approval
		return "", id, nil
	}
	// A new account: Join refused it without the "16 of ouder" declaration,
	// also when it asked for approval first.
	res, err := tx.ExecContext(ctx, "INSERT INTO accounts(age16_at) VALUES (?)", s.clock())
	if err != nil {
		return "", 0, err
	}
	newAcct, _ := res.LastInsertId()
	res, err = tx.ExecContext(ctx, "INSERT INTO members(workspace_id,display_name,account_id,invited_by) VALUES(?,?,?,?)", ws, name, newAcct, creator)
	if err != nil {
		return "", 0, err
	}
	id, _ = res.LastInsertId()
	if err := placeTier(ctx, tx, ws, id, tier, creator.Int64, approver.Int64, ticket != nil); err != nil {
		return "", 0, err
	}
	if err := setJoinEnd(ctx, tx, id, tier, until, after); err != nil {
		return "", 0, err
	}
	if err := joinDate(ctx, tx, ws, id, creator.Int64, tier, date); err != nil {
		return "", 0, err
	}
	tok, err := newSession(ctx, tx, newAcct, ws, true)
	if err != nil {
		return "", 0, err
	}
	if err := tx.Commit(); err != nil {
		return "", 0, err
	}
	s.noticed(0, 0, ws) // a joining member waiting for approval
	return tok, id, nil
}

// setJoinEnd gives a member who joined with an invaller invite its end date.
func setJoinEnd(ctx context.Context, tx *sql.Tx, id int64, tier string, until sql.NullString, after string) error {
	if tier != TierInvaller || !until.Valid {
		return nil
	}
	_, err := tx.ExecContext(ctx, `UPDATE members SET invaller_until=?, invaller_after=? WHERE id=?`, until.String, after, id)
	return err
}

func (s *Store) Cancel(ctx context.Context, ticket string) error {
	_, err := s.DB.ExecContext(ctx, "DELETE FROM join_requests WHERE ticket_hash=?", HashToken(ticket))
	return err
}

type Request struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Device  bool   `json:"device"`
	Check   string `json:"check"`
	Expires int64  `json:"expires"`
	Tier    string `json:"tier,omitempty"` // a band invite: the tier it grants
}

const canApprove = `i.workspace_id=? AND (i.member_id IS NULL OR i.member_id=?)
 AND i.approval=1 AND ` + validInvite

func (s *Store) Requests(ctx context.Context, m Member) ([]Request, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id,r.display_name,i.member_id IS NOT NULL,r.check_code,r.expires_at,CASE WHEN i.member_id IS NULL THEN i.tier ELSE '' END
 FROM join_requests r JOIN invites i ON i.token_hash=r.invite_hash
 WHERE r.approved_by IS NULL AND r.expires_at>unixepoch() AND `+canApprove+` ORDER BY r.id`, m.Workspace.ID, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Request{}
	for rows.Next() {
		var r Request
		if err := rows.Scan(&r.ID, &r.Name, &r.Device, &r.Check, &r.Expires, &r.Tier); err != nil {
			return nil, err
		}
		list = append(list, r)
	}
	return list, rows.Err()
}

func (s *Store) Decide(ctx context.Context, m Member, id int64, allow bool) error {
	where := ` WHERE id=? AND approved_by IS NULL AND expires_at>unixepoch()
 AND invite_hash IN (SELECT i.token_hash FROM invites i WHERE ` + canApprove + `)`
	args := []any{id, m.Workspace.ID, m.ID}
	query := "DELETE FROM join_requests"
	if allow {
		query = "UPDATE join_requests SET approved_by=?"
		args = append([]any{m.ID}, args...)
	}
	res, err := s.DB.ExecContext(ctx, query+where, args...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
