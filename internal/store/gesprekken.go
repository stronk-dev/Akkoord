package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// Gesprekken (DESIGN §10.10): a 1-on-1 conversation across bands between
// two accounts, opened after a mutual match or an accepted contact request
// when the person who takes the step picks "Alleen wij tweeën". No band
// member can read it; it shows in every band either person is in.
//
// Storage follows the plein (0035, 0055): a scope 'space' conversation in a
// spaces row that no band is in, plus a direct_pairs row naming the two
// accounts. convs reads it as ScopeDirect, and CanSeeConversation lets in
// only those two accounts (and not one that blocked the other).
//
// A Gesprek is the person's, not a band's (route C, ownership step 3):
// its messages have no band context (messages.workspace_id NULL) and name
// their author's account; read marks are per account (account_reads) and
// its notices go to the account's bell (scene_notices). So unread dots and
// the bell are the same in every band the person is in, and someone in no
// band at all keeps reading and writing it. direct_pairs still names the
// member each person met as: their label ("Naam · Band") and what the
// other blocks or reports.

// ScopeDirect: a 1-on-1 between two people of different bands (gesprekken.go).
const ScopeDirect = "direct"

// Modes of a first contact (openPair): a 1-on-1, or a space between the bands.
const (
	PairOnly  = "pair"  // "Alleen wij tweeën"
	PairBands = "bands" // "Met onze bands"
)

// ValidPairMode: "" (the default, pair), pair or bands.
func ValidPairMode(m string) bool { return m == "" || m == PairOnly || m == PairBands }

// Pair is where an accepted first contact went: a 1-on-1 (Conv) or a space
// (Space, with its Algemeen in Conv).
type Pair struct {
	Space int64  `json:"space,omitempty"`
	Conv  int64  `json:"conv,omitempty"`
	Mode  string `json:"mode"`
}

// directRow is a direct_pairs row.
type directRow struct {
	space, conv      int64
	aAcct, bAcct     int64
	aMember, bMember int64
	aLabel, bLabel   string
	bandSpace        int64
}

func (s *Store) directByConv(ctx context.Context, conv int64) (directRow, bool) {
	var d directRow
	var am, bm, bs sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT space_id, conversation_id, a_account, b_account, a_member, b_member, a_label, b_label, band_space
		FROM direct_pairs WHERE conversation_id = ?`, conv).Scan(&d.space, &d.conv, &d.aAcct, &d.bAcct, &am, &bm, &d.aLabel, &d.bLabel, &bs)
	d.aMember, d.bMember, d.bandSpace = am.Int64, bm.Int64, bs.Int64
	return d, err == nil
}

// side: acct's member and the other's account, member and label.
func (d directRow) side(acct int64) (mine, other, otherMember int64, otherLabel string, ok bool) {
	switch acct {
	case d.aAcct:
		return d.aMember, d.bAcct, d.bMember, d.bLabel, true
	case d.bAcct:
		return d.bMember, d.aAcct, d.aMember, d.aLabel, true
	}
	return 0, 0, 0, "", false
}

// liveMember loads member id with its band, if it is still in it.
func (s *Store) liveMember(ctx context.Context, id int64) (Member, bool) {
	var m Member
	err := s.DB.QueryRowContext(ctx, `SELECT m.id, m.display_name, coalesce(m.account_id, 0), m.tier, w.id, w.name, coalesce(w.slug, '')
		FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ? AND m.removed_at IS NULL`, id).
		Scan(&m.ID, &m.DisplayName, &m.Account, &m.Tier, &m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug)
	return m, err == nil && m.Tier != TierWacht
}

// directMember: a live lid or invaller membership of acct to bring a band
// along with ("Met onze bands verder"): the one they met as in direct
// conversation conv while it still plays there, else their first. ok
// false: acct plays in no band (any more).
func (s *Store) directMember(ctx context.Context, conv, acct int64) (Member, bool) {
	if d, ok := s.directByConv(ctx, conv); ok {
		if mine, _, _, _, ok := d.side(acct); ok {
			if m, ok := s.liveMember(ctx, mine); ok && m.Account == acct && Full(m.Tier) {
				return m, true
			}
		}
	}
	ms, err := s.AccountMembers(ctx, acct)
	if err != nil {
		return Member{}, false
	}
	for _, m := range ms {
		if Full(m.Tier) {
			m.Account = acct
			return m, true
		}
	}
	return Member{}, false
}

// directName: how acct is named in direct conversation conv when no member
// names them: their side's label without the band.
func (s *Store) directName(ctx context.Context, conv, acct int64) string {
	d, ok := s.directByConv(ctx, conv)
	if !ok {
		return ""
	}
	label := d.aLabel
	if acct == d.bAcct {
		label = d.bLabel
	}
	name, _, _ := strings.Cut(label, " · ")
	return name
}

// personScope: a conversation of people rather than of a band: a Gesprek
// or a plein. Read marks and notices there are the account's.
func personScope(scope string) bool { return scope == ScopeDirect || scope == ScopePlein }

// isPersonConv: conversation id is a Gesprek or a plein.
func (s *Store) isPersonConv(ctx context.Context, id int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM direct_pairs WHERE conversation_id = ?1)
		OR EXISTS(SELECT 1 FROM conversations WHERE id=?1 AND scope='kanaal' AND workspace_id IS NULL)
 OR EXISTS(SELECT 1 FROM conversations c JOIN pleinen p ON p.space_id = c.space_id WHERE c.id = ?1)`, id).Scan(&ok)
	return ok
}

