package store

import (
	"context"
	"database/sql"
	"errors"
)

// Writers and readers of night_id (S96 B2). Every row that sits at a night
// (a session recording, a photo or video, a kladblok line, album settings,
// a Gespeeld entry, a public page, a public photo, a consent link, a judge
// cursor) points at its night with night_id. Writers still write the legacy
// address beside it (day, part, event_id, or the night text) until the
// cleanup migration, and then call syncNights, which gives every row of the
// band without a night its night. Readers read the night: a row without one
// (written by an older binary or directly) falls back to its own address.

// A content table: its rows sit at (day, part, event).
type nightTable struct{ name, where, part, ev string }

var (
	nightRecordings = nightTable{"recordings", "kind='session'", "coalesce(part,'')", "coalesce(event_id,0)"}
	nightMedia      = nightTable{"media", "day!=''", "part", "event_id"}
	nightPad        = nightTable{"pad_lines", "1", "part", "coalesce(event_id,0)"}
	nightAlbums     = nightTable{"media_nights", "1", "part", "event_id"}
	nightPlayed     = nightTable{"played", "1", "''", "coalesce(event_id,0)"}
	nightContent    = []nightTable{nightRecordings, nightMedia, nightPad, nightAlbums, nightPlayed}
	// Tables keyed by the night's text address.
	nightKeyed = []string{"public_nights", "media_public", "photo_asks"}
)

// syncNights gives every row of band ws in the named tables (all when none
// are named) that has no night yet its night: an afspraak's own night, or
// for content without one the loose night of its day part (looseNight: on
// a day whose only afspraak is confirmed, added to that afspraak's night).
func syncNights(ctx context.Context, q queryer, ws, by int64, tables ...string) error {
	return syncNightsWith(ctx, q, ws, by, false, tables...)
}

// syncNightsWith: plain loose nights (no automatic joining) when plain is
// set, for an import that carries its own grouping.
func syncNightsWith(ctx context.Context, q queryer, ws, by int64, plain bool, tables ...string) error {
	want := func(name string) bool {
		if len(tables) == 0 {
			return true
		}
		for _, t := range tables {
			if t == name {
				return true
			}
		}
		return false
	}
	for _, t := range nightContent {
		if !want(t.name) {
			continue
		}
		addrs, err := nullNightAddrs(ctx, q, ws, t)
		if err != nil {
			return err
		}
		for _, a := range addrs {
			id, err := contentNight(ctx, q, ws, a, by, plain)
			if err != nil {
				return err
			}
			if _, err := q.ExecContext(ctx, `UPDATE `+t.name+` SET night_id=?1 WHERE workspace_id=?2 AND night_id IS NULL AND `+t.where+`
 AND day=?3 AND `+t.part+`=?4 AND `+t.ev+`=?5`, id, ws, a.Day, a.Part, a.Event); err != nil {
				return err
			}
		}
	}
	for _, name := range nightKeyed {
		if !want(name) {
			continue
		}
		keys, err := nullNightKeys(ctx, q, `SELECT DISTINCT night FROM `+name+` WHERE workspace_id=? AND night_id IS NULL`, ws)
		if err != nil {
			return err
		}
		for _, k := range keys {
			id, err := keyNight(ctx, q, ws, k, by)
			if err != nil || id == 0 {
				return err
			}
			if _, err := q.ExecContext(ctx, `UPDATE `+name+` SET night_id=? WHERE workspace_id=? AND night_id IS NULL AND night=?`, id, ws, k); err != nil {
				return err
			}
		}
	}
	if want("judge_progress") {
		keys, err := nullNightKeys(ctx, q, `SELECT DISTINCT j.night FROM judge_progress j JOIN members m ON m.id=j.member_id WHERE m.workspace_id=? AND j.night_id IS NULL`, ws)
		if err != nil {
			return err
		}
		for _, k := range keys {
			id, err := keyNight(ctx, q, ws, k, by)
			if err != nil || id == 0 {
				return err
			}
			if _, err := q.ExecContext(ctx, `UPDATE judge_progress SET night_id=? WHERE night_id IS NULL AND night=? AND member_id IN (SELECT id FROM members WHERE workspace_id=?)`, id, k, ws); err != nil {
				return err
			}
		}
	}
	return nil
}

