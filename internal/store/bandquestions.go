package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Vraag het de band (DESIGN §6.6): a visitor of the public band page asks the
// band something (a booking, a question) without an account and without an
// e-mail address on the page. The question is stored here and lands in the
// band's channel Algemeen as a message from "Bandpagina" with a card that
// points at it; every lid and invaller gets a notice. The card shows the
// visitor's name, how to reach them, when and the question only while it is
// kept: bandQuestionKeep after it came in, or until a lid removes it. Nothing
// else of the visitor is stored (no address, no device). Migration 0120.

const (
	// BandQuestionKeep: how long a question is kept (ms).
	BandQuestionKeep = 90 * 24 * 3600 * 1000
	// BandQuestionsPerDay: questions per band a day; the server's own guard
	// adds a limit per client.
	BandQuestionsPerDay = 10
	// BandQuestionsServerDay: questions for the whole server a day.
	BandQuestionsServerDay = 200
	// Length caps, in runes.
	BandQuestionName, BandQuestionContact, BandQuestionPeriod, BandQuestionBody = 60, 120, 80, 1000
)

// BandQuestion is a visitor's question as the band sees it.
type BandQuestion struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Contact string `json:"contact"`
	Period  string `json:"period,omitempty"`
	Body    string `json:"body"`
	At      int64  `json:"at"` // unix ms
}

// ErrQuestionsFull: the band (or the server) took enough questions today.
var ErrQuestionsFull = errors.New("enough questions for today")

// questionChannel: the band's channel Algemeen (else its oldest open band
// channel; else a new Algemeen), where questions land.
func questionChannel(ctx context.Context, tx *sql.Tx, ws int64, at int64) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM conversations WHERE workspace_id = ? AND scope = ? AND kind = 'channel' AND archived_at IS NULL
		ORDER BY title = 'Algemeen' DESC, id LIMIT 1`, ws, ScopeBand).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES (?, ?, 'channel', 'Algemeen', ?, ?)`, ScopeBand, ws, at, at)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// AddBandQuestion stores a question for band ws (fields already cleaned and
// checked) and posts its card in the band's channel. It returns the
// conversation and the members told.
func (s *Store) AddBandQuestion(ctx context.Context, ws int64, q BandQuestion) (conv int64, told []int64, err error) {
	now := nowMS()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var band int
		since := now - 24*3600*1000
		tx.QueryRowContext(ctx, `SELECT count(*) FROM band_questions WHERE workspace_id = ? AND created_at > ?`, ws, since).Scan(&band)
		if band >= BandQuestionsPerDay || questionsToday(ctx, tx, since) >= BandQuestionsServerDay {
			return ErrQuestionsFull
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO band_questions(workspace_id, name, contact, period, body, created_at) VALUES (?,?,?,?,?,?)`,
			ws, q.Name, q.Contact, q.Period, q.Body, now)
		if err != nil {
			return err
		}
		id, _ := res.LastInsertId()
		if conv, err = questionChannel(ctx, tx, ws, now); err != nil {
			return err
		}
		card, _ := json.Marshal(map[string]any{"kind": "vraag", "id": id})
		// No author: the message is the page's, and never names the visitor.
		res, err = tx.ExecContext(ctx, `INSERT INTO messages(conversation_id, workspace_id, author_label, body, card_json, created_at, updated_at)
			VALUES (?, ?, 'Bandpagina', 'Een vraag via de openbare bandpagina.', ?, ?, ?)`, conv, ws, string(card), now, now)
		if err != nil {
			return err
		}
		msg, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE conversations SET last_at = max(last_at, ?) WHERE id = ?`, now, conv); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller')`, ws)
		if err != nil {
			return err
		}
		for rows.Next() {
			var m int64
			rows.Scan(&m)
			told = append(told, m)
		}
		rows.Close()
		for _, m := range told {
			if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, conversation_id, message_id, created_at) VALUES (?, 'vraag', ?, ?, ?)`, m, conv, msg, now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, nil, err
	}
	for _, m := range told {
		s.noticed(0, m, 0)
	}
	return conv, told, nil
}

// BandQuestionOf: question id of band ws while it is kept (ErrNotFound otherwise).
func (s *Store) BandQuestionOf(ctx context.Context, ws, id int64) (BandQuestion, error) {
	q := BandQuestion{ID: id}
	err := s.DB.QueryRowContext(ctx, `SELECT name, contact, period, body, created_at FROM band_questions WHERE id = ? AND workspace_id = ? AND created_at > ?`,
		id, ws, nowMS()-BandQuestionKeep).Scan(&q.Name, &q.Contact, &q.Period, &q.Body, &q.At)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return q, err
}

// DeleteBandQuestion removes a question of band ws (a lid: "Nu weghalen");
// its card then says it is gone. The visitor's name, contact, period and
// question are erased from the database file, not only unlinked (erase).
func (s *Store) DeleteBandQuestion(ctx context.Context, ws, id int64) error {
	return s.erase(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM band_questions WHERE id = ? AND workspace_id = ?`, id, ws)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// PurgeBandQuestions erases questions older than BandQuestionKeep, of bands
// and of musicians (musicianquestions.go).
func (s *Store) PurgeBandQuestions(ctx context.Context) {
	s.purgeMusicianQuestions(ctx)
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM band_questions WHERE created_at <= ?`, nowMS()-BandQuestionKeep).Scan(&n)
	if n == 0 {
		return
	}
	s.erase(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `DELETE FROM band_questions WHERE created_at <= ?`, nowMS()-BandQuestionKeep)
		return err
	})
}
