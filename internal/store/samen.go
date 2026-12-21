package store

import (
	"context"
	"database/sql"
	"time"
)

// "Nog eens samen spelen?" (DESIGN §7.0.3, docs/SOCIAL.md §8.6).
// The day after an open jam or open rehearsal, each accepted player sees the
// people they shared a line-up with and may tick, privately, "Nog eens samen
// spelen". A tick is never shown, counted or exported to anyone but its
// maker; only when both ticked do both learn it ("Jullie willen allebei nog
// eens samen spelen") and may get in touch without a request step. A mutual
// pair later sees "Speelde al met je" next to each other in lists of people.
//
// Never between bandmates (they already play together), and a block
// either way (person or band) removes it all.

// SamenDays: how long a round stays tickable, from the day after the event.
const SamenDays = 14

// SamenWindow: the round of an event on day opens at 00:00 the next day
// (local time) and closes SamenDays days later.
func SamenWindow(day string) (opens, closes time.Time, ok bool) {
	d, err := time.ParseInLocation("2006-01-02", day, time.Local)
	if err != nil {
		return time.Time{}, time.Time{}, false
	}
	opens = d.AddDate(0, 0, 1)
	return opens, opens.AddDate(0, 0, SamenDays), true
}

// SamenOpen: is the round of an event on day tickable at now?
func SamenOpen(day string, now time.Time) bool {
	o, c, ok := SamenWindow(day)
	return ok && !now.Before(o) && now.Before(c)
}

// samenKind: the scene kinds with players (and so line-ups).
func samenKind(e SceneEvent) bool {
	return (e.Kind == "jam" || e.Kind == "open") && e.State != "geschrapt"
}

func (s *Store) nowTime() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// SamenGroups: who shared a line-up. With a line-up (the jam's suggested
// rows), each row is a group; without one (an open rehearsal, a jam without
// songs) everyone who played is one group. Pure; ids are RSVP ids.
func SamenGroups(rows []LineupRow, players []int64) [][]int64 {
	var out [][]int64
	for _, r := range rows {
		var g []int64
		for _, sl := range r.Slots {
			g = append(g, sl.Player)
		}
		if len(g) > 1 {
			out = append(out, g)
		}
	}
	if len(out) == 0 && len(players) > 1 {
		out = append(out, players)
	}
	return out
}

