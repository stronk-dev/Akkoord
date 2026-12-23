package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// The trust layer (DESIGN §10.5): person blocks, contact
// requests, probation, reports with a moderation
// queue and log, and the invite chain. The rules that combine these live in
// server/trust.go (mayReach); this file stores them. Account ids never leave
// the server through any of it: a person is always shown as one member,
// "Naam · Band".

// ProbationDays: a new account's first days (no links, no contact requests,
// no channels, jam signups only with the host's OK).
const ProbationDays = 14

// ContactMax is the longest contact request message (runes).
const ContactMax = 500

// ContactsPerDay: contact requests one account may send in 24 hours.
const ContactsPerDay = 5

// contactQuiet: after a request to a member, no new one to that member for 30 days.
const contactQuiet = 30 * 86400

var (
	ErrClosed  = errors.New("not open to contact requests")
	ErrAlready = errors.New("already in touch")
	ErrRate    = errors.New("too many requests")
)

// MemberLabel is "Naam · Band" for a member, with its account and band.
func (s *Store) MemberLabel(ctx context.Context, member int64) (label string, acct, ws int64, err error) {
	var name, band string
	err = s.DB.QueryRowContext(ctx, `SELECT m.display_name, w.name, coalesce(m.account_id, 0), m.workspace_id FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.id = ? AND m.removed_at IS NULL`, member).Scan(&name, &band, &acct, &ws)
	if err != nil {
		return "", 0, 0, ErrNotFound
	}
	return name + " · " + band, acct, ws, nil
}

// ---------- account state: probation, freeze ----------

// ProbationUntil: when acct's probation ends (unix s), 0 when it has none
// (lifted, older than ProbationDays, or an admin).
func (s *Store) ProbationUntil(ctx context.Context, acct int64) int64 {
	var created int64
	var off, admin bool
	if err := s.DB.QueryRowContext(ctx, `SELECT created_at, probation_off IS NOT NULL, admin_at IS NOT NULL FROM accounts WHERE id = ?`, acct).Scan(&created, &off, &admin); err != nil || off || admin {
		return 0
	}
	if until := created + ProbationDays*86400; until > s.clock() {
		return until
	}
	return 0
}

// FrozenUntil: until when acct's social posting is frozen (0: not frozen).
func (s *Store) FrozenUntil(ctx context.Context, acct int64) int64 {
	var until sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT frozen_until FROM accounts WHERE id = ?`, acct).Scan(&until)
	if until.Valid && until.Int64 > s.clock() {
		return until.Int64
	}
	return 0
}

// SharesBand: accounts a and b are both (active) members of one band.
func (s *Store) SharesBand(ctx context.Context, a, b int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members x JOIN members y ON y.workspace_id = x.workspace_id
		WHERE x.account_id = ? AND y.account_id = ? AND x.removed_at IS NULL AND y.removed_at IS NULL)`, a, b).Scan(&ok)
	return ok
}

// SharesSpace: one of a's bands and one of b's bands are in a space together
// (or they share a band).
func (s *Store) SharesSpace(ctx context.Context, a, b int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members x JOIN space_bands sx ON sx.workspace_id = x.workspace_id
		JOIN space_bands sy ON sy.space_id = sx.space_id JOIN members y ON y.workspace_id = sy.workspace_id
		WHERE x.account_id = ? AND y.account_id = ? AND x.removed_at IS NULL AND y.removed_at IS NULL)`, a, b).Scan(&ok)
	return ok || s.SharesBand(ctx, a, b)
}

// ContactOpen: acct takes contact requests from strangers.
func (s *Store) ContactOpen(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT contact_open FROM accounts WHERE id = ?`, acct).Scan(&ok)
	return ok
}

// ---------- privacy settings (Ik → Privacy) ----------

// Privacy is what the person sees and sets about being reached.
type Privacy struct {
	ContactOpen    bool  `json:"contact_open"`
	Findable       bool  `json:"findable"`
	ShowWhere      bool  `json:"show_where"` // the band sees which page you have open (presence detail)
	ProbationUntil int64 `json:"probation_until,omitempty"`
	FrozenUntil    int64 `json:"frozen_until,omitempty"`
}

func (s *Store) PrivacyOf(ctx context.Context, acct int64) Privacy {
	var p Privacy
	s.DB.QueryRowContext(ctx, `SELECT contact_open, findable, show_where FROM accounts WHERE id = ?`, acct).Scan(&p.ContactOpen, &p.Findable, &p.ShowWhere)
	p.ProbationUntil = s.ProbationUntil(ctx, acct)
	p.FrozenUntil = s.FrozenUntil(ctx, acct)
	return p
}

func (s *Store) SetPrivacy(ctx context.Context, acct int64, p Privacy) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE accounts SET contact_open = ?, findable = ?, show_where = ? WHERE id = ?`, p.ContactOpen, p.Findable, p.ShowWhere, acct)
	return err
}

// BusyName is one band of the person and whether their other bands may see
// its name when a date is taken there (members.busy_named). Off: they see
// only "bezet" (band leader's decision of 20 Dec 2026; planner.go withAuto).
type BusyName struct {
	Member int64  `json:"member"`
	Band   string `json:"band"`
	On     bool   `json:"on"`
}

// BusyNames lists the bands acct plays in (lid or invaller), by name.
func (s *Store) BusyNames(ctx context.Context, acct int64) ([]BusyName, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, w.name, m.busy_named FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') ORDER BY w.name COLLATE NOCASE, m.id`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BusyName{}
	for rows.Next() {
		var b BusyName
		if err := rows.Scan(&b.Member, &b.Band, &b.On); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// SetBusyNamed switches showing one of acct's bands by name (ErrNotFound for
// a member that is not acct's).
func (s *Store) SetBusyNamed(ctx context.Context, acct, member int64, on bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE members SET busy_named = ? WHERE id = ? AND account_id = ? AND removed_at IS NULL`, on, member, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ShowWhere: the person lets their band see which page they have open
// (presence detail, on by default). Unknown accounts show nothing.
func (s *Store) ShowWhere(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT show_where FROM accounts WHERE id = ?`, acct).Scan(&ok)
	return ok
}

// ---------- person blocks ----------

// PersonBlock is a member the person blocked, as they saw it. Member is 0
// once that membership is gone (its band was wiped): the block still holds
// for the account and is lifted by its ID.
type PersonBlock struct {
	ID     int64  `json:"id"`
	Member int64  `json:"member"`
	Name   string `json:"name"`
	At     int64  `json:"at"`
}

