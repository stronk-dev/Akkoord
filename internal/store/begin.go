package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// BeginFacts: what a member's first weeks in a band still need, for the start
// page's Begin hier (UX §4ad, *A newcomer's Vandaag*). Read from the band's
// own tables for the member's own row; the start composer decides the rows.
type BeginFacts struct {
	Joined      time.Time // the membership's start
	BandCreated time.Time
	// FoundingUntil: the end of the founding week (M20), while it runs: the
	// band's group links admit at once until then. Zero otherwise.
	FoundingUntil time.Time
	// Draft: the band waits for the admin (A2 M36): invites work after approval.
	Draft bool
	Tier          string
	Founder       bool // the account that made the band, else its first member
	HasRoles      bool
	Others        int  // other people in the band (any tier but oud-lid)
	Songs         int  // the band's songs (no versions, not archived)
	Klaar         int  // of which Klaar
	MySongs       bool // the member put a song in or proposed one (a first revision by them, still in the band)
	Events        int  // planner events ever (a rehearsal or a gig)
	Ask           *BeginAsk
	Gig           *BeginGig
	Set           *BeginGig // the band's next date with a setlist, a rehearsal as much as a gig (W33)
	Take          *BeginTake

	// Begin hier per role (F16): what ticks each row off. Monotone where the
	// thing is a habit, not a date: once answered, opened or planned, the row
	// stays done even when the next date is new.
	OwnSongs    int  // songs that are not the server's sample songs
	SongsAtJoin int  // the band's songs when this membership began (lid or lid_few)
	Setlists    int  // the band's setlists
	Recordings  int  // the band's recordings, anyone's, shared or not
	Answered    bool // the member answered any date in this band
	SetSeen     bool // the member opened any setlist of the band
	TakeSeen    bool // the member opened a recording or made one
	Work        bool // a row on the member's werklijst
	MyEvents    int  // dates this member planned
	Recovery    bool // the account keeps a recovery phrase
	Learn       bool // the member has a leerlijst (invaller)
	LearnSeen   bool // ... and opened it, or ticked a song of it
	LearnSongs  int  // the songs on it
	SecondWay   bool // set by the caller: a way in without this device (store.SecondWay)
	GigPage     *BeginGig
	FanGig      *BeginGig // aanhang: the next gig they may say Ja, ik kom to
	FanAnswered bool      // aanhang: answered a gig of this band (Ja, ik kom or Nee)
	FanTakes    bool      // aanhang: a recording the band shares with aanhang
	GigNotices  bool      // notices for gigs on a device or by e-mail
	// Coach (DESIGN §10.2 "Coach", design I20 §8.8): an invaller with the label.
	Coach       bool      // this membership carries the coach label
	CoachBands  int       // the account's coached bands
	CoachOpened int       // ... of which opened at least once
	Rehearsal   *BeginGig // the next rehearsal with a setlist
	Reacted     bool      // the member commented on a recording or made a Lesbrief
	State       BeginState
}

// ErrBeginKind: no such Begin hier list or field.
var ErrBeginKind = errors.New("unknown begin list")

// BeginState: what Begin hier keeps per membership (begin_hidden) or per
// account and kind (begin_hidden_account); unix seconds, 0 = not yet.
type BeginState struct {
	Hidden, Shown, Done int64
	Learn, Page         int64
	Share, List, Scene  int64
}

