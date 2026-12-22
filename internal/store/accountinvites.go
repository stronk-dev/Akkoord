package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Musicians invite musicians (DESIGN §6.4 "Musicians invite musicians",
// migration 0140). There is no open sign-up: besides a band invite or an
// approved band request, an account comes in through a musician it knows.
//
//   - Anyone the server let in (accounts.let_in_at), off probation, not frozen
//     and not paused may make a single-use link (Ik → Uitnodigen). It gives no
//     access to any band.
//   - An account has AccountInviteQuota open invites at a time
//     (accounts.invite_quota overrides it). A slot is taken by an unused link
//     that has not ended, and by a used one until the invitee's probation is
//     over: then it comes back by itself.
//   - Someone signing up with the link gets an account in no band, let in
//     (the home: Voor jou, the card, the prikbord, the pleinen), on the usual
//     14-day probation, with accounts.invited_by naming the inviter.
//   - When an invitee gets a moderation action, the inviter's invites stand
//     still (accounts.invites_paused_at) until an admin resumes them; its
//     open links stop working meanwhile.

// AccountInviteQuota: open musician invites per account by default.
const AccountInviteQuota = 3

// AccountInviteTTL: how long a musician invite link lives.
const AccountInviteTTL = 14 * 24 * time.Hour

// AccountInvitesPerDay: links one account may make in a day, so making and
// revoking cannot churn through codes.
const AccountInvitesPerDay = 10

var (
	// ErrInvitesFull: every slot is taken (open links, or invitees still on probation).
	ErrInvitesFull = errors.New("no invite slot free")
	// ErrInvitesPaused: someone this account invited got a moderation action.
	ErrInvitesPaused = errors.New("invites paused")
	// ErrInvitesDaily: AccountInvitesPerDay reached.
	ErrInvitesDaily = errors.New("too many invites today")
	// ErrNoHome: the account was never let in (it only ever waited).
	ErrNoHome = errors.New("not let in")
	// ErrHasAccount: a signed-in device opened a musician invite.
	ErrHasAccount = errors.New("already has an account")
)

// probationSQL: account a (alias) is still new (the same rule as ProbationUntil).
const probationSQL = `(a.probation_off IS NULL AND a.admin_at IS NULL AND a.created_at + ` + "1209600" + ` > ?)`

// accountInviteAlive: link i (alias) still admits someone: unused, not ended,
// its maker not deleted, not frozen and its invites not paused.
const accountInviteAlive = `i.used_at IS NULL AND i.expires_at > ?
 AND EXISTS (SELECT 1 FROM accounts c WHERE c.id = i.created_by AND c.deleted_at IS NULL AND c.invites_paused_at IS NULL
   AND (c.frozen_until IS NULL OR c.frozen_until <= ?))`

// AccountInvite is one of the owner's links (never the code: only at creation).
type AccountInvite struct {
	Ref     string `json:"ref"`
	Note    string `json:"note,omitempty"`
	Created int64  `json:"created"`
	Expires int64  `json:"expires"`
}

// Invitee is someone the account brought in.
type Invitee struct {
	Name      string `json:"name"`
	Since     int64  `json:"since"`               // unix s: signed up
	Probation int64  `json:"probation,omitempty"` // unix s: end of probation, while on it
	Gone      bool   `json:"gone,omitempty"`      // the account was deleted
}

// AccountInvites is Ik → Uitnodigen.
type AccountInvites struct {
	Quota     int             `json:"quota"`
	Free      int             `json:"free"`
	Open      []AccountInvite `json:"open"`
	Invitees  []Invitee       `json:"invitees"`
	InvitedBy string          `json:"invited_by,omitempty"`
	Paused    bool            `json:"paused,omitempty"`
	Probation int64           `json:"probation,omitempty"` // unix s: invites from then on
	Frozen    bool            `json:"frozen,omitempty"`
	NoHome    bool            `json:"no_home,omitempty"`
}

// PersonName: how an account is named outside a band: its first live
// member's name, else its Muzikantkaart name, else "".
func (s *Store) PersonName(ctx context.Context, acct int64) string {
	var n string
	s.DB.QueryRowContext(ctx, `SELECT coalesce(
		(SELECT display_name FROM members WHERE account_id = ?1 AND removed_at IS NULL AND tier != 'wacht' ORDER BY id LIMIT 1),
		(SELECT nullif(name, '') FROM musician_cards WHERE account_id = ?1),
		(SELECT display_name FROM members WHERE account_id = ?1 ORDER BY id DESC LIMIT 1), '')`, acct).Scan(&n)
	return n
}

func (s *Store) inviteQuota(ctx context.Context, acct int64) int {
	var q sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT invite_quota FROM accounts WHERE id = ?`, acct).Scan(&q)
	if q.Valid {
		return int(q.Int64)
	}
	return AccountInviteQuota
}

// slotsUsed: open links that have not ended, plus invitees still on probation.
func slotsUsed(ctx context.Context, q queryer, acct, now int64) (int, error) {
	var n int
	err := q.QueryRowContext(ctx, `SELECT
		(SELECT count(*) FROM account_invites WHERE created_by = ?1 AND used_at IS NULL AND expires_at > ?2)
	  + (SELECT count(*) FROM account_invites i JOIN accounts a ON a.id = i.used_by
		 WHERE i.created_by = ?1 AND i.used_at IS NOT NULL AND `+strings.ReplaceAll(probationSQL, "?", "?2")+`)`, acct, now).Scan(&n)
	return n, err
}

// MyAccountInvites: the account's own invites, invitees and inviter. Only
// the account itself sees this (the admin sees the whole chain, SC11).
func (s *Store) MyAccountInvites(ctx context.Context, acct int64) (AccountInvites, error) {
	now := s.clock()
	out := AccountInvites{Quota: s.inviteQuota(ctx, acct), Open: []AccountInvite{}, Invitees: []Invitee{}}
	out.NoHome = !s.HasHome(ctx, acct)
	out.Probation = s.ProbationUntil(ctx, acct)
	out.Frozen = s.FrozenUntil(ctx, acct) != 0
	var paused sql.NullInt64
	var by sql.NullInt64
	if err := s.DB.QueryRowContext(ctx, `SELECT invites_paused_at, invited_by FROM accounts WHERE id = ?`, acct).Scan(&paused, &by); err != nil {
		return out, err
	}
	out.Paused = paused.Valid
	if by.Valid {
		out.InvitedBy = s.PersonName(ctx, by.Int64)
	}
	used, err := slotsUsed(ctx, s.DB, acct, now)
	if err != nil {
		return out, err
	}
	out.Free = max(0, out.Quota-used)
	rows, err := s.DB.QueryContext(ctx, `SELECT ref, note, created_at, expires_at FROM account_invites
		WHERE created_by = ? AND used_at IS NULL AND expires_at > ? ORDER BY id`, acct, now)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var v AccountInvite
		if err := rows.Scan(&v.Ref, &v.Note, &v.Created, &v.Expires); err != nil {
			rows.Close()
			return out, err
		}
		out.Open = append(out.Open, v)
	}
	rows.Close()
	rows, err = s.DB.QueryContext(ctx, `SELECT i.used_by, i.used_at, a.created_at, a.probation_off IS NOT NULL OR a.admin_at IS NOT NULL, a.deleted_at IS NOT NULL
		FROM account_invites i JOIN accounts a ON a.id = i.used_by WHERE i.created_by = ? AND i.used_at IS NOT NULL ORDER BY i.used_at DESC LIMIT 100`, acct)
	if err != nil {
		return out, err
	}
	type row struct {
		id, at, created int64
		off, gone       bool
	}
	var rs []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.at, &r.created, &r.off, &r.gone); err != nil {
			rows.Close()
			return out, err
		}
		rs = append(rs, r)
	}
	rows.Close()
	for _, r := range rs {
		v := Invitee{Name: s.PersonName(ctx, r.id), Since: r.at, Gone: r.gone}
		if until := r.created + ProbationDays*86400; !r.off && until > now {
			v.Probation = until
		}
		out.Invitees = append(out.Invitees, v)
	}
	return out, nil
}

// inviteRefusal: nil, or why acct may not make a musician invite now
// (ErrNoHome, ErrInvitesPaused). The server checks probation, freezing, the
// admin's pause and the allowlist before.
func (s *Store) inviteRefusal(ctx context.Context, acct int64) error {
	if !s.HasHome(ctx, acct) {
		return ErrNoHome
	}
	var paused sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT invites_paused_at FROM accounts WHERE id = ?`, acct).Scan(&paused)
	if paused.Valid {
		return ErrInvitesPaused
	}
	return nil
}

