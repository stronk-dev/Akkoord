package store

import (
	"context"
	"database/sql"
	"errors"
)

// NightMediaAccess delegates the decision to server.mayViewMedia. Read the
// audience switch and media in the same snapshot as the recording checks.
type NightMediaAccess func(viewer int64, tier string, item Media, aanhang bool) bool

// seesNight: m sees something of night n (its address; read through the
// rows' nights, so an afspraak's address finds its night on any day).
func seesNight(ctx context.Context, tx *sql.Tx, m Member, n Night, media NightMediaAccess) (bool, error) {
	var visible bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM recordings r
 WHERE r.workspace_id=?1 AND `+recAtNight("?2", "?3", "?4")+`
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
 WHERE i.workspace_id=?1 AND `+mediaAtNight("i", "?2", "?3", "?4"), m.Workspace.ID, n.Day, n.Part, n.Event)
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
// and private rounds, by its address: every loose night of that day part
// becomes one, the night of the new afspraak (makeAfspraak). Only its
// grouping changes. No files are moved or shared.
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
	if _, err := tx.ExecContext(ctx, `UPDATE nights SET rev=rev WHERE 0`); err != nil {
		return Night{}, err
	}
	if ok, err := activeFullMember(ctx, tx, m); err != nil || !ok {
		if err == nil {
			err = ErrNotFound
		}
		return Night{}, err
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
	if err := syncNights(ctx, tx, ws, m.ID); err != nil {
		return Night{}, err
	}
	night, err := absorbLooseNights(ctx, tx, ws, n, m.ID)
	if err != nil {
		return Night{}, err
	}
	next, err := makeAfspraak(ctx, tx, m, night, e)
	if err != nil {
		return Night{}, err
	}
	return next, tx.Commit()
}

// absorbLooseNights gathers every loose night at address n into one (the
// night the address was given to, else the oldest), as LinkNight moves the
// whole address. Nights left empty stay, unlisted.
func absorbLooseNights(ctx context.Context, tx *sql.Tx, ws int64, n Night, by int64) (NightRow, error) {
	ids, err := nightsAtKey(ctx, tx, ws, n.Key())
	if err != nil {
		return NightRow{}, err
	}
	if len(ids) == 0 {
		id, err := newNight(ctx, tx, ws, n.Day, n.Part, 0, 0, by)
		if err != nil {
			return NightRow{}, err
		}
		ids = []int64{id}
	}
	keep := ids[0]
	var owner int64
	if err := tx.QueryRowContext(ctx, `SELECT night_id FROM night_keys WHERE workspace_id=? AND key=?`, ws, n.Key()).Scan(&owner); err == nil {
		for _, id := range ids {
			if id == owner {
				keep = id
			}
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return NightRow{}, err
	}
	for _, id := range ids {
		if id == keep {
			continue
		}
		for _, t := range append([]string{"recordings", "media", "pad_lines", "media_nights", "played"}, nightKeyed...) {
			if _, err := tx.ExecContext(ctx, `UPDATE OR IGNORE `+t+` SET night_id=? WHERE night_id=?`, keep, id); err != nil {
				return NightRow{}, err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE judge_progress SET night_id=? WHERE night_id=?`, keep, id); err != nil {
			return NightRow{}, err
		}
	}
	return nightByID(ctx, tx, ws, keep)
}

// A save from an already open editor must conflict instead of detaching the
// recording again. Keep the existing revision history and review protections.
// The recordings of loose night n (and those at its address without a
// night) take the afspraak.
func attachNightRecordings(ctx context.Context, tx *sql.Tx, m Member, n NightRow, next Night) error {
	ws := m.Workspace.ID
	const mine = ` FROM recordings WHERE workspace_id=?1 AND (night_id=?5 OR (night_id IS NULL AND day=?2
 AND coalesce(part,'')=?4 AND event_id IS NULL)) AND kind='session'`
	// The same snapshot format as a normal save, without inviting the band
	// to rate the same takes again. Keep previous private snapshots private.
	const snapshot = recordingSnapshot + mine + ` AND parent_id IS NULL AND state!='uploading' ON CONFLICT(recording_id,rev) DO NOTHING`
	if _, err := tx.ExecContext(ctx, snapshot, ws, n.Day, 0, n.Part, n.ID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE recordings SET event_id=?,part=?,rev=rev+1,updated_at=?
 WHERE workspace_id=? AND (night_id=? OR (night_id IS NULL AND day=? AND coalesce(part,'')=? AND event_id IS NULL)) AND kind='session'`,
		next.Event, next.Part, now(), ws, n.ID, n.Day, n.Part); err != nil {
		return err
	}
	// The afspraak is new: every recording on it came from this night.
	const after = recordingSnapshot + ` FROM recordings WHERE workspace_id=?1 AND event_id=?2
 AND kind='session' AND parent_id IS NULL AND state!='uploading' ON CONFLICT(recording_id,rev) DO NOTHING`
	_, err := tx.ExecContext(ctx, after, ws, next.Event, m.ID)
	return err
}
