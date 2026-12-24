package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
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
	// The band's answer on the visitor's status page (W34) and when it was
	// given; the gig made from the question (*Maak er een optreden van*).
	Answer   string `json:"answer,omitempty"`
	AnswerAt int64  `json:"answer_at,omitempty"`
	Event    int64  `json:"event,omitempty"`
	EventDay string `json:"event_day,omitempty"`
}

// QuestionPrefix starts a visitor's status code: "VRAAG-" and a request
// code (bandrequests.go). Only its hash is stored.
const QuestionPrefix = "VRAAG-"

// BandQuestionAnswer: the answer's length cap, in runes.
const BandQuestionAnswer = 1000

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
func (s *Store) AddBandQuestion(ctx context.Context, ws int64, q BandQuestion) (conv int64, told []int64, code string, err error) {
	now := nowMS()
	key := RequestCode()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var band int
		since := now - 24*3600*1000
		tx.QueryRowContext(ctx, `SELECT count(*) FROM band_questions WHERE workspace_id = ? AND created_at > ?`, ws, since).Scan(&band)
		if band >= BandQuestionsPerDay || questionsToday(ctx, tx, since) >= BandQuestionsServerDay {
			return ErrQuestionsFull
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO band_questions(workspace_id, name, contact, period, body, created_at, code_hash) VALUES (?,?,?,?,?,?,?)`,
			ws, q.Name, q.Contact, q.Period, q.Body, now, HashToken("vraag:"+key))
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
		return 0, nil, "", err
	}
	for _, m := range told {
		s.noticed(0, m, 0)
	}
	return conv, told, QuestionPrefix + key, nil
}

// BandQuestionOf: question id of band ws while it is kept (ErrNotFound otherwise).
func (s *Store) BandQuestionOf(ctx context.Context, ws, id int64) (BandQuestion, error) {
	q := BandQuestion{ID: id}
	err := s.DB.QueryRowContext(ctx, `SELECT q.name, q.contact, q.period, q.body, q.created_at, q.answer, coalesce(q.answer_at, 0),
		coalesce(e.id, 0), coalesce(e.day, '')
		FROM band_questions q LEFT JOIN events e ON e.id = q.event_id AND e.workspace_id = q.workspace_id AND e.state != 'geschrapt'
		WHERE q.id = ? AND q.workspace_id = ? AND q.created_at > ?`,
		id, ws, nowMS()-BandQuestionKeep).Scan(&q.Name, &q.Contact, &q.Period, &q.Body, &q.At, &q.Answer, &q.AnswerAt, &q.Event, &q.EventDay)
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

// AnswerBandQuestion: a lid's answer on the visitor's status page (W34).
// A new answer replaces the old one; an empty answer takes it away.
func (s *Store) AnswerBandQuestion(ctx context.Context, m Member, id int64, answer string) (BandQuestion, error) {
	if m.Tier != TierLid {
		return BandQuestion{}, ErrForbidden
	}
	var at any
	if answer != "" {
		at = nowMS()
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE band_questions SET answer = ?, answer_at = ? WHERE id = ? AND workspace_id = ? AND created_at > ?`,
		answer, at, id, m.Workspace.ID, nowMS()-BandQuestionKeep)
	if err != nil {
		return BandQuestion{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return BandQuestion{}, ErrNotFound
	}
	return s.BandQuestionOf(ctx, m.Workspace.ID, id)
}

// QuestionGig: *Maak er een optreden van*. A lid makes the question a gig:
// a voorstel in the band's planner on day (and start, when given), linked
// to the question so its card and the visitor's status page lead to it.
// The direct agreement on that gig starts with the visitor's name as the
// organiser (direct.go). A question has at most one live gig.
func (s *Store) QuestionGig(ctx context.Context, m Member, id int64, day, start string) (Event, error) {
	if m.Tier != TierLid {
		return Event{}, ErrForbidden
	}
	var ev int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var name string
		var linked int64
		err := tx.QueryRowContext(ctx, `SELECT q.name, coalesce(e.id, 0) FROM band_questions q
			LEFT JOIN events e ON e.id = q.event_id AND e.workspace_id = q.workspace_id AND e.state != 'geschrapt'
			WHERE q.id = ? AND q.workspace_id = ? AND q.created_at > ?`, id, m.Workspace.ID, nowMS()-BandQuestionKeep).Scan(&name, &linked)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if linked != 0 {
			ev = linked
			return nil
		}
		part := "avond"
		if start != "" {
			part = DayPart(start)
		}
		if ev, err = insertEvent(ctx, tx, m, Event{Day: day, Part: part, Kind: "optreden", Start: start, Note: "Vraag via de bandpagina: " + name, State: "voorstel"}); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE band_questions SET event_id = ? WHERE id = ?`, ev, id)
		return err
	})
	if err != nil {
		return Event{}, err
	}
	return s.Event(ctx, m.Workspace.ID, ev)
}

// QuestionStatus is what the holder of a question's code sees (W34): the
// band, their own question, the band's answer, the gig the band made of it
// and, once the band shared that gig's agreement, its card (the organiser's
// line only, like a DIRECT- code). Never a member, a planner or a setlist.
type QuestionStatus struct {
	Band     string      `json:"band"`
	Slug     string      `json:"slug,omitempty"` // the band's public page, while it is public
	Ask      bool        `json:"ask,omitempty"`  // the page still takes questions
	Name     string      `json:"name"`
	Period   string      `json:"period,omitempty"`
	Body     string      `json:"body"`
	At       int64       `json:"at"`
	Until    int64       `json:"until"`
	Answer   string      `json:"answer,omitempty"`
	AnswerAt int64       `json:"answer_at,omitempty"`
	GigDay   string      `json:"gig_day,omitempty"`
	GigStart string      `json:"gig_start,omitempty"`
	GigState string      `json:"gig_state,omitempty"`
	Card     *DirectCard `json:"card,omitempty"`
	// Workspace and Question: for the server's live events, never sent.
	Workspace int64 `json:"-"`
	Question  int64 `json:"-"`
}

// questionByCode: the kept question whose code this is.
func (s *Store) questionByCode(ctx context.Context, typed string) (ws, id int64, err error) {
	t := strings.ToUpper(strings.TrimSpace(typed))
	if !strings.HasPrefix(t, QuestionPrefix) {
		return 0, 0, ErrNotFound
	}
	key, ok := CanonRequestCode(t[len(QuestionPrefix):])
	if !ok {
		return 0, 0, ErrNotFound
	}
	err = s.DB.QueryRowContext(ctx, `SELECT workspace_id, id FROM band_questions WHERE code_hash = ? AND created_at > ?`,
		HashToken("vraag:"+key), nowMS()-BandQuestionKeep).Scan(&ws, &id)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return ws, id, err
}

// QuestionByCode: the status of the question whose code this is. With
// confirm, the visitor confirms their line of the shared agreement on rev.
func (s *Store) QuestionByCode(ctx context.Context, code string, confirm bool, rev int64) (QuestionStatus, error) {
	ws, id, err := s.questionByCode(ctx, code)
	if err != nil {
		return QuestionStatus{}, err
	}
	q, err := s.BandQuestionOf(ctx, ws, id)
	if err != nil {
		return QuestionStatus{}, err
	}
	out := QuestionStatus{Name: q.Name, Period: q.Period, Body: q.Body, At: q.At, Until: q.At + BandQuestionKeep, Answer: q.Answer, AnswerAt: q.AnswerAt, Workspace: ws, Question: id}
	var public, ask bool
	var slug string
	s.DB.QueryRowContext(ctx, `SELECT w.name, coalesce(bp.public_on, 0), coalesce(bp.public_slug, ''), coalesce(bp.show_ask, 0)
		FROM workspaces w LEFT JOIN band_pages bp ON bp.workspace_id = w.id WHERE w.id = ?`, ws).Scan(&out.Band, &public, &slug, &ask)
	if public && slug != "" {
		out.Slug, out.Ask = slug, ask
	}
	if q.Event != 0 {
		var hash []byte
		s.DB.QueryRowContext(ctx, `SELECT e.day, coalesce(e.start, ''), e.state, (SELECT d.code_hash FROM direct_agreements d WHERE d.event_id = e.id ORDER BY d.rev DESC LIMIT 1)
			FROM events e WHERE e.id = ? AND e.workspace_id = ?`, q.Event, ws).Scan(&out.GigDay, &out.GigStart, &out.GigState, &hash)
		if len(hash) != 0 {
			var edit *DirectEdit
			if confirm {
				edit = &DirectEdit{Action: "confirm", Rev: rev}
			}
			c, err := s.directAgreement(ctx, 0, 0, hash, edit)
			if err != nil && (confirm || !errors.Is(err, ErrNotFound)) {
				return QuestionStatus{}, err
			}
			if err == nil {
				out.Card = &c
			}
		}
	}
	if confirm && out.Card == nil {
		return QuestionStatus{}, ErrEveningState
	}
	return out, nil
}

// DeleteQuestionByCode: the visitor removes their own question (and with
// it their name, contact and question) from the band; its card says it is gone.
func (s *Store) DeleteQuestionByCode(ctx context.Context, code string) (ws int64, err error) {
	ws, id, err := s.questionByCode(ctx, code)
	if err != nil {
		return 0, err
	}
	return ws, s.DeleteBandQuestion(ctx, ws, id)
}