// BlockedBy: did blocker block any member of account blocked? (Account
// level: a block hits every hat of the blocked person.)
func (s *Store) BlockedBy(ctx context.Context, blocker, blocked int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM person_blocks WHERE account_id = ? AND blocked_account = ?)`, blocker, blocked).Scan(&ok)
	return ok
}

// BlockedMembers: the members acct blocked (whose words it no longer sees).
// Only the members it picked: hiding a blocked person's other hats would
// tell the blocker that they are one person.
func (s *Store) BlockedMembers(ctx context.Context, acct int64) map[int64]bool {
	out := map[int64]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT blocked_member FROM person_blocks WHERE account_id = ? AND blocked_member IS NOT NULL`, acct)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		out[id] = true
	}
	return out
}

func (s *Store) PersonBlocks(ctx context.Context, acct int64) ([]PersonBlock, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, coalesce(blocked_member, 0), name, created_at FROM person_blocks WHERE account_id = ? ORDER BY created_at DESC`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PersonBlock{}
	for rows.Next() {
		var b PersonBlock
		if err := rows.Scan(&b.ID, &b.Member, &b.Name, &b.At); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// KnowsMember: may acct (through any of its bands) point at member at all?
// Its band is listed in the directory, shares a space with one of acct's
// bands or is one of them, the two exchanged a contact request, or they
// shared a line-up at a jam (samen.go: so a co-player can be blocked), or
// they have a 1-on-1 (gesprekken.go), or member replied on the channel of one
// of acct's bands (posts.go: so the band can block a replier). Anything
// else answers like a missing member (no probing of member ids).
func (s *Store) KnowsMember(ctx context.Context, acct, member int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members t WHERE t.id = ?2 AND t.removed_at IS NULL AND (
			EXISTS(SELECT 1 FROM band_profiles p WHERE p.workspace_id = t.workspace_id AND p.listed = 1)
			OR EXISTS(SELECT 1 FROM members x WHERE x.account_id = ?1 AND x.removed_at IS NULL AND (x.workspace_id = t.workspace_id
				OR EXISTS(SELECT 1 FROM space_bands sx JOIN space_bands sy ON sy.space_id = sx.space_id WHERE sx.workspace_id = x.workspace_id AND sy.workspace_id = t.workspace_id)))
			OR EXISTS(SELECT 1 FROM contact_requests c WHERE (c.from_account = ?1 AND c.to_member = t.id) OR (c.to_account = ?1 AND c.from_member = t.id))
			OR EXISTS(SELECT 1 FROM samen_pairs p WHERE (p.a = ?1 AND p.b_member = t.id) OR (p.b = ?1 AND p.a_member = t.id))
			OR EXISTS(SELECT 1 FROM direct_pairs d WHERE (d.a_account = ?1 AND d.b_member = t.id) OR (d.b_account = ?1 AND d.a_member = t.id))
			-- replied on the channel of a band acct is in (posts.go)
			OR EXISTS(SELECT 1 FROM messages rm JOIN conversations rc ON rc.id = rm.conversation_id AND rc.scope = 'kanaal'
				JOIN members y ON y.workspace_id = rc.workspace_id AND y.account_id = ?1 AND y.removed_at IS NULL WHERE rm.author_id = t.id)))`, acct, member).Scan(&ok)
	return ok
}

// BlockPerson: acct blocks member. Open requests from that person to acct
// are closed as blocked, and acct's own open requests to that member are
// withdrawn. Blocking yourself (another of your own hats) is refused.
func (s *Store) BlockPerson(ctx context.Context, acct, member int64) (PersonBlock, error) {
	if !s.KnowsMember(ctx, acct, member) {
		return PersonBlock{}, ErrNotFound
	}
	label, other, _, err := s.MemberLabel(ctx, member)
	if err != nil {
		return PersonBlock{}, err
	}
	if other == acct {
		return PersonBlock{}, ErrBadChoice
	}
	at := s.clock()
	var id int64
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT INTO person_blocks(account_id, blocked_member, blocked_account, name, created_at) VALUES (?,?,?,?,?)
			ON CONFLICT DO NOTHING`, acct, member, nullable(other), label, at); err != nil {
			return err
		}
		if err := tx.QueryRowContext(ctx, `SELECT id FROM person_blocks WHERE account_id = ? AND blocked_member = ?`, acct, member).Scan(&id); err != nil {
			return err
		}
		if other != 0 { // "nog eens samen spelen": a block removes it all, both ways (samen.go)
			if err := forgetSamen(ctx, tx, acct, other); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE contact_requests SET state = 'blocked', decided_at = ? WHERE state = 'pending' AND to_account = ? AND from_account = ?`, at, acct, other); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE contact_requests SET state = 'withdrawn', decided_at = ? WHERE state = 'pending' AND from_account = ? AND to_member = ?`, at, acct, member)
		return err
	})
	return PersonBlock{ID: id, Member: member, Name: label, At: at}, err
}

// UnblockPerson lifts acct's block on member, or with member 0 the block
// with that id (one whose membership is gone).
func (s *Store) UnblockPerson(ctx context.Context, acct, member, id int64) error {
	if member == 0 {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM person_blocks WHERE account_id = ? AND id = ?`, acct, id)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM person_blocks WHERE account_id = ? AND blocked_member = ?`, acct, member)
	return err
}

// ---------- contact requests ----------

// ContactPerson is a musician on a listed band's card who takes requests.
type ContactPerson struct {
	Member     int64  `json:"member"`
	Name       string `json:"name"`
	Instrument string `json:"instrument,omitempty"`
	State      string `json:"state,omitempty"` // "" | sent | blocked (by you)
}

// ContactPeople: the musicians of a listed band who chose to be findable
// (Ik → Privacy) and take requests. Never
// the viewer's own bands, and never a band blocked either way.
func (s *Store) ContactPeople(ctx context.Context, viewer Member, band int64) ([]ContactPerson, error) {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_profiles WHERE workspace_id = ?1 AND listed = 1)
		AND NOT EXISTS(SELECT 1 FROM members WHERE account_id = ?2 AND workspace_id = ?1 AND removed_at IS NULL)
		AND NOT EXISTS(SELECT 1 FROM band_blocks WHERE (workspace_id = ?1 AND blocked_ws = ?3) OR (workspace_id = ?3 AND blocked_ws = ?1))`, band, viewer.Account, viewer.Workspace.ID).Scan(&ok)
	if !ok {
		return nil, ErrNotFound
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, m.instrument FROM members m JOIN accounts a ON a.id = m.account_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') AND a.findable = 1 AND a.contact_open = 1 AND a.id != ?
		ORDER BY m.display_name COLLATE NOCASE`, band, viewer.Account)
	if err != nil {
		return nil, err
	}
	out := []ContactPerson{}
	for rows.Next() {
		var p ContactPerson
		if err := rows.Scan(&p.Member, &p.Name, &p.Instrument); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, p)
	}
	rows.Close()
	blocked := s.BlockedMembers(ctx, viewer.Account)
	for i := range out {
		p := &out[i]
		if blocked[p.Member] {
			p.State = "blocked"
			continue
		}
		var sent bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM contact_requests WHERE from_account = ? AND to_member = ? AND state IN ('pending', 'ignored', 'dropped', 'blocked') AND created_at > ?)`,
			viewer.Account, p.Member, s.clock()-contactQuiet).Scan(&sent)
		if sent {
			p.State = "sent"
		}
	}
	return out, rows.Err()
}

