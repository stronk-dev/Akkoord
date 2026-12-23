package store

import (
	"context"
	"database/sql"
	"errors"
)

// NightMediaAccess delegates the decision to server.mayViewMedia. Read the
// audience switch and media in the same snapshot as the recording checks.
type NightMediaAccess func(viewer int64, tier string, item Media, aanhang bool) bool

func seesNight(ctx context.Context, tx *sql.Tx, m Member, n Night, media NightMediaAccess) (bool, error) {
	var visible bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM recordings r
 WHERE r.workspace_id=?1 AND r.day=?2 AND coalesce(r.part,'')=?3 AND coalesce(r.event_id,0)=?4
 AND r.kind='session' AND r.parent_id IS NULL AND (r.state!='uploading' OR r.uploaded_by=?5)
 AND `+visibleSQL("?5")+`)`, m.Workspace.ID, n.Day, n.Part, n.Event, m.ID).Scan(&visible)
	if err != nil || visible {
		return visible, err
	}
	if visible, err = padSeen(ctx, tx, m, n); err != nil || visible {
		return visible, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT coalesce(i.uploader_id,0),coalesce(i.shared_at,0),i.state,i.warn,coalesce(s.aanhang,0)
 FROM media i LEFT JOIN media_nights s USING(workspace_id,day,part,event_id)
 WHERE i.workspace_id=? AND i.day=? AND i.part=? AND i.event_id=?`, m.Workspace.ID, n.Day, n.Part, n.Event)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var item Media
		var aanhang bool
		if err := rows.Scan(&item.Uploader, &item.SharedAt, &item.State, &item.Warn, &aanhang); err != nil {
			return false, err
		}
		if media(m.ID, m.Tier, item, aanhang) {
			return true, nil
		}
	}
	return false, rows.Err()
}

// matchedRounds projects the same unambiguous shared audio used by Gespeeld.
// A match groups existing night keys for display. It never changes ownership,
// publication, the physical album, a review queue or an archive key.
const matchedRounds = `SELECT DISTINCT r.day,coalesce(r.part,'') raw,e.part,e.id ev
 FROM events e JOIN recordings r ON r.workspace_id=e.workspace_id AND r.day=e.day
 WHERE e.workspace_id=?1 AND e.state='bevestigd' AND r.event_id IS NULL AND ` + bandNightRec

// SessionGroups returns the plan and the actual audio/album keys to browse.
// No private-only round can establish a match. Keep the event's own group
// available only when this viewer can see its contents.
func (s *Store) SessionGroups(ctx context.Context, m Member, n Night, media NightMediaAccess) (string, []string, error) {
	if !Full(m.Tier) {
		return "", nil, nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", nil, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `WITH matches AS (`+matchedRounds+` AND e.day=?2)
 SELECT raw,part,ev FROM matches WHERE ev=CASE WHEN ?3!=0 THEN ?3 ELSE
 (SELECT ev FROM matches WHERE raw=?4) END ORDER BY raw DESC`, m.Workspace.ID, n.Day, n.Event, n.Part)
	if err != nil {
		return "", nil, err
	}
	defer rows.Close()
	var plan Night
	var keys []string
	for rows.Next() {
		var raw string
		plan.Day = n.Day
		if err := rows.Scan(&raw, &plan.Part, &plan.Event); err != nil {
			return "", nil, err
		}
		keys = append(keys, NightKey(n.Day, raw, 0))
	}
	if err := rows.Err(); err != nil || len(keys) == 0 || (n.Event != 0 && n != plan) {
		return "", nil, err
	}
	if ok, err := seesNight(ctx, tx, m, plan, media); err != nil {
		return "", nil, err
	} else if ok {
		keys = append([]string{plan.Key()}, keys...)
	}
	return plan.Key(), keys, nil
}

// LinkedNight gives precedence to a fresh loose upload at the same address.
// An old bookmark must not reveal that a private upload ever existed.
func (s *Store) LinkedNight(ctx context.Context, m Member, n Night, media NightMediaAccess) (Night, error) {
	if n.Event != 0 {
		return n, nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Night{}, err
	}
	defer tx.Rollback()
	return visibleTarget(ctx, tx, m, n, media, true)
}

// A fresh session on the same day part may later be linked too. Never let a
// second conversion of private uploads invalidate somebody else's bookmark.
func visibleTarget(ctx context.Context, tx *sql.Tx, m Member, n Night, media NightMediaAccess, checkCurrent bool) (Night, error) {
	rows, err := tx.QueryContext(ctx, `SELECT new_key FROM night_links WHERE workspace_id=? AND old_key=? ORDER BY event_id DESC`, m.Workspace.ID, n.Key())
	if err != nil {
		return Night{}, err
	}
	var targets []Night
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			rows.Close()
			return Night{}, err
		}
		if linked, ok := ParseNight(key); ok {
			targets = append(targets, linked)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return Night{}, err
	}
	if len(targets) > 0 && checkCurrent {
		if current, err := seesNight(ctx, tx, m, n, media); err != nil || current {
			return n, err
		}
	}
	for _, target := range targets {
		if allowed, err := seesNight(ctx, tx, m, target, media); err != nil || allowed {
			return target, err
		}
	}
	return n, nil
}

// LinkNight attaches a whole loose session, including in-progress uploads
// and private rounds. Only its grouping changes. No files are moved or shared.
func (s *Store) LinkNight(ctx context.Context, m Member, n Night, e Event, media NightMediaAccess) (Night, error) {
	if n.Event != 0 || e.Day != n.Day || (n.Part != "" && n.Part != e.Part) || e.Setlist != 0 || !Full(m.Tier) {
		return Night{}, ErrConflict
	}
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Night{}, err
	}
	defer tx.Rollback()
	// Take the writer lock before checking visibility. A racing conversion
	// cannot create a second appointment or change a private round's audience.
	id, err := insertEvent(ctx, tx, m, e)
	if err != nil {
		return Night{}, err
	}
	var active bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE workspace_id=? AND id=? AND tier IN ('lid','invaller') AND removed_at IS NULL)`, ws, m.ID).Scan(&active); err != nil {
		return Night{}, err
	}
	if !active {
		return Night{}, ErrNotFound
	}
	ok, err := seesNight(ctx, tx, m, n, media)
	if err != nil {
		return Night{}, err
	}
	if !ok {
		current, err := visibleTarget(ctx, tx, m, n, media, false)
		if err != nil {
			return Night{}, err
		}
		if current.Event != 0 {
			return current, ErrStale
		}
		return Night{}, ErrNotFound
	}
	next := Night{Day: n.Day, Part: e.Part, Event: id}
	if _, err := tx.ExecContext(ctx, `INSERT INTO night_links(workspace_id,old_key,new_key,event_id)
 VALUES (?,?,?,?)`, ws, n.Key(), next.Key(), id); err != nil {
		return Night{}, err
	}
	for _, stmt := range []string{
		`UPDATE media SET event_id=?1, part=?2 WHERE workspace_id=?3 AND day=?4 AND part=?5 AND event_id=0`,
		`UPDATE media_nights SET event_id=?1, part=?2 WHERE workspace_id=?3 AND day=?4 AND part=?5 AND event_id=0`,
		// The evening's kladblok goes along, every line, also the private ones.
		`UPDATE pad_lines SET event_id=?1, part=?2 WHERE workspace_id=?3 AND day=?4 AND part=?5 AND event_id IS NULL`,
	} {
		if _, err := tx.ExecContext(ctx, stmt, id, e.Part, ws, n.Day, n.Part); err != nil {
			return Night{}, err
		}
	}
	// The archive, judging, the public page and its consent links go along
	// (S96 M6: a public page left on the loose key showed nothing).
	if err := rekeyNight(ctx, tx, ws, n.Key(), next.Key()); err != nil {
		return Night{}, err
	}
	if err := attachNightRecordings(ctx, tx, m, n, next); err != nil {
		return Night{}, err
	}
	if err := linkNightRow(ctx, tx, m, n, next); err != nil {
		return Night{}, err
	}
	return next, tx.Commit()
}

