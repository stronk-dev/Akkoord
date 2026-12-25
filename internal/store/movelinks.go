package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Direct hand-off between two servers (V16, product/V09/design.md §9.2,
// AGENTS.md rule 5 "Band moves"). An admin enters the other server's
// address for a move and the server pins that server's key (one GET of its
// /.well-known/akkoord on that tap). Only then does a tap send this move's
// statements and bundle there, and only then does this server take that
// server's signed requests for the move. The statements that arrive wait
// in the inbox for the admin, who still confirms (and types the code).

// MoveLinkWait is how long a waiting link (the new server, before the
// verhuisbrief arrived) stays open: as long as an offer may be received.
const MoveLinkWait = MoveAcceptFor

// ErrMoveLink: an address entered twice for one move, or a key that does not
// match the move's pinned key.
var ErrMoveLink = errors.New("this move already has an address")

// MoveLink is one address an admin entered, with its pinned key.
type MoveLink struct {
	ID         int64
	Role       string // source | target
	Move       string // "" on the new server while the verhuisbrief has not arrived
	PeerOrigin string
	PeerKey    string
	PeerPub    []byte
	CreatedAt  int64
	ExpiresAt  int64
	BundleSize int64
	BundleHave int64
	BundleSHA  string
}

// InboxItem is a statement that arrived directly.
type InboxItem struct {
	ID         int64
	Move, Kind string
	File       string
	ReceivedAt int64
	AppliedAt  int64
}

const moveLinkCols = `id, role, coalesce(move, ''), peer_origin, peer_key, peer_pub, created_at, expires_at, bundle_size, bundle_have, bundle_sha256`

func scanMoveLink(sc interface{ Scan(...any) error }) (MoveLink, error) {
	var l MoveLink
	err := sc.Scan(&l.ID, &l.Role, &l.Move, &l.PeerOrigin, &l.PeerKey, &l.PeerPub, &l.CreatedAt, &l.ExpiresAt, &l.BundleSize, &l.BundleHave, &l.BundleSHA)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	return l, err
}

// ExpectMove opens the new server's waiting link for origin (or returns the
// one already open, its key pinned again).
func (s *Store) ExpectMove(ctx context.Context, origin, key string, pub []byte, by int64) (MoveLink, error) {
	now := s.clock()
	var l MoveLink
	err := s.tx(ctx, func(tx *sql.Tx) error {
		tx.ExecContext(ctx, `DELETE FROM band_move_links WHERE move IS NULL AND expires_at <= ?`, now)
		_, err := tx.ExecContext(ctx, `INSERT INTO band_move_links (role, peer_origin, peer_key, peer_pub, created_by, created_at, expires_at)
			VALUES ('target', ?, ?, ?, nullif(?, 0), ?, ?)
			ON CONFLICT (peer_origin) WHERE move IS NULL DO UPDATE SET peer_key = excluded.peer_key, peer_pub = excluded.peer_pub, expires_at = excluded.expires_at`,
			origin, key, pub, by, now, now+int64(MoveLinkWait.Seconds()))
		if err != nil {
			return err
		}
		l, err = scanMoveLink(tx.QueryRowContext(ctx, `SELECT `+moveLinkCols+` FROM band_move_links WHERE move IS NULL AND peer_origin = ?`, origin))
		return err
	})
	return l, err
}

// LinkMove records the address an admin entered for an existing move. A
// move has one link; entering the same address again pins its key again.
func (s *Store) LinkMove(ctx context.Context, move, role, origin, key string, pub []byte, by int64) (MoveLink, error) {
	now := s.clock()
	if old, err := s.MoveLinkFor(ctx, move); err == nil {
		if old.PeerOrigin != origin || old.Role != role {
			return old, ErrMoveLink
		}
		_, err := s.DB.ExecContext(ctx, `UPDATE band_move_links SET peer_key = ?, peer_pub = ? WHERE id = ?`, key, pub, old.ID)
		old.PeerKey, old.PeerPub = key, pub
		return old, err
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO band_move_links (role, move, peer_origin, peer_key, peer_pub, created_by, created_at, expires_at)
		VALUES (?, ?, ?, ?, ?, nullif(?, 0), ?, 0)`, role, move, origin, key, pub, by, now)
	if err != nil {
		return MoveLink{}, err
	}
	id, _ := res.LastInsertId()
	return s.MoveLinkByID(ctx, id)
}

// MoveLinkByID is one link.
func (s *Store) MoveLinkByID(ctx context.Context, id int64) (MoveLink, error) {
	return scanMoveLink(s.DB.QueryRowContext(ctx, `SELECT `+moveLinkCols+` FROM band_move_links WHERE id = ?`, id))
}

// MoveLinkFor is the link of a move.
func (s *Store) MoveLinkFor(ctx context.Context, move string) (MoveLink, error) {
	return scanMoveLink(s.DB.QueryRowContext(ctx, `SELECT `+moveLinkCols+` FROM band_move_links WHERE move = ?`, move))
}

// WaitingLink is the open waiting link whose address has host (the new
// server, before the verhuisbrief).
func (s *Store) WaitingLink(ctx context.Context, host string) (MoveLink, error) {
	links, err := s.moveLinks(ctx, `move IS NULL AND expires_at > ?`, s.clock())
	if err != nil {
		return MoveLink{}, err
	}
	for _, l := range links {
		if hostOf(l.PeerOrigin) == host {
			return l, nil
		}
	}
	return MoveLink{}, ErrNotFound
}

// ExpectedMoves are the new server's waiting links and the ones whose
// verhuisbrief arrived but which the admin has not received yet.
func (s *Store) ExpectedMoves(ctx context.Context) ([]MoveLink, error) {
	return s.moveLinks(ctx, `role = 'target' AND (move IS NULL AND expires_at > ? OR move IS NOT NULL AND NOT EXISTS (SELECT 1 FROM band_moves m WHERE m.move = band_move_links.move))`, s.clock())
}

func (s *Store) moveLinks(ctx context.Context, where string, args ...any) ([]MoveLink, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+moveLinkCols+` FROM band_move_links WHERE `+where+` ORDER BY id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MoveLink
	for rows.Next() {
		l, err := scanMoveLink(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// PinnedKey is the public key a server at host pinned under keyID, if an
// admin entered that server's address for a move that is still open (or
// a waiting link that has not expired); a move that ended takes nothing
// more, except the one word that the band page is public on the new
// server, while the old server's followers wait for it. The only keys the
// federation route of a move accepts.
func (s *Store) PinnedKey(ctx context.Context, host, keyID string) ([]byte, bool) {
	links, err := s.moveLinks(ctx, `peer_key = ? AND (move IS NULL AND expires_at > ? OR move IS NOT NULL AND coalesce((SELECT state FROM band_moves m
		WHERE m.move = band_move_links.move), 'offered') IN ('offered', 'fenced', 'received', 'accepted')
		OR move IS NOT NULL AND EXISTS (SELECT 1 FROM band_moves m WHERE m.move = band_move_links.move AND m.role = 'source'
		AND m.state IN ('released', 'wiped') AND m.peer_public_at IS NULL AND m.released_at > ?))`, keyID, s.clock(), s.clock()-int64(MovedFollowHold/time.Second))
	if err != nil {
		return nil, false
	}
	for _, l := range links {
		if hostOf(l.PeerOrigin) == host {
			return l.PeerPub, true
		}
	}
	return nil, false
}

// BindExpected gives a waiting link its move (the verhuisbrief arrived).
func (s *Store) BindExpected(ctx context.Context, id int64, move string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE band_move_links SET move = ? WHERE id = ? AND move IS NULL`, move, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrMoveLink
	}
	return nil
}

// UnlinkMove removes a move's link (the admin's Loskoppelen).
func (s *Store) UnlinkMove(ctx context.Context, move string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM band_move_links WHERE move = ?`, move)
	return err
}

// DropExpected removes a waiting link, or one whose band was not received
// (Niet meer verwachten), with what arrived for it.
func (s *Store) DropExpected(ctx context.Context, id int64) (MoveLink, error) {
	var l MoveLink
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var err error
		l, err = scanMoveLink(tx.QueryRowContext(ctx, `SELECT `+moveLinkCols+` FROM band_move_links WHERE id = ? AND role = 'target'
			AND (move IS NULL OR NOT EXISTS (SELECT 1 FROM band_moves m WHERE m.move = band_move_links.move))`, id))
		if err != nil {
			return err
		}
		if l.Move != "" {
			tx.ExecContext(ctx, `DELETE FROM band_move_inbox WHERE move = ?`, l.Move)
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM band_move_links WHERE id = ?`, id)
		return err
	})
	return l, err
}

// BundleProgress records the bundle arriving for a link.
func (s *Store) BundleProgress(ctx context.Context, id, size, have int64, sha string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE band_move_links SET bundle_size = ?, bundle_have = ?, bundle_sha256 = ? WHERE id = ?`, size, have, sha, id)
	return err
}

// PutInbox keeps a statement that arrived directly. The same bytes again
// are fine (a resend); other bytes for the same kind are refused.
func (s *Store) PutInbox(ctx context.Context, move, kind, file string) (again bool, err error) {
	var have string
	switch err := s.DB.QueryRowContext(ctx, `SELECT file FROM band_move_inbox WHERE move = ? AND kind = ?`, move, kind).Scan(&have); {
	case err == nil && have == file:
		return true, nil
	case err == nil:
		return false, ErrMoveLink
	case !errors.Is(err, sql.ErrNoRows):
		return false, err
	}
	_, err = s.DB.ExecContext(ctx, `INSERT INTO band_move_inbox (move, kind, file, received_at) VALUES (?, ?, ?, ?)`, move, kind, file, s.clock())
	return false, err
}

// Inbox lists what arrived for a move that the admin has not applied yet.
func (s *Store) Inbox(ctx context.Context, move string) ([]InboxItem, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, move, kind, file, received_at, coalesce(applied_at, 0) FROM band_move_inbox
		WHERE move = ? AND applied_at IS NULL ORDER BY id`, move)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []InboxItem
	for rows.Next() {
		var it InboxItem
		if err := rows.Scan(&it.ID, &it.Move, &it.Kind, &it.File, &it.ReceivedAt, &it.AppliedAt); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// InboxFile is one statement that arrived (applied or not).
func (s *Store) InboxFile(ctx context.Context, move, kind string) (InboxItem, error) {
	var it InboxItem
	err := s.DB.QueryRowContext(ctx, `SELECT id, move, kind, file, received_at, coalesce(applied_at, 0) FROM band_move_inbox WHERE move = ? AND kind = ?`, move, kind).
		Scan(&it.ID, &it.Move, &it.Kind, &it.File, &it.ReceivedAt, &it.AppliedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return it, ErrNotFound
	}
	return it, err
}

// InboxApplied marks a statement as applied by the admin.
func (s *Store) InboxApplied(ctx context.Context, move, kind string) {
	s.DB.ExecContext(ctx, `UPDATE band_move_inbox SET applied_at = ? WHERE move = ? AND kind = ? AND applied_at IS NULL`, s.clock(), move, kind)
}

// hostOf is the lowercase host[:port] of an origin.
func hostOf(origin string) string {
	_, h, ok := strings.Cut(origin, "://")
	if !ok {
		h = origin
	}
	h, _, _ = strings.Cut(h, "/")
	return strings.ToLower(h)
}