// PrepareSamen makes event e's round once its window opened: the pairs of
// people who shared a line-up, and a prompt notice for each person who has
// someone to tick. It returns who got a notice (nil when it was made
// before, is not due, or has nobody).
func (s *Store) PrepareSamen(ctx context.Context, e SceneEvent) ([]int64, error) {
	if !samenKind(e) || !SamenOpen(e.Day, s.nowTime()) {
		return nil, nil
	}
	var done bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM samen_rounds WHERE event_id = ?)`, e.ID).Scan(&done)
	if done {
		return nil, nil
	}
	rs, err := s.RSVPs(ctx, e.ID)
	if err != nil {
		return nil, err
	}
	byRSVP := map[int64]RSVP{}
	var players []int64
	for _, r := range rs {
		if r.Category == CatPlay && r.Status == "going" && r.ShowName && r.Musician {
			byRSVP[r.ID] = r
			players = append(players, r.ID)
		}
	}
	var rows []LineupRow
	if e.Kind == "jam" {
		if rows, err = s.Lineup(ctx, e); err != nil {
			return nil, err
		}
	}
	type pair struct{ a, am, b, bm int64 }
	pairs := map[[2]int64]pair{}
	for _, g := range SamenGroups(rows, players) {
		for i, x := range g {
			for _, y := range g[i+1:] {
				p, q := byRSVP[x], byRSVP[y]
				if p.Account == 0 || q.Account == 0 || p.Account == q.Account {
					continue
				}
				if p.Account > q.Account {
					p, q = q, p
				}
				k := [2]int64{p.Account, q.Account}
				if _, ok := pairs[k]; ok {
					continue
				}
				if s.SharesBand(ctx, p.Account, q.Account) {
					continue
				}
				pairs[k] = pair{p.Account, p.Member, q.Account, q.Member}
			}
		}
	}
	var fresh bool
	err = s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO samen_rounds(event_id, day, made_at) VALUES (?, ?, ?)`, e.ID, e.Day, nowMS())
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil // someone else was first
		}
		fresh = true
		for _, p := range pairs {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO samen_pairs(event_id, a, a_member, b, b_member) VALUES (?,?,?,?,?)`, e.ID, p.a, p.am, p.b, p.bm); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil || !fresh {
		return nil, err
	}
	var told []int64
	seen := map[int64]bool{}
	for _, p := range pairs {
		for _, a := range []int64{p.a, p.b} {
			if seen[a] {
				continue
			}
			seen[a] = true
			if ppl, err := s.SamenPeople(ctx, e, a); err == nil && len(ppl) > 0 {
				s.AddSceneNotice(ctx, a, "samen", e, "prompt", len(ppl))
				told = append(told, a)
			}
		}
	}
	return told, nil
}

// MaybeSamen prepares the due rounds of the events acct played at (called
// when the person's notices are counted, like the weekly digest), and drops
// one-sided ticks of rounds that closed. It returns everyone who got a
// prompt notice.
func (s *Store) MaybeSamen(ctx context.Context, acct int64) []int64 {
	now := s.nowTime()
	today := now.Format("2006-01-02")
	first := now.AddDate(0, 0, -SamenDays).Format("2006-01-02")
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id FROM event_rsvps r JOIN events e ON e.id = r.event_id
		WHERE r.account_id = ? AND r.category = 'meespelen' AND r.status = 'going' AND e.day < ? AND e.day >= ?
		AND NOT EXISTS(SELECT 1 FROM samen_rounds x WHERE x.event_id = e.id)`, acct, today, first)
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	var told []int64
	for _, id := range ids {
		e, err := s.SceneEvent(ctx, id)
		if err != nil {
			continue
		}
		t, _ := s.PrepareSamen(ctx, e)
		told = append(told, t...)
	}
	s.dropClosedTicks(ctx, now)
	return told
}

// dropClosedTicks: a tick that did not become mutual within the window has
// no purpose left; it goes.
func (s *Store) dropClosedTicks(ctx context.Context, now time.Time) {
	last := now.AddDate(0, 0, -SamenDays-1).Format("2006-01-02") // rounds of this day and before are closed
	s.DB.ExecContext(ctx, `DELETE FROM samen_ticks WHERE event_id IN (SELECT event_id FROM samen_rounds WHERE day <= ?)
		AND NOT EXISTS(SELECT 1 FROM samen_matches m WHERE m.a = min(samen_ticks.from_account, samen_ticks.to_account)
			AND m.b = max(samen_ticks.from_account, samen_ticks.to_account))`, last)
}

// SamenPerson is someone acct shared a line-up with, as acct sees them.
// Ticked is acct's own tick; Mutual says both want it (from this event or
// an earlier one). Nothing here says whether the other ticked unless mutual.
type SamenPerson struct {
	Member     int64  `json:"member"`
	Name       string `json:"name"`
	Band       string `json:"band"`
	MyBand     string `json:"my_band,omitempty"`
	Instrument string `json:"instrument,omitempty"`
	Ticked     bool   `json:"ticked"`
	Mutual     bool   `json:"mutual"`
	Hidden     bool   `json:"hidden,omitempty"` // acct hid the hint for themselves
	Space      int64  `json:"space,omitempty"`  // their contact's space (mutual only)
	Conv       int64  `json:"conv,omitempty"`   // or their 1-on-1 (gesprekken.go), when that is how they got in touch
	// Knows: "kent 9 van jullie 40" against the active songs of the band
	// acct played with (repertoire.go): only when that band opted in.
	Knows    *Knows `json:"knows,omitempty"`
	account  int64
	myMember int64
}