// Contact is a contact request as one side sees it. The sender only ever
// sees pending or accepted: ignored, blocked and dropped look like pending.
type Contact struct {
	Kind       string `json:"kind,omitempty"`
	Preference string `json:"preference,omitempty"`
	Card       int64  `json:"card,omitempty"`
	ID         int64  `json:"id"`
	From       string `json:"from,omitempty"` // "Naam · Band" (incoming)
	FromBand   int64  `json:"from_band,omitempty"`
	To         string `json:"to"` // "Naam · Band": the member it went to
	Text       string `json:"text"`
	State      string `json:"state"`
	Space      int64  `json:"space,omitempty"`
	Conv       int64  `json:"conv,omitempty"` // accepted as a 1-on-1 ("Alleen wij tweeën", gesprekken.go)
	At         int64  `json:"at"`
	Incoming   bool   `json:"incoming"`
}

// CreateContact stores a request from member from to member to. deliver
// false: stored as dropped (a block; the sender cannot tell).
func (s *Store) CreateContact(ctx context.Context, from Member, to int64, body string, deliver bool) (Contact, error) {
	return s.createContact(ctx, from, to, 0, "", body, deliver)
}

// CreateCardContact: a contact request from a musician's page (U65) to
// member to, the hat of the card holder (CardHat). The sender sees the
// card's name, never the band behind the hat. to 0: the holder is in no
// band, and the request goes to their account toAcct (the person).
func (s *Store) CreateCardContact(ctx context.Context, from Member, to, toAcct int64, cardName, body string, deliver bool) (Contact, error) {
	return s.createContact(ctx, from, to, toAcct, cardName, body, deliver)
}

func (s *Store) createContact(ctx context.Context, from Member, to, person int64, toLabel, body string, deliver bool) (Contact, error) {
	var label string
	var toAcct int64
	var err error
	if to == 0 && person != 0 && toLabel != "" && s.HasHome(ctx, person) {
		toAcct = person
	} else {
		label, toAcct, _, err = s.MemberLabel(ctx, to)
	}
	if err != nil || toAcct == 0 {
		return Contact{}, ErrNotFound
	}
	if toLabel != "" {
		label = toLabel
	}
	now := s.clock()
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM contact_requests WHERE from_account = ? AND created_at > ?`, from.Account, now-86400).Scan(&n)
	if n >= ContactsPerDay {
		return Contact{}, ErrRate
	}
	var dup bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM contact_requests WHERE from_account = ? AND (to_member = ? OR to_member IS NULL AND ? = 0 AND to_account = ?) AND state IN ('pending', 'ignored', 'dropped', 'blocked') AND created_at > ?)`,
		from.Account, to, to, toAcct, now-contactQuiet).Scan(&dup)
	if dup {
		return Contact{}, ErrConflict
	}
	state := "pending"
	if !deliver {
		state = "dropped"
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO contact_requests(from_member, from_account, to_member, to_account, body, state, created_at, to_label) VALUES (?,?,?,?,?,?,?,?)`,
		from.ID, from.Account, nullable(to), toAcct, body, state, now, toLabel)
	if err != nil {
		return Contact{}, err
	}
	id, _ := res.LastInsertId()
	if deliver {
		s.AddAlert(ctx, nil, toAcct, "contact_request", from.DisplayName+" · "+from.Workspace.Name, 0, "")
	}
	return Contact{ID: id, To: label, Text: body, State: "pending", At: now}, nil
}

// Contacts: the requests to acct still waiting, and the ones it sent
// (last 30 days, or accepted).
func (s *Store) Contacts(ctx context.Context, acct int64) (in, out []Contact, err error) {
	in, out = []Contact{}, []Contact{}
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, coalesce(nullif(c.from_label,''),fm.display_name || ' · ' || fw.name, ''), coalesce(fm.workspace_id, 0), CASE WHEN c.to_label != '' THEN c.to_label ELSE coalesce(tm.display_name || ' · ' || tw.name, '') END,
			c.body, c.state, coalesce(c.space_id, 0), coalesce(c.conv_id, 0), c.created_at, c.to_account = ?1, c.kind, c.preference,
  CASE WHEN c.kind='coffee' AND c.to_account=?1 THEN coalesce((SELECT id FROM musician_cards mc WHERE mc.account_id=c.from_account AND mc.shown=1),0) ELSE 0 END
		FROM contact_requests c LEFT JOIN members fm ON fm.id = c.from_member LEFT JOIN workspaces fw ON fw.id = fm.workspace_id
		LEFT JOIN members tm ON tm.id = c.to_member LEFT JOIN workspaces tw ON tw.id = tm.workspace_id
		WHERE (c.kind!='coffee' OR c.state='accepted' OR c.created_at>?3)
  AND ((c.to_account = ?1 AND c.state = 'pending') OR (c.from_account = ?1 AND c.state != 'withdrawn' AND (c.state = 'accepted' OR c.created_at > ?2)))
		ORDER BY c.id DESC LIMIT 100`, acct, s.clock()-contactQuiet, s.clock()-coffeeLife)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var c Contact
		if err := rows.Scan(&c.ID, &c.From, &c.FromBand, &c.To, &c.Text, &c.State, &c.Space, &c.Conv, &c.At, &c.Incoming, &c.Kind, &c.Preference, &c.Card); err != nil {
			return nil, nil, err
		}
		if c.Kind == "contact" {
			c.Kind = ""
		}
		if c.Incoming {
			in = append(in, c)
			continue
		}
		// The sender never learns an ignore, a block or a drop.
		if c.State != "accepted" {
			c.State, c.Space, c.Conv = "pending", 0, 0
		}
		c.From, c.FromBand = "", 0
		out = append(out, c)
	}
	return in, out, rows.Err()
}