// linkNightRow: the loose night becomes the new afspraak's night. One row
// changes, as a night revision; content rows that had no night yet get it.
func linkNightRow(ctx context.Context, tx *sql.Tx, m Member, n, next Night) error {
	ws := m.Workspace.ID
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT k.night_id FROM night_keys k JOIN nights g ON g.id=k.night_id
 WHERE k.workspace_id=? AND k.key=? AND g.event_id IS NULL`, ws, n.Key()).Scan(&id)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if id, err = nightOf(ctx, tx, ws, next.Event, m.ID); err != nil {
			return err
		}
	case err != nil:
		return err
	default:
		if _, err := tx.ExecContext(ctx, `UPDATE nights SET event_id=?, part=?, merged_into=NULL, rev=rev+1 WHERE id=?`, next.Event, next.Part, id); err != nil {
			return err
		}
		if err := nightRevision(ctx, tx, id, m.ID); err != nil {
			return err
		}
	}
	if err := addNightKey(ctx, tx, ws, next.Key(), id); err != nil {
		return err
	}
	for _, stmt := range []string{
		`UPDATE recordings SET night_id=?1 WHERE workspace_id=?2 AND event_id=?3 AND kind='session' AND night_id IS NULL`,
		`UPDATE media SET night_id=?1 WHERE workspace_id=?2 AND event_id=?3 AND night_id IS NULL`,
		`UPDATE media_nights SET night_id=?1 WHERE workspace_id=?2 AND event_id=?3 AND night_id IS NULL`,
		`UPDATE pad_lines SET night_id=?1 WHERE workspace_id=?2 AND event_id=?3 AND night_id IS NULL`,
		`UPDATE public_nights SET night_id=?1 WHERE workspace_id=?2 AND night=?4 AND night_id IS NULL`,
		`UPDATE media_public SET night_id=?1 WHERE workspace_id=?2 AND night=?4 AND night_id IS NULL`,
		`UPDATE photo_asks SET night_id=?1 WHERE workspace_id=?2 AND night=?4 AND night_id IS NULL`,
	} {
		if _, err := tx.ExecContext(ctx, stmt, id, ws, next.Event, next.Key()); err != nil {
			return err
		}
	}
	return nil
}

// A save from an already open editor must conflict instead of detaching the
// recording again. Keep the existing revision history and review protections.
func attachNightRecordings(ctx context.Context, tx *sql.Tx, m Member, n, next Night) error {
	ws := m.Workspace.ID
	// The same snapshot format as a normal save, without inviting the band
	// to rate the same takes again. Keep previous private snapshots private.
	const snapshot = recordingSnapshot + ` FROM recordings WHERE workspace_id=?1 AND day=?2
 AND coalesce(part,'')=?4 AND coalesce(event_id,0)=?5 AND kind='session'
 AND parent_id IS NULL AND state!='uploading' ON CONFLICT(recording_id,rev) DO NOTHING`
	if _, err := tx.ExecContext(ctx, snapshot, ws, n.Day, 0, n.Part, n.Event); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE recordings SET event_id=?,part=?,rev=rev+1,updated_at=?
 WHERE workspace_id=? AND day=? AND coalesce(part,'')=? AND event_id IS NULL AND kind='session'`, next.Event, next.Part, now(), ws, n.Day, n.Part); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, snapshot, ws, next.Day, m.ID, next.Part, next.Event)
	return err
}