// accountOf: m's account (looked up when only the member is known).
func (s *Store) accountOf(ctx context.Context, m Member) int64 {
	if m.Account == 0 && m.ID != 0 {
		return s.MemberAccount(ctx, m.ID)
	}
	return m.Account
}

// personTier: the most a person may read anywhere (lid or invaller in some
// band counts as lid; then aanhang), for audience checks of the account's
// own notices. "" in no band.
func (s *Store) personTier(ctx context.Context, acct int64) string {
	var t string
	s.DB.QueryRowContext(ctx, `SELECT tier FROM members WHERE account_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller', 'aanhang')
		ORDER BY CASE tier WHEN 'aanhang' THEN 1 ELSE 0 END, id LIMIT 1`, acct).Scan(&t)
	return t
}

// personViewer: the person (no band) as a viewer of their own conversations.
func (s *Store) personViewer(ctx context.Context, acct int64) Member {
	tier := s.personTier(ctx, acct)
	// An invited musician can read a forum with their card on even
	// before joining a band. CanSeeConversation still checks the card.
	if tier == "" && s.HasHome(ctx, acct) {
		tier = TierHome
	}
	return Member{Account: acct, Tier: tier}
}

// MessageConv is the conversation of message id (0 when there is none).
func (s *Store) MessageConv(ctx context.Context, id int64) int64 {
	var c int64
	s.DB.QueryRowContext(ctx, `SELECT conversation_id FROM messages WHERE id = ?`, id).Scan(&c)
	return c
}

// DirectOther: the other account of a 1-on-1 as acct sees it (0 otherwise).
func (c Conv) DirectOther(acct int64) int64 {
	if c.Scope != ScopeDirect {
		return 0
	}
	if acct == c.dA {
		return c.dB
	}
	return c.dA
}

// DirectAccounts: both accounts of a 1-on-1.
func (c Conv) DirectAccounts() [2]int64 { return [2]int64{c.dA, c.dB} }