// contactRow loads a request addressed to acct.
func (s *Store) contactFor(ctx context.Context, acct, id int64) (fromMember, fromAcct, toMember int64, state, body, kind string, err error) {
	var fm, tm sql.NullInt64
	err = s.DB.QueryRowContext(ctx, `SELECT from_member, from_account, to_member, state, body,kind FROM contact_requests WHERE id = ? AND to_account = ? AND (kind!='coffee' OR created_at>?)`, id, acct, s.clock()-coffeeLife).Scan(&fm, &fromAcct, &tm, &state, &body, &kind)
	if err != nil {
		return 0, 0, 0, "", "", "", ErrNotFound
	}
	return fm.Int64, fromAcct, tm.Int64, state, body, kind, nil
}

// DecideContact: the recipient (acct) accepts, ignores or blocks. Accept
// goes through openPair with the recipient's choice (mode): a 1-on-1 between
// the two people ("Alleen wij tweeën", the default) or a space between the
// two bands; either way the request is the first message. The requester
// sees which (Contacts: Conv or Space).
func (s *Store) DecideContact(ctx context.Context, acct, id int64, action, mode string) (Pair, error) {
	fromMember, fromAcct, toMember, state, body, kind, err := s.contactFor(ctx, acct, id)
	if err != nil {
		return Pair{}, err
	}
	if state != "pending" {
		return Pair{}, ErrConflict
	}
	now := s.clock()
	switch action {
	case "ignore":
		_, err := s.DB.ExecContext(ctx, `UPDATE contact_requests SET state = 'ignored', decided_at = ? WHERE id = ? AND state = 'pending'`, now, id)
		return Pair{}, err
	case "block":
		if kind == "coffee" {
			return Pair{}, s.blockContact(ctx, acct, fromAcct, id)
		}
		if fromMember == 0 {
			_, err := s.DB.ExecContext(ctx, `UPDATE contact_requests SET state = 'blocked', decided_at = ? WHERE id = ?`, now, id)
			return Pair{}, err
		}
		_, err := s.BlockPerson(ctx, acct, fromMember)
		return Pair{}, err
	case "accept":
	default:
		return Pair{}, ErrBadChoice
	}
	// A side whose member went (left that band) still counts while that
	// person has a home without a band (ownership step 4).
	if kind == "coffee" {
		if mode != "" && mode != PairOnly {
			return Pair{}, ErrBadChoice
		}
		if s.BlockedBy(ctx, acct, fromAcct) || s.BlockedBy(ctx, fromAcct, acct) {
			return Pair{}, ErrBlocked
		}
		mode = PairOnly
		body = "Jullie wilden koffie drinken.\n\n" + body
	}
	p, err := s.openPairPeople(ctx, fromMember, fromAcct, toMember, acct, body, mode)
	if err != nil {
		return Pair{}, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE contact_requests SET state = 'accepted', decided_at = ?, space_id = ?, conv_id = ? WHERE id = ?`,
		now, nullable(p.Space), nullable(p.directConv()), id); err != nil {
		return Pair{}, err
	}
	return p, nil
}

// directConv: the 1-on-1 of a Pair (0 for a space).
func (p Pair) directConv() int64 {
	if p.Mode == PairOnly {
		return p.Conv
	}
	return 0
}

// openPair: an accepted first contact between two people (a contact
// request, a prikbord reaction, mutual Interesse, a samen-spelen match):
// the single reveal point. The person who takes the step picks the mode:
//
//   - PairOnly ("Alleen wij tweeën", also for ""): the 1-on-1 between the
//     two accounts (gesprekken.go), opened or reused, with body as its
//     message by fromMember. No band member reads it.
//   - PairBands ("Met onze bands"): a space between their two bands (or
//     one they already share) with body as the first message of its
//     Algemeen, written by fromMember. toMember's band makes the space.
//
// ErrBlocked when the bands blocked each other; ErrNotFound when either
// left their band.
func (s *Store) openPair(ctx context.Context, fromMember, toMember int64, body, mode string) (Pair, error) {
	from, to, err := s.pairMembers(ctx, fromMember, toMember)
	if err != nil {
		return Pair{}, err
	}
	return s.openPairWith(ctx, from, to, body, mode)
}

// pairSide: one person of a first contact: their live member when one is
// named, else (member 0) the person alone when the account has a home
// without a band (ownership step 4: PersonOf). ok false: neither.
func (s *Store) pairSide(ctx context.Context, member, acct int64) (Member, bool) {
	if member != 0 {
		return s.liveMember(ctx, member)
	}
	if acct == 0 || s.InMemoriam(ctx, acct) || !s.HasHome(ctx, acct) {
		return Member{}, false
	}
	return s.PersonOf(ctx, acct), true
}

// openPairPeople is openPair for two sides of which either may be a person
// without a band (pairSide); such a pair is always only the two of them.
func (s *Store) openPairPeople(ctx context.Context, fromMember, fromAcct, toMember, toAcct int64, body, mode string) (Pair, error) {
	if fromMember != 0 && toMember != 0 {
		return s.openPair(ctx, fromMember, toMember, body, mode)
	}
	from, ok1 := s.pairSide(ctx, fromMember, fromAcct)
	to, ok2 := s.pairSide(ctx, toMember, toAcct)
	if !ok1 || !ok2 {
		return Pair{}, ErrNotFound
	}
	return s.openPairWith(ctx, from, to, body, mode)
}

func (s *Store) openPairWith(ctx context.Context, from, to Member, body, mode string) (Pair, error) {
	fromMember := from.ID
	if mode == PairBands && (!Full(from.Tier) || !Full(to.Tier)) {
		mode = PairOnly // someone without a band to bring (aanhang or a former member): only the two of them
	}
	switch mode {
	case "", PairOnly:
		conv, err := s.openDirect(ctx, from, to, body)
		return Pair{Conv: conv, Mode: PairOnly}, err
	case PairBands:
	default:
		return Pair{}, ErrBadChoice
	}
	fromWS, toWS := from.Workspace.ID, to.Workspace.ID
	var space int64
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Pair{}, err
	}
	defer tx.Rollback()
	tx.QueryRowContext(ctx, `SELECT x.space_id FROM space_bands x JOIN space_bands y ON y.space_id = x.space_id WHERE x.workspace_id = ? AND y.workspace_id = ? ORDER BY x.space_id LIMIT 1`, toWS, fromWS).Scan(&space)
	if space == 0 {
		space, err = s.createSpace(ctx, tx, to, cut(from.DisplayName+" · "+from.Workspace.Name+" & "+to.DisplayName+" · "+to.Workspace.Name, 80), fromWS, from)
		if err != nil {
			return Pair{}, err
		}
	}
	// The first contact opens the conversation, written by its sender.
	var conv int64
	tx.QueryRowContext(ctx, `SELECT id FROM conversations WHERE space_id = ? AND kind = 'channel' AND archived_at IS NULL ORDER BY id LIMIT 1`, space).Scan(&conv)
	if conv != 0 {
		ms := nowMS()
		if _, err := tx.ExecContext(ctx, `INSERT INTO messages(conversation_id, workspace_id, author_id, author_label, body, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`, conv, fromWS, fromMember, from.DisplayName, body, ms, ms); err != nil {
			return Pair{}, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET last_at = ? WHERE id = ?`, ms, conv); err != nil {
			return Pair{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Pair{}, err
	}
	s.notifyBands(ctx, space, to, "space", map[string]int64{"space_id": space})
	return Pair{Space: space, Conv: conv, Mode: PairBands}, nil
}

// WithdrawContact: the sender takes a request back.
func (s *Store) WithdrawContact(ctx context.Context, acct, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE contact_requests SET state = 'withdrawn', decided_at = ? WHERE id = ? AND from_account = ? AND state IN ('pending', 'ignored', 'dropped', 'blocked') AND (kind!='coffee' OR created_at>?)`, s.clock(), id, acct, s.clock()-coffeeLife)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// ---------- reports (Melden) ----------

// Report categories.
var ReportCategories = map[string]string{
	"spam":         "geen spam of reclame",
	"oplichting":   "geen oplichting of betaalverzoeken onder valse voorwendselen",
	"intimidatie":  "geen intimidatie of ongewenste toenadering",
	"onwettig":     "niets wat in strijd is met de wet (melding onder de DSA)",
	"anders":       "de huisregels van deze server",
	"jonger16":     "Akkoord is voor mensen van 16 jaar en ouder (Huisregels van de server)",
	"auteursrecht": "alleen eigen werk of werk dat de band mag delen (auteursrecht)",
}

// SnapItem is one piece of a report's snapshot: what the reporter chose to
// share, copied at the time of the report (a later delete erases nothing).
type SnapItem struct {
	ID       int64  `json:"id,omitempty"`
	Who      string `json:"who,omitempty"`
	Text     string `json:"text"`
	At       int64  `json:"at,omitempty"`
	Reported bool   `json:"reported,omitempty"` // the reported item itself
}

// Report is a report as the moderation queue shows it. The reporter is a
// label only ("Naam · Band"); the target's account id stays on the server.
type Report struct {
	ID          int64      `json:"id"`
	Kind        string     `json:"kind"`
	Target      int64      `json:"target"`
	TargetLabel string     `json:"target_label"`
	TargetBand  string     `json:"target_band,omitempty"`
	Reporter    string     `json:"reporter"`
	Category    string     `json:"category"`
	Note        string     `json:"note,omitempty"`
	Snapshot    []SnapItem `json:"snapshot"`
	State       string     `json:"state"`
	DecidedBy   string     `json:"decided_by,omitempty"`
	DecidedAt   int64      `json:"decided_at,omitempty"`
	At          int64      `json:"at"`
	Probation   bool       `json:"probation,omitempty"` // the reported account is new (for moderators only)
	Hidden      bool       `json:"hidden,omitempty"`    // the item is hidden already
	FrozenUntil int64      `json:"frozen_until,omitempty"`
	BandState   string     `json:"band_state,omitempty"`
	// Notice: sent without an account through /melden (for admins only:
	// the notifier's name and contact never reach the owner).
	Notice *PublicNotice `json:"notice,omitempty"`
	// Plein: said in a plein (the Café included); PleinTitle its name.
	// Moderators: its moderators answer it (pleinreports.go), so Beheer's
	// count leaves it out; Beheer may still act on it.
	Plein      int64  `json:"plein,omitempty"`
	PleinTitle string `json:"plein_title,omitempty"`
	Moderators bool   `json:"moderators,omitempty"`

	TargetAccount int64 `json:"-"`
	TargetMember  int64 `json:"-"`
	TargetWS      int64 `json:"-"`
	ReporterAcct  int64 `json:"-"`
}

// AddReport stores a report.
func (s *Store) AddReport(ctx context.Context, r Report) (int64, error) {
	if _, ok := ReportCategories[r.Category]; !ok {
		return 0, ErrBadChoice
	}
	if r.Snapshot == nil {
		r.Snapshot = []SnapItem{}
	}
	snap, _ := json.Marshal(r.Snapshot)
	res, err := s.DB.ExecContext(ctx, `INSERT INTO reports(reporter_account, reporter_label, kind, target_id, target_account, target_member, target_band, target_label, category, note, snapshot_json, created_at, plein_id)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, nullable(r.ReporterAcct), r.Reporter, r.Kind, r.Target, nullable(r.TargetAccount), nullable(r.TargetMember), nullable(r.TargetWS),
		r.TargetLabel, r.Category, r.Note, string(snap), s.clock(), nullable(r.Plein))
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

const reportCols = `r.id, r.kind, r.target_id, r.target_label, coalesce(w.name, ''), r.reporter_label, r.category, r.note, r.snapshot_json, r.state, r.decided_by,
	coalesce(r.decided_at, 0), r.created_at, coalesce(r.target_account, 0), coalesce(r.target_member, 0), coalesce(r.target_band, 0), coalesce(r.reporter_account, 0),
	coalesce(r.plein_id, 0), coalesce((SELECT CASE WHEN p.id = (SELECT plein_id FROM cafe) THEN 'Café' ELSE p.title END FROM pleinen p WHERE p.id = r.plein_id), ''), ` + pleinHandledSQL

func (s *Store) scanReport(ctx context.Context, row interface{ Scan(...any) error }) (Report, error) {
	var r Report
	var snap string
	if err := row.Scan(&r.ID, &r.Kind, &r.Target, &r.TargetLabel, &r.TargetBand, &r.Reporter, &r.Category, &r.Note, &snap, &r.State, &r.DecidedBy,
		&r.DecidedAt, &r.At, &r.TargetAccount, &r.TargetMember, &r.TargetWS, &r.ReporterAcct, &r.Plein, &r.PleinTitle, &r.Moderators); err != nil {
		return r, err
	}
	json.Unmarshal([]byte(snap), &r.Snapshot)
	if r.Snapshot == nil {
		r.Snapshot = []SnapItem{}
	}
	if r.TargetAccount != 0 {
		r.Probation = s.ProbationUntil(ctx, r.TargetAccount) != 0
		r.FrozenUntil = s.FrozenUntil(ctx, r.TargetAccount)
	}
	r.Hidden = s.ModHidden(ctx, r.Kind, r.Target)
	if r.Plein != 0 && !r.Hidden { // a moderator's hide in the plein
		s.DB.QueryRowContext(ctx, `SELECT hidden_at IS NOT NULL FROM messages WHERE id = ?`, r.Target).Scan(&r.Hidden)
	}
	if r.TargetWS != 0 {
		r.BandState = s.BandStatusOf(ctx, r.TargetWS).State
	}
	if r.ReporterAcct == 0 {
		if n, err := s.PublicNoticeOf(ctx, r.ID); err == nil {
			r.Notice = &n
		}
	}
	return r, nil
}

// Reports lists the queue: open first, then the newest decided (200 in all).
func (s *Store) Reports(ctx context.Context) ([]Report, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM reports ORDER BY state != 'open', id DESC LIMIT 200`)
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
	out := []Report{}
	for _, id := range ids {
		r, err := s.ReportByID(ctx, id)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *Store) ReportByID(ctx context.Context, id int64) (Report, error) {
	r, err := s.scanReport(ctx, s.DB.QueryRowContext(ctx, `SELECT `+reportCols+` FROM reports r LEFT JOIN workspaces w ON w.id = r.target_band WHERE r.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// OpenReports counts beheer's queue: open, and not answered by a plein's moderators.
func (s *Store) OpenReports(ctx context.Context) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM reports r WHERE r.state = 'open' AND NOT `+pleinHandledSQL).Scan(&n)
	return n
}

// ModHidden: a moderator hid this item.
func (s *Store) ModHidden(ctx context.Context, kind string, id int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM mod_hidden WHERE kind = ? AND target_id = ?)`, kind, id).Scan(&ok)
	return ok
}

// Moderation actions.
const (
	ModHide     = "hide"     // hide the item (a stub "verborgen door beheer")
	ModFreeze   = "freeze"   // freeze the account's social posting (days; 0: until lifted)
	ModReadonly = "readonly" // the band read-only (as in Bands → Status)
	ModDismiss  = "dismiss"  // nothing to do
	// ModRemove: remove the account (RemoveReportedAccount), only after a
	// report that the person is younger than 16 (U12).
	ModRemove = "remove"
)

// ModAction answers report id. Every action but a dismissal sends the
// affected account a statement of reasons (account_alerts kind mod_action)
// and goes into mod_log, and may put the inviter's band on invite review.
// It returns the affected account (0 for a dismissal).
func (s *Store) ModAction(ctx context.Context, a Actor, id int64, action string, days int, reason string) (int64, error) {
	r, err := s.ReportByID(ctx, id)
	if err != nil {
		return 0, err
	}
	if r.State != "open" && action == ModDismiss {
		return 0, ErrConflict
	}
	now := s.clock()
	var what string
	switch action {
	case ModHide:
		if err := s.tx(ctx, func(tx *sql.Tx) error {
			if _, err := tx.ExecContext(ctx, `INSERT INTO mod_hidden(kind, target_id, report_id, reason, at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING`, r.Kind, r.Target, id, reason, now); err != nil {
				return err
			}
			if r.Kind == "live_chat" {
				if _, err := tx.ExecContext(ctx, `UPDATE live_chat SET body='' WHERE id=?`, r.Target); err != nil {
					return err
				}
			}
			if r.Kind == "secret_link" {
				if _, err := tx.ExecContext(ctx, `UPDATE release_links_secret SET revoked=1 WHERE id=?`, r.Target); err != nil {
					return err
				}
			}
			if r.Kind == "release" {
				if _, err := tx.ExecContext(ctx, `UPDATE releases SET mod_hidden = 1, updated_at = ? WHERE id = ?`, nowMS(), r.Target); err != nil {
					return err
				}
			}
			if r.Kind == "message" || r.Kind == "release_comment" {
				if _, err := tx.ExecContext(ctx, `UPDATE messages SET mod_hidden = 1, updated_at = ? WHERE id = ?`, nowMS(), r.Target); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			return 0, err
		}
		what = map[string]string{"message": "een bericht van je verborgen", "member": "je profiel verborgen", "band": "de bandkaart verborgen", "release": "een release van je band verborgen", "secret_link": "een geheime luisterlink ingetrokken", "rec": "een aanbeveling verborgen", "release_comment": "een reactie op een release verborgen", "live_chat": "een chatbericht bij een uitzending verborgen"}[r.Kind]
		if what == "" {
			what = "iets van je verborgen (" + r.Kind + ")"
		}
	case ModFreeze:
		if r.TargetAccount == 0 {
			return 0, ErrNotFound
		}
		until := int64(253402300799) // until lifted
		what = "je berichten in gedeelde plekken (ruimtes, contactverzoeken en de andere sociale onderdelen) bevroren tot een beheerder het opheft"
		if days > 0 {
			until = now + int64(days)*86400
			what = "je berichten in gedeelde plekken (ruimtes, contactverzoeken en de andere sociale onderdelen) bevroren tot " + time.Unix(until, 0).Format("2-1-2006")
		}
		if _, err := s.DB.ExecContext(ctx, `UPDATE accounts SET frozen_until = ? WHERE id = ?`, until, r.TargetAccount); err != nil {
			return 0, err
		}
	case ModReadonly:
		if r.TargetWS == 0 {
			return 0, ErrNotFound
		}
		if err := s.SetBandStatus(ctx, a, r.TargetWS, BandStatus{State: BandReadonly, Reason: ReasonAdmin, Note: "Na een melding: " + ReportCategories[r.Category]}); err != nil {
			return 0, err
		}
		what = "je band " + r.TargetBand + " op alleen-lezen gezet"
	case ModDismiss:
	default:
		return 0, ErrBadChoice
	}
	state := "actioned"
	if action == ModDismiss {
		state = "dismissed"
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE reports SET state = ?, decided_by = ?, decided_at = ? WHERE id = ?`, state, a.Name, now, id); err != nil {
		return 0, err
	}
	if err := s.modLog(ctx, a, action, r.TargetAccount, r.TargetLabel, id, reason); err != nil {
		return 0, err
	}
	if action == ModHide && r.Kind == "release" && r.TargetWS != 0 {
		// A band's release has no one account: every lid gets the statement.
		text := "Beheer heeft " + what + " na een melding (" + r.Category + "). Regel: " + ReportCategories[r.Category] + "."
		if reason != "" {
			text += " Toelichting: " + reason + "."
		}
		text += " Zijn jullie het er niet mee eens? Stuur beheer een bericht via Scene → Bands → Contact met beheer."
		rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM members WHERE workspace_id = ? AND tier = 'lid' AND removed_at IS NULL AND account_id IS NOT NULL`, r.TargetWS)
		if err != nil {
			return 0, err
		}
		var lids []int64
		for rows.Next() {
			var id int64
			if rows.Scan(&id) == nil {
				lids = append(lids, id)
			}
		}
		rows.Close()
		for _, id := range lids {
			if err := s.AddAlert(ctx, nil, id, "mod_action", text, 0, ""); err != nil {
				return 0, err
			}
		}
	}
	if action == ModDismiss || r.TargetAccount == 0 {
		return 0, nil
	}
	// The statement of reasons (DSA Art. 17): what, which rule, after a
	// report, and how to object. Never who reported.
	text := "Beheer heeft " + what + " na een melding (" + r.Category + "). Regel: " + ReportCategories[r.Category] + "."
	if reason != "" {
		text += " Toelichting: " + reason + "."
	}
	text += " Ben je het er niet mee eens? Stuur beheer een bericht via Scene → Bands → Contact met beheer."
	if err := s.AddAlert(ctx, nil, r.TargetAccount, "mod_action", text, 0, ""); err != nil {
		return 0, err
	}
	if err := s.checkInviteChain(ctx, a, r.TargetAccount); err != nil {
		return r.TargetAccount, err
	}
	// A musician invite (accountinvites.go): the inviter's invites stand still.
	_, err = s.PauseInviterOf(ctx, a, r.TargetAccount)
	return r.TargetAccount, err
}

// RemoveReportedAccount: the admin removes the account a "jonger dan 16"
// report is about (U12: Akkoord is for people of 16 and older). It is the
// person's own Account verwijderen (DeleteAccount): the login goes, what
// they made stays with their bands under their name, and a band where they
// were the last lid becomes read-only. ErrBadChoice for any other category.
func (s *Store) RemoveReportedAccount(ctx context.Context, a Actor, id int64, reason string) (Deleted, error) {
	r, err := s.ReportByID(ctx, id)
	if err != nil {
		return Deleted{}, err
	}
	if r.Category != "jonger16" {
		return Deleted{}, ErrBadChoice
	}
	if r.TargetAccount == 0 {
		return Deleted{}, ErrNotFound
	}
	d, err := s.DeleteAccount(ctx, r.TargetAccount, r.TargetLabel, DeleteOpts{OrphanOK: true})
	if err != nil {
		return d, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE reports SET state = 'actioned', decided_by = ?, decided_at = ? WHERE id = ?`, a.Name, s.clock(), id); err != nil {
		return d, err
	}
	if err := s.modLog(ctx, a, ModRemove, r.TargetAccount, r.TargetLabel, id, reason); err != nil {
		return d, err
	}
	_, err = s.PauseInviterOf(ctx, a, r.TargetAccount)
	return d, err
}

func (s *Store) modLog(ctx context.Context, a Actor, action string, target int64, label string, report int64, reason string) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO mod_log(at, actor, actor_name, action, target_account, target, report_id, reason) VALUES (?,?,?,?,?,?,?,?)`,
		s.clock(), nullable(a.Account), a.Name, action, nullable(target), label, nullable(report), reason)
	return err
}

// ModEntry is one moderation action.
type ModEntry struct {
	ID     int64  `json:"id"`
	At     int64  `json:"at"`
	Actor  string `json:"actor"`
	Action string `json:"action"`
	Target string `json:"target"`
	Report int64  `json:"report,omitempty"`
	Reason string `json:"reason,omitempty"`
}

func (s *Store) ModLog(ctx context.Context, limit int) ([]ModEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, at, actor_name, action, target, coalesce(report_id, 0), reason FROM mod_log ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ModEntry{}
	for rows.Next() {
		var e ModEntry
		if err := rows.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.Report, &e.Reason); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// actioned: moderation actions that count against an inviter.
const actionedSQL = `('hide', 'freeze', 'readonly')`

// checkInviteChain: when two people one member invited have been actioned,
// that member's band gets invite review (its new invite links wait for an
// admin) and the inviter a neutral notice. Nothing else in the tree changes.
func (s *Store) checkInviteChain(ctx context.Context, a Actor, acct int64) error {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT invited_by FROM members WHERE account_id = ? AND invited_by IS NOT NULL`, acct)
	if err != nil {
		return err
	}
	var inviters []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		inviters = append(inviters, v)
	}
	rows.Close()
	for _, inv := range inviters {
		var n int
		s.DB.QueryRowContext(ctx, `SELECT count(DISTINCT m.account_id) FROM members m WHERE m.invited_by = ? AND m.account_id IS NOT NULL
			AND EXISTS(SELECT 1 FROM mod_log l WHERE l.target_account = m.account_id AND l.action IN `+actionedSQL+`)`, inv).Scan(&n)
		if n < 2 {
			continue
		}
		var ws, invAcct int64
		var review bool
		var band string
		if err := s.DB.QueryRowContext(ctx, `SELECT m.workspace_id, coalesce(m.account_id, 0), w.invite_review, w.name FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ?`, inv).Scan(&ws, &invAcct, &review, &band); err != nil || review {
			continue
		}
		if _, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET invite_review = 1 WHERE id = ?`, ws); err != nil {
			return err
		}
		label, _, _, _ := s.MemberLabel(ctx, inv)
		if err := s.modLog(ctx, a, "invite_review", invAcct, band+" (uitnodiger "+label+")", 0, fmt.Sprintf("%d uitgenodigde mensen kregen een maatregel", n)); err != nil {
			return err
		}
		if invAcct != 0 {
			s.AddAlert(ctx, nil, invAcct, "invite_review", band, 0, "")
		}
	}
	return nil
}

// InviteReview: band ws's new invites wait for an admin.
func (s *Store) InviteReview(ctx context.Context, ws int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT invite_review FROM workspaces WHERE id = ?`, ws).Scan(&ok)
	return ok
}

// SetInviteReview: an admin puts a band on (or takes it off) invite review.
func (s *Store) SetInviteReview(ctx context.Context, a Actor, ws int64, on bool) error {
	name, err := s.bandName(ctx, s.DB, ws)
	if err != nil {
		return err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET invite_review = ? WHERE id = ?`, on, ws); err != nil {
		return err
	}
	return s.modLog(ctx, a, map[bool]string{true: "invite_review", false: "invite_review_off"}[on], 0, name, 0, "")
}

