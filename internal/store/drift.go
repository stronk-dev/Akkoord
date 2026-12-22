package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"
)

// Stil geworden (migration 0207, docs/DESIGN.md §10.2f). The commonest way
// someone leaves a band is drifting away: no row, no word, just quiet. When
// a lid or an invaller has not answered or opened anything in their band for
// DriftAfter, the band's other lids get one quiet notice in their bell (kind
// 'stil'): who, and since when. Its link opens that member's card, where a
// lid can ask how it goes (a Bericht), lower the tier or give an end date.
//
//   - Quiet: never pushed or mailed, no count or mark in any list; it only
//     sits in the bell of lids who used the band within the same six weeks.
//   - Once per spell: drift_noticed_at remembers the spell that was told; a
//     sign of life after it ends the spell, and a new spell can be told.
//   - Never to the member: the notice goes to the other lids only, and their
//     card's Stil geworden box is never on the member's own card.
//   - Nobody needs to act: when no lid does anything, nothing else happens
//     (no reminder, no tier change). The notice leaves the bell by itself as
//     soon as the member answers or opens something, or is no longer a lid
//     or invaller, so a stale "stil" is never shown as fact.
//
// A sign of life in the band, from what is stored already plus one stamp:
//   - opened_at: the band opened in a signed-in session (at most daily);
//   - an answer in the planner (the member's own, by an answer link from a
//     mail, or one a bandmate filled in because they answered elsewhere),
//     not the dates a standing weekly answer fills by itself; a weekly
//     answer set or changed;
//   - a message, a song revision or an uploaded recording;
//   - joining the band (members.created_at).
//
// The clock runs only while the band is in use (BandPause, used_since).
// Each spell told is kept as a day in quiet_told, which the member's own
// export shows (bands.json, quiet_notices), never who was told.
//
// Not counted: an invaller whose end date passed (they are aanhang or
// oud-lid from the next day), aanhang and anyone waiting to get in, a
// member In memoriam, and bands that rest or are read-only.

// DriftAfter is how long a member is quiet before the other lids hear of it.
// It counts only while the band is in use (leader, 22 Dec 2026): when nobody
// opened the band for BandPause, the next opening starts a new stretch of
// use (workspaces.used_since), and a quiet spell is counted from the later of
// the member's last sign of life and that start. A summer break, a band
// between projects or a server that was off tells nobody about anybody.
const DriftAfter = 42 * 24 * time.Hour

// BandPause: how long nobody opened a band before it counts as a whole-band
// pause. Two weeks: longer than a weekly rhythm with one week skipped.
const BandPause = 14 * 24 * time.Hour

// memberActiveSQL: the last sign of life of member row m in its band (unix s).
const memberActiveSQL = `max(m.created_at, coalesce(m.opened_at, 0),
 coalesce((SELECT max(a.confirmed_at) FROM availability a WHERE a.member_id = m.id AND a.weekly = 0), 0),
 coalesce((SELECT max(a.updated_at) FROM weekly_answers a WHERE a.member_id = m.id), 0),
 coalesce((SELECT max(g.created_at) FROM messages g WHERE g.author_id = m.id), 0)/1000,
 coalesce((SELECT max(v.created_at) FROM revisions v WHERE v.author_id = m.id), 0),
 coalesce((SELECT max(r.created_at) FROM recordings r WHERE r.uploaded_by = m.id), 0))`

// driftSubject: who can drift (lid and invaller, not past an end date, not
// In memoriam) in a band that is in use. Needs aliases m and w.
const driftSubject = `m.removed_at IS NULL AND m.account_id IS NOT NULL AND m.tier IN ('lid', 'invaller')
 AND NOT (m.tier = 'invaller' AND m.invaller_until IS NOT NULL AND m.invaller_until < ?)
 AND NOT EXISTS (SELECT 1 FROM memoriam x WHERE x.member_id = m.id)
 AND w.status IN ('active', 'grace')`

// MemberLastActive: member id's last sign of life in its band (unix s).
func (s *Store) MemberLastActive(ctx context.Context, id int64) (int64, error) {
	var at int64
	err := s.DB.QueryRowContext(ctx, `SELECT `+memberActiveSQL+` FROM members m WHERE m.id = ?`, id).Scan(&at)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return at, err
}

