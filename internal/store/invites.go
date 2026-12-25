package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

type Issued struct{ Token, Ref string }

// CreateInvite makes a band invite that grants tier (lid, invaller or
// aanhang; tiers.go decides when a second lid must agree).
//
// tier may be TierCoach: an invaller invite "als coach" (DESIGN §10.2 "Coach").
func (s *Store) CreateInvite(ctx context.Context, ws, creator int64, ttl time.Duration, tier string) (Issued, error) {
	tier, coach := SplitTier(tier)
	if !ValidTier(tier) {
		return Issued{}, ErrTier
	}
	return s.coachInvite(ctx, ws, coach)(s.issue(ctx, ws, creator, ttl, false, false, tier, ""))
}

// coachInvite marks a just-issued invaller invite as a coach invite.
func (s *Store) coachInvite(ctx context.Context, ws int64, coach bool) func(Issued, error) (Issued, error) {
	return func(link Issued, err error) (Issued, error) {
		if err != nil || !coach {
			return link, err
		}
		_, err = s.DB.ExecContext(ctx, `UPDATE invites SET coach = 1 WHERE workspace_id = ? AND ref = ? AND tier = 'invaller'`, ws, link.Ref)
		return link, err
	}
}

// PersonalNameMax: the name a lid types for a personal invite.
const PersonalNameMax = 40

// ErrPersonalName: a personal invite needs the name of the person it is for.
var ErrPersonalName = errors.New("a personal invite needs a name")

// CreatePersonalInvite makes a band invite for one named person (DESIGN
// §6.1): single use, it admits on use without the number comparison. The
// band's four-eyes setting still holds for invaller and lid, and the lids
// get a notice with Toch weigeren for PersonalRefuseWindow.
func (s *Store) CreatePersonalInvite(ctx context.Context, ws, creator int64, ttl time.Duration, tier, name string) (Issued, error) {
	tier, coach := SplitTier(tier)
	if !ValidTier(tier) {
		return Issued{}, ErrTier
	}
	if name == "" || creator == 0 {
		return Issued{}, ErrPersonalName
	}
	return s.coachInvite(ctx, ws, coach)(s.issue(ctx, ws, creator, ttl, false, false, tier, name))
}

// CreateSetup is reserved for the admin CLI. Long, single-use codes allow
// entry to an empty band or recovery if all devices have been lost.
func (s *Store) CreateSetup(ctx context.Context, ws int64, ttl time.Duration) (string, error) {
	link, err := s.issue(ctx, ws, 0, ttl, false, true, TierLid, "")
	return link.Token, err
}

func (s *Store) CreateDeviceLink(ctx context.Context, ws, member int64, ttl time.Duration) (Issued, error) {
	return s.issue(ctx, ws, member, ttl, true, false, TierLid, "")
}

