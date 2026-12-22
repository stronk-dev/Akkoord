package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Answer from the notice (DESIGN §10.15): a date ask that reaches a member
// by mail carries two links, Kan and Kan niet. A link is bound to that
// member, that appointment's day part and that one answer; it works once,
// expires at the appointment and never signs anyone in. Only a hash of the
// token is kept (answer_links). Opening the link shows the question; the
// answer is written only by the POST from that page, so a mail scanner that
// fetches every link answers nothing.

// AnswerLink is what a valid link stands for.
type AnswerLink struct {
	Member    Member
	Account   int64
	Tier      string
	Event     int64
	Day       string
	Part      string
	Answer    string // kan | niet
	Kind      string // the appointment's kind (repetitie, optreden, …)
	Start     string // HH:MM or ""
	BandSlug  string
	ExpiresAt int64
}

// answerLinkMax: a link never lives longer than this, even for a date far
// ahead; the next ask brings new ones.
const answerLinkMax = 30 * 24 * time.Hour

func answerLinkHash(tok string) []byte { return HashToken("answer:" + tok) }

// askExpiry: the appointment's start (its day's end without a start time),
// in the server's time zone, at most answerLinkMax from now.
func askExpiry(day, start string, at time.Time) int64 {
	end, err := time.ParseInLocation("2006-01-02 15:04", day+" "+start, time.Local)
	if err != nil {
		end, err = time.ParseInLocation(time.DateOnly, day, time.Local)
		if err != nil {
			return at.Unix()
		}
		end = end.AddDate(0, 0, 1)
	}
	if limit := at.Add(answerLinkMax); end.After(limit) {
		end = limit
	}
	return end.Unix()
}

// AskLinks makes the pair of answer links for an availability reminder
// (notice id) of one of acct's members: the tokens for kan and niet. The
// notice must still be pending (store.pendingReminder): an answered,
// cancelled, moved or passed ask makes none.
func (s *Store) AskLinks(ctx context.Context, acct, notice int64) (kan, niet string, err error) {
	var n Notice
	var m Member
	err = s.DB.QueryRowContext(ctx, `SELECT n.id, n.kind, coalesce(n.event_id, 0), coalesce(n.day, ''), coalesce(n.what, ''), coalesce(n.conversation_id, 0),
		m.id, m.workspace_id, m.tier FROM notices n JOIN members m ON m.id = n.member_id
		WHERE n.id = ? AND m.account_id = ? AND m.removed_at IS NULL`, notice, acct).
		Scan(&n.ID, &n.Kind, &n.Event, &n.Day, &n.What, &n.Conv, &m.ID, &m.Workspace.ID, &m.Tier)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", ErrNotFound
	}
	if err != nil {
		return "", "", err
	}
	if n.Kind != "reminder" || n.Conv != 0 || n.Event == 0 || !s.pendingReminder(ctx, m, n) {
		return "", "", ErrNotFound
	}
	var start string
	if err = s.DB.QueryRowContext(ctx, `SELECT coalesce(start, '') FROM events WHERE id = ? AND workspace_id = ?`, n.Event, m.Workspace.ID).Scan(&start); err != nil {
		return "", "", err
	}
	at := time.Now()
	exp := askExpiry(n.Day, start, at)
	if exp <= at.Unix() {
		return "", "", ErrNotFound
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		for _, a := range []struct {
			answer string
			tok    *string
		}{{"kan", &kan}, {"niet", &niet}} {
			*a.tok, _ = NewToken()
			if _, err := tx.ExecContext(ctx, `INSERT INTO answer_links(hash, member_id, event_id, day, part, answer, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)`,
				answerLinkHash(*a.tok), m.ID, n.Event, n.Day, n.What, a.answer, at.Unix(), exp); err != nil {
				return err
			}
		}
		return nil
	})
	return kan, niet, err
}

// AnswerLinkFor reads an unused, unexpired link whose member is still a lid
// or invaller of the band and whose appointment still stands on that day
// part (not cancelled, not moved, not passed). It changes nothing.
func (s *Store) AnswerLinkFor(ctx context.Context, tok string) (AnswerLink, error) {
	return s.answerLink(ctx, s.DB, tok)
}

func (s *Store) answerLink(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, tok string) (AnswerLink, error) {
	var l AnswerLink
	if tok == "" || len(tok) > 64 {
		return l, ErrNotFound
	}
	err := q.QueryRowContext(ctx, `SELECT m.id, m.display_name, m.account_id, m.tier, w.id, w.name, w.slug,
		a.event_id, a.day, a.part, a.answer, e.kind, coalesce(e.start, ''), a.expires_at
		FROM answer_links a JOIN members m ON m.id = a.member_id JOIN workspaces w ON w.id = m.workspace_id
		JOIN events e ON e.id = a.event_id AND e.workspace_id = m.workspace_id
		WHERE a.hash = ? AND a.used_at IS NULL AND a.expires_at > ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
		AND e.day = a.day AND e.part = a.part AND e.state <> 'geschrapt' AND e.day >= date('now', 'localtime')`, answerLinkHash(tok), now()).
		Scan(&l.Member.ID, &l.Member.DisplayName, &l.Account, &l.Tier, &l.Member.Workspace.ID, &l.Member.Workspace.Name, &l.BandSlug,
			&l.Event, &l.Day, &l.Part, &l.Answer, &l.Kind, &l.Start, &l.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	l.Member.Account, l.Member.Tier, l.Member.Workspace.Slug = l.Account, l.Tier, l.BandSlug
	return l, err
}

// UseAnswerLink spends the link once and records its answer as the member's
// own (it replaces an answer a bandmate filled in for them). The other link
// of the pair stays valid, so the member may still change their mind from
// the same mail until the appointment.
func (s *Store) UseAnswerLink(ctx context.Context, tok string) (AnswerLink, error) {
	l, err := s.AnswerLinkFor(ctx, tok)
	if err != nil {
		return l, err
	}
	if err := affected(s.DB.ExecContext(ctx, `UPDATE answer_links SET used_at = ? WHERE hash = ? AND used_at IS NULL`, now(), answerLinkHash(tok))); err != nil {
		return l, ErrNotFound // spent by a request a moment ago
	}
	return l, s.SetAvailability(ctx, l.Member, l.Day, l.Part, l.Answer)
}

// ChangeAnswerLink makes a fresh single-use link for the other answer of a
// link that was just used (Toch anders on the confirmation page), with the
// same binding and expiry. Only while the appointment still stands.
func (s *Store) ChangeAnswerLink(ctx context.Context, l AnswerLink) (string, error) {
	other := map[string]string{"kan": "niet", "niet": "kan"}[l.Answer]
	if other == "" || l.ExpiresAt <= now() {
		return "", ErrNotFound
	}
	tok, _ := NewToken()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO answer_links(hash, member_id, event_id, day, part, answer, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)`,
		answerLinkHash(tok), l.Member.ID, l.Event, l.Day, l.Part, other, now(), l.ExpiresAt)
	return tok, err
}

// sweepAnswerLinks drops links a day after they expired.
func (s *Store) sweepAnswerLinks(ctx context.Context) {
	s.DB.ExecContext(ctx, `DELETE FROM answer_links WHERE expires_at < ?`, now()-86400)
}
