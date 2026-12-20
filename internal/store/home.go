package store

import (
	"context"
	"errors"
	"strings"
)

// A home without a band (docs/PERSONAS.md §2.6, DESIGN §10.2): the
// Muzikantkaart, the Prikbord, the invallerlijst and Gesprekken belong to
// the account, not to the open band's tier. Anyone the server already let in
// keeps them: an account with at least one live membership that is not
// waiting (lid, invaller, aanhang or oud-lid). Someone whose last band ended
// through Overdracht (oud-lid) keeps that home; a newcomer still comes in
// only by invitation (or asks to join as aanhang, which waits for a lid).
//
// TierHome is the tier a request carries when it reaches one of these
// account-level routes from a band where the person is not lid or invaller
// (server/tiers.go homeRoutes): the person, without a band to speak for.

const TierHome = "thuis"

// TierNone: an account signed in that is in no band at all (it stopped
// following its last band or withdrew its only request). Its devices stay
// signed in with an empty home: Ik (account, sign-in, settings, export,
// delete) and nothing else (server/tiers.go bandlessRoutes).
const TierNone = "geen"

// ErrNoMembership: the session is alive but its account is in no band. The
// Member carries only the account, its last name and TierNone.
var ErrNoMembership = errors.New("signed in without a band")

// bandless: the answer for a live session whose account has no membership:
// ErrNoMembership, or ErrNotFound for a deleted or unknown account.
func (s *Store) bandless(ctx context.Context, m Member) (Member, bool, error) {
	var name string
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT display_name FROM members WHERE account_id = a.id ORDER BY id DESC LIMIT 1), '')
		FROM accounts a WHERE a.id = ? AND a.deleted_at IS NULL`, m.Account).Scan(&name)
	if err != nil {
		return Member{}, false, ErrNotFound
	}
	return Member{Account: m.Account, DisplayName: name, Tier: TierNone}, false, ErrNoMembership
}

// HasHome: acct has a live membership that is not waiting for approval.
func (s *Store) HasHome(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL AND tier != 'wacht')`, acct).Scan(&ok)
	return ok
}

// IsDirectOf: conversation conv is a Gesprek (1-on-1) of account acct.
func (s *Store) IsDirectOf(ctx context.Context, conv, acct int64) bool {
	d, ok := s.directByConv(ctx, conv)
	if !ok {
		return false
	}
	_, _, _, _, ok = d.side(acct)
	return ok
}

// PairLabel: how a person shows in a first contact: "Naam · Band" while they
// play in that band (lid or invaller), else only the name (aanhang or a
// former member: that band is not theirs to speak for).
func PairLabel(m Member) string {
	if Full(m.Tier) && m.Workspace.Name != "" {
		return m.DisplayName + " · " + m.Workspace.Name
	}
	return m.DisplayName
}

// homeHat: acct's first live membership that is not waiting, for someone
// without a lid or invaller profile (the person speaks only as themselves).
func (s *Store) homeHat(ctx context.Context, acct int64) (Member, bool) {
	ms, _ := s.AccountMembers(ctx, acct)
	for _, m := range ms {
		if m.Tier != TierWacht {
			m.Account = acct
			return m, true
		}
	}
	return Member{}, false
}

// ---------- leaving a band as aanhang, withdrawing a wait ----------

var ErrNotSelfLeave = errors.New("lid and invaller leave through Overdracht")

// LeaveBand: m ends their own membership of m's band. Aanhang stop
// following (Niet meer volgen); someone waiting withdraws their request
// (Verzoek intrekken). Both are taken out like a removal by a lid
// (removed_at; a non-player gets no Afscheid page). Lid and invaller leave
// through Overdracht (ErrNotSelfLeave), so the last-lid guard is untouched.
// bandless: the account has no other live membership; its devices stay
// signed in with an empty home (ErrNoMembership), unlike a removal by a lid.
func (s *Store) LeaveBand(ctx context.Context, m Member) (bandless bool, err error) {
	tier, err := s.TierOf(ctx, m.ID)
	if err != nil {
		return false, ErrNotFound
	}
	if tier != TierAanhang && tier != TierWacht {
		return false, ErrNotSelfLeave
	}
	if tier == TierWacht {
		if _, err := s.DB.ExecContext(ctx, `DELETE FROM tier_requests WHERE member_id = ?`, m.ID); err != nil {
			return false, err
		}
	}
	if err := s.removeMember(ctx, m.Workspace.ID, m.ID, false); err != nil {
		return false, err
	}
	var other bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL)`, m.Account).Scan(&other)
	s.noticed(0, 0, m.Workspace.ID) // the lids' approval notice went with the request
	return !other, nil
}

// ---------- Aanhang worden (the public band page) ----------

const (
	FanNoteMax  = 300 // runes in the note to the lids
	FanOpenMax  = 20  // requests from the page waiting in one band at a time
	FanNameMax  = 40
	ViaBandPage = "page"
)

var ErrFanQueueFull = errors.New("too many waiting requests in this band")

// RequestAanhang: someone asks on band ws's public page to join as aanhang.
// They become a member waiting for approval (tier wacht) with a tier request
// (via 'page', the note for the lids) that any lid decides in Band → Leden;
// every lid gets an approval notice. acct is the signed-in account (it gets
// the member and no new session); 0 makes a new account and returns its
// session token. ErrAlreadyMember: acct is already in the band.
// ErrFanQueueFull: FanOpenMax requests already wait there. A new account
// needs age16, the "Ik ben 16 of ouder" declaration (ErrAge16 without).
func (s *Store) RequestAanhang(ctx context.Context, ws int64, name, note string, acct int64, age16 bool) (token string, member int64, err error) {
	name, note = strings.TrimSpace(name), strings.TrimSpace(note)
	if name == "" {
		return "", 0, ErrNameRequired
	}
	if acct == 0 && !age16 {
		return "", 0, ErrAge16
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback()
	var open int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM tier_requests q JOIN members m ON m.id = q.member_id AND m.removed_at IS NULL
		WHERE q.workspace_id = ? AND q.via = 'page'`, ws).Scan(&open)
	if open >= FanOpenMax {
		return "", 0, ErrFanQueueFull
	}
	fresh := acct == 0
	if fresh {
		res, err := tx.ExecContext(ctx, "INSERT INTO accounts(age16_at) VALUES (?)", s.clock())
		if err != nil {
			return "", 0, err
		}
		acct, _ = res.LastInsertId()
	} else {
		var in bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL)`, acct, ws).Scan(&in)
		if in {
			return "", 0, ErrAlreadyMember
		}
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO members(workspace_id, display_name, account_id, tier) VALUES (?,?,?,?)`, ws, name, acct, TierWacht)
	if err != nil {
		return "", 0, err
	}
	member, _ = res.LastInsertId()
	if err := copyAvatar(ctx, tx, acct, member); err != nil {
		return "", 0, err
	}
	req, err := askTier(ctx, tx, ws, member, TierAanhang, 0, true)
	if err != nil {
		return "", 0, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE tier_requests SET via = ?, note = ? WHERE id = ?`, ViaBandPage, note, req); err != nil {
		return "", 0, err
	}
	if fresh {
		if token, err = newSession(ctx, tx, acct, ws, true); err != nil {
			return "", 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return "", 0, err
	}
	s.noticed(0, 0, ws)
	return token, member, nil
}