// issue: personal (a name) makes a single-use invite that admits on use.
func (s *Store) issue(ctx context.Context, ws, creator int64, ttl time.Duration, device, direct bool, tier, personal string) (Issued, error) {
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
	if device || direct || personal != "" {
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
    (token_hash,workspace_id,created_by,member_id,expires_at,max_uses,approval,ref,tier,personal_for)
    VALUES(?,?,?,?,?,?,?,lower(hex(randomblob(12))),?,?) ON CONFLICT(token_hash) DO NOTHING RETURNING ref`,
			HashToken(tok), ws, by, bound, exp, limit, !direct && !device && personal == "", tier, personal).Scan(&ref)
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
	// A personal invite (single use, admits on use): the name it was made for.
	For string `json:"for,omitempty"`
	// An invaller invite as coach (DESIGN §10.2 "Coach"): reads and comments, no votes, money or line-up.
	Coach bool `json:"coach,omitempty"`
	// A seat claim (seatclaim.go): the name of the seat it takes over; Tier
	// and Coach are then the seat's own.
	Seat string `json:"seat,omitempty"`
	// Founding: a group invite in the band's founding week (M20): it admits
	// at once (Approval false), and the lids may refuse for 24 hours.
	Founding bool `json:"founding,omitempty"`
	// Inviter: the first name of the member who made the link (A2 M47, FT-7):
	// the invite landing leads with who invites. Only the first word, a name
	// the invitee knows from the chat the link came through.
	Inviter string `json:"inviter,omitempty"`
}

// FoundingWeek: how long after a band was founded in the app its group
// invites admit at once (M20; band leader's decision 25 Dec 2026, "Eerste
// week meteen binnen").
const FoundingWeek = 7 * 24 * time.Hour

// foundingBand: band fw was founded in the app (Band aanvragen or Band
// beginnen: created_by_account) and its founding week still runs. A band an
// admin made on the command line has no founding week: its group links ask.
const foundingBand = `fw.created_by_account IS NOT NULL AND fw.draft = 0 AND coalesce(fw.live_at, fw.created_at) > unixepoch() - 604800`

// foundingInvite: invite i is a group invite (no person, device or seat) of
// a band in its founding week.
const foundingInvite = `(i.approval=1 AND i.personal_for='' AND i.member_id IS NULL AND i.seat_id IS NULL
 AND EXISTS(SELECT 1 FROM workspaces fw WHERE fw.id=i.workspace_id AND ` + foundingBand + `))`

// inviteAlive: not expired, not used up, its device owner still in the band.
const inviteAlive = `(i.expires_at IS NULL OR i.expires_at>unixepoch())
 AND (i.max_uses IS NULL OR i.uses<i.max_uses)
 AND (i.member_id IS NULL OR EXISTS (SELECT 1 FROM members m WHERE m.id=i.member_id
 AND m.workspace_id=i.workspace_id AND m.removed_at IS NULL))`

// Use the same eligibility check at lookup, approval and redemption: alive
// and not held for an admin (a band on invite review, trust.go), and not of
// a draft band (M36: invites start working with the approval; signing in a
// member's own device still works).
const validInvite = inviteAlive + ` AND i.held=0` + seatOpen + draftClosed

const draftClosed = ` AND (i.member_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM workspaces dw WHERE dw.id=i.workspace_id AND dw.draft!=0))`

// seatOpen: a seat claim (seatclaim.go) works only while its seat is still
// an unclaimed member of the band.
const seatOpen = ` AND (i.seat_id IS NULL OR EXISTS (SELECT 1 FROM members s WHERE s.id=i.seat_id
 AND s.workspace_id=i.workspace_id AND s.account_id IS NULL AND s.removed_at IS NULL AND s.tier<>'wacht'))`

// A join request outlives its invite's end date (band leader, 20 Dec 2026:
// it stays until a lid decides or the requester withdraws it), so the
// request paths check the invite without its expiry: not held, uses left,
// and a device link still needs its owner. Revoking the link (Intrekken)
// deletes it and so its requests: that is a lid's decision too.
const requestInvite = `i.held=0 AND (i.max_uses IS NULL OR i.uses<i.max_uses)
 AND (i.member_id IS NULL OR (` + inviteAlive + `))`

// requestAlive: a band join request has no end (expires_at 0); a device
// pairing request lives 15 minutes.
const requestAlive = `(r.expires_at=0 OR r.expires_at>unixepoch())`

// JoinRemindAfter: the lids get one reminder of a join request that has
// waited this long (notice kind 'aanvraag').
const JoinRemindAfter = 24 * time.Hour

func (s *Store) Invite(ctx context.Context, token string) (InviteInfo, error) {
	token, _ = invite.Canon(token) // a pairing code as typed: k7qm 3xpa
	var in InviteInfo
	var seatTier string
	var seatCoach bool
	err := s.DB.QueryRowContext(ctx, `SELECT w.id,w.name,coalesce(m.display_name,''),i.approval,i.member_id IS NOT NULL,i.tier,
 CASE WHEN i.tier='invaller' THEN coalesce(i.invaller_until,'') ELSE '' END,i.invaller_after,i.personal_for,i.coach,
 coalesce(st.display_name,''),coalesce(st.tier,''),coalesce(st.coach,0),`+foundingInvite+`,
 CASE WHEN cb.removed_at IS NULL THEN coalesce(cb.display_name,'') ELSE '' END
 FROM invites i JOIN workspaces w ON w.id=i.workspace_id LEFT JOIN members m ON m.id=i.member_id LEFT JOIN members st ON st.id=i.seat_id
 LEFT JOIN members cb ON cb.id=i.created_by AND cb.workspace_id=i.workspace_id
 WHERE i.token_hash=? AND `+validInvite, HashToken(token)).Scan(&in.Workspace.ID, &in.Workspace.Name, &in.Member, &in.Approval, &in.Device, &in.Tier, &in.Until, &in.After, &in.For, &in.Coach, &in.Seat, &seatTier, &seatCoach, &in.Founding, &in.Inviter)
	in.Inviter = firstName(in.Inviter)
	if in.Founding {
		in.Approval = false
	}
	if in.Seat != "" {
		in.Tier, in.Coach, in.For, in.Until = seatTier, seatCoach, "", ""
	}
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
		in.For = ""
		in.Coach = false
		in.Inviter = ""
	}
	return in, err
}

type Pending struct {
	Ticket  string `json:"ticket"`
	Check   string `json:"check"`
	Expires int64  `json:"expires"` // 0: until someone decides (a band invite)
	Asked   int64  `json:"asked"`   // unix s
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
	if !info.Device && name == "" && info.Seat == "" { // a seat keeps its own name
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
		session, id, err := s.redeem(ctx, hash, name, nil, acct, info.Founding)
		return session, id, nil, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, nil, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "DELETE FROM join_requests WHERE expires_at<>0 AND expires_at<=unixepoch()"); err != nil {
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
	// A band invite's request waits until someone decides; a device link's
	// lives 15 minutes (both devices are in the person's hands).
	err = tx.QueryRowContext(ctx, `INSERT INTO join_requests(invite_hash,ticket_hash,display_name,check_code,expires_at,account_id,asked_at)
 SELECT i.token_hash,?,?,?,CASE WHEN i.member_id IS NULL THEN 0 ELSE min(coalesce(i.expires_at,unixepoch()+900),unixepoch()+900) END,nullif(?,0),?
 FROM invites i WHERE i.token_hash=? AND i.approval=1 AND `+validInvite+`
 AND (SELECT count(*) FROM join_requests WHERE invite_hash=i.token_hash)<10 RETURNING expires_at,asked_at`,
		h, name, p.Check, acct, s.clock(), hash).Scan(&p.Expires, &p.Asked)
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
 JOIN invites i ON i.token_hash=r.invite_hash WHERE r.ticket_hash=? AND `+requestAlive+` AND `+requestInvite, h).Scan(&ready)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	if !ready {
		return "", 0, ErrWaiting
	}
	return s.redeem(ctx, nil, "", h, acct, false)
}