// BeginAsk: the next rehearsal or gig that needs the member's answer (askOpen).
type BeginAsk struct {
	Event int64  `json:"event"`
	Kind  string `json:"kind"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Start string `json:"start,omitempty"`
	State string `json:"state"`
	// Covers: the band's live dates of this day part when there are two or
	// more (S96 B5, as MyEvent.Covers): the row's Kan or Kan niet answers for
	// the day part, so the row names every date it covers.
	Covers []Covered `json:"covers,omitempty"`
}

// BeginGig: the band's next gig that has a setlist, and whether the member opened that setlist.
type BeginGig struct {
	Event   int64
	Kind    string // repetitie | optreden | studio (only on Set)
	Day     string
	Start   string
	Place   string
	Setlist int64
	Name    string
	Songs   int
	Seen    bool
}

// BeginTake: the band's newest session recording the member may hear, the kind of event that day, and whether they opened it.
type BeginTake struct {
	ID     int64
	Event  int64 // the evening's appointment (I09: Begin hier points to the evening), 0 without one
	Day    string
	Kind   string // repetitie | optreden | ""
	Unread bool
}

// Begin reads the facts of member (of account acct) in band ws; today is YYYY-MM-DD.
func (s *Store) Begin(ctx context.Context, ws, member, acct int64, today string) (BeginFacts, error) {
	var f BeginFacts
	var joined, created, by, founded int64
	err := s.DB.QueryRowContext(ctx, `SELECT m.created_at, m.tier, m.coach, EXISTS(SELECT 1 FROM member_roles x WHERE x.member_id = m.id),
		w.created_at, coalesce(w.created_by_account, 0), CASE WHEN w.draft = 1 THEN 0 ELSE coalesce(w.live_at, w.created_at) END, w.draft,
		NOT EXISTS(SELECT 1 FROM members o WHERE o.workspace_id = m.workspace_id AND o.id != m.id AND (o.created_at < m.created_at OR o.created_at = m.created_at AND o.id < m.id))
		FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ? AND m.workspace_id = ? AND m.removed_at IS NULL`, member, ws).
		Scan(&joined, &f.Tier, &f.Coach, &f.HasRoles, &created, &by, &founded, &f.Draft, &f.Founder)
	if err != nil {
		return f, err
	}
	f.Joined, f.BandCreated = time.Unix(joined, 0), time.Unix(created, 0)
	if by != 0 {
		f.Founder = by == acct
		// A draft has no week yet: it starts with the approval (live_at, M36).
		if end := founded + int64(FoundingWeek/time.Second); founded != 0 && end > s.clock() {
			f.FoundingUntil = time.Unix(end, 0)
		}
	}
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND id != ? AND removed_at IS NULL AND tier != 'oud-lid'`, ws, member).Scan(&f.Others)
	s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(status = 'klaar'), 0) FROM songs
		WHERE workspace_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND version_of IS NULL`, ws).Scan(&f.Songs, &f.Klaar)
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs s JOIN revisions r ON r.song_id = s.id AND r.parent_id IS NULL
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL AND r.author_id = ?)`, ws, member).Scan(&f.MySongs)
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM events WHERE workspace_id = ?`, ws).Scan(&f.Events)

	from, until, err := AskWindow(today)
	if err != nil {
		return f, err
	}
	var a BeginAsk
	switch err := s.DB.QueryRowContext(ctx, `SELECT e.id, e.day, e.part, e.kind, coalesce(e.start, ''), e.state FROM events e
		WHERE e.workspace_id = ? AND `+askOpen+`
		ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, append(append([]any{ws}, s.askArgs(from, until)...), member)...).Scan(&a.Event, &a.Day, &a.Part, &a.Kind, &a.Start, &a.State); {
	case err == nil:
		if a.Covers, err = s.dayPartDates(ctx, ws, a.Day, a.Part); err != nil {
			return f, err
		}
		f.Ask = &a
	case !errors.Is(err, sql.ErrNoRows):
		return f, err
	}
	var g BeginGig
	switch err := s.DB.QueryRowContext(ctx, `SELECT e.id, e.day, coalesce(e.start, ''), e.place, l.id, l.name,
		(SELECT count(*) FROM json_each(l.body_json, '$.items') i WHERE json_extract(i.value, '$.song') IS NOT NULL),
		EXISTS(SELECT 1 FROM setlist_seen v WHERE v.member_id = ? AND v.setlist_id = l.id)
		FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.kind = 'optreden' AND e.state != 'geschrapt' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, member, ws, today).Scan(&g.Event, &g.Day, &g.Start, &g.Place, &g.Setlist, &g.Name, &g.Songs, &g.Seen); {
	case err == nil:
		f.Gig = &g
	case !errors.Is(err, sql.ErrNoRows):
		return f, err
	}
	// The next date with a setlist, whatever its kind (W33): a new member's
	// first rehearsal is where they need the set, not only the next gig.
	var ns BeginGig
	switch err := s.DB.QueryRowContext(ctx, `SELECT e.id, e.kind, e.day, coalesce(e.start, ''), e.place, l.id, l.name,
		(SELECT count(*) FROM json_each(l.body_json, '$.items') i WHERE json_extract(i.value, '$.song') IS NOT NULL),
		EXISTS(SELECT 1 FROM setlist_seen v WHERE v.member_id = ? AND v.setlist_id = l.id)
		FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.state != 'geschrapt' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, member, ws, today).Scan(&ns.Event, &ns.Kind, &ns.Day, &ns.Start, &ns.Place, &ns.Setlist, &ns.Name, &ns.Songs, &ns.Seen); {
	case err == nil:
		f.Set = &ns
	case !errors.Is(err, sql.ErrNoRows):
		return f, err
	}
	var t BeginTake
	switch err := s.DB.QueryRowContext(ctx, `SELECT r.id, coalesce(r.event_id, (SELECT e.id FROM events e WHERE e.workspace_id = r.workspace_id AND e.day = r.day AND e.state != 'geschrapt' ORDER BY e.kind = 'optreden' DESC, e.id LIMIT 1), 0), coalesce(r.day, ''),
		coalesce((SELECT e.kind FROM events e WHERE e.workspace_id = r.workspace_id AND e.day = r.day AND e.state != 'geschrapt' ORDER BY e.kind = 'optreden' LIMIT 1), ''),
		NOT EXISTS (SELECT 1 FROM recording_seen s WHERE s.recording_id = r.id AND s.member_id = ?1) AND r.uploaded_by IS NOT ?1
		FROM recordings r WHERE r.workspace_id = ?2 AND r.parent_id IS NULL AND r.kind = 'session' AND r.state != 'uploading'
		AND r.shared_at IS NOT NULL AND coalesce(r.day, '') != '' AND r.day <= ?3 AND `+visibleSQL("?1")+`
		ORDER BY r.day DESC, r.id DESC LIMIT 1`, member, ws, today).Scan(&t.ID, &t.Event, &t.Day, &t.Kind, &t.Unread); {
	case err == nil:
		f.Take = &t
	case !errors.Is(err, sql.ErrNoRows):
		return f, err
	}
	more := []struct {
		q    string
		args []any
		dst  any
	}{
		{`SELECT count(*) FROM songs WHERE workspace_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND version_of IS NULL AND sample IS NULL`, []any{ws}, &f.OwnSongs},
		{`SELECT count(*) FROM songs WHERE workspace_id = ?1 AND version_of IS NULL AND created_at <= ?2
			AND (deleted_at IS NULL OR deleted_at > ?2)`, []any{ws, joined}, &f.SongsAtJoin},
		{`SELECT count(*) FROM setlists WHERE workspace_id = ?`, []any{ws}, &f.Setlists},
		{`SELECT count(*) FROM recordings WHERE workspace_id = ? AND parent_id IS NULL AND state != 'uploading'`, []any{ws}, &f.Recordings},
		{`SELECT EXISTS(SELECT 1 FROM availability WHERE member_id = ?)`, []any{member}, &f.Answered},
		{`SELECT EXISTS(SELECT 1 FROM setlist_seen WHERE member_id = ?)`, []any{member}, &f.SetSeen},
		{`SELECT EXISTS(SELECT 1 FROM recording_seen WHERE member_id = ?1) OR EXISTS(SELECT 1 FROM recordings WHERE uploaded_by = ?1)`, []any{member}, &f.TakeSeen},
		{`SELECT EXISTS(SELECT 1 FROM work_items WHERE member_id = ?)`, []any{member}, &f.Work},
		{`SELECT count(*) FROM events WHERE workspace_id = ? AND created_by = ?`, []any{ws, member}, &f.MyEvents},
		{`SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ? AND recovery_hash IS NOT NULL)`, []any{acct}, &f.Recovery},
		{`SELECT EXISTS(SELECT 1 FROM learn_lists WHERE member_id = ?)`, []any{member}, &f.Learn},
		{`SELECT EXISTS(SELECT 1 FROM work_items WHERE member_id = ? AND learn_list IS NOT NULL AND done_at IS NOT NULL)`, []any{member}, &f.LearnSeen},
		{`SELECT count(*) FROM work_items WHERE member_id = ? AND learn_list IS NOT NULL`, []any{member}, &f.LearnSongs},
		{`SELECT EXISTS(SELECT 1 FROM event_rsvps r JOIN events e ON e.id = r.event_id WHERE r.account_id = ?1 AND e.workspace_id = ?2)
			OR EXISTS(SELECT 1 FROM event_rsvp_declines d JOIN events e ON e.id = d.event_id WHERE d.account_id = ?1 AND e.workspace_id = ?2)`, []any{acct, ws}, &f.FanAnswered},
		{`SELECT EXISTS(SELECT 1 FROM recordings r WHERE r.workspace_id = ?1 AND r.state != 'uploading' AND r.parent_id IS NULL AND ` + visibleSQL("?2") + `)`, []any{ws, member}, &f.FanTakes},
		{`SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE account_id = ?1 AND ',' || kinds || ',' LIKE '%,events,%')
			OR EXISTS(SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND verified_at IS NOT NULL AND ',' || kinds || ',' LIKE '%,events,%')`, []any{acct}, &f.GigNotices},
	}
	for _, m := range more {
		if err := s.DB.QueryRowContext(ctx, m.q, m.args...).Scan(m.dst); err != nil {
			return f, err
		}
	}
	if f.Coach {
		// Coach (design I20 §8.8): the bands coached and opened, the next
		// rehearsal's set, a remark on a take or a Lesbrief made.
		s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(opened_at IS NOT NULL), 0) FROM members
			WHERE account_id = ? AND coach = 1 AND tier = 'invaller' AND removed_at IS NULL`, acct).Scan(&f.CoachBands, &f.CoachOpened)
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM messages x JOIN conversations c ON c.id = x.conversation_id
			WHERE c.workspace_id = ?1 AND c.recording_id IS NOT NULL AND x.author_id = ?2)
			OR EXISTS(SELECT 1 FROM lesson_brief_links WHERE workspace_id = ?1 AND created_by = ?2)`, ws, member).Scan(&f.Reacted)
		var rh BeginGig
		switch err := s.DB.QueryRowContext(ctx, `SELECT e.id, e.day, coalesce(e.start, ''), e.place, l.id, l.name,
			(SELECT count(*) FROM json_each(l.body_json, '$.items') i WHERE json_extract(i.value, '$.song') IS NOT NULL),
			EXISTS(SELECT 1 FROM setlist_seen v WHERE v.member_id = ? AND v.setlist_id = l.id)
			FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
			WHERE e.workspace_id = ? AND e.kind = 'repetitie' AND e.state != 'geschrapt' AND e.day >= ?
			ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, member, ws, today).Scan(&rh.Event, &rh.Day, &rh.Start, &rh.Place, &rh.Setlist, &rh.Name, &rh.Songs, &rh.Seen); {
		case err == nil:
			f.Rehearsal = &rh
		case !errors.Is(err, sql.ErrNoRows):
			return f, err
		}
	}
	// The next gig of the band: its page holds the Draaiboek (an invaller's row).
	var p BeginGig
	switch err := s.DB.QueryRowContext(ctx, `SELECT e.id, e.day, coalesce(e.start, ''), e.place FROM events e
		WHERE e.workspace_id = ? AND e.kind = 'optreden' AND e.state != 'geschrapt' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, ws, today).Scan(&p.Event, &p.Day, &p.Start, &p.Place); {
	case err == nil:
		f.GigPage = &p
	case !errors.Is(err, sql.ErrNoRows):
		return f, err
	}
	// Aanhang: the next confirmed gig the band shares with them (Ja, ik kom).
	var fg BeginGig
	switch err := s.DB.QueryRowContext(ctx, `SELECT e.id, e.day, coalesce(e.start, ''), e.place FROM events e
		JOIN social_events se ON se.event_id = e.id AND se.visibility IN ('aanhang', 'hub')
		WHERE e.workspace_id = ? AND e.kind = 'optreden' AND e.state = 'bevestigd' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, ws, today).Scan(&fg.Event, &fg.Day, &fg.Start, &fg.Place); {
	case err == nil:
		f.FanGig = &fg
	case !errors.Is(err, sql.ErrNoRows):
		return f, err
	}
	st, err := s.BeginMember(ctx, member)
	f.State = st
	return f, err
}

// BeginMember reads what Begin hier keeps for one membership.
func (s *Store) BeginMember(ctx context.Context, member int64) (BeginState, error) {
	var st BeginState
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(hidden_at, 0), coalesce(shown_at, 0), coalesce(done_at, 0), coalesce(learn_at, 0), coalesce(page_at, 0)
		FROM begin_hidden WHERE member_id = ?`, member).Scan(&st.Hidden, &st.Shown, &st.Done, &st.Learn, &st.Page)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return st, err
}

