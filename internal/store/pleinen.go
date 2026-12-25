package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"
)

// Pleinen (docs/SOCIAL.md §6, DESIGN §10.4): signed-in channels for the
// scene. A plein is a row here plus one conversation (scope space, in a space
// of its own that no band is in); the conversation code reads it as scope
// "plein" and CanSeeConversation applies the plein's audience. Everything a
// band does in a plein is checked here or in server/pleinen.go:
//
//   - for musicians only (the Scene's forum): lid and invaller of any band,
//     and anyone else let in whose Muzikantkaart is on (PleinReader); aanhang
//     without a card, and wacht, never. The audience column is always
//     muzikanten (migration 0139 retired iedereen);
//   - one to five moderators; moderators hide
//     messages (the author sees why), set slow mode; everything is logged;
//   - attention: no counts leave this file (no members, views, messages);
//     joining is explicit and per person; the unread dot is for joined
//     pleinen only; mentions and replies wait for the end of quiet hours.

// Plein states and audiences.
const (
	PleinProposed = "voorgesteld"
	PleinOpen     = "open"
	PleinRejected = "afgewezen"
	PleinClosed   = "gesloten"

	AudienceMusicians = "muzikanten" // the only audience: the forum is for musicians
)

// PleinKinds: what a plein is about.
var PleinKinds = []string{"genre", "instrument", "onderwerp"}

// ErrPlein: a value that is not allowed for a plein.
var ErrPlein = errors.New("plein: invalid value")

// PleinPerson is a moderator as others see them: "Naam · Band", never a picture.
type PleinPerson struct {
	ID   int64  `json:"id"` // member id
	Name string `json:"name"`
	Band string `json:"band"`
}

// Plein is a plein as one person sees it. No counts, by design.
type Plein struct {
	Proposer   int64 `json:"-"`
	offeredTo  int64
	ID         int64         `json:"id"`
	Conv       int64         `json:"conv"`
	Title      string        `json:"title"`
	Kind       string        `json:"kind"`
	Region     string        `json:"region,omitempty"`
	About      string        `json:"about,omitempty"`
	Audience   string        `json:"audience"`
	State      string        `json:"state"`
	Owner      string        `json:"owner"` // the owner band's name
	OwnerID    int64         `json:"owner_id"`
	Slow       int           `json:"slow"` // seconds between posts per person (0: off)
	Moderators []PleinPerson `json:"moderators"`
	Note       string        `json:"note,omitempty"`
	CreatedAt  int64         `json:"created_at"`
	// For the viewer.
	Muted  bool `json:"muted,omitempty"`
	Joined bool `json:"joined,omitempty"`
	Unread bool `json:"unread,omitempty"` // a dot, never a number; joined pleinen only
	// Activity, never a count: when the last visible message came, and for a
	// joined plein who wrote it ("Naam · Band", or the band) and its first
	// words, as the weekly digest shows them (not from a person the viewer blocked).
	LastAt    int64  `json:"last_at,omitempty"`
	LastBy    string `json:"last_by,omitempty"`
	LastBody  string `json:"last_body,omitempty"`
	Moderator bool   `json:"moderator,omitempty"` // may hide and set slow mode
	Manager   bool   `json:"manager,omitempty"`   // may choose the moderators
	// Reports: open reports this moderator may answer (pleinreports.go);
	// moderators only, never anyone else.
	Reports int `json:"reports,omitempty"`
	// An open plein with no remaining moderators needs admin attention.
	Orphan    bool   `json:"orphan,omitempty"`
	OrphanWhy string `json:"orphan_why,omitempty"`
	// A hand-over offered to another participant: shown to the
	// moderators and the one it is offered to.
	OfferTo   string `json:"offer_to,omitempty"` // "Naam · Band"
	OfferBy   string `json:"offer_by,omitempty"`
	OfferMine bool   `json:"offer_mine,omitempty"` // offered to the viewer

	space       int64
	offerMember int64
	offerBy     string
	orphanSince int64
	ownerState  string
	ownerReason string
}

// PleinIn is what an admin seeds or a musician proposes.
type PleinIn struct {
	First    int64
	Title    string
	Kind     string
	Region   string
	About    string
	Audience string
}

func validPlein(p PleinIn) error {
	ok := false
	for _, k := range PleinKinds {
		ok = ok || k == p.Kind
	}
	if !ok || p.Title == "" || p.Audience != AudienceMusicians {
		return ErrPlein
	}
	return nil
}