// CreateAccountInvite makes a musician invite for acct with a note for
// itself. The caller checked probation, freezing, the server pause and the
// allowlist. Returns the code (shown once) and the link's row.
func (s *Store) CreateAccountInvite(ctx context.Context, acct int64, note string) (string, AccountInvite, error) {
	return s.createAccountInvite(ctx, acct, note, 0, nil)
}

// createAccountInvite: CreateAccountInvite, optionally from a night (event:
// the account it makes lands on that night's series) and with more to write
// in the same transaction once the link has its row id (then).
func (s *Store) createAccountInvite(ctx context.Context, acct int64, note string, event int64, then func(tx *sql.Tx, id int64) error) (string, AccountInvite, error) {
	if err := s.inviteRefusal(ctx, acct); err != nil {
		return "", AccountInvite{}, err
	}
	var tok string
	var out AccountInvite
	err := s.tx(ctx, func(tx *sql.Tx) error {
		now := s.clock()
		// The cleanup write takes the writer lock before the slots are counted.
		if _, err := tx.ExecContext(ctx, `DELETE FROM account_invites WHERE used_at IS NULL AND expires_at <= ?`, now); err != nil {
			return err
		}
		// Respect quota changes and pauses made while waiting for the writer.
		var quota int
		var paused bool
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(invite_quota,?),invites_paused_at IS NOT NULL FROM accounts WHERE id=?`, AccountInviteQuota, acct).Scan(&quota, &paused); err != nil {
			return err
		}
		if paused {
			return ErrInvitesPaused
		}
		used, err := slotsUsed(ctx, tx, acct, now)
		if err != nil {
			return err
		}
		if used >= quota {
			return ErrInvitesFull
		}
		var today int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM account_invites WHERE created_by = ? AND created_at > ?`, acct, now-86400).Scan(&today); err != nil {
			return err
		}
		if today >= AccountInvitesPerDay {
			return ErrInvitesDaily
		}
		exp := now + int64(AccountInviteTTL/time.Second)
		var ev any
		if event != 0 {
			ev = event
		}
		for range 4 {
			tok = invite.Musician()
			var id int64
			err := tx.QueryRowContext(ctx, `INSERT INTO account_invites(token_hash, ref, created_by, note, created_at, expires_at, event_id)
				VALUES (?, lower(hex(randomblob(12))), ?, ?, ?, ?, ?) ON CONFLICT(token_hash) DO NOTHING RETURNING id, ref`,
				HashToken(tok), acct, note, now, exp, ev).Scan(&id, &out.Ref)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}
			out.Note, out.Created, out.Expires = note, now, exp
			if then != nil {
				return then(tx, id)
			}
			return nil
		}
		return errors.New("could not allocate a unique code")
	})
	if err != nil {
		return "", AccountInvite{}, err
	}
	return tok, out, nil
}

