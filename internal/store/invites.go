package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

type Issued struct{ Token, Ref string }

func (s *Store) CreateInvite(ctx context.Context, ws, creator int64, ttl time.Duration) (Issued, error) {
	return s.issue(ctx, ws, creator, ttl, false, false)
}

// CreateSetup is reserved for the admin CLI. Long, single-use codes allow
// entry to an empty band or recovery if all devices have been lost.
func (s *Store) CreateSetup(ctx context.Context, ws int64, ttl time.Duration) (string, error) {
	link, err := s.issue(ctx, ws, 0, ttl, false, true)
	return link.Token, err
}

func (s *Store) CreateDeviceLink(ctx context.Context, ws, member int64, ttl time.Duration) (Issued, error) {
	return s.issue(ctx, ws, member, ttl, true, false)
}

func (s *Store) issue(ctx context.Context, ws, creator int64, ttl time.Duration, device, direct bool) (Issued, error) {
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
			tok = invite.Device()
		case direct:
			tok = invite.Slug(name) + "/" + invite.Setup()
		default:
			tok = invite.Slug(name) + "/" + invite.Band()
		}
		var ref string
		err := s.DB.QueryRowContext(ctx, `INSERT INTO invites
    (token_hash,workspace_id,created_by,member_id,expires_at,max_uses,approval,ref)
    VALUES(?,?,?,?,?,?,?,lower(hex(randomblob(12)))) ON CONFLICT(token_hash) DO NOTHING RETURNING ref`,
			HashToken(tok), ws, by, bound, exp, limit, !direct).Scan(&ref)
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
}

// Use the same eligibility check at lookup, approval and redemption.
const validInvite = `(i.expires_at IS NULL OR i.expires_at>unixepoch())
 AND (i.max_uses IS NULL OR i.uses<i.max_uses)
 AND (i.member_id IS NULL OR EXISTS (SELECT 1 FROM members m WHERE m.id=i.member_id
 AND m.workspace_id=i.workspace_id AND m.removed_at IS NULL))`

func (s *Store) Invite(ctx context.Context, token string) (InviteInfo, error) {
	var in InviteInfo
	err := s.DB.QueryRowContext(ctx, `SELECT w.id,w.name,coalesce(m.display_name,''),i.approval,i.member_id IS NOT NULL
 FROM invites i JOIN workspaces w ON w.id=i.workspace_id LEFT JOIN members m ON m.id=i.member_id
 WHERE i.token_hash=? AND `+validInvite, HashToken(token)).Scan(&in.Workspace.ID, &in.Workspace.Name, &in.Member, &in.Approval, &in.Device)
	if errors.Is(err, sql.ErrNoRows) {
		return in, ErrNotFound
	}
	// A short pairing code must not identify its owner to strangers.
	if in.Device && in.Approval {
		in.Member = ""
		in.Workspace = Workspace{}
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
func (s *Store) Join(ctx context.Context, token, name string) (string, *Pending, error) {
	info, err := s.Invite(ctx, token)
	if err != nil {
		return "", nil, err
	}
	if !info.Device && name == "" {
		return "", nil, ErrNameRequired
	}
	if info.Device {
		name = ""
	}
	hash := HashToken(token)
	if !info.Approval {
		session, err := s.redeem(ctx, hash, name, nil)
		return session, nil, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", nil, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "DELETE FROM join_requests WHERE expires_at<=unixepoch()"); err != nil {
		return "", nil, err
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
			return "", nil, err
		}
		if !taken {
			break
		}
		p.Check = ""
	}
	if p.Check == "" {
		return "", nil, ErrBusy
	}
	err = tx.QueryRowContext(ctx, `INSERT INTO join_requests(invite_hash,ticket_hash,display_name,check_code,expires_at)
 SELECT i.token_hash,?,?,?,min(coalesce(i.expires_at,unixepoch()+900),unixepoch()+900)
 FROM invites i WHERE i.token_hash=? AND i.approval=1 AND `+validInvite+`
 AND (SELECT count(*) FROM join_requests WHERE invite_hash=i.token_hash)<10 RETURNING expires_at`,
		h, name, p.Check, hash).Scan(&p.Expires)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, ErrBusy
	}
	if err != nil {
		return "", nil, err
	}
	return "", p, tx.Commit()
}

var ErrWaiting = errors.New("waiting for approval")

func (s *Store) Claim(ctx context.Context, ticket string) (string, error) {
	// Poll without taking the SQLite writer lock until there is an approval.
	h := HashToken(ticket)
	var ready bool
	err := s.DB.QueryRowContext(ctx, `SELECT r.approved_by IS NOT NULL FROM join_requests r
 JOIN invites i ON i.token_hash=r.invite_hash WHERE r.ticket_hash=? AND r.expires_at>unixepoch() AND `+validInvite, h).Scan(&ready)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if !ready {
		return "", ErrWaiting
	}
	return s.redeem(ctx, nil, "", h)
}

// Atomically consume the approved ticket, count the use and open the
// session. Never trust a client-supplied member, workspace or approval.
func (s *Store) redeem(ctx context.Context, hash []byte, name string, ticket []byte) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if ticket != nil {
		err = tx.QueryRowContext(ctx, `DELETE FROM join_requests WHERE ticket_hash=? AND expires_at>unixepoch()
   AND approved_by IN (SELECT id FROM members WHERE removed_at IS NULL)
   RETURNING invite_hash,display_name`, ticket).Scan(&hash, &name)
		if errors.Is(err, sql.ErrNoRows) {
			return "", ErrNotFound
		}
		if err != nil {
			return "", err
		}
	}
	var ws int64
	var bound sql.NullInt64
	err = tx.QueryRowContext(ctx, `UPDATE invites AS i SET uses=uses+1
 WHERE token_hash=? AND approval=? AND `+validInvite+` RETURNING workspace_id,member_id`, hash, ticket != nil).Scan(&ws, &bound)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	id := bound.Int64
	if !bound.Valid {
		if name == "" {
			return "", ErrNameRequired
		}
		res, err := tx.ExecContext(ctx, "INSERT INTO members(workspace_id,display_name) VALUES(?,?)", ws, name)
		if err != nil {
			return "", err
		}
		id, _ = res.LastInsertId()
	}
	tok, h := NewToken()
	if _, err = tx.ExecContext(ctx, "INSERT INTO sessions(token_hash,member_id) VALUES(?,?)", h, id); err != nil {
		return "", err
	}
	return tok, tx.Commit()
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
}

const canApprove = `i.workspace_id=? AND (i.member_id IS NULL OR i.member_id=?)
 AND i.approval=1 AND ` + validInvite

func (s *Store) Requests(ctx context.Context, m Member) ([]Request, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id,r.display_name,i.member_id IS NOT NULL,r.check_code,r.expires_at
 FROM join_requests r JOIN invites i ON i.token_hash=r.invite_hash
 WHERE r.approved_by IS NULL AND r.expires_at>unixepoch() AND `+canApprove+` ORDER BY r.id`, m.Workspace.ID, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Request{}
	for rows.Next() {
		var r Request
		if err := rows.Scan(&r.ID, &r.Name, &r.Device, &r.Check, &r.Expires); err != nil {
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
