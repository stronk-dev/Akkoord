package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Vraag deze muzikant (E59, DESIGN §6.6): a visitor of a musician's public
// page (/muzikant/{slug}) asks the musician something, an organiser looking
// for a solo act or a fan, without an account and without an address on the
// page. It mirrors Vraag het de band (bandquestions.go): the same caps and
// the same 90 days. A musician has no band channel, so the question lands in
// Ik → Muzikantkaart with a notice in their own bell (scene_notices kind
// 'vraag'); only that person sees it. Nothing else of the visitor is kept.
// Migration 0207 (provisional number).

// MusicianQuestionsPerDay: questions per musician a day.
const MusicianQuestionsPerDay = BandQuestionsPerDay

// questionsToday: questions that came in through any public page in the
// last day, for the server-wide cap (BandQuestionsServerDay).
func questionsToday(ctx context.Context, tx *sql.Tx, since int64) int {
	var n int
	tx.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM band_questions WHERE created_at > ?1) + (SELECT count(*) FROM musician_questions WHERE created_at > ?1)`, since).Scan(&n)
	return n
}

// AddMusicianQuestion stores a question for the musician acct (fields
// already cleaned and checked) and puts a notice in their bell.
func (s *Store) AddMusicianQuestion(ctx context.Context, acct int64, q BandQuestion) error {
	now := nowMS()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		since := now - 24*3600*1000
		var mine int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM musician_questions WHERE account_id = ? AND created_at > ?`, acct, since).Scan(&mine)
		if mine >= MusicianQuestionsPerDay || questionsToday(ctx, tx, since) >= BandQuestionsServerDay {
			return ErrQuestionsFull
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO musician_questions(account_id, name, contact, period, body, created_at) VALUES (?,?,?,?,?,?)`,
			acct, q.Name, q.Contact, q.Period, q.Body, now)
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()
		// The notice carries no text of the visitor: the bell says a question came in.
		_, err = tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, question_id, created_at) VALUES (?, 'vraag', ?, ?)`, acct, id, now)
		return err
	})
	if err == nil {
		s.noticed(acct, 0, 0)
	}
	return err
}

// MusicianQuestions lists acct's questions while they are kept, newest first.
func (s *Store) MusicianQuestions(ctx context.Context, acct int64) ([]BandQuestion, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, contact, period, body, created_at FROM musician_questions
		WHERE account_id = ? AND created_at > ? ORDER BY created_at DESC, id DESC`, acct, nowMS()-BandQuestionKeep)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BandQuestion{}
	for rows.Next() {
		var q BandQuestion
		if err := rows.Scan(&q.ID, &q.Name, &q.Contact, &q.Period, &q.Body, &q.At); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

// DeleteMusicianQuestion removes one of acct's questions ("Weghalen"); its
// notice goes with it. The visitor's words are erased from the file.
func (s *Store) DeleteMusicianQuestion(ctx context.Context, acct, id int64) error {
	err := s.erase(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM musician_questions WHERE id = ? AND account_id = ?`, id, acct)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
	if err == nil {
		s.noticed(acct, 0, 0)
	}
	return err
}

// purgeMusicianQuestions erases questions older than BandQuestionKeep.
func (s *Store) purgeMusicianQuestions(ctx context.Context) {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM musician_questions WHERE created_at <= ?`, nowMS()-BandQuestionKeep).Scan(&n)
	if n == 0 {
		return
	}
	s.erase(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM musician_questions WHERE created_at <= ?`, nowMS()-BandQuestionKeep)
		return err
	})
}

// ---------- the organiser's door (/avond without a mediator) ----------

// AskTarget is a band or a musician an organiser can ask directly: its
// public page has the question form on.
type AskTarget struct {
	Slug     string   `json:"slug"`
	Name     string   `json:"name"`
	Region   string   `json:"region,omitempty"`
	Genres   []string `json:"genres,omitempty"`
	Boekbaar bool     `json:"boekbaar,omitempty"` // the band said it plays evenings for organisers
	WS       int64    `json:"-"`
	Acct     int64    `json:"-"`
}

func jsonList(s string) []string {
	var out []string
	json.Unmarshal([]byte(s), &out)
	return out
}

// ErrNoMediator: nobody holds the Bemiddelaar role, so nobody would read an
// organiser's request (E59).
var ErrNoMediator = errors.New("no mediator on this server")

// AskableBands lists bands whose public page is on with Vraag het de band,
// Boekbaar bands first. The caller still checks each page's visibility.
func (s *Store) AskableBands(ctx context.Context) ([]AskTarget, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.workspace_id, p.public_slug, w.name, p.region, p.genres_json, coalesce(b.active, 0)
		FROM band_pages p JOIN workspaces w ON w.id = p.workspace_id LEFT JOIN boekbaar b ON b.workspace_id = p.workspace_id
		WHERE p.public_on = 1 AND p.show_ask = 1 AND p.public_slug IS NOT NULL
		ORDER BY coalesce(b.active, 0) DESC, w.name COLLATE NOCASE LIMIT 300`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AskTarget{}
	for rows.Next() {
		var a AskTarget
		var genres string
		if err := rows.Scan(&a.WS, &a.Slug, &a.Name, &a.Region, &genres, &a.Boekbaar); err != nil {
			return nil, err
		}
		a.Genres = jsonList(genres)
		out = append(out, a)
	}
	return out, rows.Err()
}

// AskableMusicians lists musicians whose public page is on with Vraag deze
// muzikant. The caller still checks each page's visibility.
func (s *Store) AskableMusicians(ctx context.Context) ([]AskTarget, error) {
	if !s.MusicianPagesOn(ctx) {
		return []AskTarget{}, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT account_id, public_slug, name, region, instruments_json FROM musician_cards
		WHERE public_on AND shown AND show_ask AND public_slug IS NOT NULL ORDER BY name COLLATE NOCASE LIMIT 300`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AskTarget{}
	for rows.Next() {
		var a AskTarget
		var inst string
		if err := rows.Scan(&a.Acct, &a.Slug, &a.Name, &a.Region, &inst); err != nil {
			return nil, err
		}
		a.Genres = jsonList(inst)
		out = append(out, a)
	}
	return out, rows.Err()
}