// firstLid: the longest-standing lid of band ws (a new plein's moderator when
// an admin makes it for another band).
func firstLid(ctx context.Context, q queryer, ws int64) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY created_at, id LIMIT 1`, ws).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return id, err
}

// CreatePlein gives a proposal to its author. Legacy admin seeds that
// specify only a band still select one person from the band.
func (s *Store) CreatePlein(ctx context.Context, a Actor, in PleinIn, owner int64, by Member, state string) (Plein, error) {
	if err := validPlein(in); err != nil {
		return Plein{}, err
	}
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		mod := by.ID
		if state == PleinOpen && in.First != 0 {
			mod = in.First
		} else if state == PleinProposed && !Full(by.Tier) {
			if err := tx.QueryRowContext(ctx, "SELECT profile FROM forum_people WHERE person=? AND (profile<0 OR profile=?) ORDER BY profile LIMIT 1", by.Account, by.ID).Scan(&mod); err != nil {
				return ErrPlein
			}
		} else if by.Workspace.ID != owner || mod == 0 {
			var err error
			if mod, err = firstLid(ctx, tx, owner); err != nil {
				return err
			}
		}
		at := nowMS()
		res, err := tx.ExecContext(ctx, `INSERT INTO spaces(name, created_by_ws, created_by, created_at) VALUES (?,?,?,?)`, in.Title, nullable(owner), nullable(by.ID), at)
		if err != nil {
			return err
		}
		sp, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, space_id, kind, title, created_by, created_at, last_at) VALUES ('space', ?, 'channel', ?, ?, ?, ?)`,
			sp, in.Title, nullable(by.ID), at, at); err != nil {
			return err
		}
		var proposer any
		if state == PleinProposed {
			proposer = nullable(by.Account)
		}
		res, err = tx.ExecContext(ctx, `INSERT INTO pleinen(space_id, title, kind, region, about, audience, state, owner_ws, proposer, created_at, decided_at, decided_by)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, sp, in.Title, in.Kind, in.Region, in.About, in.Audience, state, nil, proposer, at,
			map[bool]any{true: at, false: nil}[state == PleinOpen], nullable(a.Account))
		if err != nil {
			return err
		}
		id, _ = res.LastInsertId()
		if _, err := addModerator(ctx, tx, id, mod); err != nil {
			return err
		}
		if a.Account != 0 || a == CLI {
			return s.logTx(ctx, tx, a, "plein-create", in.Title, in.Audience)
		}
		return s.logPlein(ctx, tx, id, by.Account, by.DisplayName, "voorgesteld", 0, "", "")
	})
	if err != nil {
		return Plein{}, err
	}
	return s.PleinByID(ctx, id)
}

const pleinCols = `p.id, coalesce((SELECT c.id FROM conversations c WHERE c.space_id = p.space_id AND c.kind='channel' ORDER BY c.id LIMIT 1), 0), p.title, CASE WHEN p.id=(SELECT plein_id FROM cafe) THEN 'cafe' ELSE p.kind END, p.region, p.about,
	p.audience, p.state, coalesce(w.name, ''), coalesce(p.owner_ws, 0), p.slow_secs, p.note, p.created_at, p.space_id,
	coalesce(p.proposer,0),coalesce(p.offered_to,0),coalesce(p.offer_profile, 0), p.offer_by, coalesce(p.orphan_since, 0), coalesce(w.status, ''), coalesce(w.status_reason, '')`

func (s *Store) scanPleinen(ctx context.Context, where string, args ...any) ([]Plein, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+pleinCols+` FROM pleinen p LEFT JOIN workspaces w ON w.id = p.owner_ws WHERE p.id NOT IN (SELECT plein_id FROM cafe_archives) AND (`+where+`) ORDER BY p.id=(SELECT plein_id FROM cafe) DESC, p.kind, p.title COLLATE NOCASE, p.id`, args...)
	if err != nil {
		return nil, err
	}
	out := []Plein{}
	for rows.Next() {
		var p Plein
		if err := rows.Scan(&p.ID, &p.Conv, &p.Title, &p.Kind, &p.Region, &p.About, &p.Audience, &p.State, &p.Owner, &p.OwnerID, &p.Slow, &p.Note, &p.CreatedAt, &p.space,
			&p.Proposer, &p.offeredTo, &p.offerMember, &p.offerBy, &p.orphanSince, &p.ownerState, &p.ownerReason); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		// A new band never inherits moderation. If a profile disappears,
		// keep the person's chosen label without naming their other bands.
		mr, err := s.DB.QueryContext(ctx, `SELECT pm.profile,coalesce(f.name,pm.label),coalesce(f.band,'')
          FROM forum_moderators pm LEFT JOIN forum_people f ON f.profile=pm.profile AND f.person=pm.person
          WHERE pm.plein_id=? AND EXISTS(SELECT 1 FROM forum_people x WHERE x.person=pm.person)
          ORDER BY pm.profile`, out[i].ID)
		if err != nil {
			return nil, err
		}
		out[i].Moderators = []PleinPerson{}
		for mr.Next() {
			var x PleinPerson
			if err := mr.Scan(&x.ID, &x.Name, &x.Band); err != nil {
				mr.Close()
				return nil, err
			}
			out[i].Moderators = append(out[i].Moderators, x)
		}
		mr.Close()
		orphanState(&out[i])
	}
	return out, nil
}

// PleinByID loads a plein (any state), without viewer flags.
func (s *Store) PleinByID(ctx context.Context, id int64) (Plein, error) {
	ps, err := s.scanPleinen(ctx, `p.id = ?`, id)
	if err != nil {
		return Plein{}, err
	}
	if len(ps) == 0 {
		return Plein{}, ErrNotFound
	}
	return ps[0], nil
}

// PleinPage is the in-app path of plein id: the Scene's Pleinen tab.
func PleinPage(id int64) string { return "/scene/plein/" + strconv.FormatInt(id, 10) }

// PleinOfConv: the plein whose conversation id is (0 if none).
func (s *Store) PleinOfConv(ctx context.Context, conv int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT p.id FROM pleinen p JOIN conversations c ON c.space_id = p.space_id WHERE c.id = ?`, conv).Scan(&id)
	return id
}

