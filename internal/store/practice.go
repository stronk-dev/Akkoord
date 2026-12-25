package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
)

// Practice (docs/UX.md §4d): a personal work list ("werklijst") of songs and
// sections that need work, and chord-change drill scores. No scheduling: the
// member decides what to practise. All of it is private to the member: every
// query here is keyed by the member's own id.

// WorkItem is one thing on a member's work list. Section "" is the whole song.
type WorkSource struct {
	Song       int64  `json:"song"`
	Sheet      int64  `json:"sheet,omitempty"`
	Section    string `json:"section"`
	Part       string `json:"part,omitempty"`
	PartLabel  string `json:"part_label,omitempty"`
	Instrument string `json:"instrument,omitempty"`
	Change     string `json:"change,omitempty"`
	Shapes     string `json:"shapes,omitempty"`
	// Take, Start, End: the take moment this item came from (M45), seconds on
	// the recording's own timeline; 0 without one.
	Take  int64   `json:"take,omitempty"`
	Start float64 `json:"start,omitempty"`
	End   float64 `json:"end,omitempty"`
}

type WorkItem struct {
	WorkSource
	Collection string `json:"collection,omitempty"`
	ID         int64  `json:"id"`
	Note       string `json:"note"`
	Pos        int    `json:"pos"`
	Created    int64  `json:"created"`        // unix seconds
	Done       int64  `json:"done,omitempty"` // unix seconds; 0 = open
	// Learn: the Leerlijst this item came from (learn_lists.id), the band's
	// group in the one list (migration 0132); 0 = the member's own item.
	Learn int64 `json:"learn,omitempty"`
}

// PracticeEntry is one drill in the practice log: what was drilled (a
// wissel, a reeks or door elkaar) at which tempo. Song or Sheet is the bron
// it came from (0: none, or gone). Shapes are the vorm keys (music/vorm.ts);
// ” for rows from before migration 0022.
type PracticeEntry struct {
	ID      int64  `json:"id"`
	Song    int64  `json:"song"`
	Sheet   int64  `json:"sheet,omitempty"`
	Section string `json:"section"`
	Kind    string `json:"kind"`
	Change  string `json:"change"`
	Shapes  string `json:"shapes"`
	BPM     int    `json:"bpm,omitempty"`
	Count   int    `json:"count,omitempty"`
	Seconds int    `json:"seconds"`
	At      int64  `json:"at"`
	// From another band of the same person: only the shapes and the tempo
	// (the tempo per grip shape follows the person, docs/BANDS.md).
	Elsewhere bool `json:"elsewhere,omitempty"`
}

// Gig is the next performance with a setlist.
type Gig struct {
	Day     string  `json:"day"`
	Start   string  `json:"start,omitempty"`
	Place   string  `json:"place,omitempty"`
	Setlist int64   `json:"setlist"`
	Name    string  `json:"setlist_name"`
	Songs   []int64 `json:"songs"`
}

// Practice is what the practice view needs.
type Practice struct {
	Work   []WorkItem      `json:"work"` // open items in the member's order, then done ones, latest first
	Drills []PracticeEntry `json:"drills"`
	Gig    *Gig            `json:"gig"`
	Gigs   []Gig           `json:"gigs"` // the next few performances with a setlist (the readiness rings); Gigs[0] is Gig
	// Learn: the member's Leerlijst header (who made it, for which gig,
	// whose parts, shared or not) with its songs; their ticks are the
	// learn items in Work. nil: no list.
	Learn *LearnList `json:"learn,omitempty"`
	// Next: the next confirmed date with a set (a rehearsal or a gig), so
	// Oefenen links to that date's parts without a detour via the agenda (J12).
	Next *PracticeDate `json:"next,omitempty"`
}

// PracticeDate names one event and its set for Oefenen's date view.
type PracticeDate struct {
	Event   int64  `json:"event"`
	Setlist int64  `json:"setlist"` // 0: the date's rehearsal programme (M23)
	Day     string `json:"day"`
	Kind    string `json:"kind"`
}