// RevokeAccountInvite deletes one of acct's unused links (its slot is free at once).
func (s *Store) RevokeAccountInvite(ctx context.Context, acct int64, ref string) error {
	return affected(s.DB.ExecContext(ctx, `DELETE FROM account_invites WHERE ref = ? AND created_by = ? AND used_at IS NULL`, ref, acct))
}

// MusicianInviteInfo is what the link's page shows before signing up.
type MusicianInviteInfo struct {
	Musician bool   `json:"musician"`
	Inviter  string `json:"inviter"`
	Expires  int64  `json:"expires"`
	// From a night's list (walkins.go): the name and instrument the host
	// typed, to fill in, and that it was for the next time.
	Night      bool   `json:"night,omitempty"`
	Name       string `json:"name,omitempty"`
	Instrument string `json:"instrument,omitempty"`
}

// MusicianInvite looks a musician invite code up (ErrNotFound when unknown,
// used, ended, or its maker may not invite now).
func (s *Store) MusicianInvite(ctx context.Context, token string) (MusicianInviteInfo, error) {
	now := s.clock()
	var by int64
	out := MusicianInviteInfo{Musician: true}
	err := s.DB.QueryRowContext(ctx, `SELECT i.created_by, i.expires_at FROM account_invites i WHERE i.token_hash = ? AND `+accountInviteAlive,
		HashToken(strings.TrimSpace(token)), now, now).Scan(&by, &out.Expires)
	if errors.Is(err, sql.ErrNoRows) {
		return out, ErrNotFound
	}
	if err != nil {
		return out, err
	}
	out.Inviter = s.PersonName(ctx, by)
	out.Name, out.Instrument, out.Night = s.WalkInInvite(ctx, strings.TrimSpace(token))
	return out, nil
}