// IsPleinModerator: one of the account's members moderates the plein, or the
// account is a server admin.
func (s *Store) IsPleinModerator(ctx context.Context, acct, plein int64) bool {
	if acct == 0 {
		return false
	}
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM forum_moderators pm
        WHERE pm.person=? AND pm.plein_id=? AND EXISTS(SELECT 1 FROM forum_people f WHERE f.person=pm.person))`, acct, plein).Scan(&ok)
	return ok || s.IsAdmin(ctx, acct)
}

// pleinVisible: may a reader see plein p at all (open or closed)?
func pleinVisible(p Plein, reader bool) bool {
	return reader && (p.State == PleinOpen || p.State == PleinClosed)
}

// PleinReader: may member m (of this tier) read and write in the pleinen?
// The forum is for musicians, and the Scene is the account's, not a band's:
// a lid or invaller of this band, and from any other band tab (aanhang, or
// the person without a band: store/home.go) anyone who is a musician
// (Musician). Wacht never.
func (s *Store) PleinReader(ctx context.Context, m Member, tier string) bool {
	if Full(tier) {
		return true
	}
	if tier != TierAanhang && tier != TierHome {
		return false
	}
	return s.Musician(ctx, s.accountOf(ctx, m))
}

// Musician: the account is a musician everywhere, whichever band tab is
// open: lid or invaller in any band, or its Muzikantkaart is on ("wie als
// fan binnenkwam en toch speelt, zet zijn Muzikantkaart aan").
func (s *Store) Musician(ctx context.Context, acct int64) bool {
	if acct == 0 {
		return false
	}
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))
		OR EXISTS(SELECT 1 FROM musician_cards WHERE account_id = ? AND shown = 1)`, acct, acct).Scan(&ok)
	return ok
}

// CardShown: the account's Muzikantkaart is on.
func (s *Store) CardShown(ctx context.Context, acct int64) bool {
	var on bool
	if acct != 0 {
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM musician_cards WHERE account_id = ? AND shown = 1)`, acct).Scan(&on)
	}
	return on
}

// Pleinen lists the open (and closed) pleinen m may see, with the viewer's
// flags: joined, an unread dot (joined only), moderator, manager.
func (s *Store) Pleinen(ctx context.Context, m Member) ([]Plein, error) {
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return nil, err
	}
	all, err := s.scanPleinen(ctx, `p.state IN ('open', 'gesloten')`)
	if err != nil {
		return nil, err
	}
	out, reader := []Plein{}, s.PleinReader(ctx, m, tier)
	for _, p := range all {
		if !pleinVisible(p, reader) {
			continue
		}
		s.viewerFlags(ctx, m, tier, &p)
		out = append(out, p)
	}
	return out, nil
}

// Plein loads one plein m may see, with the viewer's flags.
func (s *Store) Plein(ctx context.Context, m Member, id int64) (Plein, error) {
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return Plein{}, err
	}
	p, err := s.PleinByID(ctx, id)
	if err != nil || !pleinVisible(p, s.PleinReader(ctx, m, tier)) {
		return Plein{}, errors.Join(err, ErrNotFound)
	}
	s.viewerFlags(ctx, m, tier, &p)
	return p, nil
}

func (s *Store) viewerFlags(ctx context.Context, m Member, tier string, p *Plein) {
	var joined sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT joined_at FROM plein_joins WHERE plein_id = ? AND account_id = ?`, p.ID, m.Account).Scan(&joined)
	p.Joined = joined.Valid
	if p.Kind == "cafe" {
		p.Joined = true
		joined.Int64 = p.CreatedAt
		s.DB.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM cafe_mutes WHERE account_id=?)", m.Account).Scan(&p.Muted)
	}
	if p.Joined && !p.Muted {
		// Unread: a message by someone else (the person, from any band, is
		// me) after the person's read mark, and from joining on (the same
		// millisecond counts: a post as you join is new to you).
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM messages x WHERE x.conversation_id IN (SELECT id FROM conversations WHERE space_id=?1) AND x.deleted = 0 AND x.hidden_at IS NULL AND x.mod_hidden=0
			AND coalesce(x.author_account, 0) != ?2
			AND x.created_at >= ?3
			AND x.created_at > coalesce((SELECT seen_at FROM account_reads WHERE conversation_id = x.conversation_id AND account_id = ?2), 0))`, p.space, m.Account, joined.Int64).Scan(&p.Unread)
	}
	s.pleinActivity(ctx, m, p)
	p.Moderator = s.IsPleinModerator(ctx, m.Account, p.ID)
	p.Manager = p.Moderator && (p.Kind != "cafe" || s.IsAdmin(ctx, m.Account))
	if p.Moderator {
		p.Reports = s.OpenPleinReports(ctx, p.ID, m.Account)
	}
	s.offerFlags(ctx, m, p)
}

// pleinActivity fills LastAt for every plein, and LastBy and LastBody for a
// joined one: the newest message that is neither deleted nor hidden.
func (s *Store) pleinActivity(ctx context.Context, m Member, p *Plein) {
	var author int64
	var name, band, body string
	var asBand bool
	if err := s.DB.QueryRowContext(ctx, `SELECT x.created_at, coalesce(x.author_id, 0), coalesce(mm.display_name, x.author_label, ''), coalesce(w.name, ''), x.as_band, x.body FROM messages x
		LEFT JOIN members mm ON mm.id = x.author_id LEFT JOIN workspaces w ON w.id = coalesce(x.workspace_id, mm.workspace_id)
		WHERE x.conversation_id IN (SELECT id FROM conversations WHERE space_id=?) AND x.deleted = 0 AND x.hidden_at IS NULL AND x.mod_hidden=0 ORDER BY x.id DESC LIMIT 1`, p.space).Scan(&p.LastAt, &author, &name, &band, &asBand, &body); err != nil {
		return
	}
	if !p.Joined || (author != 0 && s.BlockedMembers(ctx, m.Account)[author]) {
		return
	}
	p.LastBy = name
	if band != "" {
		p.LastBy += " · " + band
	}
	if asBand {
		p.LastBy = band
	}
	if line, _, _ := strings.Cut(strings.TrimSpace(body), "\n"); line != "" {
		if r := []rune(line); len(r) > 100 {
			line = string(r[:100]) + "…"
		}
		p.LastBody = line
	}
}

// MyProposals: the account's pending and rejected proposals.
func (s *Store) MyProposals(ctx context.Context, account int64) ([]Plein, error) {
	return s.scanPleinen(ctx, `p.proposer = ? AND p.state IN ('voorgesteld', 'afgewezen')`, account)
}

// AllPleinen: every plein, for /beheer (with a pending hand-over).
func (s *Store) AllPleinen(ctx context.Context) ([]Plein, error) {
	ps, err := s.scanPleinen(ctx, `1`)
	for i := range ps {
		if ps[i].offerMember != 0 {
			ps[i].OfferTo, ps[i].OfferBy = s.memberHat(ctx, ps[i].offerMember), ps[i].offerBy
		}
	}
	return ps, err
}

// DecidePlein: an admin approves (open) or rejects a proposed plein.
func (s *Store) DecidePlein(ctx context.Context, a Actor, id int64, approve bool, note string) (Plein, error) {
	state := PleinRejected
	if approve {
		state = PleinOpen
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE pleinen SET state = ?, note = ?, decided_at = ?, decided_by = ? WHERE id = ? AND state = 'voorgesteld'`,
			state, note, nowMS(), nullable(a.Account), id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		var title string
		tx.QueryRowContext(ctx, `SELECT title FROM pleinen WHERE id = ?`, id).Scan(&title)
		if err := s.logPlein(ctx, tx, id, a.Account, a.Name, state, 0, note, ""); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "plein-"+state, title, note)
	})
	if err != nil {
		return Plein{}, err
	}
	return s.PleinByID(ctx, id)
}

