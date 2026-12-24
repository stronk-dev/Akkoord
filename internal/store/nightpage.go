package store

import (
	"context"
	"database/sql"
	"errors"
)

// One night, one page (S96 B3/B4). The web app opens every evening on the
// afspraak page: a planned night on its afspraak (/afspraak/{event}), a
// losse opname on /afspraak/los/{night}. These reads give that page what it
// needs by night id: the night, its home, the afspraken of its day (Bij een
// afspraak zetten) and the losse opnames added to an afspraak (Loshalen).
// Visibility is the night's content, as everywhere (seesNightID): a night
// the viewer sees nothing of answers like a missing one.

// NightAfspraak is an afspraak of a losse opname's day, one line of the
// Bij een afspraak zetten sheet.
type NightAfspraak struct {
	ID    int64  `json:"id"`
	Kind  string `json:"kind"`
	Part  string `json:"part"`
	Start string `json:"start,omitempty"`
	Place string `json:"place,omitempty"`
	State string `json:"state"`
}

// MergedNight is a losse opname added to an afspraak's night, as its
// viewer sees it: what it holds and whose it is (Ook van deze avond … ·
// Loshalen). Only what the viewer may see is counted.
type MergedNight struct {
	ID         int64    `json:"id"`
	Rev        int64    `json:"rev"`
	Day        string   `json:"day"`
	Part       string   `json:"part,omitempty"`
	Recordings int      `json:"recordings"`
	Takes      int      `json:"takes"`
	Photos     int      `json:"photos"`
	Videos     int      `json:"videos"`
	Pad        int      `json:"pad"`
	By         []string `json:"by"`
}

// NightPage is one night for its page.
type NightPage struct {
	NightRow
	// Key is the night's own text address (the kladblok, album and strook
	// still take it); HomeKey its home's.
	Key       string `json:"key"`
	Home      int64  `json:"home"`
	HomeEvent int64  `json:"home_event,omitempty"`
	HomeKey   string `json:"home_key"`
	// Afspraken: a losse opname's day's afspraken (Bij een afspraak zetten).
	Afspraken []NightAfspraak `json:"afspraken"`
	// Merged: the losse opnames added to this night that the viewer sees.
	Merged []MergedNight `json:"merged"`
}

// seesNightOrMerged: m sees something of night id or of a night added to it.
func seesNightOrMerged(ctx context.Context, tx *sql.Tx, m Member, id int64, media NightMediaAccess) (bool, error) {
	if ok, err := seesNightID(ctx, tx, m, id, media); err != nil || ok {
		return ok, err
	}
	kids, err := mergedIDs(ctx, tx, id)
	if err != nil {
		return false, err
	}
	for _, k := range kids {
		if ok, err := seesNightID(ctx, tx, m, k, media); err != nil || ok {
			return ok, err
		}
	}
	return false, nil
}