// fillDirect sets the viewer-relative fields of a 1-on-1 read by m.
func (s *Store) fillDirect(ctx context.Context, c *Conv, m Member, d directRow) {
	mine, other, otherMember, label, _ := d.side(m.Account)
	c.Scope, c.dA, c.dB, c.dSpace = ScopeDirect, d.aAcct, d.bAcct, c.Space
	c.Space, c.SpaceName = 0, ""
	c.Self, c.Other, c.OtherMember, c.BandSpace = mine, label, otherMember, d.bandSpace
	c.Title = label
	if c.BandSpace != 0 {
		// Only while the viewer's band is still in it.
		if ok, _ := s.InSpace(ctx, m.Workspace.ID, c.BandSpace); !ok {
			c.BandSpace = 0
		}
	}
	if other != 0 { // their account was deleted (someone in no band keeps it)
		var live bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ? AND deleted_at IS NULL)`, other).Scan(&live)
		c.Gone = !live
	}
}

// directPeople: the two hats (for mentions and live pings).
func (s *Store) directPeople(ctx context.Context, c Conv) []Person {
	d, ok := s.directByConv(ctx, c.ID)
	if !ok {
		return []Person{}
	}
	out := []Person{}
	for _, id := range []int64{d.aMember, d.bMember} {
		if m, ok := s.liveMember(ctx, id); ok {
			out = append(out, Person{ID: m.ID, Name: m.DisplayName})
		}
	}
	return out
}

// openDirect: the "Alleen wij tweeën" side of openPair. It opens the 1-on-1
// between the two accounts (or uses the one they have), with body as a
// message by from, and gives to a notice. Returns the conversation.
func (s *Store) openDirect(ctx context.Context, from, to Member, body string) (int64, error) {
	conv, err := s.ensureDirect(ctx, from, to)
	if err != nil {
		return 0, err
	}
	msg, err := s.AddMessage(ctx, from, Message{Conv: conv, Body: body})
	if err != nil {
		return 0, err
	}
	// The opening reaches the other's bell, like every message of a Gesprek.
	s.addDirectNotice(ctx, to.Account, conv, msg.ID)
	return conv, nil
}

// ensureDirect: the 1-on-1 between the accounts of from and to, made when
// there is none (labels from their memberships), opened again when it was
// closed. No message, no notice.
func (s *Store) ensureDirect(ctx context.Context, from, to Member) (int64, error) {
	if from.Account == 0 || to.Account == 0 || from.Account == to.Account {
		return 0, ErrBadChoice
	}
	a, b := order(from.Account, to.Account)
	aM, bM := from, to
	if a != from.Account {
		aM, bM = to, from
	}
	var conv int64
	s.DB.QueryRowContext(ctx, `SELECT conversation_id FROM direct_pairs WHERE a_account = ? AND b_account = ?`, a, b).Scan(&conv)
	if conv == 0 {
		at := nowMS()
		err := s.tx(ctx, func(tx *sql.Tx) error {
			title := cut(PairLabel(aM)+" & "+PairLabel(bM), 120)
			res, err := tx.ExecContext(ctx, `INSERT INTO spaces(name, created_by, created_at) VALUES (?,?,?)`, title, nullable(from.ID), at)
			if err != nil {
				return err
			}
			sp, _ := res.LastInsertId()
			res, err = tx.ExecContext(ctx, `INSERT INTO conversations(scope, space_id, kind, title, created_by, created_at, last_at) VALUES ('space', ?, 'channel', ?, ?, ?, ?)`,
				sp, title, nullable(from.ID), at, at)
			if err != nil {
				return err
			}
			conv, _ = res.LastInsertId()
			_, err = tx.ExecContext(ctx, `INSERT INTO direct_pairs(space_id, conversation_id, a_account, a_member, a_label, b_account, b_member, b_label, created_at)
				VALUES (?,?,?,?,?,?,?,?,?)`, sp, conv, a, nullable(aM.ID), cut(PairLabel(aM), 80), b, nullable(bM.ID), cut(PairLabel(bM), 80), at)
			return err
		})
		if err != nil {
			return 0, err
		}
	}
	if c, err := s.Conv(ctx, from, conv); err == nil && c.Archived != 0 {
		// Closed when one of them deleted their account: open it again.
		s.DB.ExecContext(ctx, `UPDATE conversations SET archived_at = NULL WHERE id = ?`, conv)
	}
	return conv, nil
}

// DirectWithBandmate: Bericht on a bandmate's card or face (Leden, Wie leest
// mee). Opens (or finds) the 1-on-1 between m and member to of m's own band,
// without a message: the Gesprek shows for the other only once something is
// written (Directs). Both must play in the band (lid or invaller).
// ErrNotFound: no such bandmate (or no account); ErrForbidden: m or the
// other does not play in the band; ErrBlocked: m blocked them.
func (s *Store) DirectWithBandmate(ctx context.Context, m Member, to int64) (int64, error) {
	other, ok := s.liveMember(ctx, to)
	if !ok || other.Workspace.ID != m.Workspace.ID || other.Account == 0 {
		return 0, ErrNotFound
	}
	me, ok := s.liveMember(ctx, m.ID)
	if !ok {
		return 0, ErrNotFound
	}
	me.Account = s.accountOf(ctx, m)
	if me.Account == other.Account {
		return 0, ErrBadChoice
	}
	if !Full(me.Tier) || !Full(other.Tier) {
		return 0, ErrForbidden
	}
	if s.BlockedBy(ctx, me.Account, other.Account) {
		return 0, ErrBlocked
	}
	return s.ensureDirect(ctx, me, other)
}

// pairMembers loads the two people of a first contact (both still in their
// band), refusing a band block between their bands (ErrBlocked).
func (s *Store) pairMembers(ctx context.Context, fromMember, toMember int64) (Member, Member, error) {
	from, ok1 := s.liveMember(ctx, fromMember)
	to, ok2 := s.liveMember(ctx, toMember)
	if !ok1 || !ok2 {
		return Member{}, Member{}, ErrNotFound
	}
	if bl, err := s.blocked(ctx, from.Workspace.ID, to.Workspace.ID); err != nil || bl {
		return Member{}, Member{}, errors.Join(err, ErrBlocked)
	}
	return from, to, nil
}

// Directs lists m's 1-on-1s (the account's, whatever band m is or none),
// newest first, each as the person reads it (unread, last message).
func (s *Store) Directs(ctx context.Context, m Member) ([]Conv, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT conversation_id FROM direct_pairs WHERE a_account = ?1 OR b_account = ?1`, m.Account)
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
	out := []Conv{}
	for _, id := range ids {
		c, err := s.Conv(ctx, m, id)
		if errors.Is(err, ErrNotFound) {
			continue // a block hides it from the blocker
		}
		if err != nil {
			return nil, err
		}
		if c.Messages == 0 && c.CreatedBy != 0 && s.MemberAccount(ctx, c.CreatedBy) != m.Account {
			continue // opened with Bericht but nothing written yet: only its opener sees it
		}
		out = append(out, c)
	}
	sortConvs(out)
	return out, nil
}