// EditPlein saves a plein's title, about, kind, region, audience and state
// as given (the caller merged them with the current values and checked who
// may change what: server/pleinen.go). State may only move between open and
// gesloten, or stay. Every change is a line in the plein's log ("titel
// gewijzigd van X naar Y"); audit also writes the admin log.
func (s *Store) EditPlein(ctx context.Context, a Actor, id int64, in PleinIn, state string, audit bool) (Plein, error) {
	p, err := s.PleinByID(ctx, id)
	if err != nil {
		return p, err
	}
	if p.Kind == "cafe" {
		return p, ErrPlein
	}
	if state == "" {
		state = p.State
	}
	if err := validPlein(in); err != nil || (state != p.State && (state != PleinOpen && state != PleinClosed || (p.State != PleinOpen && p.State != PleinClosed))) {
		return p, ErrPlein
	}
	var changes []string
	if in.Title != p.Title {
		changes = append(changes, "titel gewijzigd van “"+p.Title+"” naar “"+in.Title+"”")
	}
	if in.About != p.About {
		switch {
		case in.About == "":
			changes = append(changes, "omschrijving weggehaald")
		case p.About == "":
			changes = append(changes, "omschrijving: “"+in.About+"”")
		default:
			changes = append(changes, "omschrijving gewijzigd van “"+p.About+"” naar “"+in.About+"”")
		}
	}
	if in.Kind != p.Kind || in.Region != p.Region {
		changes = append(changes, "soort gewijzigd naar "+strings.TrimSpace(in.Kind+" "+in.Region))
	}
	if in.Audience != p.Audience {
		changes = append(changes, "voor "+in.Audience+" (was "+p.Audience+")")
	}
	if state != p.State {
		changes = append(changes, map[bool]string{true: "gesloten", false: "weer geopend"}[state == PleinClosed])
	}
	if len(changes) == 0 {
		return p, nil
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE pleinen SET title = ?, about = ?, kind = ?, region = ?, audience = ?, state = ? WHERE id = ?`,
			in.Title, in.About, in.Kind, in.Region, in.Audience, state, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET title = ? WHERE space_id = ? AND kind='channel'`, in.Title, p.space); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE spaces SET name = ? WHERE id = ?`, in.Title, p.space); err != nil {
			return err
		}
		detail := strings.Join(changes, "; ")
		if err := s.logPlein(ctx, tx, id, a.Account, a.Name, "bijgewerkt", 0, detail, ""); err != nil {
			return err
		}
		if audit {
			return s.logTx(ctx, tx, a, "plein-update", in.Title, detail)
		}
		return nil
	})
	if err != nil {
		return p, err
	}
	return s.PleinByID(ctx, id)
}

// JoinPlein: the person joins (or leaves) a plein they can see.
func (s *Store) JoinPlein(ctx context.Context, m Member, id int64, on bool) error {
	p, err := s.Plein(ctx, m, id)
	if err != nil {
		return err
	}
	// For the Cafe this controls notifications only. Membership is implicit.
	if p.Kind == "cafe" {
		if on {
			_, err = s.DB.ExecContext(ctx, "DELETE FROM cafe_mutes WHERE account_id=?", m.Account)
		} else {
			err = s.tx(ctx, func(tx *sql.Tx) error {
				if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO cafe_mutes VALUES(?)", m.Account); err != nil {
					return err
				}
				_, err := tx.ExecContext(ctx, `DELETE FROM plein_held WHERE kind!='check-topic' AND account_id=? AND conversation_id IN
                    (SELECT id FROM conversations WHERE space_id=?)`, m.Account, p.space)
				return err
			})
		}
		return err
	}
	if on {
		_, err = s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO plein_joins(plein_id, account_id, joined_at) VALUES (?,?,?)`, id, m.Account, nowMS())
	} else {
		_, err = s.DB.ExecContext(ctx, `DELETE FROM plein_joins WHERE plein_id = ? AND account_id = ?`, id, m.Account)
	}
	return err
}