func mergedIDs(ctx context.Context, q queryer, id int64) ([]int64, error) {
	rows, err := q.QueryContext(ctx, `SELECT id FROM nights WHERE merged_into=? ORDER BY id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var k int64
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// nightPage fills page p for night n, seen by m.
func nightPage(ctx context.Context, tx *sql.Tx, m Member, n NightRow, media NightMediaAccess) (NightPage, error) {
	ws := m.Workspace.ID
	p := NightPage{NightRow: n, Key: n.Legacy().Key(), Home: n.Home(), Afspraken: []NightAfspraak{}, Merged: []MergedNight{}}
	home := n
	if n.MergedInto != 0 {
		h, err := nightByID(ctx, tx, ws, n.MergedInto)
		if err != nil {
			return p, err
		}
		home = h
	}
	p.HomeEvent, p.HomeKey = home.Event, home.Legacy().Key()
	if n.Event == 0 {
		rows, err := tx.QueryContext(ctx, `SELECT id, kind, part, coalesce(start,''), place, state FROM events
 WHERE workspace_id=? AND day=? ORDER BY part='avond', coalesce(start,''), id`, ws, n.Day)
		if err != nil {
			return p, err
		}
		for rows.Next() {
			var a NightAfspraak
			if err := rows.Scan(&a.ID, &a.Kind, &a.Part, &a.Start, &a.Place, &a.State); err != nil {
				rows.Close()
				return p, err
			}
			p.Afspraken = append(p.Afspraken, a)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return p, err
		}
	}
	kids, err := mergedIDs(ctx, tx, n.ID)
	if err != nil {
		return p, err
	}
	for _, k := range kids {
		ok, err := seesNightID(ctx, tx, m, k, media)
		if err != nil {
			return p, err
		}
		if !ok {
			continue
		}
		c, err := nightByID(ctx, tx, ws, k)
		if err != nil {
			return p, err
		}
		mn, err := mergedSummary(ctx, tx, m, c, media)
		if err != nil {
			return p, err
		}
		p.Merged = append(p.Merged, mn)
	}
	return p, nil
}

// mergedSummary counts what m sees of night c and names whose it is.
func mergedSummary(ctx context.Context, tx *sql.Tx, m Member, c NightRow, media NightMediaAccess) (MergedNight, error) {
	out := MergedNight{ID: c.ID, Rev: c.Rev, Day: c.Day, Part: c.Part, By: []string{}}
	ws := m.Workspace.ID
	seen := map[string]bool{}
	name := func(n string) {
		if n != "" && !seen[n] {
			seen[n] = true
			out.By = append(out.By, n)
		}
	}
	rows, err := tx.QueryContext(ctx, `SELECT r.source_rev>0, coalesce(u.display_name,'') FROM recordings r LEFT JOIN members u ON u.id=r.uploaded_by
 WHERE r.workspace_id=?1 AND r.night_id=?2 AND r.kind='session' AND r.parent_id IS NULL AND r.state!='uploading' AND `+visibleSQL("?3")+` ORDER BY r.id`, ws, c.ID, m.ID)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var take bool
		var who string
		if err := rows.Scan(&take, &who); err != nil {
			rows.Close()
			return out, err
		}
		if take {
			out.Takes++
		} else {
			out.Recordings++
		}
		name(who)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	rows, err = tx.QueryContext(ctx, `SELECT coalesce(i.uploader_id,0),coalesce(i.shared_at,0),i.state,i.warn,i.kind,coalesce(s.aanhang,0),coalesce(u.display_name,'')
 FROM media i LEFT JOIN media_nights s USING(workspace_id,day,part,event_id) LEFT JOIN members u ON u.id=i.uploader_id
 WHERE i.workspace_id=? AND i.night_id=? ORDER BY i.id`, ws, c.ID)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var item Media
		var aanhang bool
		var who string
		if err := rows.Scan(&item.Uploader, &item.SharedAt, &item.State, &item.Warn, &item.Kind, &aanhang, &who); err != nil {
			rows.Close()
			return out, err
		}
		if !media(m.ID, m.Tier, item, aanhang) {
			continue
		}
		if item.Kind == "video" {
			out.Videos++
		} else {
			out.Photos++
		}
		name(who)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	err = tx.QueryRowContext(ctx, `SELECT count(*) FROM pad_lines WHERE workspace_id=? AND night_id=? AND (scope='band' OR author_id=?)`, ws, c.ID, m.ID).Scan(&out.Pad)
	return out, err
}

// NightPageByID is night id for its page, seen by m: ErrNotFound when m
// is no lid or invaller, or sees nothing of it or of what was added to it.
func (s *Store) NightPageByID(ctx context.Context, m Member, id int64, media NightMediaAccess) (NightPage, error) {
	var out NightPage
	if !Full(m.Tier) {
		return out, ErrNotFound
	}
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		n, err := nightByID(ctx, tx, m.Workspace.ID, id)
		if err != nil {
			return err
		}
		ok, err := seesNightOrMerged(ctx, tx, m, id, media)
		if err != nil {
			return err
		}
		if !ok {
			return ErrNotFound
		}
		out, err = nightPage(ctx, tx, m, n, media)
		return err
	})
	return out, err
}

// AfspraakNightPage is the night of afspraak event for its page (Erna's
// Ook van deze avond … · Loshalen). An afspraak without content has no
// night yet: ID 0 and nothing merged.
func (s *Store) AfspraakNightPage(ctx context.Context, m Member, event int64, media NightMediaAccess) (NightPage, error) {
	out := NightPage{Afspraken: []NightAfspraak{}, Merged: []MergedNight{}}
	if !Full(m.Tier) {
		return out, ErrNotFound
	}
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		var exists bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE workspace_id=? AND id=?)`, m.Workspace.ID, event).Scan(&exists); err != nil {
			return err
		}
		if !exists {
			return ErrNotFound
		}
		n, err := scanNight(tx.QueryRowContext(ctx, `SELECT `+nightCols+` FROM nights WHERE workspace_id=? AND event_id=?`, m.Workspace.ID, event))
		if errors.Is(err, ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		out, err = nightPage(ctx, tx, m, n, media)
		return err
	})
	return out, err
}