func nullNightAddrs(ctx context.Context, q queryer, ws int64, t nightTable) ([]Night, error) {
	rows, err := q.QueryContext(ctx, `SELECT DISTINCT day, `+t.part+`, `+t.ev+` FROM `+t.name+` WHERE workspace_id=? AND night_id IS NULL AND `+t.where, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Night
	for rows.Next() {
		var n Night
		if err := rows.Scan(&n.Day, &n.Part, &n.Event); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func nullNightKeys(ctx context.Context, q queryer, query string, ws int64) ([]string, error) {
	rows, err := q.QueryContext(ctx, query, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// contentNight is the night content at address a goes to: its afspraak's
// night (an afspraak of another band or one that is gone counts as none),
// else a loose night of its day part.
func contentNight(ctx context.Context, q queryer, ws int64, a Night, by int64, plain bool) (int64, error) {
	if a.Event != 0 {
		id, err := nightOf(ctx, q, ws, a.Event, by)
		if !errors.Is(err, ErrNotFound) {
			return id, err
		}
	}
	if plain {
		return plainLooseNight(ctx, q, ws, a.Day, a.Part, by)
	}
	return looseNight(ctx, q, ws, a.Day, a.Part, by)
}

// plainLooseNight: the newest loose night of the day part, created (not
// added to anything) when there is none.
func plainLooseNight(ctx context.Context, q queryer, ws int64, day, part string, by int64) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `SELECT id FROM nights WHERE workspace_id=? AND day=? AND part=? AND event_id IS NULL ORDER BY id DESC LIMIT 1`, ws, day, part).Scan(&id)
	if err == nil || !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	return newNight(ctx, q, ws, day, part, 0, 0, by)
}

// keyNight is the night a text address names, for a row keyed by it (a
// public page, a consent link, an archive mark, a judge cursor): the night
// the address was given to, else the afspraak's night, else the loose
// night of that day part (an existing one first, also when archived or
// added to an afspraak). 0 when the text is no night address.
func keyNight(ctx context.Context, q queryer, ws int64, key string, by int64) (int64, error) {
	n, ok := ParseNight(key)
	if !ok {
		return 0, nil
	}
	var id int64
	err := q.QueryRowContext(ctx, `SELECT night_id FROM night_keys WHERE workspace_id=? AND key=?`, ws, key).Scan(&id)
	if err == nil || !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	if n.Event != 0 {
		id, err := nightOf(ctx, q, ws, n.Event, by)
		if !errors.Is(err, ErrNotFound) {
			return id, err
		}
	}
	if id, err = plainLooseNight(ctx, q, ws, n.Day, n.Part, by); err != nil {
		return 0, err
	}
	return id, addNightKey(ctx, q, ws, key, id)
}

// unpinNight clears the night of row id in table t when the row's legacy
// address no longer names it (a writer moved the row), so syncNights gives
// it the right one. An afspraak's row stays on the afspraak's night
// whatever day it says: the afspraak's day is the night's.
func unpinNight(ctx context.Context, q queryer, t nightTable, id int64) error {
	_, err := q.ExecContext(ctx, `UPDATE `+t.name+` SET night_id=NULL WHERE id=? AND night_id IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM nights g WHERE g.id=`+t.name+`.night_id AND g.workspace_id=`+t.name+`.workspace_id AND CASE WHEN `+t.ev+`!=0 THEN g.event_id=`+t.ev+`
 ELSE g.event_id IS NULL AND g.day=`+t.name+`.day AND g.part=`+t.part+` END)`, id)
	return err
}

// ---------- Readers ----------

// legacyNightSQL: recording r's address in its own columns.
const legacyNightSQL = `'n' || r.day || '_' || coalesce(r.part, '') || '_' || coalesce(r.event_id, 0)`

// Readers group by a row's home night (S96 §2.1, B3): the night a losse
// opname was added to (Bij een afspraak zetten, or the automatic match of a
// day with one afspraak), else the row's own night. homeIDSQL is the home
// of night x, a SQL expression; NULL when x is NULL.
func homeIDSQL(x string) string {
	return `(SELECT coalesce(h.merged_into, h.id) FROM nights h WHERE h.id = ` + x + `)`
}

// recHomeSQL: the home night of recording r.
const recHomeSQL = `(SELECT coalesce(h.merged_into, h.id) FROM nights h WHERE h.id = r.night_id)`

// NightSQL is recording r's night (its session key), read from its home
// night: an afspraak's night is at the afspraak's day and part, also when
// the recording's own day is older (the afspraak was moved), and a losse
// opname added to an afspraak sits at that afspraak.
const NightSQL = `coalesce((SELECT 'n' || g.day || '_' || g.part || '_' || coalesce(g.event_id, 0) FROM nights g WHERE g.id = ` + recHomeSQL + `), ` + legacyNightSQL + `)`

// recDaySQL and recPartSQL: the day and part recording r is shown at, its
// home night's. A recording without a night keeps its own.
const (
	recDaySQL  = `coalesce((SELECT g.day FROM nights g WHERE g.id = ` + recHomeSQL + `), r.day)`
	recPartSQL = `coalesce((SELECT g.part FROM nights g WHERE g.id = ` + recHomeSQL + `), r.part, '')`
)

// atNightSQL: row a (its part and event expressions) sits at the night
// addressed by day d, part p and event e (SQL expressions), through its
// home night: an afspraak's address is the afspraak's night on any day,
// with the losse opnames added to it; a loose address every loose night of
// that day part that was not added to an afspraak.
func atNightSQL(a, part, ev, d, p, e string) string {
	return `(CASE WHEN ` + a + `.night_id IS NULL THEN ` + a + `.day=` + d + ` AND ` + part + `=` + p + ` AND ` + ev + `=` + e +
		` ELSE EXISTS (SELECT 1 FROM nights g WHERE g.id=` + homeIDSQL(a+".night_id") + ` AND CASE WHEN ` + e + `!=0 THEN g.event_id=` + e +
		` ELSE g.event_id IS NULL AND g.day=` + d + ` AND g.part=` + p + ` END) END)`
}

// recAtNight: session recording r sits at night (d, p, e).
func recAtNight(d, p, e string) string {
	return atNightSQL("r", "coalesce(r.part,'')", "coalesce(r.event_id,0)", d, p, e)
}

// mediaAtNight: media row i sits at night (d, p, e).
func mediaAtNight(i, d, p, e string) string {
	return atNightSQL(i, i+".part", i+".event_id", d, p, e)
}

// ---------- Band import ----------

// importNights gives the imported band's rows their nights. A bundle that
// carries its losse opnames (Loose) is grouped as it says: loose nights are
// plain, and those it added to an afspraak are added again. A bundle from
// before nights is grouped as the nights migration grouped existing data
// (0263 step 4: shared band audio on a day whose only afspraak for that part
// is confirmed). Archive marks become the nights' own.
func importNights(ctx context.Context, tx *sql.Tx, ws int64, nights []ImportNight, seat, event map[int64]int64) error {
	explicit := false
	for _, n := range nights {
		explicit = explicit || n.Loose
	}
	if err := syncNightsWith(ctx, tx, ws, 0, true); err != nil {
		return err
	}
	if explicit {
		for _, n := range nights {
			ev := event[n.Merged]
			if !n.Loose || n.Merged == 0 || ev == 0 {
				continue
			}
			if err := mergeLooseAt(ctx, tx, ws, n.Day, n.Part, ev); err != nil {
				return err
			}
		}
	} else if err := matchLooseNights(ctx, tx, ws); err != nil {
		return err
	}
	for _, n := range nights {
		if !n.Archived {
			continue
		}
		ids, err := nightsAtKey(ctx, tx, ws, NightKey(n.Day, n.Part, event[n.Event]))
		if err != nil {
			return err
		}
		for _, id := range ids {
			if err := bumpNightAny(ctx, tx, id, `archived_at=?, archived_by=nullif(?,0)`, n.ArchivedAt, seat[n.ArchivedBy]); err != nil {
				return err
			}
		}
	}
	return nil
}

// bumpNightAny changes night id on whatever revision it has, as a revision.
func bumpNightAny(ctx context.Context, tx *sql.Tx, id int64, set string, args ...any) error {
	if _, err := tx.ExecContext(ctx, `UPDATE nights SET `+set+`, rev=rev+1 WHERE id=?`, append(args, id)...); err != nil {
		return err
	}
	return nightRevision(ctx, tx, id, 0)
}

// mergeLooseAt adds the loose nights of day part to afspraak ev's night.
func mergeLooseAt(ctx context.Context, tx *sql.Tx, ws int64, day, part string, ev int64) error {
	home, err := nightOf(ctx, tx, ws, ev, 0)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil
		}
		return err
	}
	ids, err := nightsAtKey(ctx, tx, ws, NightKey(day, part, 0))
	if err != nil {
		return err
	}
	for _, id := range ids {
		if err := bumpNightAny(ctx, tx, id, `merged_into=?`, home); err != nil {
			return err
		}
	}
	return nil
}

// matchLooseNights: the grouping the nights migration kept (0263 step 4).
func matchLooseNights(ctx context.Context, tx *sql.Tx, ws int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT DISTINCT l.day, l.part, e.id FROM nights l
 JOIN events e ON e.workspace_id = l.workspace_id AND e.day = l.day AND e.state = 'bevestigd' AND (l.part = e.part OR l.part = '')
 WHERE l.workspace_id = ?1 AND l.event_id IS NULL AND l.merged_into IS NULL
   AND EXISTS (SELECT 1 FROM recordings r WHERE r.workspace_id = l.workspace_id AND r.day = l.day
     AND coalesce(r.part, '') = l.part AND r.event_id IS NULL AND r.kind = 'session' AND r.parent_id IS NULL
     AND r.state != 'uploading' AND r.visibility = 'band')
   AND NOT EXISTS (SELECT 1 FROM events o WHERE o.workspace_id = e.workspace_id AND o.day = e.day
     AND o.id != e.id AND (l.part = '' OR o.part = l.part))`, ws)
	if err != nil {
		return err
	}
	type match struct {
		day, part string
		ev        int64
	}
	var ms []match
	for rows.Next() {
		var m match
		if err := rows.Scan(&m.day, &m.part, &m.ev); err != nil {
			rows.Close()
			return err
		}
		ms = append(ms, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, m := range ms {
		if err := mergeLooseAt(ctx, tx, ws, m.day, m.part, m.ev); err != nil {
			return err
		}
	}
	return nil
}