// addModerator accepts a current profile, never a caller-supplied account id.
func addModerator(ctx context.Context, tx *sql.Tx, id, profile int64) (string, error) {
	var name string
	err := tx.QueryRowContext(ctx, `INSERT OR IGNORE INTO forum_moderators(plein_id,person,profile,label)
 SELECT ?,person,profile,name FROM forum_people WHERE profile=? RETURNING label`, id, profile).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrPlein
	}
	return name, err
}

// SetPleinModerators atomically replaces the roster with one to five
// distinct people. The Café may have none: beheer moderates it then, and
// only an admin chooses its moderators (server/pleinreports.go).
func (s *Store) SetPleinModerators(ctx context.Context, a Actor, id int64, members []int64) (Plein, error) {
	p, err := s.PleinByID(ctx, id)
	if err != nil {
		return p, err
	}
	least := 1
	if p.Kind == "cafe" {
		least = 0
	}
	if len(members) < least || len(members) > 5 {
		return p, ErrPlein
	}
	names := []string{}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "DELETE FROM forum_moderators WHERE plein_id=?", id); err != nil {
			return err
		}
		for _, mid := range members {
			name, err := addModerator(ctx, tx, id, mid)
			if err != nil {
				return err
			}
			names = append(names, name)
		}
		if _, err := tx.ExecContext(ctx, "UPDATE pleinen SET offer_profile=NULL,offered_to=NULL,offer_member=NULL,offer_by='',offer_at=NULL WHERE id=?", id); err != nil {
			return err
		}
		return s.logPlein(ctx, tx, id, a.Account, a.Name, "moderatoren", 0, strings.Join(names, ", "), "")
	})
	if err != nil {
		return p, err
	}
	return s.PleinByID(ctx, id)
}

// SetPleinSlow sets slow mode (seconds between posts per person).
func (s *Store) SetPleinSlow(ctx context.Context, a Actor, id int64, secs int) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE pleinen SET slow_secs = ? WHERE id = ?`, secs, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return s.logPlein(ctx, tx, id, a.Account, a.Name, "slow", 0, strconv.Itoa(secs), "")
	})
}

// HidePleinMessage hides (or shows again) a message of plein id, with a
// reason the author sees. The log keeps what it said.
func (s *Store) HidePleinMessage(ctx context.Context, a Actor, id, msg int64, hide bool, reason string, publishReason bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var body, card string
		var deleted bool
		err := tx.QueryRowContext(ctx, `SELECT m.body, m.card_json, m.deleted FROM messages m JOIN conversations c ON c.id = m.conversation_id
			JOIN pleinen p ON p.space_id = c.space_id WHERE m.id = ? AND p.id = ?`, msg, id).Scan(&body, &card, &deleted)
		if err != nil || deleted {
			return ErrNotFound
		}
		at := nowMS()
		action := "verborgen"
		if hide {
			// Only publish reasons written with the reader disclosure.
			if publishReason {
				action = "bericht verborgen"
			}
			_, err = tx.ExecContext(ctx, `UPDATE messages SET hidden_at = ?, hidden_reason = ?, updated_at = ? WHERE id = ?`, at, reason, at, msg)
		} else {
			action, reason = "teruggezet", ""
			_, err = tx.ExecContext(ctx, `UPDATE messages SET hidden_at = NULL, hidden_reason = '', updated_at = ? WHERE id = ?`, at, msg)
		}
		if err != nil {
			return err
		}
		if hide {
			tx.ExecContext(ctx, `DELETE FROM notices WHERE message_id = ?`, msg)
			tx.ExecContext(ctx, `DELETE FROM scene_notices WHERE message_id = ?`, msg)
			tx.ExecContext(ctx, `DELETE FROM plein_held WHERE message_id = ?`, msg)
		}
		snap := body
		if card != "" {
			snap += "\n[kaart] " + card
		}
		return s.logPlein(ctx, tx, id, a.Account, a.Name, action, msg, reason, snap)
	})
}

// PleinLogEntry is one line of a plein's moderation log.
type PleinLogEntry struct {
	ID       int64  `json:"id"`
	Plein    int64  `json:"plein"`
	At       int64  `json:"at"`
	Actor    string `json:"actor"`
	Action   string `json:"action"`
	Message  int64  `json:"message,omitempty"`
	Reason   string `json:"reason,omitempty"`
	Snapshot string `json:"snapshot,omitempty"`
}

func (s *Store) logPlein(ctx context.Context, q queryer, id, acct int64, name, action string, msg int64, reason, snap string) error {
	_, err := q.ExecContext(ctx, `INSERT INTO plein_log(plein_id, at, actor_account, actor_name, action, message_id, reason, snapshot) VALUES (?,?,?,?,?,?,?,?)`,
		id, nowMS(), nullable(acct), name, action, nullable(msg), reason, snap)
	return err
}

// PleinLog lists plein id's log (id 0: every plein), newest first.
func (s *Store) PleinLog(ctx context.Context, id int64, limit int) ([]PleinLogEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, plein_id, at, actor_name, action, coalesce(message_id, 0), reason, snapshot FROM plein_log
		WHERE ?1 = 0 OR plein_id = ?1 ORDER BY id DESC LIMIT ?2`, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PleinLogEntry{}
	for rows.Next() {
		var e PleinLogEntry
		if err := rows.Scan(&e.ID, &e.Plein, &e.At, &e.Actor, &e.Action, &e.Message, &e.Reason, &e.Snapshot); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// LogPleinPost records a post (or a refused one) in the plein's log.
func (s *Store) LogPleinPost(ctx context.Context, id int64, m Member, action string, msg int64, detail string) {
	s.logPlein(ctx, s.DB, id, m.Account, m.DisplayName+" · "+m.Workspace.Name, action, msg, detail, "")
}

// LastPleinPost: when the person (any hat) last posted in conversation conv (unix ms, 0: never).
func (s *Store) LastPleinPost(ctx context.Context, conv, acct int64) int64 {
	var at sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT max(created_at) FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE space_id=(SELECT space_id FROM conversations WHERE id=?)) AND author_account = ?`, conv, acct).Scan(&at)
	return at.Int64
}

// PromoSince: band ws posted a promo card in conversation conv after since (unix ms).
func (s *Store) PromoSince(ctx context.Context, conv, ws, since int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE space_id=(SELECT space_id FROM conversations WHERE id=?)) AND workspace_id = ? AND deleted = 0 AND created_at > ?
		AND card_json != '' AND json_extract(card_json, '$.promo') = 1)`, conv, ws, since).Scan(&ok)
	return ok
}