// ArchiveNightID archives night id (on) or brings it back (Terughalen in
// Geweest → Gearchiveerd), as a night revision on its current state; the
// legacy mark at its address is written beside it. ErrNotFound when m sees
// nothing of it. Who may is the route's rule (a lid's call).
func (s *Store) ArchiveNightID(ctx context.Context, m Member, id int64, on bool, media NightMediaAccess) (NightRow, error) {
	var out NightRow
	err := s.tx(ctx, func(tx *sql.Tx) error {
		ws := m.Workspace.ID
		n, err := nightByID(ctx, tx, ws, id)
		if err != nil {
			return err
		}
		if ok, err := seesNightOrMerged(ctx, tx, m, id, media); err != nil || !ok {
			if err == nil {
				err = ErrNotFound
			}
			return err
		}
		key := n.Legacy().Key()
		if on && n.ArchivedAt == 0 {
			if err := bumpNight(ctx, tx, id, n.Rev, m.ID, `archived_at=?, archived_by=nullif(?,0)`, nowMS(), m.ID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (?,?,?,?)
 ON CONFLICT(workspace_id, night) DO NOTHING`, ws, key, m.ID, nowMS()); err != nil {
				return err
			}
		}
		if !on && n.ArchivedAt != 0 {
			if err := bumpNight(ctx, tx, id, n.Rev, m.ID, `archived_at=NULL, archived_by=NULL`); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM archived_nights WHERE workspace_id=? AND night=?`, ws, key); err != nil {
				return err
			}
		}
		out, err = nightByID(ctx, tx, ws, id)
		return err
	})
	return out, err
}

// SyncNights gives rows of band ws that an older writer left without a
// night theirs (syncNights), only when there are such rows: the night
// index lists evenings by night id.
func (s *Store) SyncNights(ctx context.Context, ws, by int64) error {
	var pending bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings WHERE workspace_id=?1 AND night_id IS NULL AND kind='session')
 OR EXISTS(SELECT 1 FROM media WHERE workspace_id=?1 AND night_id IS NULL AND day!='')
 OR EXISTS(SELECT 1 FROM pad_lines WHERE workspace_id=?1 AND night_id IS NULL)`, ws).Scan(&pending); err != nil || !pending {
		return err
	}
	return s.tx(ctx, func(tx *sql.Tx) error { return syncNights(ctx, tx, ws, by, "recordings", "media", "pad_lines") })
}

// ResolveNightID is the night behind an old text address for viewer m
// (ResolveNightKey: the same privacy rule), and its home: 0 when the
// viewer sees nothing there.
func (s *Store) ResolveNightID(ctx context.Context, m Member, key string, media NightMediaAccess) (NightRow, NightRow, error) {
	n, err := s.ResolveNightKey(ctx, m, key, media)
	if err != nil {
		return NightRow{}, NightRow{}, err
	}
	var home NightRow
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		ok, err := seesNightOrMerged(ctx, tx, m, n.ID, media)
		if err != nil {
			return err
		}
		if !ok {
			return ErrNotFound
		}
		home = n
		if n.MergedInto != 0 {
			home, err = nightByID(ctx, tx, m.Workspace.ID, n.MergedInto)
		}
		return err
	})
	return n, home, err
}

// joinDayNights is the automatic match (leader 23 Dec, S96 Q1) for content
// that came before its afspraak: when an afspraak is planned, confirmed or
// moved onto day, every losse opname of that day that nobody took loose
// (Loshalen keeps a night loose for good, as in looseNight) and that is not
// archived joins the day's only confirmed afspraak of its part
// (soleAfspraak), each as a night revision by member by.
func joinDayNights(ctx context.Context, tx *sql.Tx, ws int64, day string, by int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT n.id, n.part, n.rev FROM nights n WHERE n.workspace_id=? AND n.day=? AND n.event_id IS NULL
 AND n.merged_into IS NULL AND n.archived_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id=n.id AND r.merged_into IS NOT NULL) ORDER BY n.id`, ws, day)
	if err != nil {
		return err
	}
	type loose struct {
		id, rev int64
		part    string
	}
	var ls []loose
	for rows.Next() {
		var l loose
		if err := rows.Scan(&l.id, &l.part, &l.rev); err != nil {
			rows.Close()
			return err
		}
		ls = append(ls, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, l := range ls {
		ev, err := soleAfspraak(ctx, tx, ws, day, l.part)
		if err != nil || ev == 0 {
			if err != nil {
				return err
			}
			continue
		}
		home, err := nightOf(ctx, tx, ws, ev, by)
		if err != nil {
			return err
		}
		if err := bumpNight(ctx, tx, l.id, l.rev, by, `merged_into=?`, home); err != nil {
			return err
		}
	}
	return nil
}

// JoinDayNights runs joinDayNights for an afspraak's day (planner.go).
func (s *Store) JoinDayNights(ctx context.Context, ws int64, day string, by int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error { return joinDayNights(ctx, tx, ws, day, by) })
}