// PracticeSong reports whether a song belongs to the band and is not deleted.
func (s *Store) PracticeSong(ctx context.Context, ws, song int64) error {
	var n int
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`, song, ws).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

const workCols = `w.id, coalesce(w.song_id,0), w.section, w.note, w.pos, w.created_at, coalesce(w.done_at, 0),
 coalesce(v.id,0),coalesce(v.name,''), w.part_key,w.part_label,w.instrument,w.change,w.shapes,coalesce(w.learn_list,0),
 coalesce(w.take_id,0),coalesce(w.take_start,0),coalesce(w.take_end,0)`

// Check visibility on each read too. An ownership change cannot expose
// someone else's collection name via an existing personal work item.
const workFrom = ` FROM work_items w
 LEFT JOIN voicing_sheets v ON v.id=w.sheet_id AND v.song_id IS NULL AND
 ((v.workspace_id=w.workspace_id AND v.owner_account IS NULL)
 OR v.owner_account=(SELECT account_id FROM members WHERE id=w.member_id)) `

func scanWork(sc interface{ Scan(...any) error }) (WorkItem, error) {
	var it WorkItem
	err := sc.Scan(&it.ID, &it.Song, &it.Section, &it.Note, &it.Pos, &it.Created, &it.Done, &it.Sheet, &it.Collection, &it.Part, &it.PartLabel, &it.Instrument, &it.Change, &it.Shapes, &it.Learn, &it.Take, &it.Start, &it.End)
	return it, err
}

func (s *Store) workItem(ctx context.Context, m Member, id int64) (WorkItem, error) {
	it, err := scanWork(s.DB.QueryRowContext(ctx, `SELECT `+workCols+workFrom+` WHERE w.id = ? AND w.member_id = ?`, id, m.ID))
	if errors.Is(err, sql.ErrNoRows) {
		return it, ErrNotFound
	}
	return it, err
}

// AddWork stores private practice targets. A part label is the member's own
// snapshot and confers no rights. Resolve access and deduplicate in the same
// transaction so two devices cannot race to create the same open item.
func (s *Store) AddWork(ctx context.Context, m Member, src WorkSource, note string) (it WorkItem, created bool, err error) {
	var id int64
	err = s.tx(ctx, func(tx *sql.Tx) error {
		return addWork(ctx, tx, m, src, note, false, &id, &created)
	})
	if err == nil {
		it, err = s.workItem(ctx, m, id)
	}
	return it, created, err
}

// UpdateWork changes the note (when note is not nil) and ticks an item off or
// reopens it (when done is not nil). A reopened item of the member's own goes
// to the end of the list; a Leerlijst item keeps the band's order.
func (s *Store) UpdateWork(ctx context.Context, m Member, id int64, note *string, done *bool) (WorkItem, error) {
	if _, err := s.workItem(ctx, m, id); err != nil {
		return WorkItem{}, err
	}
	if note != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE work_items SET note = ? WHERE id = ? AND member_id = ?`, *note, id, m.ID); err != nil {
			return WorkItem{}, err
		}
	}
	if done != nil && *done {
		if _, err := s.DB.ExecContext(ctx, `UPDATE work_items SET done_at = ? WHERE id = ? AND member_id = ? AND done_at IS NULL`, now(), id, m.ID); err != nil {
			return WorkItem{}, err
		}
	} else if done != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE work_items SET done_at = NULL,
			pos = CASE WHEN learn_list IS NULL THEN (SELECT coalesce(max(pos), 0) + 1 FROM work_items WHERE member_id = ?2 AND done_at IS NULL) ELSE pos END
			WHERE id = ?1 AND member_id = ?2 AND done_at IS NOT NULL`, id, m.ID); err != nil {
			return WorkItem{}, err
		}
	}
	return s.workItem(ctx, m, id)
}

// DeleteWork removes one of the member's own items. A song the band put on
// the member's Leerlijst is not theirs to remove (ErrConflict): they tick it
// off, and the band takes it away.
func (s *Store) DeleteWork(ctx context.Context, m Member, id int64) error {
	it, err := s.workItem(ctx, m, id)
	if err != nil {
		return err
	}
	if it.Learn != 0 {
		return ErrConflict
	}
	return affected(s.DB.ExecContext(ctx, `DELETE FROM work_items WHERE id = ? AND member_id = ? AND learn_list IS NULL`, id, m.ID))
}

// OrderWork sets the order of the member's own open items: ids first, in
// that order; ids that are not the member's, or Leerlijst items (the band's
// order), are ignored.
func (s *Store) OrderWork(ctx context.Context, m Member, ids []int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for i, id := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE work_items SET pos = ? WHERE id = ? AND member_id = ? AND learn_list IS NULL`, i+1, id, m.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// LogDrill stores a chord-change drill score.
func (s *Store) LogDrill(ctx context.Context, m Member, e PracticeEntry) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO practice_log(workspace_id, member_id, song_id, sheet_id, section, kind, change, shapes, bpm, count, seconds, at)
		VALUES (?,?,nullif(?,0),nullif(?,0),?,?,?,?,?,?,?,?)`, m.Workspace.ID, m.ID, e.Song, e.Sheet, e.Section, e.Kind, e.Change, e.Shapes, e.BPM, e.Count, e.Seconds, e.At)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// Practice returns the member's own work list (open items, then the latest
// 200 done ones), drill scores since `since` (unix seconds), and the band's
// next gig from `today` (YYYY-MM-DD) on.
func (s *Store) Practice(ctx context.Context, m Member, today string, since int64) (Practice, error) {
	p := Practice{Work: []WorkItem{}, Drills: []PracticeEntry{}}
	for _, q := range []string{
		`SELECT ` + workCols + workFrom + `LEFT JOIN songs s ON s.id=w.song_id
			WHERE w.member_id = ? AND w.workspace_id = ? AND (w.song_id IS NULL OR s.workspace_id=w.workspace_id AND s.deleted_at IS NULL) AND w.done_at IS NULL ORDER BY w.learn_list IS NULL, w.pos, w.id`,
		`SELECT ` + workCols + workFrom + `LEFT JOIN songs s ON s.id=w.song_id
			WHERE w.member_id = ? AND w.workspace_id = ? AND (w.song_id IS NULL OR s.workspace_id=w.workspace_id AND s.deleted_at IS NULL) AND w.done_at IS NOT NULL ORDER BY w.done_at DESC, w.id DESC LIMIT 200`,
	} {
		rows, err := s.DB.QueryContext(ctx, q, m.ID, m.Workspace.ID)
		if err != nil {
			return p, err
		}
		for rows.Next() {
			it, err := scanWork(rows)
			if err != nil {
				rows.Close()
				return p, err
			}
			p.Work = append(p.Work, it)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return p, err
		}
	}
	// A take moment shows only while the member may still hear that take
	// (M45): a take made private again or gone leaves the song item.
	seen := map[int64]bool{}
	for i := range p.Work {
		w := &p.Work[i]
		if w.Take == 0 {
			continue
		}
		ok, known := seen[w.Take]
		if !known {
			var err error
			if ok, err = s.RecordingVisible(ctx, w.Take, m); err != nil {
				return p, err
			}
			seen[w.Take] = ok
		}
		if !ok {
			w.Take, w.Start, w.End = 0, 0, 0
		}
	}
	// A drill of a deleted song stays when it has shapes (they still carry a
	// tempo); an old row without shapes means nothing without its song.
	rows, err := s.DB.QueryContext(ctx, `SELECT l.id, coalesce(l.song_id, 0), coalesce(l.sheet_id, 0), l.section, l.kind, l.change, l.shapes, l.bpm, l.count, l.seconds, l.at
		FROM practice_log l LEFT JOIN songs s ON s.id = l.song_id
		WHERE l.member_id = ? AND l.workspace_id = ? AND l.at >= ? AND (l.shapes != '' OR s.deleted_at IS NULL AND s.id IS NOT NULL)
		ORDER BY l.at, l.id LIMIT 5000`, m.ID, m.Workspace.ID, since)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var e PracticeEntry
		if err := rows.Scan(&e.ID, &e.Song, &e.Sheet, &e.Section, &e.Kind, &e.Change, &e.Shapes, &e.BPM, &e.Count, &e.Seconds, &e.At); err != nil {
			rows.Close()
			return p, err
		}
		p.Drills = append(p.Drills, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return p, err
	}
	other, err := s.cells().otherDrills(ctx, m.Account, m.Workspace.ID, since)
	if err != nil {
		return p, err
	}
	p.Drills = append(p.Drills, other...)
	sort.SliceStable(p.Drills, func(i, j int) bool { return p.Drills[i].At < p.Drills[j].At })
	if l, err := s.LearnListOf(ctx, m.Workspace.ID, m.ID); err == nil {
		p.Learn = &l
	} else if !errors.Is(err, ErrNotFound) {
		return p, err
	}
	p.Gigs, err = s.UpcomingGigs(ctx, m.Workspace.ID, today, 3)
	if len(p.Gigs) > 0 {
		p.Gig = &p.Gigs[0]
	}
	if err == nil && Full(m.Tier) {
		var n PracticeDate
		// The next confirmed date with songs of its own: its set, else its programme (M23; Setlist 0).
		e := s.DB.QueryRowContext(ctx, `SELECT e.id, coalesce(e.setlist_id, 0), e.day, e.kind FROM events e
			WHERE e.workspace_id = ? AND e.state = 'bevestigd' AND e.day >= ? AND `+hasDateSongsSQL("e")+`
			ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id LIMIT 1`, m.Workspace.ID, today).Scan(&n.Event, &n.Setlist, &n.Day, &n.Kind)
		if e == nil {
			p.Next = &n
		} else if !errors.Is(e, sql.ErrNoRows) {
			err = e
		}
	}
	return p, err
}

// Carry only the person's tempo history across the band boundary.
func (s localCells) otherDrills(ctx context.Context, acct, exclude, since int64) ([]PracticeEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT l.id, l.kind, l.shapes, l.bpm, l.seconds, l.at FROM practice_log l
		JOIN members o ON o.id = l.member_id
		WHERE o.account_id = ? AND l.workspace_id <> ? AND l.at >= ? AND l.shapes != '' ORDER BY l.at, l.id LIMIT 5000`, acct, exclude, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var drills []PracticeEntry
	for rows.Next() {
		e := PracticeEntry{Elsewhere: true}
		if err := rows.Scan(&e.ID, &e.Kind, &e.Shapes, &e.BPM, &e.Seconds, &e.At); err != nil {
			return nil, err
		}
		drills = append(drills, e)
	}
	return drills, rows.Err()
}