// MusicianAccounts: every account Musician says yes to (a lid or invaller in
// any band, or a Muzikantkaart that is on), the people who may read the
// pleinen whichever band tab they have open, also in no band (the home).
func (s *Store) MusicianAccounts(ctx context.Context) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT account_id FROM members WHERE removed_at IS NULL AND tier IN ('lid', 'invaller') AND account_id IS NOT NULL
		UNION SELECT account_id FROM musician_cards WHERE shown = 1`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out = append(out, id)
		}
	}
	return out
}

// ---------- quiet hours and the digest ----------

// PleinPrefs: account-wide quiet hours and the pleinen section of the weekly overview.
type PleinPrefs struct {
	Quiet  bool   `json:"quiet"`
	From   int    `json:"from"` // hour, local
	To     int    `json:"to"`
	TZ     int    `json:"tz"` // minutes east of UTC
	Digest bool   `json:"digest"`
	Zone   string `json:"zone,omitempty"` // named browser zone for daylight-saving changes
}

// DefaultPleinPrefs are the prefs of someone who never set them.
var DefaultPleinPrefs = PleinPrefs{Quiet: true, From: 23, To: 9, TZ: 60, Zone: "Europe/Amsterdam"}

func (s *Store) PleinPrefsOf(ctx context.Context, acct int64) PleinPrefs {
	p := DefaultPleinPrefs
	s.DB.QueryRowContext(ctx, `SELECT quiet, quiet_from, quiet_to, tz_min, digest,quiet_zone FROM plein_prefs WHERE account_id = ?`, acct).Scan(&p.Quiet, &p.From, &p.To, &p.TZ, &p.Digest, &p.Zone)
	return p
}

func (s *Store) PutPleinPrefs(ctx context.Context, acct int64, p PleinPrefs) error {
	return s.tx(ctx, func(tx *sql.Tx) error { return putQuiet(ctx, tx, acct, p) })
}

func putQuiet(ctx context.Context, tx *sql.Tx, acct int64, p PleinPrefs) error {
	if p.From < 0 || p.From > 23 || p.To < 0 || p.To > 23 || p.TZ < -14*60 || p.TZ > 14*60 {
		return ErrPlein
	}
	if len(p.Zone) > 80 {
		return ErrPlein
	}
	if p.Zone != "" {
		if _, err := time.LoadLocation(p.Zone); err != nil {
			p.Zone = ""
		} // retain offset on servers without a zone database
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO plein_prefs(account_id, quiet, quiet_from, quiet_to, tz_min, digest,quiet_zone) VALUES (?,?,?,?,?,?,?)
		ON CONFLICT(account_id) DO UPDATE SET quiet = excluded.quiet, quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, tz_min = excluded.tz_min, digest = excluded.digest,quiet_zone=excluded.quiet_zone`,
		acct, p.Quiet, p.From, p.To, p.TZ, p.Digest, p.Zone)
	return err
}

// Location is the clock shared by in-app, push and email delivery.
func (p PleinPrefs) Location() *time.Location {
	if p.Zone != "" {
		if loc, err := time.LoadLocation(p.Zone); err == nil {
			return loc
		}
	}
	return time.FixedZone("", p.TZ*60)
}

// QuietUntil: when the quiet hours of p around t end (zero: not quiet at t).
func QuietUntil(p PleinPrefs, t time.Time) time.Time {
	if !p.Quiet || p.From == p.To {
		return time.Time{}
	}
	loc := p.Location()
	l := t.In(loc)
	h := l.Hour()
	in := (p.From > p.To && (h >= p.From || h < p.To)) || (p.From < p.To && h >= p.From && h < p.To)
	if !in {
		return time.Time{}
	}
	end := time.Date(l.Year(), l.Month(), l.Day(), p.To, 0, 0, 0, loc)
	if !end.After(l) {
		end = end.AddDate(0, 0, 1)
	}
	return end
}

