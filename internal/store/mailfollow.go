package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Volgen per e-mail (DESIGN §10.15): a visitor without an account follows a
// band's public page by mail. The address is the follower's, never the
// band's: the band sees a count. Unsubscribing deletes the row.

// MailFollow is one confirmed or pending follower. Band is the band's
// workspace, or for a musician's follower (Card) the musician's account.
type MailFollow struct {
	ID, Band int64
	Card     bool
	Address  string
	Lookup   []byte
	Lang     string
	Verified int64
	Mark     int64
	Failures int
}

// FollowItem: something a band made public, in the order it was first seen.
type FollowItem struct {
	ID   int64
	Item string // "release:<id>" or "gig:<event id>"
	Seen int64  // unix s
}

const (
	followConfirmTTL = 24 * time.Hour
	followAskGap     = 15 * 60 // seconds between two confirm mails to one address for one band
	followAsksPerDay = 5       // confirm mails to one address a day, all bands and musicians together
)

// followScope: a band's followers, or a musician's (M64, the same rules).
type followScope struct {
	follows, items, owner string
	card                  bool
}

var (
	bandFollowScope = followScope{"mail_follows", "mail_follow_items", "workspace_id", false}
	cardFollowScope = followScope{"card_mail_follows", "card_mail_follow_items", "account_id", true}
)

func scopeOf(card bool) followScope {
	if card {
		return cardFollowScope
	}
	return bandFollowScope
}

// BeginMailFollow records a pending follow of ws by address and returns a
// confirm token when a confirm mail may go. send is false when the address
// already follows (nothing to confirm), or when a confirm mail went to it
// recently: the caller answers the same either way.
func (s *Store) BeginMailFollow(ctx context.Context, ws int64, address, lang string) (token string, send bool, err error) {
	return s.beginFollow(ctx, bandFollowScope, ws, address, lang)
}

// BeginCardFollow: the same for a musician's public card (acct).
func (s *Store) BeginCardFollow(ctx context.Context, acct int64, address, lang string) (token string, send bool, err error) {
	return s.beginFollow(ctx, cardFollowScope, acct, address, lang)
}