// MusicianSignup is what a newcomer fills in on the invite's page. The
// instruments and region go on their Muzikantkaart, which stays off.
type MusicianSignup struct {
	Name        string
	Instruments []string
	Region      string
	Age16       bool
}

// JoinMusician signs up with a musician invite: one transaction uses the
// link, makes the account (let in, no band, on probation, invited_by the
// link's maker), its card (off) and a fresh session. Returns the session
// token and the new account.
func (s *Store) JoinMusician(ctx context.Context, token string, in MusicianSignup) (string, int64, error) {
	if in.Name == "" {
		return "", 0, ErrNameRequired
	}
	if !in.Age16 {
		return "", 0, ErrAge16
	}
	var tok string
	var acct int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		now := s.clock()
		var id, by int64
		err := tx.QueryRowContext(ctx, `SELECT i.id, i.created_by FROM account_invites i WHERE i.token_hash = ? AND `+accountInviteAlive,
			HashToken(strings.TrimSpace(token)), now, now).Scan(&id, &by)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		tok, acct, err = s.createMusician(ctx, tx, by, in)
		if err != nil {
			return err
		}
		if err := affected(tx.ExecContext(ctx, `UPDATE account_invites SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL`, now, acct, id)); err != nil {
			return ErrNotFound
		}
		return nil
	})
	if err != nil {
		return "", 0, err
	}
	return tok, acct, nil
}

// Both routes create a private musician card, with no membership.
func (s *Store) createMusician(ctx context.Context, tx *sql.Tx, by int64, in MusicianSignup) (string, int64, error) {
	now := s.clock()
	res, err := tx.ExecContext(ctx, `INSERT INTO accounts(age16_at, let_in_at, invited_by, created_at) VALUES (?, ?, ?, ?)`, now, now, by, now)
	if err != nil {
		return "", 0, err
	}
	acct, _ := res.LastInsertId()
	inst, _ := json.Marshal(in.Instruments)
	if _, err := tx.ExecContext(ctx, `INSERT INTO musician_cards(account_id, shown, name, instruments_json, region, updated_at) VALUES (?, 0, ?, ?, ?, ?)`,
		acct, in.Name, string(inst), in.Region, nowMS()); err != nil {
		return "", 0, err
	}
	tok, err := newSession(ctx, tx, acct, 0, true)
	return tok, acct, err
}

// PauseInviterOf: account acct got a moderation action, so the account that
// invited it as a musician stops inviting until an admin looks (a notice of
// kind invites_paused, without the invitee's name or the reason). Returns
// the inviter (0: none, or already paused).
func (s *Store) PauseInviterOf(ctx context.Context, a Actor, acct int64) (int64, error) {
	var by sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT invited_by FROM accounts WHERE id = ?`, acct).Scan(&by)
	if !by.Valid {
		return 0, nil
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE accounts SET invites_paused_at = ? WHERE id = ? AND invites_paused_at IS NULL`, s.clock(), by.Int64)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return 0, nil
	}
	if err := s.modLog(ctx, a, "invites_paused", by.Int64, s.PersonName(ctx, by.Int64), 0, "iemand die dit account uitnodigde kreeg een maatregel"); err != nil {
		return 0, err
	}
	return by.Int64, s.AddAlert(ctx, nil, by.Int64, "invites_paused", "", 0, "")
}

// ResumeInvites: an admin lets acct invite musicians again.
func (s *Store) ResumeInvites(ctx context.Context, a Actor, acct int64) error {
	if err := affected(s.DB.ExecContext(ctx, `UPDATE accounts SET invites_paused_at = NULL WHERE id = ?`, acct)); err != nil {
		return err
	}
	s.AddAlert(ctx, nil, acct, "invites_resumed", "", 0, "")
	return s.modLog(ctx, a, "invites_resumed", acct, s.PersonName(ctx, acct), 0, "")
}

// InvitesPaused: acct's musician invites stand still.
func (s *Store) InvitesPaused(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT invites_paused_at IS NOT NULL FROM accounts WHERE id = ?`, acct).Scan(&ok)
	return ok
}

// InAllowedBand: acct plays (lid or invaller) in a band on the allowlist.
func (s *Store) InAllowedBand(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') AND w.allowed = 1)`, acct).Scan(&ok)
	return ok
}