// NotifyPlein: mentions of people who wrote here and a reply to someone's
// message, in the person's own bell (a plein is the person's, not a band's).
// In the receiver's quiet hours the notice is held until they end. No
// @iedereen (refused before this). Returns who got a notice now.
func (s *Store) NotifyPlein(ctx context.Context, m Member, c Conv, msg Message, people []Person, now time.Time) Told {
	targets := map[int64]string{} // account → kind
	if rows, err := s.DB.QueryContext(ctx, "SELECT account_id FROM topic_follows WHERE conversation_id=? AND following=1", c.ID); err == nil {
		for rows.Next() {
			var acct int64
			if rows.Scan(&acct) == nil {
				targets[acct] = "reply"
			}
		}
		rows.Close()
	}
	for _, id := range Mentions(msg.Body, people) {
		if a := s.liveAccount(ctx, id); a != 0 {
			targets[a] = "mention"
		}
	}
	if msg.Parent != 0 {
		var author sql.NullInt64
		s.DB.QueryRowContext(ctx, `SELECT author_account FROM messages WHERE id = ?`, msg.Parent).Scan(&author)
		if author.Valid {
			if _, ok := targets[author.Int64]; !ok {
				targets[author.Int64] = "reply"
			}
		}
	}
	me := s.accountOf(ctx, m)
	if !msg.AsBand {
		if inviter := s.firstPostInviter(ctx, me, msg.ID); inviter != 0 {
			targets[inviter] = "first-post"
		}
	}
	return s.sendPleinNotices(ctx, c, msg.ID, m.ID, me, targets, now)
}

func (s *Store) sendPleinNotices(ctx context.Context, c Conv, msg, by, me int64, targets map[int64]string, now time.Time) Told {
	var out Told
	for acct, kind := range targets {
		if acct == 0 {
			continue
		}
		var muted bool
		if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM cafe_mutes u JOIN cafe f JOIN pleinen p ON p.id=f.plein_id
            JOIN conversations c ON c.space_id=p.space_id WHERE u.account_id=? AND c.id=?)`, acct, c.ID).Scan(&muted); err != nil || muted {
			continue
		}
		if acct == me {
			continue
		}
		if ok, _ := s.CanSeeConversation(ctx, &c, s.personViewer(ctx, acct)); !ok {
			continue
		}
		if until := QuietUntil(s.PleinPrefsOf(ctx, acct), now); !until.IsZero() {
			s.DB.ExecContext(ctx, `INSERT INTO plein_held(account_id, kind, conversation_id, message_id, by_member, created_at, release_at) VALUES (?,?,?,?,?,?,?)`,
				acct, kind, c.ID, msg, nullable(by), now.UnixMilli(), until.UnixMilli())
			continue
		}
		if s.addAccountNotice(ctx, acct, kind, c.ID, msg) {
			out.Accounts = append(out.Accounts, acct)
		}
	}
	return out
}

// liveAccount: the account of member id while it is in its band (0 otherwise).
func (s *Store) liveAccount(ctx context.Context, id int64) int64 {
	var acct int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(account_id, 0) FROM members WHERE id = ? AND removed_at IS NULL`, id).Scan(&acct)
	return acct
}

// ReleaseHeld delivers held plein notices whose quiet hours are over.
// Returns the people who got one.
func (s *Store) ReleaseHeld(ctx context.Context, now time.Time) Told {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, coalesce(account_id, 0), kind, coalesce(conversation_id, 0), coalesce(message_id, 0) FROM plein_held WHERE release_at <= ?`, now.UnixMilli())
	if err != nil {
		return Told{}
	}
	type held struct {
		id, acct, conv, msg int64
		kind                string
	}
	var hs []held
	for rows.Next() {
		var h held
		if rows.Scan(&h.id, &h.acct, &h.kind, &h.conv, &h.msg) == nil {
			hs = append(hs, h)
		}
	}
	rows.Close()
	var out Told
	for _, h := range hs {
		res, err := s.DB.ExecContext(ctx, `DELETE FROM plein_held WHERE id = ?`, h.id)
		if err != nil {
			continue
		}
		if n, _ := res.RowsAffected(); n == 0 {
			continue // another request delivered it
		}
		if h.kind == "check-topic" {
			told := s.unansweredTopic(ctx, h.conv, h.msg, h.acct, now)
			out.Accounts = append(out.Accounts, told.Accounts...)
			continue
		}
		if s.addAccountNotice(ctx, h.acct, h.kind, h.conv, h.msg) {
			out.Accounts = append(out.Accounts, h.acct)
		}
	}
	return out
}

// DigestLine is one topic that moved: its newest post by someone else.
type DigestLine struct {
	Topic int64  `json:"topic,omitempty"` // the topic (0: the plein's own conversation)
	Title string `json:"title,omitempty"` // the topic's title
	By    string `json:"by"`              // "Naam · Band" or the band
	Text  string `json:"text"`            // the first line, at most 100 characters
}

// DigestPlein: a joined plein with something new this week, and a few lines of it.
type DigestPlein struct {
	ID    int64        `json:"id"`
	Title string       `json:"title"`
	Lines []DigestLine `json:"lines"`
}

// Digest: "deze week in je pleinen", the joined (and not muted) pleinen with
// posts by others in the last 7 days: per plein the three topics with the
// newest such post, one line each. Topics a blocked person started and posts
// by blocked people stay out, as in the topic list. No numbers.
func (s *Store) Digest(ctx context.Context, m Member, now time.Time) ([]DigestPlein, error) {
	ps, err := s.Pleinen(ctx, m)
	if err != nil {
		return nil, err
	}
	since := now.Add(-7 * 24 * time.Hour).UnixMilli()
	out := []DigestPlein{}
	for _, p := range ps {
		if !p.Joined || p.Muted {
			continue
		}
		rows, err := s.DB.QueryContext(ctx, `SELECT c.id, c.kind = 'topic', coalesce(c.title, ''), coalesce(mm.display_name, x.author_label, ''), coalesce(w.name, ''), x.as_band, x.body
			FROM conversations c
			JOIN messages x ON x.id = (SELECT max(y.id) FROM messages y WHERE y.conversation_id = c.id AND y.deleted = 0 AND y.hidden_at IS NULL AND y.mod_hidden = 0
				AND y.created_at > ?2 AND y.body != '' AND coalesce(y.author_account, 0) != ?3
				AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE b.account_id = ?3 AND b.blocked_member = y.author_id))
			LEFT JOIN members mm ON mm.id = x.author_id LEFT JOIN workspaces w ON w.id = coalesce(x.workspace_id, mm.workspace_id)
			WHERE c.space_id = ?1 AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE b.account_id = ?3 AND b.blocked_member = c.created_by)
			ORDER BY x.id DESC LIMIT 3`, p.space, since, m.Account)
		if err != nil {
			return nil, err
		}
		d := DigestPlein{ID: p.ID, Title: p.Title, Lines: []DigestLine{}}
		for rows.Next() {
			var conv int64
			var topic, asBand bool
			var title, name, band, body string
			if err := rows.Scan(&conv, &topic, &title, &name, &band, &asBand, &body); err != nil {
				rows.Close()
				return nil, err
			}
			l := DigestLine{By: name}
			if topic {
				l.Topic, l.Title = conv, title
			}
			if band != "" {
				l.By += " · " + band
			}
			if asBand {
				l.By = band
			}
			l.Text, _, _ = strings.Cut(strings.TrimSpace(body), "\n")
			if r := []rune(l.Text); len(r) > 100 {
				l.Text = string(r[:100]) + "…"
			}
			d.Lines = append(d.Lines, l)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		if len(d.Lines) > 0 {
			out = append(out, d)
		}
	}
	return out, nil
}

// ---------- takes in the hub ----------

// SetHubTake puts a published take of band ws in the hub (or takes it out).
func (s *Store) SetHubTake(ctx context.Context, ws, rec, by int64, on bool) error {
	var err error
	if on {
		_, err = s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO hub_takes(recording_id, workspace_id, by_member, at) VALUES (?,?,?,?)`, rec, ws, nullable(by), nowMS())
	} else {
		_, err = s.DB.ExecContext(ctx, `DELETE FROM hub_takes WHERE recording_id = ? AND workspace_id = ?`, rec, ws)
	}
	return err
}