// ErrAlreadyMember: the signed-in account is already in that band.
var ErrAlreadyMember = errors.New("already a member")

// Atomically consume the approved ticket, count the use and open the
// session. Never trust a client-supplied member, workspace or approval.
// acct (signed in) gets a member in the band and no new session.
// founding: a group invite in the band's founding week (M20), which admits
// at once; the week is checked again in the same write.
func (s *Store) redeem(ctx context.Context, hash []byte, name string, ticket []byte, acct int64, founding bool) (string, int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback()
	var approver sql.NullInt64 // who let the join in (approval invites)
	if ticket != nil {
		var asked sql.NullInt64
		err = tx.QueryRowContext(ctx, `DELETE FROM join_requests AS r WHERE ticket_hash=? AND `+requestAlive+`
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
	alive := validInvite
	if ticket != nil {
		alive = requestInvite // an approved request outlives the link's end date
	}
	var date dateInvite // an invaller invited for one date (eventlineup.go)
	var personal string // a personal invite: the name it was made for
	var coach bool      // an invaller invite as coach (DESIGN §10.2 "Coach")
	var seat int64      // a seat claim (seatclaim.go): the seat it binds
	err = tx.QueryRowContext(ctx, `UPDATE invites AS i SET uses=uses+1
 WHERE token_hash=? AND (approval=? OR (? AND `+foundingInvite+`)) AND `+alive+` RETURNING workspace_id,member_id,tier,created_by,invaller_until,invaller_after,coalesce(event_id,0),event_role,personal_for,coach,coalesce(seat_id,0)`, hash, ticket != nil, founding && ticket == nil).Scan(&ws, &bound, &tier, &creator, &until, &after, &date.event, &date.role, &personal, &coach, &seat)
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
	if seat != 0 { // a seat claim: bind the account to that seat, add no member
		tok, err := s.claimSeatTx(ctx, tx, ws, seat, acct, creator.Int64)
		if err != nil {
			return "", 0, err
		}
		if err := tx.Commit(); err != nil {
			return "", 0, err
		}
		s.noticed(0, 0, ws)
		s.SettleCarry(ctx) // the first one in: own material arrives at once (carry.go)
		return tok, seat, nil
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
		if err := placeTier(ctx, tx, ws, id, tier, coach, creator.Int64, approver.Int64, ticket != nil || personal != "" || founding); err != nil {
			return "", 0, err
		}
		if err := admitAtOnce(ctx, tx, ws, id, creator.Int64, personal, founding && ticket == nil); err != nil {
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
	if err := placeTier(ctx, tx, ws, id, tier, coach, creator.Int64, approver.Int64, ticket != nil || personal != "" || founding); err != nil {
		return "", 0, err
	}
	if err := admitAtOnce(ctx, tx, ws, id, creator.Int64, personal, founding && ticket == nil); err != nil {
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
	Expires int64  `json:"expires"`        // 0: until someone decides
	Asked   int64  `json:"asked"`          // unix s
	Tier    string `json:"tier,omitempty"` // a band invite: the tier it grants (coach: an invaller as coach, TierCoach)
}

const canApprove = `i.workspace_id=? AND (i.member_id IS NULL OR i.member_id=?)
 AND i.approval=1 AND ` + requestInvite

func (s *Store) Requests(ctx context.Context, m Member) ([]Request, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id,r.display_name,i.member_id IS NOT NULL,r.check_code,r.expires_at,r.asked_at,CASE WHEN i.member_id IS NOT NULL THEN '' WHEN i.coach = 1 THEN 'coach' ELSE i.tier END
 FROM join_requests r JOIN invites i ON i.token_hash=r.invite_hash
 WHERE r.approved_by IS NULL AND `+requestAlive+` AND `+canApprove+` ORDER BY r.id`, m.Workspace.ID, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Request{}
	for rows.Next() {
		var r Request
		if err := rows.Scan(&r.ID, &r.Name, &r.Device, &r.Check, &r.Expires, &r.Asked, &r.Tier); err != nil {
			return nil, err
		}
		list = append(list, r)
	}
	return list, rows.Err()
}

func (s *Store) Decide(ctx context.Context, m Member, id int64, allow bool) error {
	where := ` WHERE id=? AND approved_by IS NULL AND (expires_at=0 OR expires_at>unixepoch())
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

// RemindJoinWaits gives the lids of a band one reminder (notice kind
// 'aanvraag', what = the request id) of each join request that has waited
// JoinRemindAfter without a decision. Returns who got one, for live pings.
func (s *Store) RemindJoinWaits(ctx context.Context) ([]int64, error) {
	due := s.clock() - int64(JoinRemindAfter/time.Second)
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, i.workspace_id FROM join_requests r JOIN invites i ON i.token_hash=r.invite_hash
 WHERE r.approved_by IS NULL AND r.reminded_at IS NULL AND r.expires_at=0 AND r.asked_at>0 AND r.asked_at<=?
 AND i.member_id IS NULL AND i.approval=1 AND `+requestInvite, due)
	if err != nil {
		return nil, err
	}
	type wait struct{ id, ws int64 }
	var all []wait
	for rows.Next() {
		var w wait
		if err := rows.Scan(&w.id, &w.ws); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, w)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []int64
	for _, w := range all {
		res, err := s.DB.ExecContext(ctx, `UPDATE join_requests SET reminded_at=? WHERE id=? AND reminded_at IS NULL`, s.clock(), w.id)
		if err != nil {
			return out, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			continue // another sweep took it
		}
		got, err := s.tellLids(ctx, w.id, w.ws)
		if err != nil {
			return out, err
		}
		out = append(out, got...)
	}
	for _, id := range out {
		s.noticed(0, id, 0)
	}
	return out, nil
}

// tellLids puts join request id in the bell of every lid of band ws (notice
// kind 'aanvraag'). A row it had already (the notice at the request itself)
// is replaced, so the reminder comes back unread and the bell keeps one row.
func (s *Store) tellLids(ctx context.Context, id, ws int64) ([]int64, error) {
	what := strconv.FormatInt(id, 10)
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM notices WHERE kind='aanvraag' AND what=?
 AND member_id IN (SELECT id FROM members WHERE workspace_id=?)`, what, ws); err != nil {
		return nil, err
	}
	got, err := s.DB.QueryContext(ctx, `INSERT INTO notices(member_id,kind,what,created_at)
 SELECT id,'aanvraag',?,? FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier='lid' RETURNING member_id`,
		what, nowMS(), ws)
	if err != nil {
		return nil, err
	}
	defer got.Close()
	var out []int64
	for got.Next() {
		var m int64
		if got.Scan(&m) == nil {
			out = append(out, m)
		}
	}
	return out, got.Err()
}

// TellJoinRequest: someone just asked to join with a band invite (A2 FT-1).
// The lids hear it at once, in the bell and, where a lid opted in for
// requests, by push or mail, instead of only at the day's reminder. A device
// link (a second device of one person) tells nobody. Returns who was told.
func (s *Store) TellJoinRequest(ctx context.Context, ticket string) ([]int64, error) {
	var id, ws int64
	err := s.DB.QueryRowContext(ctx, `SELECT r.id, i.workspace_id FROM join_requests r JOIN invites i ON i.token_hash=r.invite_hash
 WHERE r.ticket_hash=? AND r.approved_by IS NULL AND r.expires_at=0 AND i.member_id IS NULL AND i.approval=1`, HashToken(ticket)).Scan(&id, &ws)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out, err := s.tellLids(ctx, id, ws)
	for _, m := range out {
		s.noticed(0, m, 0)
	}
	return out, err
}

// currentJoinNotice: is the join request of an 'aanvraag' notice still
// waiting for m to decide? Fills who asked and on which day.
func (s *Store) currentJoinNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	if strings.HasPrefix(n.What, "m") { // someone a personal invite let in (personal.go)
		return s.currentPersonalNotice(ctx, m, tier, n)
	}
	id, err := strconv.ParseInt(n.What, 10, 64)
	if err != nil || tier != TierLid {
		return false
	}
	var asked int64
	var reminded sql.NullInt64
	err = s.DB.QueryRowContext(ctx, `SELECT r.display_name, r.asked_at, r.reminded_at, CASE WHEN i.member_id IS NOT NULL THEN '' WHEN i.coach = 1 THEN 'coach' ELSE i.tier END
 FROM join_requests r JOIN invites i ON i.token_hash=r.invite_hash
 WHERE r.id=? AND r.approved_by IS NULL AND `+requestAlive+` AND `+canApprove, id, m.Workspace.ID, m.ID).Scan(&n.Subject, &asked, &reminded, &n.Tier)
	if err != nil {
		return false
	}
	n.Request, n.Joining, n.What = id, true, ""
	// "Since" only on the day's reminder; the notice at the request itself is news.
	if asked > 0 && reminded.Valid {
		n.Day = time.Unix(asked, 0).Format(time.DateOnly)
	}
	return true
}

// firstName: the first word of a display name ("Anna de Vries" -> "Anna").
func firstName(name string) string {
	if f := strings.Fields(name); len(f) > 0 {
		return f[0]
	}
	return ""
}
