package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
)

// Practice: per member, per song and optionally per section ("" = the whole
// song). A rating updates the item's schedule (SM-2 style, see Schedule) and
// is kept in the log together with chord-change drill scores. All of it is
// private to the member: every query here is keyed by the member's own id.

// Ratings.
const (
	Again = 1 // opnieuw
	Hard  = 2 // moeilijk
	Good  = 3 // goed
	Easy  = 4 // makkelijk
)

const (
	startEase   = 2.5
	minEase     = 1.3
	maxEase     = 3.0
	maxInterval = 180.0 // days
	secsPerDay  = 86400
)

// PracticeItem is the scheduling state of one song or section for a member.
type PracticeItem struct {
	Song       int64   `json:"song"`
	Section    string  `json:"section"`
	Due        int64   `json:"due"`      // unix seconds
	Interval   float64 `json:"interval"` // days
	Ease       float64 `json:"ease"`
	Reps       int     `json:"reps"`
	Lapses     int     `json:"lapses"`
	LastAt     int64   `json:"last_at"`
	LastRating int     `json:"last_rating"`
}

// PracticeEntry is one line of the practice log: a rating or a drill score.
type PracticeEntry struct {
	ID      int64  `json:"id"`
	Song    int64  `json:"song"`
	Section string `json:"section"`
	Kind    string `json:"kind"` // rating | drill
	Rating  int    `json:"rating,omitempty"`
	Change  string `json:"change,omitempty"`
	BPM     int    `json:"bpm,omitempty"`
	Count   int    `json:"count,omitempty"`
	Seconds int    `json:"seconds,omitempty"`
	At      int64  `json:"at"`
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
	Items []PracticeItem  `json:"items"`
	Log   []PracticeEntry `json:"log"`
	Gig   *Gig            `json:"gig"`
	Now   int64           `json:"now"` // server time, unix seconds
}

func round2(x float64) float64 { return math.Round(x*100) / 100 }

// Schedule is the item after a rating at time at (unix seconds). prev is nil
// for a first rating. Intervals grow with the ease on good ratings, from the
// time that really passed when practising early; "opnieuw" brings the item
// back tomorrow and lowers its ease.
func Schedule(prev *PracticeItem, rating int, at int64) PracticeItem {
	it := PracticeItem{Ease: startEase}
	if prev != nil {
		it = *prev
	}
	prevIv := it.Interval
	elapsed := 0.0
	if prev != nil {
		elapsed = math.Max(0, float64(at-prev.LastAt)/secsPerDay)
	}
	// The interval that was really tested: practising early proves less.
	base := math.Max(1, elapsed)
	if elapsed >= prevIv {
		base = math.Max(1, (prevIv+elapsed)/2)
	}
	var iv float64
	switch rating {
	case Again:
		it.Lapses++
		it.Reps = 0
		it.Ease -= 0.2
		iv = 1
	case Hard:
		it.Ease -= 0.15
		iv = math.Max(1, math.Min(prevIv, base)*1.2)
	case Good:
		if it.Reps == 0 {
			iv = 2
		} else {
			iv = math.Max(prevIv, base*it.Ease)
		}
		it.Reps++
	default: // Easy
		if it.Reps == 0 {
			iv = 4
		} else {
			iv = math.Max(prevIv, base*it.Ease*1.3)
		}
		it.Ease += 0.15
		it.Reps++
	}
	it.Ease = round2(math.Max(minEase, math.Min(maxEase, it.Ease)))
	it.Interval = round2(math.Min(maxInterval, iv))
	it.Due = at + int64(it.Interval*secsPerDay)
	it.LastAt = at
	it.LastRating = rating
	return it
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

func getItem(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, member, song int64, section string) (*PracticeItem, error) {
	it := PracticeItem{Song: song, Section: section}
	err := q.QueryRowContext(ctx, `SELECT due, interval, ease, reps, lapses, last_at, last_rating FROM practice_items
		WHERE member_id = ? AND song_id = ? AND section = ?`, member, song, section).
		Scan(&it.Due, &it.Interval, &it.Ease, &it.Reps, &it.Lapses, &it.LastAt, &it.LastRating)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &it, nil
}

func putItem(ctx context.Context, tx *sql.Tx, m Member, it PracticeItem) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO practice_items(member_id, song_id, section, workspace_id, due, interval, ease, reps, lapses, last_at, last_rating)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(member_id, song_id, section) DO UPDATE SET due = excluded.due, interval = excluded.interval, ease = excluded.ease,
			reps = excluded.reps, lapses = excluded.lapses, last_at = excluded.last_at, last_rating = excluded.last_rating`,
		m.ID, it.Song, it.Section, m.Workspace.ID, it.Due, it.Interval, it.Ease, it.Reps, it.Lapses, it.LastAt, it.LastRating)
	return err
}

// RatePractice logs a rating and reschedules the item. A rating older than
// the item's last one (an offline tap arriving late) is replayed in order.
func (s *Store) RatePractice(ctx context.Context, m Member, song int64, section string, rating, seconds int, at int64) (PracticeItem, int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return PracticeItem{}, 0, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO practice_log(workspace_id, member_id, song_id, section, kind, rating, seconds, at) VALUES (?,?,?,?,'rating',?,?,?)`,
		m.Workspace.ID, m.ID, song, section, rating, seconds, at)
	if err != nil {
		return PracticeItem{}, 0, err
	}
	id, _ := res.LastInsertId()
	prev, err := getItem(ctx, tx, m.ID, song, section)
	if err != nil {
		return PracticeItem{}, 0, err
	}
	var it PracticeItem
	if prev == nil || prev.LastAt <= at {
		it = Schedule(prev, rating, at)
		it.Song, it.Section = song, section
		if err := putItem(ctx, tx, m, it); err != nil {
			return it, 0, err
		}
	} else if it, err = replay(ctx, tx, m, song, section); err != nil {
		return it, 0, err
	}
	return it, id, tx.Commit()
}

