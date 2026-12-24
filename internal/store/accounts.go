package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
)

// One person, several bands (docs/BANDS.md). An account holds the login,
// recovery, devices, settings and picture; a member is the account in one band.
// Nothing here is ever sent to other members: they only see member ids.

// MyBand is one of the account's bands, for the band chip menu.
type MyBand struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Slug       string `json:"slug"`
	Logo       int64  `json:"logo,omitempty"`
	Member     int64  `json:"member"`
	Instrument string `json:"instrument,omitempty"` // this band's instrument ('' = the account's)
	Unread     int    `json:"unread"`               // unread notices in this band
	Tier       string `json:"tier"`                 // my tier there (lid | invaller | aanhang | wacht)
	Coach      bool   `json:"coach,omitempty"`      // the coach label on the invaller tier (coach.go)
}

// Bands lists the account's bands, oldest membership first.
func (s *Store) Bands(ctx context.Context, acct int64) ([]MyBand, error) {
	return s.cells().bands(ctx, acct)
}

func (s localCells) bands(ctx context.Context, acct int64) ([]MyBand, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, coalesce(w.slug, ''), coalesce(l.updated_at, 0), m.id, m.instrument,
		(SELECT count(*) FROM notices n WHERE n.member_id = m.id AND n.read_at IS NULL AND n.kind NOT IN ('crew','reminder','plan','takes')), m.tier,
        EXISTS(SELECT 1 FROM notices n WHERE n.member_id=m.id AND n.read_at IS NULL AND n.kind IN ('crew','reminder','plan')), m.coach
		FROM members m JOIN workspaces w ON w.id = m.workspace_id LEFT JOIN workspace_logos l ON l.workspace_id = w.id
		WHERE m.account_id = ? AND m.removed_at IS NULL ORDER BY m.id`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MyBand{}
	var check []int
	for rows.Next() {
		var actions bool
		var b MyBand
		if err := rows.Scan(&b.ID, &b.Name, &b.Slug, &b.Logo, &b.Member, &b.Instrument, &b.Unread, &b.Tier, &actions, &b.Coach); err != nil {
			return nil, err
		}
		if actions {
			check = append(check, len(out))
		}
		out = append(out, b)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// Answering or closing a question can invalidate a previously unread
	// notice. Keep the badge consistent with the bell, including on other hats.
	for _, i := range check {
		b := &out[i]
		m := Member{ID: b.Member, Workspace: Workspace{ID: b.ID}, Tier: b.Tier, Account: acct}
		ns, err := s.notices(ctx, m, true)
		if err != nil {
			return nil, err
		}
		b.Unread += len(ns)
	}
	return out, nil
}

// AccountMembers returns the account's active members, each with its band.
func (s *Store) AccountMembers(ctx context.Context, acct int64) ([]Member, error) {
	return s.cells().accountMembers(ctx, acct)
}

func (s localCells) accountMembers(ctx context.Context, acct int64) ([]Member, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, w.id, w.name, coalesce(w.slug, ''), m.tier FROM members m
		JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ? AND m.removed_at IS NULL ORDER BY m.id`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Member
	for rows.Next() {
		m := Member{Account: acct}
		if err := rows.Scan(&m.ID, &m.DisplayName, &m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug, &m.Tier); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// SetInstrument sets the member's instrument in this band (” = the account's).
func (s *Store) SetInstrument(ctx context.Context, member int64, inst string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE members SET instrument = ? WHERE id = ?`, inst, member)
	return err
}

// Instrument is the member's instrument in its band (” = the account's).
func (s *Store) Instrument(ctx context.Context, member int64) string {
	var v string
	s.DB.QueryRowContext(ctx, `SELECT instrument FROM members WHERE id = ?`, member).Scan(&v)
	return v
}

// CreateBand starts a new band with the account as its first member.
// allowed puts it on the allowlist (its starter is in an allowed band).
func (s *Store) CreateBand(ctx context.Context, acct int64, name, display string, allowed bool) (Member, error) {
	ws, err := s.CreateWorkspace(ctx, name)
	if err != nil {
		return Member{}, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET created_by_account = ?, allowed = ? WHERE id = ?`, acct, allowed, ws); err != nil {
		return Member{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Member{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO members(workspace_id, display_name, account_id) VALUES (?,?,?)`, ws, display, acct)
	if err != nil {
		return Member{}, err
	}
	id, _ := res.LastInsertId()
	if err := copyAvatar(ctx, tx, acct, id); err != nil {
		return Member{}, err
	}
	if err := tx.Commit(); err != nil {
		return Member{}, err
	}
	m := Member{ID: id, DisplayName: display, Account: acct}
	err = s.DB.QueryRowContext(ctx, `SELECT id, name, slug FROM workspaces WHERE id = ?`, ws).Scan(&m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug)
	return m, err
}

// ResolveBand tells which of the account's bands holds a song, setlist or
// planner event (old URLs without /b/{slug}). Another band's object and a
// missing one are the same ErrNotFound.
func (s *Store) ResolveBand(ctx context.Context, acct int64, kind string, id int64) (string, error) {
	table := map[string]string{"song": "songs", "setlist": "setlists", "event": "events"}[kind]
	if table == "" {
		return "", ErrNotFound
	}
	extra := ""
	if kind == "song" {
		extra = " AND x.deleted_at IS NULL"
	}
	var slug string
	err := s.DB.QueryRowContext(ctx, `SELECT w.slug FROM `+table+` x JOIN workspaces w ON w.id = x.workspace_id
		JOIN members m ON m.workspace_id = x.workspace_id AND m.account_id = ? AND m.removed_at IS NULL
		WHERE x.id = ?`+extra, acct, id).Scan(&slug)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return slug, err
}

// MyEvent is a planner event of one of the account's bands, for the
// person's own combined agenda (never shown to a band).
type MyEvent struct {
	Source  string `json:"source,omitempty"`
	Request int64  `json:"request,omitempty"`
	Tier    string `json:"tier,omitempty"`
	ID      int64  `json:"id"`
	Day     string `json:"day"`
	Part    string `json:"part"`
	Kind    string `json:"kind"`
	Start   string `json:"start,omitempty"`
	Place   string `json:"place,omitempty"`
	Band    string `json:"band"`
	Slug    string `json:"slug"`
	State   string `json:"state"` // voorstel | optie | bevestigd | geschrapt
	// Setlist: the linked setlist, only on a lid's or invaller's own band event
	// (the start page's Straks links to it).
	Setlist     int64  `json:"setlist,omitempty"`
	SetlistName string `json:"setlist_name,omitempty"`
	// Waits: the event needs the lid's or invaller's answer (askOpen, the
	// one rule; Straks says "nog jouw antwoord" and opens the day sheet).
	Waits bool `json:"waits,omitempty"`
	// Asked: the date asks this person (askedRule: a lid; an invaller in
	// its line-up or up to their end date; never a coach or aanhang),
	// answered or not. Ik → Agenda counts clashes only between such dates
	// (G26 Q4, S93).
	Asked bool `json:"asked,omitempty"`
	// ReadOnly: that band takes no changes now (set by the start page for a
	// date that waits): Straks's Kom je? draws no Kan / Kan niet (S49).
	ReadOnly bool `json:"readonly,omitempty"`
	// Since: set by the start page while an appointment of today is under
	// way (from its start for its window): the clock time it began (S60).
	Since string `json:"since,omitempty"`
	// Covers: set by the start page on a date that waits when its day part
	// holds two or more live band dates (S96 B5): availability is per day
	// part, so one answer covers them all; Straks's Kom je? names them.
	Covers []Covered `json:"covers,omitempty"`
}

// Covered is one band date an answer covers (MyEvent.Covers).
type Covered struct {
	ID    int64  `json:"id"`
	Kind  string `json:"kind"`
	Start string `json:"start,omitempty"`
	State string `json:"state"`
}

func (s localCells) bandAgenda(ctx context.Context, acct int64, from, to, today string) ([]MyEvent, error) {
	askFrom, askTo, _ := AskWindow(today)
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.day, e.part, e.kind, coalesce(e.start, ''), e.place, w.name, coalesce(w.slug, ''), e.state,m.tier,
		CASE WHEN m.tier IN ('lid', 'invaller') THEN coalesce(l.id, 0) ELSE 0 END, CASE WHEN m.tier IN ('lid', 'invaller') THEN coalesce(l.name, '') ELSE '' END,
		m.tier IN ('lid', 'invaller') AND `+strings.Replace(askOpen, "am.id = ?", "am.id = m.id", 1)+`,
		`+askedOf("m")+`
		FROM events e JOIN workspaces w ON w.id = e.workspace_id
		JOIN members m ON m.workspace_id = e.workspace_id AND m.account_id = ? AND m.removed_at IS NULL
		LEFT JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.day BETWEEN ? AND ? AND (m.tier IN ('lid', 'invaller') OR m.tier = 'aanhang' AND e.kind = 'optreden' AND e.state = 'bevestigd') ORDER BY e.day, e.part = 'avond', e.start, w.name, w.slug, e.id`, append(s.askArgs(askFrom, askTo), acct, from, to)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MyEvent{}
	for rows.Next() {
		var a MyEvent
		if err := rows.Scan(&a.ID, &a.Day, &a.Part, &a.Kind, &a.Start, &a.Place, &a.Band, &a.Slug, &a.State, &a.Tier, &a.Setlist, &a.SetlistName, &a.Waits, &a.Asked); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// AgendaAsk is the link to one answer on the account's own agenda.
// No location, setlist, member identifier or planner details are needed.
type AgendaAsk struct {
	ID    int64  `json:"id"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Kind  string `json:"kind"`
	Start string `json:"start,omitempty"`
	Slug  string `json:"slug"`
	Band  string `json:"band"`
}

// MyOpenAgenda follows the same membership, audience and askOpen predicate
// as MyAgenda. Only a band appointment can ask, never a Scene RSVP or a
// guest job. One answer covers all events in a day part in that band.
func (s *Store) MyOpenAgenda(ctx context.Context, acct int64, today string) ([]AgendaAsk, error) {
	from, to, err := AskWindow(today)
	if err != nil {
		return nil, err
	}
	events, err := s.cells().bandAgenda(ctx, acct, from, to, today)
	if err != nil {
		return nil, err
	}
	type slot struct{ slug, day, part string }
	seen := map[slot]bool{}
	out := []AgendaAsk{}
	for _, e := range events {
		key := slot{e.Slug, e.Day, e.Part}
		if e.Waits && e.Slug != "" && !seen[key] {
			seen[key] = true
			out = append(out, AgendaAsk{ID: e.ID, Day: e.Day, Part: e.Part, Kind: e.Kind, Start: e.Start, Slug: e.Slug, Band: e.Band})
		}
	}
	return out, nil
}

// MyAgenda lists the events of all the account's bands between from and to
// (YYYY-MM-DD, inclusive), by day.
func (s *Store) MyAgenda(ctx context.Context, acct int64, from, to string) ([]MyEvent, error) {
	out, err := s.cells().bandAgenda(ctx, acct, from, to, time.Now().Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	// Only the account's own accepted RSVPs. Never join through to a host's
	// private planner fields. A band member's own event wins over its RSVP.
	guests, err := s.DB.QueryContext(ctx, `SELECT e.id,e.day,e.part,se.hub_kind,coalesce(e.start,''),coalesce(w.name,e.host_name),e.state
 FROM events e LEFT JOIN workspaces w ON w.id=e.workspace_id
 JOIN social_events se ON se.event_id=e.id
 WHERE (e.owner_account=?1 OR e.id IN (SELECT event_id FROM event_rsvps WHERE account_id=?1 AND status='going')) AND e.day BETWEEN ?2 AND ?3`, acct, from, to)
	if err != nil {
		return nil, err
	}
	seen := map[int64]bool{}
	for _, a := range out {
		seen[a.ID] = true
	}
	for guests.Next() {
		a := MyEvent{Source: "scene"}
		if err := guests.Scan(&a.ID, &a.Day, &a.Part, &a.Kind, &a.Start, &a.Band, &a.State); err != nil {
			guests.Close()
			return nil, err
		}
		if !seen[a.ID] {
			out = append(out, a)
		}
	}
	if err := guests.Close(); err != nil {
		return nil, err
	}
	if err := guests.Err(); err != nil {
		return nil, err
	}
	qs, err := s.InvalQuestions(ctx, acct)
	if err != nil {
		return nil, err
	}
	for _, q := range qs {
		if q.Picked && q.Kind == "invaller" && q.Day >= from && q.Day <= to && q.EventKind != "" {
			out = append(out, MyEvent{Source: "invaller", Request: q.ID, Day: q.Day, Part: q.Part, Start: q.Start, Kind: q.Instrument, Place: q.Place, Band: q.Band, State: q.EventState})
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Day != b.Day {
			return a.Day < b.Day
		}
		if a.Part != b.Part {
			return a.Part == "middag"
		}
		return a.Start < b.Start
	})
	return out, nil
}

// BandNotice is a notice of one of the account's bands (the shared bell).
type BandNotice struct {
	Notice
	Home     string `json:"home"`      // the band it belongs to (name)
	HomeSlug string `json:"home_slug"` // and its URL name
}

// AccountNotices merges the notices of all the account's members, each
// checked against that member's own audience rule (Notices), newest first.
// One message that reached two of the person's members shows once.
func (s *Store) AccountNotices(ctx context.Context, acct int64) ([]BandNotice, error) {
	ms, err := s.AccountMembers(ctx, acct)
	if err != nil {
		return nil, err
	}
	out := []BandNotice{}
	seenMsg := map[int64]bool{}
	for _, m := range ms {
		ns, err := s.cells().Notices(ctx, m)
		if err != nil {
			return nil, err
		}
		for _, n := range ns {
			if n.Message != 0 {
				if seenMsg[n.Message] {
					continue
				}
				seenMsg[n.Message] = true
			}
			out = append(out, BandNotice{Notice: n, Home: m.Workspace.Name, HomeSlug: m.Workspace.Slug})
		}
	}
	scene, err := s.sceneNotices(ctx, acct) // social events (social.go)
	if err != nil {
		return nil, err
	}
	out = append(out, scene...)
	sort.SliceStable(out, func(i, j int) bool { return out[i].At > out[j].At })
	if len(out) > 60 {
		out = out[:60]
	}
	return out, nil
}

// SeenAccountNotices marks notices of any of the account's members read
// (ids; all when empty).
func (s *Store) SeenAccountNotices(ctx context.Context, acct int64, ids []int64) error {
	return s.cells().seenAccountNotices(ctx, acct, ids)
}

func (s localCells) seenAccountNotices(ctx context.Context, acct int64, ids []int64) error {
	const mine = `member_id IN (SELECT id FROM members WHERE account_id = ?)`
	// Reading a notice reads its conversation too (the Overleg dots), for the
	// member the notice was for: before the notices are marked.
	readConvs := func(where string, args ...any) error {
		_, err := s.DB.ExecContext(ctx, `INSERT INTO conversation_reads(member_id, conversation_id, seen_at)
			SELECT member_id, conversation_id, ? FROM notices WHERE read_at IS NULL AND conversation_id IS NOT NULL AND `+where+`
			ON CONFLICT(member_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, append([]any{nowMS()}, args...)...)
		return err
	}
	// The person's own conversations (a Gesprek, a plein): read by account.
	readOwn := func(where string, args ...any) error {
		_, err := s.DB.ExecContext(ctx, `INSERT INTO account_reads(account_id, conversation_id, seen_at)
			SELECT account_id, conversation_id, ? FROM scene_notices WHERE read_at IS NULL AND conversation_id IS NOT NULL AND `+where+`
			ON CONFLICT(account_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, append([]any{nowMS()}, args...)...)
		return err
	}
	if len(ids) == 0 {
		if err := readConvs(mine, acct); err != nil {
			return err
		}
		if err := readOwn(`account_id = ?`, acct); err != nil {
			return err
		}
		if _, err := s.DB.ExecContext(ctx, `UPDATE scene_notices SET read_at = ? WHERE read_at IS NULL AND account_id = ?`, nowMS(), acct); err != nil {
			return err
		}
		_, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE read_at IS NULL AND `+mine, nowMS(), acct)
		return err
	}
	for _, id := range ids {
		if id < 0 { // a scene notice (social.go), or one of the person's own conversations
			if err := readOwn(`account_id = ? AND id = ?`, acct, -id); err != nil {
				return err
			}
			if _, err := s.DB.ExecContext(ctx, `UPDATE scene_notices SET read_at = ? WHERE read_at IS NULL AND account_id = ? AND id = ?`, nowMS(), acct, -id); err != nil {
				return err
			}
			continue
		}
		// The same message reached several of my members: read is read everywhere.
		if err := readConvs(mine+` AND (id = ? OR message_id = (SELECT message_id FROM notices WHERE id = ? AND `+mine+`))`, acct, id, id, acct); err != nil {
			return err
		}
		if _, err := s.DB.ExecContext(ctx, `UPDATE notices SET read_at = ? WHERE read_at IS NULL AND `+mine+`
			AND (id = ? OR message_id = (SELECT message_id FROM notices WHERE id = ? AND `+mine+`))`, nowMS(), acct, id, id, acct); err != nil {
			return err
		}
	}
	return nil
}

// ---------- linking two accounts of one person ----------

// LinkCode makes a five-minute code with which another account (the same
// person, signed in elsewhere) takes this one over (Accounts koppelen).
func (s *Store) LinkCode(ctx context.Context, acct int64) (string, error) {
	code, h := NewToken()
	err := affected(s.DB.ExecContext(ctx, `UPDATE accounts SET link_hash = ?, link_until = unixepoch() + 300 WHERE id = ?`, h, acct))
	return code, err
}

// ErrSelf: linking an account with itself.
var ErrSelf = errors.New("same account")

// LinkWithCode folds the account that issued code into acct. ref is the
// session ref of the device that did it (its security notice is "mine").
func (s *Store) LinkWithCode(ctx context.Context, acct int64, code, ref string) ([]int64, error) {
	return s.link(ctx, acct, `SELECT id FROM accounts WHERE link_hash = ? AND link_until > unixepoch()`, HashToken(strings.TrimSpace(code)), ViaCode, ref)
}

// LinkWithPhrase folds the account whose recovery phrase this is into acct.
// The phrase is used up (the joined account keeps acct's own phrase).
func (s *Store) LinkWithPhrase(ctx context.Context, acct int64, phrase, ref string) ([]int64, error) {
	return s.link(ctx, acct, `SELECT id FROM accounts WHERE recovery_hash = ?`, recoveryHash(phrase), ViaPhrase, ref)
}

func (s *Store) link(ctx context.Context, into int64, find string, arg []byte, via, ref string) ([]int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var from int64
	if err := tx.QueryRowContext(ctx, find, arg).Scan(&from); errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	if from == into {
		return nil, ErrSelf
	}
	moved, err := linkTx(ctx, tx, into, from, via, ref)
	if err != nil {
		return nil, err
	}
	return moved, tx.Commit()
}

// LinkAccounts is the admin path (akkoord link-accounts): fold account from
// into account into without proof. Returns the members that were merged away.
// It is written to the admin log (actor a) and noticed on the account.
func (s *Store) LinkAccounts(ctx context.Context, a Actor, into, from int64) ([]int64, error) {
	if into == from {
		return nil, ErrSelf
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var n int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM accounts WHERE id IN (?, ?)`, into, from).Scan(&n)
	if n != 2 {
		return nil, ErrNotFound
	}
	moved, err := linkTx(ctx, tx, into, from, ViaAdmin, "")
	if err != nil {
		return nil, err
	}
	if err := s.logTx(ctx, tx, a, "link_accounts", fmt.Sprintf("account %d", into),
		fmt.Sprintf("account %d samengevoegd met account %d (%d plek(ken) in dezelfde band samengevoegd)", from, into, len(moved))); err != nil {
		return nil, err
	}
	return moved, tx.Commit()
}

// linkTx moves account from's members, devices and everything else of it
// to account into (foldAccountTx: nothing of either account is lost), then
// deletes from, which is empty by then (with its recovery phrase: the
// joined account keeps into's). Where both are in the same band, from's
// member is merged into into's (mergeMemberTx). A security notice on into
// says it happened and how (via). Returns the member ids merged away.
func linkTx(ctx context.Context, tx *sql.Tx, into, from int64, via, ref string) ([]int64, error) {
	type pair struct{ from, into int64 }
	var same []pair
	rows, err := tx.QueryContext(ctx, `SELECT f.id, t.id FROM members f JOIN members t ON t.workspace_id = f.workspace_id
		AND t.account_id = ? AND t.removed_at IS NULL WHERE f.account_id = ? AND f.removed_at IS NULL`, into, from)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var p pair
		if err := rows.Scan(&p.from, &p.into); err != nil {
			rows.Close()
			return nil, err
		}
		same = append(same, p)
	}
	rows.Close()
	for _, q := range []string{
		`UPDATE sessions SET account_id = ?1 WHERE account_id = ?2`,
		`UPDATE voicing_sheets SET owner_account = ?1 WHERE owner_account = ?2`,
		// The person's own conversations: read marks, notices and held notices.
		`INSERT INTO account_reads(account_id, conversation_id, seen_at, muted) SELECT ?1, conversation_id, seen_at, muted FROM account_reads WHERE account_id = ?2
			ON CONFLICT(account_id, conversation_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`,
		`UPDATE scene_notices SET account_id = ?1 WHERE account_id = ?2 AND conversation_id IS NOT NULL`,
		`UPDATE plein_held SET account_id = ?1 WHERE account_id = ?2`,
		`UPDATE passkeys SET account_id = ?1 WHERE account_id = ?2`, // the same person's authenticators keep working
		`INSERT OR IGNORE INTO account_settings(account_id, body_json, rev, updated_at) SELECT ?1, body_json, rev, updated_at FROM account_settings WHERE account_id = ?2`,
		`UPDATE accounts SET recovery_hash = NULL, link_hash = NULL WHERE id = ?2`,
	} {
		if _, err := tx.ExecContext(ctx, q, into, from); err != nil {
			return nil, err
		}
	}
	// A username and password: into keeps its own; without one it takes from's.
	var user, key, hash sql.NullString
	var at sql.NullInt64
	tx.QueryRowContext(ctx, `SELECT username, username_key, password_hash, password_at FROM accounts WHERE id = ?`, from).Scan(&user, &key, &hash, &at)
	if hash.Valid {
		if _, err := tx.ExecContext(ctx, `UPDATE accounts SET username = NULL, username_key = NULL, password_hash = NULL WHERE id = ?`, from); err != nil {
			return nil, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE accounts SET username = ?, username_key = ?, password_hash = ?, password_at = ? WHERE id = ? AND password_hash IS NULL`,
			user, key, hash, at, into); err != nil {
			return nil, err
		}
	}
	merged := []int64{}
	for _, p := range same {
		if err := mergeMemberTx(ctx, tx, p.from, p.into); err != nil {
			return nil, err
		}
		merged = append(merged, p.from)
	}
	// The rest (and removed ones, for history) become into's members.
	if _, err := tx.ExecContext(ctx, `UPDATE members SET account_id = ? WHERE account_id = ?`, into, from); err != nil {
		return nil, err
	}
	// One picture for all bands: the newest one wins.
	if _, err := tx.ExecContext(ctx, `INSERT INTO member_avatars(member_id, mime, bytes, updated_at)
		SELECT m.id, a.mime, a.bytes, a.updated_at FROM members m,
		(SELECT a.mime, a.bytes, a.updated_at FROM member_avatars a JOIN members o ON o.id = a.member_id WHERE o.account_id = ?1 ORDER BY a.updated_at DESC LIMIT 1) a
		WHERE m.account_id = ?1 AND m.removed_at IS NULL
		ON CONFLICT(member_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = excluded.updated_at`, into); err != nil {
		return nil, err
	}
	if err := moveOwnerTx(ctx, tx, from, into); err != nil {
		return nil, err
	}
	if err := foldAccountTx(ctx, tx, into, from); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM accounts WHERE id = ?`, from); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO account_alerts(account_id, kind, detail, session_ref, created_at) VALUES (?, 'accounts_linked', ?, ?, ?)`, into, via, nullable(ref), now()); err != nil {
		return nil, err
	}
	return merged, nil
}

// ---------- songs between bands ----------

// CopySong copies the head of song id (band of m) into band toWS, where the
// same account must be a member: a new, independent song with its own first
// revision by that member and its grips. Only the band name and the date are
// kept as its origin.
func (s *Store) CopySong(ctx context.Context, m Member, id, toWS int64) (SongDoc, error) {
	src, err := s.Song(ctx, m.Workspace.ID, id)
	if err != nil {
		return SongDoc{}, err
	}
	var to int64
	if err := s.DB.QueryRowContext(ctx, `SELECT id FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL`, m.Account, toWS).Scan(&to); err != nil {
		return SongDoc{}, ErrNotFound
	}
	return s.copySongInto(ctx, src, m.Workspace.Name, toWS, to)
}

func (s *Store) copySongInto(ctx context.Context, src SongDoc, fromBand string, toWS, author int64) (SongDoc, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return SongDoc{}, err
	}
	defer tx.Rollback()
	nid, err := createSong(ctx, tx, toWS, author, src.Body)
	if err != nil {
		return SongDoc{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET origin_band = ?, origin_at = unixepoch() WHERE id = ?`, fromBand, nid); err != nil {
		return SongDoc{}, err
	}
	if src.Sheet != nil {
		t := now()
		res, err := tx.ExecContext(ctx, `INSERT INTO voicing_sheets(workspace_id, song_id, name, body_json, created_at, updated_at) VALUES (?,?,'',?,?,?)`,
			toWS, nid, string(src.Sheet.Body), t, t)
		if err != nil {
			return SongDoc{}, err
		}
		sid, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE songs SET voicing_sheet_id = ? WHERE id = ?`, sid, nid); err != nil {
			return SongDoc{}, err
		}
		// The copy's first revision carries its grips too.
		if _, err := tx.ExecContext(ctx, `UPDATE revisions SET sheet_json = ? WHERE id = (SELECT head_revision_id FROM songs WHERE id = ?)`, string(src.Sheet.Body), nid); err != nil {
			return SongDoc{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return SongDoc{}, err
	}
	return s.Song(ctx, toWS, nid)
}

// moveOwnerTx hands what account from made to account into, before from
// goes (an account merge). Rows of from's members follow by trigger; this
// also covers rows whose member row is already gone.
func moveOwnerTx(ctx context.Context, tx *sql.Tx, from, into int64) error {
	for _, c := range db.OwnerColumns {
		if _, err := tx.ExecContext(ctx, `UPDATE `+c.Table+` SET `+c.Account+` = ? WHERE `+c.Account+` = ?`, into, from); err != nil {
			return err
		}
	}
	return nil
}