// NextGig is the nearest performance (optreden) from today on that has a
// setlist, with the setlist's songs in order; nil when there is none.
func (s *Store) NextGig(ctx context.Context, ws int64, today string) (*Gig, error) {
	gs, err := s.UpcomingGigs(ctx, ws, today, 1)
	if err != nil || len(gs) == 0 {
		return nil, err
	}
	return &gs[0], nil
}

// UpcomingGigs: the next n performances (optreden) from today on that have a
// setlist, nearest first, each with the setlist's songs in order.
func (s *Store) UpcomingGigs(ctx context.Context, ws int64, today string, n int) ([]Gig, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.day, e.start, e.place, l.id, l.name, l.body_json FROM events e JOIN setlists l ON l.id = e.setlist_id
		WHERE e.workspace_id = ? AND l.workspace_id = ? AND e.kind = 'optreden' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id LIMIT ?`, ws, ws, today, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	gigs := []Gig{}
	for rows.Next() {
		var g Gig
		var start sql.NullString
		var body string
		if err := rows.Scan(&g.Day, &start, &g.Place, &g.Setlist, &g.Name, &body); err != nil {
			return nil, err
		}
		g.Start = start.String
		var b struct {
			Items []struct {
				Song int64 `json:"song"`
			} `json:"items"`
		}
		json.Unmarshal([]byte(body), &b)
		g.Songs = []int64{}
		for _, it := range b.Items {
			if it.Song > 0 {
				g.Songs = append(g.Songs, it.Song)
			}
		}
		gigs = append(gigs, g)
	}
	return gigs, rows.Err()
}

func addWork(ctx context.Context, tx *sql.Tx, m Member, src WorkSource, note string, onlyNew bool, id *int64, created *bool) error {
	var allowed bool
	var e error
	if src.Sheet != 0 {
		e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM voicing_sheets WHERE id=? AND song_id IS NULL AND `+visibleSheet+`)`, src.Sheet, m.Workspace.ID, m.Account).Scan(&allowed)
	} else {
		e = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id=? AND workspace_id=? AND deleted_at IS NULL)`, src.Song, m.Workspace.ID).Scan(&allowed)
	}
	if e != nil {
		return e
	}
	if !allowed {
		return ErrNotFound
	}
	e = tx.QueryRowContext(ctx, `SELECT id FROM work_items WHERE member_id=? AND song_id IS nullif(?,0) AND sheet_id IS nullif(?,0)
            AND section=? AND part_key=? AND shapes=? AND (shapes!='' OR change=?)
            AND take_id IS nullif(?,0) AND coalesce(take_start,0)=? AND done_at IS NULL ORDER BY id LIMIT 1`,
		m.ID, src.Song, src.Sheet, src.Section, src.Part, src.Shapes, src.Change, src.Take, src.Start).Scan(id)
	if e == nil {
		if note != "" {
			if onlyNew {
				return ErrConflict
			}
			_, e = tx.ExecContext(ctx, `UPDATE work_items SET note=? WHERE id=? AND member_id=?`, note, *id, m.ID)
		}
		return e
	}
	if !errors.Is(e, sql.ErrNoRows) {
		return e
	}
	var start, end any
	if src.Take != 0 {
		start, end = src.Start, src.End
	}
	res, e := tx.ExecContext(ctx, `INSERT INTO work_items(workspace_id,member_id,song_id,sheet_id,section,part_key,part_label,instrument,change,shapes,note,pos,created_at,take_id,take_start,take_end)
            VALUES(?,?,nullif(?,0),nullif(?,0),?,?,?,?,?,?,?,(SELECT coalesce(max(pos),0)+1 FROM work_items WHERE member_id=? AND done_at IS NULL),?,nullif(?,0),?,?)`,
		m.Workspace.ID, m.ID, src.Song, src.Sheet, src.Section, src.Part, src.PartLabel, src.Instrument, src.Change, src.Shapes, note, m.ID, now(), src.Take, start, end)
	if e != nil {
		return e
	}
	*created = true
	*id, e = res.LastInsertId()
	return e
}