// BeginAccount reads what Begin hier keeps for an account's list without a
// band (kind host, noband or basis).
func (s *Store) BeginAccount(ctx context.Context, acct int64, kind string) (BeginState, error) {
	var st BeginState
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(hidden_at, 0), coalesce(shown_at, 0), coalesce(done_at, 0), coalesce(share_at, 0), coalesce(list_at, 0), coalesce(scene_at, 0)
		FROM begin_hidden_account WHERE account_id = ? AND kind = ?`, acct, kind).Scan(&st.Hidden, &st.Shown, &st.Done, &st.Share, &st.List, &st.Scene)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return st, err
}

// beginMemberCols and beginAccountCols: the columns a caller may set (a
// fixed list, so no column name ever comes from a request).
var beginMemberCols = map[string]bool{"hidden_at": true, "shown_at": true, "done_at": true, "learn_at": true, "page_at": true}
var beginAccountCols = map[string]bool{"hidden_at": true, "shown_at": true, "done_at": true, "share_at": true, "list_at": true, "scene_at": true}

// SetBeginMember sets col of a membership's Begin hier to at (0: clears it).
// once keeps a time that is already there (the first showing, the day done).
func (s *Store) SetBeginMember(ctx context.Context, member int64, col string, at int64, once bool) error {
	if !beginMemberCols[col] {
		return ErrBeginKind
	}
	return s.setBegin(ctx, `INSERT INTO begin_hidden(member_id, `+col+`) VALUES (?1, ?2)
		ON CONFLICT(member_id) DO UPDATE SET `+col+` = `+keep(col, once), member, nullTime(at))
}

// SetBeginAccount is SetBeginMember for an account's list without a band.
func (s *Store) SetBeginAccount(ctx context.Context, acct int64, kind, col string, at int64, once bool) error {
	if !beginAccountCols[col] || kind != "host" && kind != "noband" && kind != "basis" {
		return ErrBeginKind
	}
	return s.setBegin(ctx, `INSERT INTO begin_hidden_account(account_id, kind, `+col+`) VALUES (?1, ?3, ?2)
		ON CONFLICT(account_id, kind) DO UPDATE SET `+col+` = `+keep(col, once), acct, nullTime(at), kind)
}

func keep(col string, once bool) string {
	if once {
		return `coalesce(` + col + `, excluded.` + col + `)`
	}
	return `excluded.` + col
}

func nullTime(at int64) any {
	if at == 0 {
		return nil
	}
	return at
}

func (s *Store) setBegin(ctx context.Context, q string, args ...any) error {
	_, err := s.DB.ExecContext(ctx, q, args...)
	return err
}

// BeginHiddenList: the lists this account hid with Niet meer tonen, for
// Hulp's "Begin hier weer tonen": per band (slug, name) and per kind.
type BeginHiddenItem struct {
	Slug string `json:"slug,omitempty"`
	Band string `json:"band,omitempty"`
	Kind string `json:"kind"` // band | host | noband | basis
}

func (s *Store) BeginHiddenList(ctx context.Context, acct int64) ([]BeginHiddenItem, error) {
	out := []BeginHiddenItem{}
	rows, err := s.DB.QueryContext(ctx, `SELECT w.slug, w.name FROM begin_hidden b JOIN members m ON m.id = b.member_id AND m.removed_at IS NULL
		JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ? AND b.hidden_at IS NOT NULL AND b.done_at IS NULL ORDER BY w.name COLLATE NOCASE`, acct)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		it := BeginHiddenItem{Kind: "band"}
		if err := rows.Scan(&it.Slug, &it.Band); err != nil {
			rows.Close()
			return out, err
		}
		out = append(out, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT kind FROM begin_hidden_account WHERE account_id = ? AND hidden_at IS NOT NULL AND done_at IS NULL ORDER BY kind`, acct)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var it BeginHiddenItem
		if err := rows.Scan(&it.Kind); err != nil {
			return out, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// BeginHostFacts: an organiser's evenings without a band (events.owner_account).
type BeginHostFacts struct {
	Nights int  // evenings this account organises
	Open   bool // one of them is on the Scene and confirmed: musicians can sign up
	Night  int64
	State  BeginState
}

func (s *Store) BeginHost(ctx context.Context, acct int64) (BeginHostFacts, error) {
	var f BeginHostFacts
	err := s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(max(e.id), 0),
		coalesce(max(se.visibility = 'hub' AND e.state = 'bevestigd'), 0)
		FROM events e LEFT JOIN social_events se ON se.event_id = e.id WHERE e.owner_account = ?`, acct).Scan(&f.Nights, &f.Night, &f.Open)
	if err != nil {
		return f, err
	}
	f.State, err = s.BeginAccount(ctx, acct, "host")
	return f, err
}

// BeginNoBandFacts: an account without a band.
type BeginNoBandFacts struct {
	Card    bool // a Muzikantkaart exists
	Waiting bool // a membership that waits for the band, or a band asked to join
	State   BeginState
}

func (s *Store) BeginNoBand(ctx context.Context, acct int64) (BeginNoBandFacts, error) {
	var f BeginNoBandFacts
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM musician_cards WHERE account_id = ?1),
		EXISTS(SELECT 1 FROM members WHERE account_id = ?1 AND removed_at IS NULL AND tier = 'wacht')`, acct).Scan(&f.Card, &f.Waiting)
	if err != nil {
		return f, err
	}
	f.State, err = s.BeginAccount(ctx, acct, "noband")
	return f, err
}

// MarkSetlistSeen records that the member opened the setlist (its first time
// stays); ErrNotFound when the band has no such setlist.
func (s *Store) MarkSetlistSeen(ctx context.Context, m Member, id int64) error {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM setlists WHERE id = ? AND workspace_id = ?)`, id, m.Workspace.ID).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO setlist_seen(member_id, setlist_id, seen_at) VALUES (?, ?, ?)`, m.ID, id, time.Now().Unix())
	return err
}

// dayPartDates: the band's live dates (not cancelled) on day and part in clock
// order, when there are two or more; nil otherwise (S96 B5, the same dates the
// start page's coverNext names on Straks).
func (s *Store) dayPartDates(ctx context.Context, ws int64, day, part string) ([]Covered, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, kind, coalesce(start, ''), state FROM events
		WHERE workspace_id = ? AND day = ? AND part = ? AND state != 'geschrapt' ORDER BY start, id`, ws, day, part)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var c []Covered
	for rows.Next() {
		var x Covered
		if err := rows.Scan(&x.ID, &x.Kind, &x.Start, &x.State); err != nil {
			return nil, err
		}
		c = append(c, x)
	}
	if err := rows.Err(); err != nil || len(c) < 2 {
		return nil, err
	}
	return c, nil
}