func sortConvs(cs []Conv) {
	for i := 1; i < len(cs); i++ {
		for j := i; j > 0 && cs[j].LastAt > cs[j-1].LastAt; j-- {
			cs[j], cs[j-1] = cs[j-1], cs[j]
		}
	}
}

// DirectToBands: "Met onze bands verder". Either person opens (or uses) a
// space between their bands: for each, the band they met in (the pair's
// member, while it is live) or else a band they play in, with a short note
// there and in the 1-on-1. ErrForbidden for someone who plays in no band as
// lid or invaller (spaces are their business); ErrConflict when the other
// plays in no band.
func (s *Store) DirectToBands(ctx context.Context, m Member, conv int64) (Pair, error) {
	c, err := s.Conv(ctx, m, conv)
	if err != nil {
		return Pair{}, err
	}
	if c.Scope != ScopeDirect {
		return Pair{}, ErrNotFound
	}
	if c.Gone || c.Archived != 0 {
		return Pair{}, ErrConflict
	}
	hat, ok := s.directMember(ctx, conv, s.accountOf(ctx, m))
	if !ok {
		return Pair{}, ErrForbidden
	}
	them, ok := s.directMember(ctx, conv, c.DirectOther(hat.Account))
	if !ok {
		return Pair{}, ErrConflict
	}
	if c.BandSpace != 0 {
		var algemeen int64
		s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE space_id = ? AND kind = 'channel' AND archived_at IS NULL ORDER BY id LIMIT 1`, c.BandSpace).Scan(&algemeen)
		return Pair{Space: c.BandSpace, Conv: algemeen, Mode: PairBands}, nil
	}
	p, err := s.openPair(ctx, hat.ID, them.ID, "Verder met onze bands, vanuit ons gesprek.", PairBands)
	if err != nil {
		return Pair{}, err
	}
	s.DB.ExecContext(ctx, `UPDATE direct_pairs SET band_space = ? WHERE conversation_id = ?`, p.Space, conv)
	if _, err := s.AddMessage(ctx, hat, Message{Conv: conv, Body: "_Onze bands praten nu mee in een gedeelde ruimte._"}); err != nil {
		return p, err
	}
	return p, nil
}

// directAccountGone: account deletion. The person's messages in their
// 1-on-1s are removed (cleared, like a deleted message: there is no band
// to keep them for), and each 1-on-1 is closed for the other.
func directAccountGone(ctx context.Context, tx *sql.Tx, acct int64) error {
	if _, err := tx.ExecContext(ctx, `UPDATE messages SET body = '', card_json = '', deleted = 1, updated_at = ?2
		WHERE author_account = ?1
			AND conversation_id IN (SELECT conversation_id FROM direct_pairs WHERE a_account = ?1 OR b_account = ?1)`, acct, nowMS()); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `UPDATE conversations SET archived_at = ?2
		WHERE id IN (SELECT conversation_id FROM direct_pairs WHERE a_account = ?1 OR b_account = ?1) AND archived_at IS NULL`, acct, nowMS())
	return err
}

// DirectAccountsOf: the two accounts of 1-on-1 conv (none for anything else).
func (s *Store) DirectAccountsOf(ctx context.Context, conv int64) []int64 {
	d, ok := s.directByConv(ctx, conv)
	if !ok {
		return nil
	}
	return []int64{d.aAcct, d.bAcct}
}

// directFor: conv when it is a 1-on-1 acct is in (and may read), else 0.
// Lists that record where a contact went use it, so only the two people
// in a 1-on-1 ever get its id.
func (s *Store) directFor(ctx context.Context, conv, acct int64) int64 {
	if conv == 0 {
		return 0
	}
	d, ok := s.directByConv(ctx, conv)
	if !ok {
		return 0
	}
	if _, other, _, _, ok := d.side(acct); !ok || s.BlockedBy(ctx, acct, other) {
		return 0
	}
	return conv
}
