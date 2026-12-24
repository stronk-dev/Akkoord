package store

import (
	"context"
	"database/sql"
	"errors"
)

// Changing a night (S96 §2.2): Bij een afspraak zetten (MergeNight),
// Loshalen (UnmergeNight), Afspraak van maken (MakeAfspraak) and the
// archive. Each changes the one nights row, on its current revision, and
// stores a night revision (hard rule 4); a stale base is refused with
// ErrStale and the current night. Who may: lid and invaller who see
// something of the night (leader 23 Dec, S96 Q3), as LinkNight. Only the
// grouping changes: nothing is shared, and private rounds stay private.

// seesNightID: m sees something of night id itself (its recordings,
// kladblok lines or photos), not of another night at the same address.
func seesNightID(ctx context.Context, tx *sql.Tx, m Member, id int64, media NightMediaAccess) (bool, error) {
	var visible bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM recordings r WHERE r.workspace_id=?1 AND r.night_id=?2
 AND r.kind='session' AND r.parent_id IS NULL AND (r.state!='uploading' OR r.uploaded_by=?3) AND `+visibleSQL("?3")+`)
 OR EXISTS (SELECT 1 FROM pad_lines p WHERE p.workspace_id=?1 AND p.night_id=?2 AND (p.scope='band' OR p.author_id=?3))`,
		m.Workspace.ID, id, m.ID).Scan(&visible)
	if err != nil || visible {
		return visible, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT coalesce(i.uploader_id,0),coalesce(i.shared_at,0),i.state,i.warn,coalesce(s.aanhang,0)
 FROM media i LEFT JOIN media_nights s USING(workspace_id,day,part,event_id)
 WHERE i.workspace_id=? AND i.night_id=?`, m.Workspace.ID, id)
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

