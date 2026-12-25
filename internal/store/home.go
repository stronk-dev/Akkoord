package store

import (
	"context"
	"errors"
	"strings"
)

// A home without a band (docs/PERSONAS.md R10, DESIGN §10.2): the
// Muzikantkaart, the Prikbord, the invallerlijst, Gesprekken and the
// pleinen open to everyone belong to the account, not to the open band's
// tier. Anyone the server ever let in keeps them (U32 choice 3): an account
// that had a membership in any tier but wacht at any time
// (accounts.let_in_at, migration 0130), also once no band is left at all.
// A newcomer still comes in only by invitation (or asks to join as aanhang,
// which waits for a lid); someone who only ever waited has no home.
//
// TierHome is the tier a request carries when it reaches one of these
// account-level routes from a band where the person is not lid or invaller
// (server/tiers.go homeRoutes): the person, without a band to speak for.

const TierHome = "thuis"

// TierNone: an account signed in that is in no band at all (it stopped
// following its last band, its band closed, or it withdrew its only
// request). Its devices stay signed in: Ik (account, sign-in, settings,
// export, delete), its own Gesprekken, and its home when it was ever let in
// (server/tiers.go bandlessRoutes, homeRoutes).
const TierNone = "geen"

// ErrNoMembership: the session is alive but its account is in no band. The
// Member carries only the account, its last name and TierNone.
var ErrNoMembership = errors.New("signed in without a band")

// bandless: the answer for a live session whose account has no membership:
// ErrNoMembership, or ErrNotFound for a deleted or unknown account.
func (s *Store) bandless(ctx context.Context, m Member) (Member, bool, error) {
	var name string
	// The last band's name for them; after a closure (member rows gone) the
	// name on their Muzikantkaart, else the one their messages carry.
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT display_name FROM members WHERE account_id = a.id ORDER BY id DESC LIMIT 1),
			(SELECT nullif(name, '') FROM musician_cards WHERE account_id = a.id),
			(SELECT nullif(author_label, '') FROM messages WHERE author_account = a.id ORDER BY id DESC LIMIT 1), '')
		FROM accounts a WHERE a.id = ? AND a.deleted_at IS NULL`, m.Account).Scan(&name)
	if err != nil {
		return Member{}, false, ErrNotFound
	}
	return Member{Account: m.Account, DisplayName: name, Tier: TierNone}, false, ErrNoMembership
}

// HasHome: acct was ever let in (a membership in any tier but wacht, now or
// before: accounts.let_in_at), and is not deleted.
// A lid of a draft band only (M36) is not let in yet: the home opens with the approval.
func (s *Store) HasHome(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ?1 AND deleted_at IS NULL AND let_in_at IS NOT NULL)
		OR EXISTS(SELECT 1 FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ?1 AND m.removed_at IS NULL AND m.tier != 'wacht' AND w.draft = 0)`, acct).Scan(&ok)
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
// In no such band but with a home (ever let in), the person alone: no
// member, no band, tier TierHome (PersonOf).
func (s *Store) homeHat(ctx context.Context, acct int64) (Member, bool) {
	ms, _ := s.AccountMembers(ctx, acct)
	for _, m := range ms {
		if m.Tier != TierWacht {
			m.Account = acct
			return m, true
		}
	}
	if s.HasHome(ctx, acct) {
		return s.PersonOf(ctx, acct), true
	}
	return Member{}, false
}

// PersonOf: account acct as the person, without a band: no member id, an
// empty band, tier TierHome, and the name they go by (store.bandless).
func (s *Store) PersonOf(ctx context.Context, acct int64) Member {
	m, _, _ := s.bandless(ctx, Member{Account: acct})
	m.Account, m.Tier = acct, TierHome
	return m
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
	req, err := askTier(ctx, tx, ws, member, TierAanhang, false, 0, true)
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
