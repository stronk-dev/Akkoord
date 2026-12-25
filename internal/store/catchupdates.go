package store

import (
	"context"
	"database/sql"
	"time"
)

// Gemist shows the planning and a missed evening's band notes (M40, A2
// BC-24, A1 F8; leader's rule: band notes never make a notice). Both are
// pull only, read with Gezien like the rest, and without a sequence number
// (newest first after the numbered news, like songs and remarks):
//
//   - date: one quiet line per date part whose appointment changed (not one
//     that was only planned or proposed) since my last Gezien (at most catchupDateDays back), its latest change, not my
//     own, for a date from today on that asks me (askedRule; a lid always).
//   - notes: an evening of the last catchupDateDays I did not come to (my
//     answer was not kan) with band lines in its kladblok since my last
//     Gezien, counted ("Repetitie: 3 bandnotities"), never their text.

const catchupDateDays = 14

func (c *Catchup) planning(ctx context.Context, tx *sql.Tx, m Member, now time.Time) error {
	floor := max(c.Since, now.AddDate(0, 0, -catchupDateDays).UnixMilli())
	today := now.Format(time.DateOnly)
	rows, err := tx.QueryContext(ctx, `SELECT c.day, c.part, c.what, c.event_kind, c.at, coalesce(b.display_name, ''), coalesce(e.id, 0)
 FROM planner_changes c JOIN members me ON me.id = ?2
 LEFT JOIN members b ON b.id = c.member_id
 LEFT JOIN events e ON e.id = (SELECT x.id FROM events x WHERE x.workspace_id = c.workspace_id AND x.day = c.day AND x.part = c.part AND x.kind = c.event_kind ORDER BY x.id DESC LIMIT 1)
 WHERE c.workspace_id = ?1 AND c.event_kind IS NOT NULL AND c.at > ?3 AND c.day >= ?4
 AND (me.tier = 'lid' OR e.id IS NOT NULL AND `+askedOf("me")+`)
 ORDER BY c.at DESC, c.id DESC`, m.Workspace.ID, m.ID, floor, today)
	if err != nil {
		return err
	}
	type slot struct{ day, part, kind string }
	seen := map[slot]bool{}
	var dates []BandChange
	var mine []slot
	for rows.Next() {
		it := BandChange{Kind: "date"}
		var part string
		if err := rows.Scan(&it.Day, &part, &it.Title, &it.Label, &it.At, &it.By, &it.Event); err != nil {
			rows.Close()
			return err
		}
		k := slot{it.Day, part, it.Label}
		if seen[k] {
			continue
		}
		seen[k] = true
		// A new date is not a change: Wacht op je antwoord and the planner carry it.
		if it.Title == "gepland" || it.Title == "voorgesteld" {
			continue
		}
		dates = append(dates, it)
		mine = append(mine, k)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	// The latest change of a date part that I made myself says nothing new to me.
	for i, it := range dates {
		var own bool
		tx.QueryRowContext(ctx, `SELECT member_id = ? FROM planner_changes WHERE workspace_id = ? AND day = ? AND part = ? AND event_kind = ? AND at = ? ORDER BY id DESC LIMIT 1`,
			m.ID, m.Workspace.ID, mine[i].day, mine[i].part, mine[i].kind, it.At).Scan(&own)
		if !own {
			c.Items = append(c.Items, it)
		}
	}

	from := now.AddDate(0, 0, -catchupDateDays).Format(time.DateOnly)
	rows, err = tx.QueryContext(ctx, `SELECT p.day, p.part, coalesce(e.id, 0), coalesce(e.kind, ''), count(*), max(p.created_at)
 FROM pad_lines p LEFT JOIN events e ON e.id = p.event_id AND e.workspace_id = p.workspace_id
 WHERE p.workspace_id = ?1 AND p.scope = 'band' AND p.part != '' AND p.day >= ?3 AND p.day < ?4 AND p.created_at > ?5
 AND coalesce(p.author_id, 0) <> ?2
 AND NOT EXISTS (SELECT 1 FROM availability a WHERE a.member_id = ?2 AND a.day = p.day AND a.part = p.part AND a.answer = 'kan')
 AND (e.id IS NULL OR e.state != 'geschrapt')
 GROUP BY p.day, p.part, p.event_id ORDER BY p.day DESC`, m.Workspace.ID, m.ID, from, today, c.Since)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		it := BandChange{Kind: "notes"}
		var part string
		if err := rows.Scan(&it.Day, &part, &it.Event, &it.Label, &it.N, &it.At); err != nil {
			return err
		}
		c.Items = append(c.Items, it)
	}
	return rows.Err()
}