// activeFull: m is an active lid or invaller of the band, read inside tx.
func activeFullMember(ctx context.Context, tx *sql.Tx, m Member) (bool, error) {
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE workspace_id=? AND id=? AND tier IN ('lid','invaller') AND removed_at IS NULL)`, m.Workspace.ID, m.ID).Scan(&ok)
	return ok && Full(m.Tier), err
}

// editableNight reads night id for a change by m on base: ErrNotFound
// when m may not change it or sees nothing of it (exactly like a missing
// night), ErrStale with the current night when base is not its revision.
func editableNight(ctx context.Context, tx *sql.Tx, m Member, id, base int64, media NightMediaAccess) (NightRow, error) {
	if ok, err := activeFullMember(ctx, tx, m); err != nil || !ok {
		if err == nil {
			err = ErrNotFound
		}
		return NightRow{}, err
	}
	// Rows an older writer left without a night get theirs first.
	if err := syncNights(ctx, tx, m.Workspace.ID, m.ID); err != nil {
		return NightRow{}, err
	}
	n, err := nightByID(ctx, tx, m.Workspace.ID, id)
	if err != nil {
		return NightRow{}, err
	}
	if ok, err := seesNightID(ctx, tx, m, id, media); err != nil || !ok {
		if err == nil {
			err = ErrNotFound
		}
		return NightRow{}, err
	}
	if n.Rev != base {
		return n, ErrStale
	}
	return n, nil
}

// bumpNight writes a change of night id on base and its revision.
func bumpNight(ctx context.Context, tx *sql.Tx, id, base, by int64, set string, args ...any) error {
	res, err := tx.ExecContext(ctx, `UPDATE nights SET `+set+`, rev=rev+1 WHERE id=? AND rev=?`, append(args, id, base)...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrStale
	}
	return nightRevision(ctx, tx, id, by)
}

// MergeNight is Bij een afspraak zetten: losse opname id is added to the
// night of afspraak event, an afspraak of the same day. Nights added to
// this one move along (one hop, never a chain).
func (s *Store) MergeNight(ctx context.Context, m Member, id, base, event int64, media NightMediaAccess) (NightRow, error) {
	var out NightRow
	err := s.tx(ctx, func(tx *sql.Tx) error {
		n, err := editableNight(ctx, tx, m, id, base, media)
		if err != nil {
			out = n
			return err
		}
		if n.Event != 0 {
			return ErrConflict
		}
		var day string
		if err := tx.QueryRowContext(ctx, `SELECT day FROM events WHERE workspace_id=? AND id=?`, m.Workspace.ID, event).Scan(&day); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				err = ErrNotFound
			}
			return err
		}
		if day != n.Day {
			return ErrConflict
		}
		home, err := nightOf(ctx, tx, m.Workspace.ID, event, m.ID)
		if err != nil {
			return err
		}
		if n.MergedInto != home {
			if err := bumpNight(ctx, tx, id, base, m.ID, `merged_into=?`, home); err != nil {
				return err
			}
		}
		if err := repointChildren(ctx, tx, id, home, m.ID); err != nil {
			return err
		}
		out, err = nightByID(ctx, tx, m.Workspace.ID, id)
		return err
	})
	return out, err
}

// repointChildren moves the nights added to night from onto home, each as
// a revision of its own.
func repointChildren(ctx context.Context, tx *sql.Tx, from, home, by int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT id, rev FROM nights WHERE merged_into=? AND id!=?`, from, home)
	if err != nil {
		return err
	}
	type child struct{ id, rev int64 }
	var kids []child
	for rows.Next() {
		var c child
		if err := rows.Scan(&c.id, &c.rev); err != nil {
			rows.Close()
			return err
		}
		kids = append(kids, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, c := range kids {
		if err := bumpNight(ctx, tx, c.id, c.rev, by, `merged_into=?`, home); err != nil {
			return err
		}
	}
	return nil
}

// UnmergeNight is Loshalen: night id is a losse opname of its own again.
// Content that arrives for it later stays with it (looseNight).
func (s *Store) UnmergeNight(ctx context.Context, m Member, id, base int64, media NightMediaAccess) (NightRow, error) {
	var out NightRow
	err := s.tx(ctx, func(tx *sql.Tx) error {
		n, err := editableNight(ctx, tx, m, id, base, media)
		if err != nil {
			out = n
			return err
		}
		if n.MergedInto == 0 {
			return ErrConflict
		}
		if err := bumpNight(ctx, tx, id, base, m.ID, `merged_into=NULL`); err != nil {
			return err
		}
		out, err = nightByID(ctx, tx, m.Workspace.ID, id)
		return err
	})
	return out, err
}

// MakeAfspraak is Afspraak van maken: losse opname id becomes the night of
// a new past afspraak e on its day. The night row takes the afspraak; its
// own content goes along in the legacy columns (dual write until the
// cleanup), recordings as a revision each, as LinkNight did.
func (s *Store) MakeAfspraak(ctx context.Context, m Member, id, base int64, e Event, media NightMediaAccess) (Night, NightRow, error) {
	var next Night
	var out NightRow
	err := s.tx(ctx, func(tx *sql.Tx) error {
		n, err := editableNight(ctx, tx, m, id, base, media)
		if err != nil {
			out = n
			return err
		}
		if next, err = makeAfspraak(ctx, tx, m, n, e); err != nil {
			return err
		}
		out, err = nightByID(ctx, tx, m.Workspace.ID, id)
		return err
	})
	return next, out, err
}

// makeAfspraak converts loose night n into the night of new afspraak e.
func makeAfspraak(ctx context.Context, tx *sql.Tx, m Member, n NightRow, e Event) (Night, error) {
	if n.Event != 0 || e.Day != n.Day || (n.Part != "" && n.Part != e.Part) || e.Setlist != 0 || !Full(m.Tier) {
		return Night{}, ErrConflict
	}
	ws := m.Workspace.ID
	ev, err := insertEvent(ctx, tx, m, e)
	if err != nil {
		return Night{}, err
	}
	old := n.Legacy()
	next := Night{Day: n.Day, Part: e.Part, Event: ev}
	if _, err := tx.ExecContext(ctx, `INSERT INTO night_links(workspace_id,old_key,new_key,event_id) VALUES (?,?,?,?)`, ws, old.Key(), next.Key(), ev); err != nil {
		return Night{}, err
	}
	// The night's own rows (and rows at its address an older writer left
	// without a night) take the afspraak in their legacy columns.
	mine := func(t nightTable) string {
		return `workspace_id=?3 AND (night_id=?4 OR (night_id IS NULL AND ` + t.where + ` AND day=?5 AND ` + t.part + `=?6 AND ` + t.ev + `=0))`
	}
	for _, stmt := range []string{
		`UPDATE media SET event_id=?1, part=?2 WHERE ` + mine(nightMedia),
		`UPDATE OR IGNORE media_nights SET event_id=?1, part=?2 WHERE ` + mine(nightAlbums),
		// The evening's kladblok goes along, every line, also the private ones.
		`UPDATE pad_lines SET event_id=?1, part=?2 WHERE ` + mine(nightPad),
	} {
		if _, err := tx.ExecContext(ctx, stmt, ev, e.Part, ws, n.ID, n.Day, n.Part); err != nil {
			return Night{}, err
		}
	}
	// The archive, judging, the public page and its consent links go along
	// (S96 M6: a public page left on the loose key showed nothing).
	if err := rekeyNight(ctx, tx, ws, old.Key(), next.Key()); err != nil {
		return Night{}, err
	}
	if err := attachNightRecordings(ctx, tx, m, n, next); err != nil {
		return Night{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE nights SET event_id=?, part=?, merged_into=NULL, rev=rev+1 WHERE id=?`, ev, e.Part, n.ID); err != nil {
		return Night{}, err
	}
	if err := nightRevision(ctx, tx, n.ID, m.ID); err != nil {
		return Night{}, err
	}
	if err := addNightKey(ctx, tx, ws, next.Key(), n.ID); err != nil {
		return Night{}, err
	}
	return next, syncNights(ctx, tx, ws, m.ID)
}

// nightsAtKey: the nights a text address names: the afspraak's night, or
// every loose night of that day part.
func nightsAtKey(ctx context.Context, q queryer, ws int64, key string) ([]int64, error) {
	n, ok := ParseNight(key)
	if !ok {
		return nil, nil
	}
	rows, err := q.QueryContext(ctx, `SELECT id FROM nights WHERE workspace_id=?1 AND CASE WHEN ?4!=0 THEN event_id=?4
 ELSE event_id IS NULL AND day=?2 AND part=?3 END ORDER BY id`, ws, n.Day, n.Part, n.Event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// ArchiveNight archives (on) or brings back the night at a text address
// of band ws, by member by, as a night revision; the legacy mark is
// written beside it. Nothing is deleted: the night's takes leave the
// band's lists except those someone kept, favoured or referenced
// (shelvedSQL).
func (s *Store) ArchiveNight(ctx context.Context, ws int64, night string, by int64, on bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := syncNights(ctx, tx, ws, by); err != nil {
			return err
		}
		ids, err := nightsAtKey(ctx, tx, ws, night)
		if err != nil {
			return err
		}
		if len(ids) == 0 && on {
			id, err := keyNight(ctx, tx, ws, night, by)
			if err != nil {
				return err
			}
			if id != 0 {
				ids = []int64{id}
			}
		}
		at := nowMS()
		for _, id := range ids {
			var res sql.Result
			if on {
				res, err = tx.ExecContext(ctx, `UPDATE nights SET archived_at=?, archived_by=nullif(?,0), rev=rev+1 WHERE id=? AND archived_at IS NULL`, at, by, id)
			} else {
				res, err = tx.ExecContext(ctx, `UPDATE nights SET archived_at=NULL, archived_by=NULL, rev=rev+1 WHERE id=? AND archived_at IS NOT NULL`, id)
			}
			if err != nil {
				return err
			}
			if k, _ := res.RowsAffected(); k > 0 {
				if err := nightRevision(ctx, tx, id, by); err != nil {
					return err
				}
			}
		}
		if !on {
			_, err := tx.ExecContext(ctx, `DELETE FROM archived_nights WHERE workspace_id = ? AND night = ?`, ws, night)
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(workspace_id, night) DO NOTHING`, ws, night, by, at)
		return err
	})
}

// nightArchivedBy: who archived the night at a text address, and when (the
// legacy mark for a night that has no row yet).
func (s *Store) nightArchivedBy(ctx context.Context, ws int64, key string) (by string, at int64) {
	if ids, err := nightsAtKey(ctx, s.DB, ws, key); err == nil && len(ids) > 0 {
		for _, id := range ids {
			var name string
			var when int64
			if s.DB.QueryRowContext(ctx, `SELECT coalesce(m.display_name, ''), g.archived_at FROM nights g LEFT JOIN members m ON m.id = g.archived_by
				WHERE g.id = ? AND g.archived_at IS NOT NULL`, id).Scan(&name, &when) == nil && when > at {
				by, at = name, when
			}
		}
		if at != 0 {
			return by, at
		}
	}
	s.DB.QueryRowContext(ctx, `SELECT coalesce(m.display_name, ''), a.archived_at FROM archived_nights a LEFT JOIN members m ON m.id = a.archived_by
		WHERE a.workspace_id = ? AND a.night = ?`, ws, key).Scan(&by, &at)
	return by, at
}
