package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Pairing the other way round (TV style, docs/BANDS.md §15): a signed-out
// device asks for a short code and shows it; on a device that is signed in,
// the person types that code and approves; the waiting device, which kept a
// private ticket, then gets its own session for the account (all bands, Q6).
// The code only finds the request; the ticket only redeems it.

// PairTTL is how long a shown code waits for approval.
const PairTTL = 10 * time.Minute

// maxPairings caps open requests server wide, so nobody can fill the code
// space to make guesses land.
const maxPairings = 500

// Pairing is a fresh request: the code to show, the ticket to keep.
type Pairing struct {
	Code    string `json:"code"` // grouped, K7QM-3XPA
	Ticket  string `json:"ticket"`
	Expires int64  `json:"expires"`
}

var ErrPairBusy = errors.New("too many open pairings")

// StartPairing opens a request for a device described by label.
func (s *Store) StartPairing(ctx context.Context, label string) (Pairing, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Pairing{}, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM pairings WHERE expires_at <= unixepoch()`); err != nil {
		return Pairing{}, err
	}
	var open int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM pairings`).Scan(&open); err != nil {
		return Pairing{}, err
	}
	if open >= maxPairings {
		return Pairing{}, ErrPairBusy
	}
	ticket, th := NewToken()
	for range 4 {
		code := invite.Pair()
		var exp int64
		err := tx.QueryRowContext(ctx, `INSERT INTO pairings(code_hash, ticket_hash, label, expires_at) VALUES (?, ?, ?, unixepoch() + ?)
			ON CONFLICT(code_hash) DO NOTHING RETURNING expires_at`, HashToken("pair:"+code), th, label, int64(PairTTL/time.Second)).Scan(&exp)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return Pairing{}, err
		}
		return Pairing{Code: invite.Group(code), Ticket: ticket, Expires: exp}, tx.Commit()
	}
	return Pairing{}, ErrPairBusy
}

// ApprovePairing binds the request with this code (as typed) to acct. It
// returns the waiting device's label. Unknown, expired or already approved
// codes are ErrNotFound.
func (s *Store) ApprovePairing(ctx context.Context, acct int64, typed string) (string, error) {
	code, ok := invite.Canon(typed)
	if !ok {
		return "", ErrNotFound
	}
	var label string
	err := s.DB.QueryRowContext(ctx, `UPDATE pairings SET account_id = ? WHERE code_hash = ? AND account_id IS NULL AND expires_at > unixepoch() RETURNING label`,
		acct, HashToken("pair:"+code)).Scan(&label)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return label, err
}

// ClaimPairing redeems an approved request once: a new session token for the
// account. ErrWaiting while nobody approved; ErrNotFound when it is gone.
func (s *Store) ClaimPairing(ctx context.Context, ticket string) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var acct sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT account_id FROM pairings WHERE ticket_hash = ? AND expires_at > unixepoch()`, HashToken(ticket)).Scan(&acct)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if !acct.Valid {
		return "", ErrWaiting
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM pairings WHERE ticket_hash = ?`, HashToken(ticket)); err != nil {
		return "", err
	}
	// The new device starts in the band the person used last on any device.
	var ws int64
	tx.QueryRowContext(ctx, `SELECT coalesce((SELECT s.last_ws FROM sessions s JOIN members m ON m.workspace_id = s.last_ws AND m.account_id = s.account_id AND m.removed_at IS NULL
		WHERE s.account_id = ?1 ORDER BY s.last_seen_at DESC LIMIT 1), (SELECT workspace_id FROM members WHERE account_id = ?1 AND removed_at IS NULL ORDER BY id LIMIT 1), 0)`, acct.Int64).Scan(&ws)
	if ws == 0 {
		return "", ErrNotFound // no band left
	}
	tok, err := newSession(ctx, tx, acct.Int64, ws, false) // pairing is not a fresh sign-in
	if err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

// CancelPairing drops a request (the waiting device gave up).
func (s *Store) CancelPairing(ctx context.Context, ticket string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM pairings WHERE ticket_hash = ?`, HashToken(ticket))
	return err
}