// samenHidden: a pair that must not exist for these two right now: a block
// either way (person or band).
func (s *Store) samenHidden(ctx context.Context, acct, other, myMember, otherMember int64) bool {
	if s.blockedEither(ctx, acct, other) {
		return true
	}
	var a, b int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT workspace_id FROM members WHERE id = ?), 0), coalesce((SELECT workspace_id FROM members WHERE id = ?), 0)`, myMember, otherMember).Scan(&a, &b)
	if bl, _ := s.blocked(ctx, a, b); bl {
		return true
	}
	return false
}

// SamenPeople lists the people acct shared a line-up with at e (empty when
// acct has no pairs there, or none that may be shown).
func (s *Store) SamenPeople(ctx context.Context, e SceneEvent, acct int64) ([]SamenPerson, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT CASE WHEN p.a = ?1 THEN p.b ELSE p.a END, CASE WHEN p.a = ?1 THEN p.b_member ELSE p.a_member END,
			CASE WHEN p.a = ?1 THEN p.a_member ELSE p.b_member END, coalesce(w.name, '')
		FROM samen_pairs p
		LEFT JOIN members me ON me.id = CASE WHEN p.a = ?1 THEN p.a_member ELSE p.b_member END
			AND me.account_id = ?1 AND me.removed_at IS NULL
		LEFT JOIN workspaces w ON w.id = me.workspace_id
		WHERE p.event_id = ?2 AND (p.a = ?1 OR p.b = ?1)
		AND EXISTS (SELECT 1 FROM event_rsvps r WHERE r.event_id = p.event_id AND r.account_id = p.a AND r.show_name = 1)
		AND EXISTS (SELECT 1 FROM event_rsvps r WHERE r.event_id = p.event_id AND r.account_id = p.b AND r.show_name = 1)`, acct, e.ID)
	if err != nil {
		return nil, err
	}
	var raw []SamenPerson
	for rows.Next() {
		var p SamenPerson
		if err := rows.Scan(&p.account, &p.Member, &p.myMember, &p.MyBand); err != nil {
			rows.Close()
			return nil, err
		}
		raw = append(raw, p)
	}
	rows.Close()
	out := []SamenPerson{}
	reps := map[int64]*RepAsk{} // per hat of acct
	for _, p := range raw {
		if s.samenHidden(ctx, acct, p.account, p.myMember, p.Member) {
			continue
		}
		rep, ok := reps[p.myMember]
		if !ok {
			var mine Member
			if err := s.DB.QueryRowContext(ctx, `SELECT id, workspace_id, tier FROM members WHERE id = ? AND account_id = ? AND removed_at IS NULL`, p.myMember, acct).
				Scan(&mine.ID, &mine.Workspace.ID, &mine.Tier); err == nil {
				mine.Account = acct
				rep = s.RepertoireActive(ctx, mine)
			}
			reps[p.myMember] = rep
		}
		p.Knows = rep.Knows(ctx, p.account)
		if err := s.DB.QueryRowContext(ctx, `SELECT m.display_name, w.name FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ?`, p.Member).Scan(&p.Name, &p.Band); err != nil {
			continue
		}
		s.DB.QueryRowContext(ctx, `SELECT instrument FROM event_rsvps WHERE event_id = ? AND account_id = ?`, e.ID, p.account).Scan(&p.Instrument)
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM samen_ticks WHERE event_id = ? AND from_account = ? AND to_account = ?)`, e.ID, acct, p.account).Scan(&p.Ticked)
		a, b := order(acct, p.account)
		var ah, bh bool
		var space, conv sql.NullInt64
		if err := s.DB.QueryRowContext(ctx, `SELECT a_hidden, b_hidden, space_id, conv_id FROM samen_matches WHERE a = ? AND b = ?`, a, b).Scan(&ah, &bh, &space, &conv); err == nil {
			p.Mutual = true
			p.Hidden = map[bool]bool{true: ah, false: bh}[a == acct]
			p.Space, p.Conv = space.Int64, conv.Int64
		}
		out = append(out, p)
	}
	return out, nil
}

// CoffeeFromRound resolves the same named co-player the viewer can see
// in Nog eens samen spelen. After the round, only mutual matches remain.
func (s *Store) CoffeeFromRound(ctx context.Context, e SceneEvent, viewer, member int64, open bool) (int64, string, error) {
	p, err := s.samenPerson(ctx, e, viewer, member)
	if err != nil || !open && !p.Mutual {
		return 0, "", ErrNotFound
	}
	return p.account, p.Name, nil
}

func order(x, y int64) (int64, int64) {
	if x < y {
		return x, y
	}
	return y, x
}

// samenPerson finds member among the people acct may see at e.
func (s *Store) samenPerson(ctx context.Context, e SceneEvent, acct, member int64) (SamenPerson, error) {
	ppl, err := s.SamenPeople(ctx, e, acct)
	if err != nil {
		return SamenPerson{}, err
	}
	for _, p := range ppl {
		if p.Member == member {
			return p, nil
		}
	}
	return SamenPerson{}, ErrNotFound
}

// SamenMutual is a fresh mutual tick: both people, each with the other's label.
type SamenMutual struct {
	A, B           int64 // accounts
	ALabel, BLabel string
}

// SamenTick: acct ticks (or unticks) member at e. Only while the round is
// open (ErrForbidden after). Unticking a mutual one is refused
// (ErrConflict). A tick that makes it mutual records the match and a notice
// for both; the result says so (nil otherwise).
func (s *Store) SamenTick(ctx context.Context, e SceneEvent, acct, member int64, on bool) (*SamenMutual, error) {
	p, err := s.samenPerson(ctx, e, acct, member)
	if err != nil {
		return nil, err
	}
	if !SamenOpen(e.Day, s.nowTime()) {
		return nil, ErrForbidden
	}
	if !on {
		if p.Mutual {
			return nil, ErrConflict
		}
		_, err := s.DB.ExecContext(ctx, `DELETE FROM samen_ticks WHERE event_id = ? AND from_account = ? AND to_account = ?`, e.ID, acct, p.account)
		return nil, err
	}
	if p.Mutual {
		return nil, nil // already both, from an earlier jam
	}
	var made bool
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO samen_ticks(event_id, from_account, to_account, created_at) VALUES (?,?,?,?)`, e.ID, acct, p.account, nowMS()); err != nil {
			return err
		}
		var back bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM samen_ticks WHERE event_id = ? AND from_account = ? AND to_account = ?)`, e.ID, p.account, acct).Scan(&back)
		if !back {
			return nil
		}
		a, b := order(acct, p.account)
		res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO samen_matches(a, b, event_id, band_name, day, made_at) VALUES (?,?,?,?,?,?)`, a, b, e.ID, e.BandName, e.Day, nowMS())
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		made = n > 0
		return nil
	})
	if err != nil || !made {
		return nil, err
	}
	var mine string
	if l, _, _, err := s.MemberLabel(ctx, p.myMember); err == nil {
		mine = l
	}
	theirs := p.Name + " · " + p.Band
	for _, n := range []struct {
		to, about int64
		label     string
	}{{acct, p.account, theirs}, {p.account, acct, mine}} {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, event_id, band_name, day, what, count, created_at, about_account) VALUES (?, 'samen', ?, ?, ?, 'mutual', 0, ?, ?)`,
			n.to, e.ID, n.label, e.Day, nowMS(), n.about); err == nil {
			s.noticed(n.to, 0, 0)
		}
	}
	return &SamenMutual{A: acct, B: p.account, ALabel: mine, BLabel: theirs}, nil
}

// SamenHide: acct hides (or shows again) the "Speelde al met je" hint for
// member (a mutual pair at e). Only acct's own view changes.
func (s *Store) SamenHide(ctx context.Context, e SceneEvent, acct, member int64, hidden bool) error {
	p, err := s.samenPerson(ctx, e, acct, member)
	if err != nil {
		return err
	}
	if !p.Mutual {
		return ErrNotFound
	}
	a, b := order(acct, p.account)
	col := "b_hidden"
	if a == acct {
		col = "a_hidden"
	}
	return affected(s.DB.ExecContext(ctx, `UPDATE samen_matches SET `+col+` = ? WHERE a = ? AND b = ?`, hidden, a, b))
}

// SamenTarget: the other side of a mutual pair at e, for getting in touch:
// acct's profile at the event, the other's member and account, and where
// their contact already went (a space or a 1-on-1; zero: not yet).
func (s *Store) SamenTarget(ctx context.Context, e SceneEvent, acct, member int64) (mine, theirs, other int64, went Pair, err error) {
	p, err := s.samenPerson(ctx, e, acct, member)
	if err != nil {
		return 0, 0, 0, Pair{}, err
	}
	if !p.Mutual {
		return 0, 0, 0, Pair{}, ErrNotFound
	}
	went = Pair{Space: p.Space, Mode: PairBands}
	if p.Conv != 0 {
		went = Pair{Conv: p.Conv, Mode: PairOnly}
	}
	return p.myMember, p.Member, p.account, went, nil
}

// SamenContact: a mutual pair gets in touch. Both already said yes, so
// there is no request step: openPair (trust.go, also the prikbord's reveal
// and accepted contact requests) opens what acct picked (mode): a 1-on-1
// or a space between their bands, with text as the first message, written
// by acct's profile at the event. When they already got in touch, that
// place is returned as it is.
func (s *Store) SamenContact(ctx context.Context, e SceneEvent, acct, member int64, text, mode string) (Pair, error) {
	mine, theirs, other, went, err := s.SamenTarget(ctx, e, acct, member)
	if err != nil {
		return Pair{}, err
	}
	if went.Conv != 0 {
		if _, err := s.Conv(ctx, Member{Account: acct}, went.Conv); err == nil {
			return went, nil
		}
	}
	if went.Space != 0 {
		var ok bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM space_bands x JOIN members m ON m.workspace_id = x.workspace_id WHERE x.space_id = ? AND m.id = ? AND m.removed_at IS NULL)`, went.Space, mine).Scan(&ok)
		if ok {
			s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE space_id = ? AND kind = 'channel' AND archived_at IS NULL ORDER BY id LIMIT 1`, went.Space).Scan(&went.Conv)
			return went, nil
		}
	}
	// The single reveal point shared with the prikbord (trust.go).
	p, err := s.openPair(ctx, mine, theirs, text, mode)
	if err != nil {
		return Pair{}, err
	}
	a, b := order(acct, other)
	s.DB.ExecContext(ctx, `UPDATE samen_matches SET space_id = ?, conv_id = ? WHERE a = ? AND b = ?`, nullable(p.Space), nullable(p.directConv()), a, b)
	return p, nil
}

// PlayedWith: the accounts acct has a mutual "nog eens samen spelen" with,
// for the "Speelde al met je" hint, minus the ones acct hid, blocks either
// way. Never sent as such: callers mark the people they already list.
func (s *Store) PlayedWith(ctx context.Context, acct int64) map[int64]bool {
	out := map[int64]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT CASE WHEN a = ?1 THEN b ELSE a END FROM samen_matches
		WHERE (a = ?1 AND a_hidden = 0) OR (b = ?1 AND b_hidden = 0)`, acct)
	if err != nil {
		return out
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if !s.blockedEither(ctx, acct, id) {
			out[id] = true
		}
	}
	return out
}

// forgetSamen removes everything between two accounts (a block).
func forgetSamen(ctx context.Context, tx *sql.Tx, x, y int64) error {
	a, b := order(x, y)
	if _, err := tx.ExecContext(ctx, `DELETE FROM samen_matches WHERE a = ? AND b = ?`, a, b); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM scene_notices WHERE kind = 'samen' AND ((account_id = ? AND about_account = ?) OR (account_id = ? AND about_account = ?))`, a, b, b, a); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM samen_ticks WHERE (from_account = ? AND to_account = ?) OR (from_account = ? AND to_account = ?)`, a, b, b, a)
	return err
}