// replay rebuilds an item from its ratings in the log (after an undo or a
// late rating); without ratings the item is removed.
func replay(ctx context.Context, tx *sql.Tx, m Member, song int64, section string) (PracticeItem, error) {
	rows, err := tx.QueryContext(ctx, `SELECT rating, at FROM practice_log WHERE member_id = ? AND song_id = ? AND section = ? AND kind = 'rating' ORDER BY at, id`,
		m.ID, song, section)
	if err != nil {
		return PracticeItem{}, err
	}
	var cur *PracticeItem
	for rows.Next() {
		var r int
		var at int64
		if err := rows.Scan(&r, &at); err != nil {
			rows.Close()
			return PracticeItem{}, err
		}
		it := Schedule(cur, r, at)
		it.Song, it.Section = song, section
		cur = &it
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return PracticeItem{}, err
	}
	if cur == nil {
		_, err := tx.ExecContext(ctx, `DELETE FROM practice_items WHERE member_id = ? AND song_id = ? AND section = ?`, m.ID, song, section)
		return PracticeItem{Song: song, Section: section}, err
	}
	return *cur, putItem(ctx, tx, m, *cur)
}

// LogDrill stores a chord-change drill score.
func (s *Store) LogDrill(ctx context.Context, m Member, song int64, section, change string, bpm, count, seconds int, at int64) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO practice_log(workspace_id, member_id, song_id, section, kind, change, bpm, count, seconds, at)
		VALUES (?,?,?,?,'drill',?,?,?,?,?)`, m.Workspace.ID, m.ID, song, section, change, bpm, count, seconds, at)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// UndoPractice removes one of the member's own log entries; a rating's item is
// rebuilt from the ratings that are left.
func (s *Store) UndoPractice(ctx context.Context, m Member, id int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var song int64
	var section, kind string
	err = tx.QueryRowContext(ctx, `SELECT song_id, section, kind FROM practice_log WHERE id = ? AND member_id = ?`, id, m.ID).Scan(&song, &section, &kind)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM practice_log WHERE id = ?`, id); err != nil {
		return err
	}
	if kind == "rating" {
		if _, err := replay(ctx, tx, m, song, section); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Practice returns the member's own items and log since `since` (unix
// seconds), and the band's next gig from `today` (YYYY-MM-DD) on.
func (s *Store) Practice(ctx context.Context, m Member, today string, since int64) (Practice, error) {
	p := Practice{Items: []PracticeItem{}, Log: []PracticeEntry{}, Now: now()}
	rows, err := s.DB.QueryContext(ctx, `SELECT i.song_id, i.section, i.due, i.interval, i.ease, i.reps, i.lapses, i.last_at, i.last_rating
		FROM practice_items i JOIN songs s ON s.id = i.song_id
		WHERE i.member_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL ORDER BY i.due`, m.ID, m.Workspace.ID)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var it PracticeItem
		if err := rows.Scan(&it.Song, &it.Section, &it.Due, &it.Interval, &it.Ease, &it.Reps, &it.Lapses, &it.LastAt, &it.LastRating); err != nil {
			rows.Close()
			return p, err
		}
		p.Items = append(p.Items, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return p, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT l.id, l.song_id, l.section, l.kind, coalesce(l.rating, 0), l.change, l.bpm, l.count, l.seconds, l.at
		FROM practice_log l JOIN songs s ON s.id = l.song_id
		WHERE l.member_id = ? AND s.workspace_id = ? AND s.deleted_at IS NULL AND l.at >= ? ORDER BY l.at, l.id LIMIT 5000`, m.ID, m.Workspace.ID, since)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var e PracticeEntry
		if err := rows.Scan(&e.ID, &e.Song, &e.Section, &e.Kind, &e.Rating, &e.Change, &e.BPM, &e.Count, &e.Seconds, &e.At); err != nil {
			rows.Close()
			return p, err
		}
		p.Log = append(p.Log, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return p, err
	}
	p.Gig, err = s.NextGig(ctx, m.Workspace.ID, today)
	return p, err
}

// NextGig is the nearest performance (optreden) from today on that has a
// setlist, with the setlist's songs in order; nil when there is none.
func (s *Store) NextGig(ctx context.Context, ws int64, today string) (*Gig, error) {
	var g Gig
	var start sql.NullString
	var body string
	err := s.DB.QueryRowContext(ctx, `SELECT e.day, e.start, e.place, l.id, l.name, l.body_json FROM events e JOIN setlists l ON l.id = e.setlist_id
		WHERE e.workspace_id = ? AND l.workspace_id = ? AND e.kind = 'optreden' AND e.day >= ?
		ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id LIMIT 1`, ws, ws, today).
		Scan(&g.Day, &start, &g.Place, &g.Setlist, &g.Name, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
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
	return &g, nil
}