// HoldInvite marks a just-made invite as waiting for an admin.
func (s *Store) HoldInvite(ctx context.Context, ws int64, ref string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE invites SET held = 1 WHERE ref = ? AND workspace_id = ?`, ref, ws)
	return err
}

// HeldInvite is an invite link waiting for an admin.
type HeldInvite struct {
	Ref     string `json:"ref"`
	Band    string `json:"band"`
	BandID  int64  `json:"band_id"`
	By      string `json:"by"`
	Tier    string `json:"tier"`
	Created int64  `json:"created"`
}

func (s *Store) HeldInvites(ctx context.Context) ([]HeldInvite, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT i.ref, w.name, w.id, coalesce(c.display_name, ''), i.tier, i.created_at FROM invites i JOIN workspaces w ON w.id = i.workspace_id
		LEFT JOIN members c ON c.id = i.created_by WHERE i.held = 1 AND `+inviteAlive+` ORDER BY i.created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []HeldInvite{}
	for rows.Next() {
		var h HeldInvite
		if err := rows.Scan(&h.Ref, &h.Band, &h.BandID, &h.By, &h.Tier, &h.Created); err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// DecideHeldInvite: an admin lets a held invite work, or deletes it.
func (s *Store) DecideHeldInvite(ctx context.Context, a Actor, ref string, approve bool) error {
	var band string
	if err := s.DB.QueryRowContext(ctx, `SELECT w.name FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.ref = ? AND i.held = 1`, ref).Scan(&band); err != nil {
		return ErrNotFound
	}
	q := `DELETE FROM invites WHERE ref = ? AND held = 1`
	if approve {
		q = `UPDATE invites SET held = 0 WHERE ref = ? AND held = 1`
	}
	if _, err := s.DB.ExecContext(ctx, q, ref); err != nil {
		return err
	}
	return s.modLog(ctx, a, map[bool]string{true: "invite_approve", false: "invite_reject"}[approve], 0, band, 0, "")
}

// LiftProbation ends acct's probation now.
func (s *Store) LiftProbation(ctx context.Context, a Actor, acct int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE accounts SET probation_off = ? WHERE id = ?`, s.clock(), acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return s.modLog(ctx, a, "lift_probation", acct, s.AccountName(ctx, acct), 0, "")
}

