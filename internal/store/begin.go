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
	Tier        string
	Founder     bool // the account that made the band, else its first member
	HasRoles    bool
	Others      int  // other people in the band (any tier but oud-lid)
	Songs       int  // the band's songs (no versions, not archived)
	Klaar       int  // of which Klaar
	MySongs     bool // the member put a song in or proposed one (a first revision by them, still in the band)
	Events      int  // planner events ever (a rehearsal or a gig)
	Ask         *BeginAsk
	Gig         *BeginGig
	Take        *BeginTake
}

// BeginAsk: the next rehearsal or gig that needs the member's answer (askOpen).
type BeginAsk struct {
	Event int64  `json:"event"`
	Kind  string `json:"kind"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Start string `json:"start,omitempty"`
	State string `json:"state"`
}

// BeginGig: the band's next gig that has a setlist, and whether the member opened that setlist.
type BeginGig struct {
	Event   int64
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
	var joined, created, by int64
	err := s.DB.QueryRowContext(ctx, `SELECT m.created_at, m.tier, EXISTS(SELECT 1 FROM member_roles x WHERE x.member_id = m.id),
		w.created_at, coalesce(w.created_by_account, 0),
		NOT EXISTS(SELECT 1 FROM members o WHERE o.workspace_id = m.workspace_id AND o.id != m.id AND (o.created_at < m.created_at OR o.created_at = m.created_at AND o.id < m.id))
		FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ? AND m.workspace_id = ? AND m.removed_at IS NULL`, member, ws).
		Scan(&joined, &f.Tier, &f.HasRoles, &created, &by, &f.Founder)
	if err != nil {
		return f, err
	}
	f.Joined, f.BandCreated = time.Unix(joined, 0), time.Unix(created, 0)
	if by != 0 {
		f.Founder = by == acct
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
		ORDER BY e.day, e.part = 'avond', e.start LIMIT 1`, ws, from, until, member, member).Scan(&a.Event, &a.Day, &a.Part, &a.Kind, &a.Start, &a.State); {
	case err == nil:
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
	return f, nil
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
