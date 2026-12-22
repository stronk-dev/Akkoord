package store

import (
	"context"
	"database/sql"
	"regexp"
)

// The tour's progress per account (I20; UX §8 *Optional first visit*). A chapter and a place
// are short keys the client defines (web/src/app/tourbook.ts); the server
// keeps where someone paused, which chapters are done and which places
// opened their explanation, so it holds on every device. Never the content
// of an example: those exist only in the browser during a chapter.

// TourKey is a chapter or place key: lower case, digits and hyphens.
var TourKey = regexp.MustCompile(`^[a-z][a-z0-9-]{0,39}$`)

// TourSteps bounds a step index (a chapter has 3 to 5 steps).
const TourSteps = 20

// TourMax bounds the rows per account and table, so a stuck client cannot
// fill them (21 chapters, some 40 places).
const TourMax = 100

type TourChapter struct {
	Chapter   string `json:"chapter"`
	Step      *int   `json:"step,omitempty"` // paused here (Later verder)
	DoneAt    int64  `json:"done_at,omitempty"`
	UpdatedAt int64  `json:"updated_at"`
}

type TourResume struct {
	Chapter string `json:"chapter"`
	Step    int    `json:"step"`
	Shown   int    `json:"shown"` // the step's number on the card
}

type TourState struct {
	Chapters []TourChapter `json:"chapters"`
	Resume   *TourResume   `json:"resume"`
	Help     []string      `json:"help_seen"`
}

// Tour reads the account's progress.
func (s *Store) Tour(ctx context.Context, acct int64) (TourState, error) {
	out := TourState{Chapters: []TourChapter{}, Help: []string{}}
	rows, err := s.DB.QueryContext(ctx, `SELECT chapter, step, coalesce(shown, step + 1), coalesce(done_at, 0), updated_at FROM tour_progress WHERE account_id = ? ORDER BY updated_at DESC, chapter`, acct)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var c TourChapter
		var step, shown sql.NullInt64
		if err := rows.Scan(&c.Chapter, &step, &shown, &c.DoneAt, &c.UpdatedAt); err != nil {
			return out, err
		}
		if step.Valid {
			n := int(step.Int64)
			c.Step = &n
			if out.Resume == nil {
				out.Resume = &TourResume{c.Chapter, n, int(shown.Int64)}
			}
		}
		out.Chapters = append(out.Chapters, c)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	hr, err := s.DB.QueryContext(ctx, `SELECT place FROM help_seen WHERE account_id = ? ORDER BY place`, acct)
	if err != nil {
		return out, err
	}
	defer hr.Close()
	for hr.Next() {
		var p string
		if err := hr.Scan(&p); err != nil {
			return out, err
		}
		out.Help = append(out.Help, p)
	}
	return out, hr.Err()
}

func (s *Store) tourRoom(ctx context.Context, table string, acct int64, key string) bool {
	col := map[string]string{"tour_progress": "chapter", "help_seen": "place"}[table]
	var have bool
	var n int
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+` WHERE account_id = ?1 AND `+col+` = ?2), (SELECT count(*) FROM `+table+` WHERE account_id = ?1)`, acct, key).Scan(&have, &n)
	return have || n < TourMax
}

// TourPause: Later verder at step of chapter, shown as number shown (0:
// step + 1). One resume point per account: any other paused chapter is no
// longer paused.
func (s *Store) TourPause(ctx context.Context, acct int64, chapter string, step, shown int) error {
	if shown <= 0 {
		shown = step + 1
	}
	if !TourKey.MatchString(chapter) || step < 0 || step >= TourSteps || shown > step+1 {
		return ErrBadChoice
	}
	if !s.tourRoom(ctx, "tour_progress", acct, chapter) {
		return nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `UPDATE tour_progress SET step = NULL WHERE account_id = ? AND chapter != ? AND step IS NOT NULL`, acct, chapter); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO tour_progress(account_id, chapter, step, shown, updated_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(account_id, chapter) DO UPDATE SET step = excluded.step, shown = excluded.shown, updated_at = excluded.updated_at`,
		acct, chapter, step, shown, s.nowTime().UnixMilli()); err != nil {
		return err
	}
	return tx.Commit()
}

// TourDone: Klaar or Nu echt. The chapter is done and no longer paused.
func (s *Store) TourDone(ctx context.Context, acct int64, chapter string) error {
	if !TourKey.MatchString(chapter) {
		return ErrBadChoice
	}
	if !s.tourRoom(ctx, "tour_progress", acct, chapter) {
		return nil
	}
	now := s.nowTime().UnixMilli()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO tour_progress(account_id, chapter, step, done_at, updated_at) VALUES (?, ?, NULL, ?, ?)
		ON CONFLICT(account_id, chapter) DO UPDATE SET step = NULL, shown = NULL, done_at = excluded.done_at, updated_at = excluded.updated_at`,
		acct, chapter, now, now)
	return err
}

// HelpSeen: the place's explanation opened by itself once (§7.2).
func (s *Store) HelpSeen(ctx context.Context, acct int64, place string) error {
	if !TourKey.MatchString(place) {
		return ErrBadChoice
	}
	if !s.tourRoom(ctx, "help_seen", acct, place) {
		return nil
	}
	_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO help_seen(account_id, place, seen_at) VALUES (?, ?, ?)`, acct, place, s.nowTime().UnixMilli())
	return err
}

// tourGone: the account's tour rows (DeleteAccount).
var tourGone = []string{
	`DELETE FROM tour_progress WHERE account_id = ?`,
	`DELETE FROM help_seen WHERE account_id = ?`,
	`DELETE FROM tour_line WHERE account_id = ?`,
}

// TourLine is the line on top of Vandaag that offers the tour (I20 F18,
// design §5.1) for one membership (member 0: the account without a band).
// Existing: the membership was there before the tour (it reads "Nieuw: …"
// and goes once the tour is opened from it). Hidden: × or, for an existing
// one, opened; it does not come back for that membership.
type TourLine struct {
	Existing bool `json:"existing"`
	Hidden   bool `json:"hidden"`
}

// TourLine reads the line of one membership; no row: a new one, shown.
func (s *Store) TourLine(ctx context.Context, acct, member int64) TourLine {
	var l TourLine
	var hidden sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT existing, hidden_at FROM tour_line WHERE account_id = ? AND member = ?`, acct, member).Scan(&l.Existing, &hidden)
	l.Hidden = hidden.Valid
	return l
}

// HideTourLine: × on the line (or an existing one's tour opened from it).
// The membership's choice is kept; it stays at Hulp.
func (s *Store) HideTourLine(ctx context.Context, acct, member int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO tour_line(account_id, member, hidden_at) VALUES (?, ?, ?)
		ON CONFLICT(account_id, member) DO UPDATE SET hidden_at = coalesce(tour_line.hidden_at, excluded.hidden_at)`, acct, member, s.nowTime().UnixMilli())
	return err
}