func (s *Store) beginFollow(ctx context.Context, sc followScope, owner int64, address, lang string) (token string, send bool, err error) {
	lookup := s.MailLookup(ctx, address)
	t := now()
	var asks int
	s.DB.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM mail_follows WHERE lookup = ?1 AND asked_at > ?2 AND verified_at IS NULL)
		+ (SELECT count(*) FROM card_mail_follows WHERE lookup = ?1 AND asked_at > ?2 AND verified_at IS NULL)`, lookup, t-86400).Scan(&asks)
	var verified sql.NullInt64
	var asked int64
	err = s.DB.QueryRowContext(ctx, `SELECT verified_at, asked_at FROM `+sc.follows+` WHERE `+sc.owner+` = ? AND lookup = ?`, owner, lookup).Scan(&verified, &asked)
	switch {
	case err == nil && verified.Valid:
		return "", false, nil
	case err == nil && t-asked < followAskGap:
		return "", false, nil
	case err != nil && !errors.Is(err, sql.ErrNoRows):
		return "", false, err
	}
	if asks >= followAsksPerDay {
		return "", false, nil
	}
	tok, hash := NewToken()
	_, err = s.DB.ExecContext(ctx, `INSERT INTO `+sc.follows+`(`+sc.owner+`, address, lookup, lang, added_at, asked_at, verify_hash, verify_until) VALUES (?,?,?,?,?,?,?,?)
		ON CONFLICT(`+sc.owner+`, lookup) DO UPDATE SET address = excluded.address, lang = excluded.lang, asked_at = excluded.asked_at,
		verify_hash = excluded.verify_hash, verify_until = excluded.verify_until WHERE verified_at IS NULL`,
		owner, address, lookup, lang, t, t, hash, t+int64(followConfirmTTL/time.Second))
	if err != nil {
		return "", false, err
	}
	return tok, true, nil
}

// MailFollowPending: the band a confirm token is for (0: unknown, used or expired).
func (s *Store) MailFollowPending(ctx context.Context, tok string) int64 {
	return s.followPending(ctx, bandFollowScope, tok)
}

// CardFollowPending: the musician's account a confirm token is for (0: none).
func (s *Store) CardFollowPending(ctx context.Context, tok string) int64 {
	return s.followPending(ctx, cardFollowScope, tok)
}

func (s *Store) followPending(ctx context.Context, sc followScope, tok string) int64 {
	var owner int64
	s.DB.QueryRowContext(ctx, `SELECT `+sc.owner+` FROM `+sc.follows+` WHERE verify_hash = ? AND verify_until > ? AND verified_at IS NULL`, HashToken(tok), now()).Scan(&owner)
	return owner
}

// ConfirmMailFollow uses a confirm token up. The follower's mark starts at
// the band's newest seen item: nothing that was public before is mailed.
func (s *Store) ConfirmMailFollow(ctx context.Context, tok string) (id, ws int64, err error) {
	return s.confirmFollow(ctx, bandFollowScope, tok)
}

// ConfirmCardFollow: the same for a musician's follower.
func (s *Store) ConfirmCardFollow(ctx context.Context, tok string) (id, acct int64, err error) {
	return s.confirmFollow(ctx, cardFollowScope, tok)
}

func (s *Store) confirmFollow(ctx context.Context, sc followScope, tok string) (id, owner int64, err error) {
	t := now()
	err = s.DB.QueryRowContext(ctx, `UPDATE `+sc.follows+` SET verified_at = ?, verify_hash = NULL,
		mark = (SELECT coalesce(max(i.id), 0) FROM `+sc.items+` i WHERE i.`+sc.owner+` = `+sc.follows+`.`+sc.owner+`)
		WHERE verify_hash = ? AND verify_until > ? AND verified_at IS NULL RETURNING id, `+sc.owner, t, HashToken(tok), t).Scan(&id, &owner)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

func followCols(sc followScope) string {
	return `id, ` + sc.owner + `, address, lookup, lang, coalesce(verified_at, 0), mark, failures`
}

func scanFollow(sc followScope, row interface{ Scan(...any) error }) (MailFollow, error) {
	f := MailFollow{Card: sc.card}
	err := row.Scan(&f.ID, &f.Band, &f.Address, &f.Lookup, &f.Lang, &f.Verified, &f.Mark, &f.Failures)
	return f, err
}

// MailFollowOf: one follower (ok false: gone).
func (s *Store) MailFollowOf(ctx context.Context, id int64) (MailFollow, bool) {
	return s.followOf(ctx, bandFollowScope, id)
}

// CardFollowOf: one musician's follower (ok false: gone).
func (s *Store) CardFollowOf(ctx context.Context, id int64) (MailFollow, bool) {
	return s.followOf(ctx, cardFollowScope, id)
}

func (s *Store) followOf(ctx context.Context, sc followScope, id int64) (MailFollow, bool) {
	f, err := scanFollow(sc, s.DB.QueryRowContext(ctx, `SELECT `+followCols(sc)+` FROM `+sc.follows+` WHERE id = ?`, id))
	return f, err == nil
}

// DeleteMailFollow forgets a follower: the address is gone.
func (s *Store) DeleteMailFollow(ctx context.Context, f MailFollow) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM `+scopeOf(f.Card).follows+` WHERE id = ?`, f.ID)
	return err
}

// MailFollowCount: the band's confirmed followers by mail (all it ever sees).
func (s *Store) MailFollowCount(ctx context.Context, ws int64) int {
	return s.followCount(ctx, bandFollowScope, ws)
}

// CardFollowCount: the musician's confirmed followers by mail (all they ever see).
func (s *Store) CardFollowCount(ctx context.Context, acct int64) int {
	return s.followCount(ctx, cardFollowScope, acct)
}

func (s *Store) followCount(ctx context.Context, sc followScope, owner int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM `+sc.follows+` WHERE `+sc.owner+` = ? AND verified_at IS NOT NULL`, owner).Scan(&n)
	return n
}

// MailFollowBands: the bands (or with card, the musicians) with at least one confirmed follower.
func (s *Store) MailFollowBands(ctx context.Context, card bool) ([]int64, error) {
	sc := scopeOf(card)
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT `+sc.owner+` FROM `+sc.follows+` WHERE verified_at IS NOT NULL ORDER BY `+sc.owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var ws int64
		if err := rows.Scan(&ws); err != nil {
			return nil, err
		}
		out = append(out, ws)
	}
	return out, rows.Err()
}