// Unfreeze lifts a freeze (and tells the person).
func (s *Store) Unfreeze(ctx context.Context, a Actor, acct int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE accounts SET frozen_until = NULL WHERE id = ?`, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	s.AddAlert(ctx, nil, acct, "mod_action", "Beheer heeft de bevriezing van je berichten in gedeelde plekken opgeheven.", 0, "")
	return s.modLog(ctx, a, "unfreeze", acct, s.AccountName(ctx, acct), 0, "")
}

// Trust is an account's trust state for /beheer (admins only).
type Trust struct {
	ProbationUntil int64    `json:"probation_until,omitempty"`
	FrozenUntil    int64    `json:"frozen_until,omitempty"`
	InvitedBy      []string `json:"invited_by,omitempty"` // "Bas · De Wolven" per band it came into by invite
	Actions        int      `json:"actions,omitempty"`    // moderation actions against it
	// Musician invites (accountinvites.go): who brought the account onto the
	// server, and whether its own invites stand still.
	Musician      string `json:"musician_invited_by,omitempty"`
	InvitesPaused bool   `json:"invites_paused,omitempty"`
}

func (s *Store) TrustOf(ctx context.Context, acct int64) Trust {
	t := Trust{ProbationUntil: s.ProbationUntil(ctx, acct), FrozenUntil: s.FrozenUntil(ctx, acct)}
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT i.display_name || ' · ' || w.name FROM members m JOIN members i ON i.id = m.invited_by JOIN workspaces w ON w.id = i.workspace_id
		WHERE m.account_id = ? ORDER BY m.id`, acct)
	if err == nil {
		for rows.Next() {
			var v string
			rows.Scan(&v)
			t.InvitedBy = append(t.InvitedBy, v)
		}
		rows.Close()
	}
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM mod_log WHERE target_account = ? AND action IN `+actionedSQL, acct).Scan(&t.Actions)
	var by sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT invited_by FROM accounts WHERE id = ?`, acct).Scan(&by)
	if by.Valid {
		t.Musician = s.PersonName(ctx, by.Int64)
	}
	t.InvitesPaused = s.InvitesPaused(ctx, acct)
	return t
}