// IsHubTake: band ws put recording rec in the hub.
func (s *Store) IsHubTake(ctx context.Context, ws, rec int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM hub_takes WHERE recording_id = ? AND workspace_id = ?)`, rec, ws).Scan(&ok)
	return ok
}

// HubTakes lists the recordings band ws put in the hub, newest first.
func (s *Store) HubTakes(ctx context.Context, ws int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT recording_id FROM hub_takes WHERE workspace_id = ? ORDER BY at DESC`, ws)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out = append(out, id)
		}
	}
	return out
}

// ArchiveRegion moves the original conversations, preserving message ids,
// moderation and read marks. Never expose a proposal or a rejected plein.
func (s *Store) ArchiveRegion(ctx context.Context, a Actor, id int64, raw, region, label string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var old, space, forum int64
		err := tx.QueryRowContext(ctx, `SELECT p.space_id,c.space_id,c.id FROM pleinen p JOIN cafe f JOIN pleinen c ON c.id=f.plein_id
            WHERE p.id=? AND p.kind='regio' AND p.region=? AND p.state IN ('open','gesloten') AND p.id NOT IN (SELECT plein_id FROM cafe_archives)`, id, raw).Scan(&old, &space, &forum)
		if err != nil {
			return ErrPlein
		}
		if _, err = tx.ExecContext(ctx, `UPDATE conversations SET kind='topic',space_id=?,plein_id=?,topic_region=?,topic_pin=0,
            title=CASE WHEN kind='channel' THEN ? ELSE title END,archived_at=?
            WHERE space_id=? AND kind IN ('channel','topic')`, space, forum, region, "Archief: chat "+label, nowMS(), old); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "UPDATE pleinen SET state='gesloten' WHERE id=?", id); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO cafe_archives VALUES(?)", id); err != nil {
			return err
		}
		return s.logPlein(ctx, tx, id, a.Account, a.Name, "archief", 0, label, "")
	})
}

// ModeratorChoices only adds participants who posted in their own name and
// people who already share the viewer's band. Never list the other bands.
func (s *Store) ModeratorChoices(ctx context.Context, p Plein, m Member) ([]PleinPerson, error) {
	choices, err := s.PleinCandidates(ctx, p, m.Account)
	if err != nil {
		return nil, err
	}
	if Full(m.Tier) {
		more, err := s.forumPeople(ctx, m.Workspace.ID)
		if err != nil {
			return nil, err
		}
		choices = append(choices, more...)
	}
	return append(choices, p.Moderators...), nil
}

func (s *Store) AdminForumPeople(ctx context.Context) ([]PleinPerson, error) {
	return s.forumPeople(ctx, 0)
}
func (s *Store) forumPeople(ctx context.Context, ws int64) ([]PleinPerson, error) {
	rows, err := s.DB.QueryContext(ctx, "SELECT profile,name,band FROM forum_people WHERE ?1=0 OR workspace=?1 ORDER BY name COLLATE NOCASE,profile", ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PleinPerson{}
	for rows.Next() {
		var p PleinPerson
		if err := rows.Scan(&p.ID, &p.Name, &p.Band); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