// MailFollowers: the band's (or musician's) confirmed followers whose mail still arrives.
func (s *Store) MailFollowers(ctx context.Context, card bool, owner int64) ([]MailFollow, error) {
	sc := scopeOf(card)
	rows, err := s.DB.QueryContext(ctx, `SELECT `+followCols(sc)+` FROM `+sc.follows+` WHERE `+sc.owner+` = ? AND verified_at IS NOT NULL AND failures < 3 ORDER BY id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MailFollow
	for rows.Next() {
		f, err := scanFollow(sc, rows)
		if err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// SeeFollowItems records what the band (or musician) has public now; known items keep their place.
func (s *Store) SeeFollowItems(ctx context.Context, card bool, owner int64, items []string) error {
	sc := scopeOf(card)
	return s.tx(ctx, func(tx *sql.Tx) error {
		t := now()
		for _, it := range items {
			if _, err := tx.ExecContext(ctx, `INSERT INTO `+sc.items+`(`+sc.owner+`, item, seen_at) VALUES (?,?,?) ON CONFLICT(`+sc.owner+`, item) DO NOTHING`, owner, it, t); err != nil {
				return err
			}
		}
		return nil
	})
}

// FollowItemsAfter: the band's (or musician's) items after mark, oldest first.
func (s *Store) FollowItemsAfter(ctx context.Context, card bool, owner, mark int64) ([]FollowItem, error) {
	sc := scopeOf(card)
	rows, err := s.DB.QueryContext(ctx, `SELECT id, item, seen_at FROM `+sc.items+` WHERE `+sc.owner+` = ? AND id > ? ORDER BY id`, owner, mark)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FollowItem
	for rows.Next() {
		var it FollowItem
		if err := rows.Scan(&it.ID, &it.Item, &it.Seen); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// SetMailFollowMark moves a follower's mark forward (never back).
func (s *Store) SetMailFollowMark(ctx context.Context, f MailFollow, mark int64) {
	s.DB.ExecContext(ctx, `UPDATE `+scopeOf(f.Card).follows+` SET mark = max(mark, ?) WHERE id = ?`, mark, f.ID)
}

// MailFollowDelivered: a refusal counts, three in a row stop the mails; a success clears it.
func (s *Store) MailFollowDelivered(ctx context.Context, f MailFollow, refused bool) {
	t := scopeOf(f.Card).follows
	if refused {
		s.DB.ExecContext(ctx, `UPDATE `+t+` SET failures = failures + 1 WHERE id = ?`, f.ID)
		return
	}
	s.DB.ExecContext(ctx, `UPDATE `+t+` SET failures = 0 WHERE id = ? AND failures != 0`, f.ID)
}

// MovedFollow is a follower of a band that moved, waiting for its last mail.
type MovedFollow struct {
	ID            int64
	Move, Band    string
	Address, Lang string
	Lookup        []byte
	Link          string
	Queued        int64
}

// The last mail waits until the band page is public on the new server
// (the new server says so, band_moves.peer_public_at), at most
// MovedFollowHold after the release (the band leader's decision of 25 Dec
// 2026, "Mail wacht"). A last mail that cannot go then (no mail relay,
// refused for now) is given up MovedFollowKeep after the release; the
// address goes either way.
const (
	MovedFollowHold = 30 * 24 * time.Hour
	MovedFollowKeep = MovedFollowHold + 7*24*time.Hour
)

// MovedFollows: the last mails due now (expired ones deleted first): the
// new page is public, or the wait is over.
func (s *Store) MovedFollows(ctx context.Context) ([]MovedFollow, error) {
	s.SweepMovedFollows(ctx)
	rows, err := s.DB.QueryContext(ctx, `SELECT f.id, f.move, f.band, f.address, f.lang, f.lookup, f.link, f.queued_at FROM mail_follow_moved f
		LEFT JOIN band_moves m ON m.move = f.move AND m.role = 'source'
		WHERE m.peer_public_at IS NOT NULL OR m.move IS NULL OR f.link = '' OR f.queued_at <= ? ORDER BY f.id`, s.clock()-int64(MovedFollowHold/time.Second))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MovedFollow
	for rows.Next() {
		var f MovedFollow
		if err := rows.Scan(&f.ID, &f.Move, &f.Band, &f.Address, &f.Lang, &f.Lookup, &f.Link, &f.Queued); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// MovedFollowsWaiting: how many last mails of move wait for the new page.
func (s *Store) MovedFollowsWaiting(ctx context.Context, move string) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM mail_follow_moved WHERE move = ?`, move).Scan(&n)
	return n
}

// MovedFollowOf is one queued last mail.
func (s *Store) MovedFollowOf(ctx context.Context, id int64) (MovedFollow, bool) {
	var f MovedFollow
	err := s.DB.QueryRowContext(ctx, `SELECT id, move, band, address, lang, lookup, link, queued_at FROM mail_follow_moved WHERE id = ?`, id).
		Scan(&f.ID, &f.Move, &f.Band, &f.Address, &f.Lang, &f.Lookup, &f.Link, &f.Queued)
	return f, err == nil
}

// DropMovedFollow deletes a follower's address after the last mail.
func (s *Store) DropMovedFollow(ctx context.Context, id int64) {
	s.DB.ExecContext(ctx, `DELETE FROM mail_follow_moved WHERE id = ?`, id)
}

// SweepMovedFollows deletes the addresses whose last mail could not go in time.
func (s *Store) SweepMovedFollows(ctx context.Context) {
	s.DB.ExecContext(ctx, `DELETE FROM mail_follow_moved WHERE queued_at < ?`, s.clock()-int64(MovedFollowKeep/time.Second))
}