// Snapshot builds a message report's snapshot: the reported message plus
// the chosen earlier ones of the same conversation (at most 10), each one
// a message m may read. Bodies are read as stored (a later edit or delete
// does not change the evidence); cards are named, never resolved.
func (s *Store) Snapshot(ctx context.Context, m Member, msg int64, earlier []int64) ([]SnapItem, Message, error) {
	target, err := s.Message(ctx, m, msg)
	if err != nil {
		return nil, Message{}, err
	}
	ids := []int64{}
	for _, id := range earlier {
		if id != msg && id > 0 && len(ids) < 10 && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	ids = append(ids, msg)
	out := []SnapItem{}
	for _, id := range ids {
		x, err := s.Message(ctx, m, id)
		if err != nil || x.Conv != target.Conv || x.ID > target.ID {
			return nil, Message{}, ErrNotFound
		}
		var body, card, who string
		var at int64
		s.DB.QueryRowContext(ctx, `SELECT x.body, x.card_json, x.created_at, coalesce(am.display_name, nullif(x.author_label, ''), '') || coalesce(' · ' || w.name, '') FROM messages x
			LEFT JOIN members am ON am.id = x.author_id LEFT JOIN workspaces w ON w.id = coalesce(x.workspace_id, am.workspace_id) WHERE x.id = ?`, id).Scan(&body, &card, &at, &who)
		if card != "" {
			var k struct{ Kind string }
			json.Unmarshal([]byte(card), &k)
			body = strings.TrimSpace(body + " [kaart: " + k.Kind + "]")
		}
		out = append(out, SnapItem{ID: id, Who: who, Text: body, At: at, Reported: id == msg})
	}
	return out, target, nil
}

// BeheerSpace: the server's own band (badge beheer) is in this space. The
// way to object to a moderation decision stays open there for everyone.
func (s *Store) BeheerSpace(ctx context.Context, space int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM space_bands b JOIN band_badges g ON g.workspace_id = b.workspace_id AND g.key = 'beheer' WHERE b.space_id = ?)`, space).Scan(&ok)
	return ok
}

// BeheerBand: band ws carries the beheer badge (Contact met beheer).
func (s *Store) BeheerBand(ctx context.Context, ws int64) bool { return s.hasBadge(ctx, ws, "beheer") }