// RemindQuiet (the minute sweep, server/invallerend.go): every member quiet
// for DriftAfter whose spell was not told yet; their band's other lids who
// used the band within DriftAfter get one 'stil' notice. Returns the lids
// told. A spell with nobody to tell is kept for later (another lid may come
// back while the member is still quiet).
func (s *Store) RemindQuiet(ctx context.Context) ([]int64, error) {
	now := time.Unix(s.clock(), 0)
	cutoff := now.Add(-DriftAfter).Unix()
	// The cheap columns first: someone who joined or opened the band within
	// the window is no candidate, whatever else they did.
	// A band back from a pause within the window has nobody quiet yet.
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.workspace_id, `+memberActiveSQL+`, coalesce(m.drift_noticed_at, 0)
 FROM members m JOIN workspaces w ON w.id = m.workspace_id
 WHERE `+driftSubject+` AND m.created_at < ? AND coalesce(m.opened_at, 0) < ? AND coalesce(w.used_since, 0) < ?`,
		now.Format(time.DateOnly), cutoff, cutoff, cutoff)
	if err != nil {
		return nil, err
	}
	type quiet struct{ id, ws, last, told int64 }
	var all []quiet
	for rows.Next() {
		var q quiet
		if err := rows.Scan(&q.id, &q.ws, &q.last, &q.told); err != nil {
			rows.Close()
			return nil, err
		}
		if q.last < cutoff && q.told <= q.last { // quiet, and this spell not told yet
			all = append(all, q)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []int64
	for _, q := range all {
		since := time.Unix(q.last, 0).Format(time.DateOnly)
		what := strconv.FormatInt(q.id, 10) + ":" + strconv.FormatInt(q.last, 10)
		var told []int64
		err := s.tx(ctx, func(tx *sql.Tx) error {
			told = told[:0]
			got, err := tx.QueryContext(ctx, `INSERT OR IGNORE INTO notices(member_id, kind, day, what, created_at)
 SELECT m.id, 'stil', ?, ?, ? FROM members m WHERE m.workspace_id = ? AND m.removed_at IS NULL AND m.tier = 'lid' AND m.id <> ?
 AND coalesce(m.opened_at, 0) >= ? RETURNING member_id`, since, what, nowMS(), q.ws, q.id, cutoff)
			if err != nil {
				return err
			}
			for got.Next() {
				var id int64
				if got.Scan(&id) == nil {
					told = append(told, id)
				}
			}
			got.Close()
			if err := got.Err(); err != nil {
				return err
			}
			if len(told) == 0 {
				return nil // nobody to tell yet
			}
			if _, err = tx.ExecContext(ctx, `UPDATE members SET drift_noticed_at = ? WHERE id = ?`, now.Unix(), q.id); err != nil {
				return err
			}
			// The member's own export says that (and when) the lids were told.
			_, err = tx.ExecContext(ctx, `INSERT OR IGNORE INTO quiet_told(member_id, day) VALUES (?, ?)`, q.id, now.Format(time.DateOnly))
			return err
		})
		if err != nil {
			return out, err
		}
		out = append(out, told...)
	}
	for _, id := range out {
		s.noticed(0, id, 0)
	}
	return out, nil
}

// currentQuietNotice fills in a 'stil' notice for viewer m, only while it is
// still true: m is a lid, the member is still in the band as lid or
// invaller (not past an end date, not In memoriam) and has shown no sign of
// life since. Subject the name, SubjectID the member (their card), Tier
// their tier, Day the last day they answered or opened something.
func (s *Store) currentQuietNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	if tier != TierLid {
		return false
	}
	ref, last, ok := strings.Cut(n.What, ":")
	id, err := strconv.ParseInt(ref, 10, 64)
	since, err2 := strconv.ParseInt(last, 10, 64)
	if !ok || err != nil || err2 != nil || id == m.ID {
		return false
	}
	var at int64
	err = s.DB.QueryRowContext(ctx, `SELECT m.display_name, m.tier, `+memberActiveSQL+` FROM members m JOIN workspaces w ON w.id = m.workspace_id
 WHERE m.id = ? AND m.workspace_id = ? AND `+driftSubject, id, m.Workspace.ID, s.today()).Scan(&n.Subject, &n.Tier, &at)
	if err != nil || at > since {
		return false // back, gone, or no longer someone who plays along
	}
	n.SubjectID, n.What = id, ""
	return true
}

// touchOpened stamps that member id opened their band ws, at most daily
// (opened is the stamp read with the session, so no write when it is fresh),
// and that the band is in use: after BandPause without anyone opening it, a
// new stretch of use starts (used_since, read by RemindQuiet).
func (s *Store) touchOpened(ctx context.Context, id, ws, opened int64) {
	t := s.clock()
	if t-opened <= 86400 {
		return
	}
	s.DB.ExecContext(ctx, `UPDATE members SET opened_at = ? WHERE id = ?`, t, id)
	// SET reads the old used_at, so the pause is judged before the stamp.
	s.DB.ExecContext(ctx, `UPDATE workspaces SET used_since = CASE WHEN coalesce(used_at, 0) < ? THEN ? ELSE used_since END, used_at = ? WHERE id = ?`,
		t-int64(BandPause/time.Second), t, t, ws)
}
