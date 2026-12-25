package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/db"
)

// Moving a band to another Akkoord server (V09/V10, DESIGN §9f "Moving a
// band"). A move is a handover of one baton: the band is writable on the
// source until it is fenced, and on the target only once the target holds
// the source's signed release. The statements are signed and checked by the
// transfer package; the store keeps the states, the stored statements, the
// id maps and the tombstone, and answers the server's questions (is this
// band moving, where did it go, may this former member be told).

// Move states, per role (band_moves.state).
const (
	MoveFenced   = "fenced"   // source: read-only, offer signed or being signed
	MoveReleased = "released" // source: the release is signed; the band lives on the target
	MoveActive   = "active"   // source: aborted or declined, writable again
	MoveWiped    = "wiped"    // source: the band's rows are deleted; tombstone and map stay
	MoveReceived = "received" // target: imported, hidden, read-only
	MoveAccepted = "accepted" // target: receipt signed, waiting for the release
	MoveHome     = "home"     // target: released, writable here
	MoveDeclined = "declined" // target: the band said no; band deleted
	MoveDropped  = "dropped"  // target: aborted by the source or the release came too late; band deleted

	ReasonMove = "move" // workspaces.status_reason while a band moves
)

// Move terms (design §7.4; the band leader's decision of 23 Dec 2026 on
// V09 question 1): public paths redirect for 90 days, then 404; signed-in
// former members are told where the band went for 12 months, and the slug
// stays reserved as long; the old server deletes the band's rows 30 days
// after the release, or at once when the lids ticked that (wipe_now).
const (
	MoveAcceptFor  = 72 * time.Hour       // the offer must be received within this
	MoveSettleFor  = 7 * 24 * time.Hour   // the release must reach the target within this
	MoveWipeAfter  = 30 * 24 * time.Hour  // the source deletes the band's rows after this
	MovePublicFor  = 90 * 24 * time.Hour  // public paths redirect for this long
	MoveMembersFor = 365 * 24 * time.Hour // former members are told where the band went
	MoveSlugFor    = MoveMembersFor       // the old slug stays reserved this long
)

var (
	// ErrMoving: the band is in a move (or the move is in another state).
	ErrMoving = errors.New("the band is in a move")
	// ErrMoveState: the move is not in a state that allows this step.
	ErrMoveState = errors.New("the move is not in a state for this step")
	// ErrFenced: a write reached a band fenced for a move (db/fence.go).
	ErrFenced = errors.New("the band is read-only while it moves")
)

// notFenced: SQL true unless the row (alias, with workspace_id) belongs to
// a band fenced for a move: workers skip such a band's work (db/fence.go
// would skip their writes; claiming it would starve the queue).
func notFenced(alias string) string {
	return `NOT EXISTS (SELECT 1 FROM band_moves fm WHERE fm.workspace_id = ` + alias + `.workspace_id AND fm.role = 'source' AND fm.state IN ('fenced', 'released'))`
}

// IsFenced reports whether err is the fence refusing a write.
func IsFenced(err error) bool {
	return err != nil && (errors.Is(err, ErrFenced) || strings.Contains(err.Error(), db.FenceError))
}

// BandMoveRec is one band_moves row.
type BandMoveRec struct {
	ID             int64
	Move, Role     string
	Workspace      int64
	State          string
	PeerOrigin     string
	PeerKey        string
	PeerPub        []byte
	Offer          string
	Receipt        string
	Release        string
	Abort          string
	Decline        string
	PublicRedirect bool
	FencedAt       int64
	AcceptUntil    int64
	SettleUntil    int64
	ReleasedAt     int64
	DoneAt         int64
	PrevStatus     string
	PrevReason     string
	PrevNote       string
}

// MoveMap is one bundle id ↔ row id pair.
type MoveMap struct {
	Kind          string
	Bundle, RowID int64
}

const bandMoveCols = `id, move, role, coalesce(workspace_id, 0), state, peer_origin, peer_key, peer_pub, offer, receipt, release, abort, decline,
	public_redirect, coalesce(fenced_at, 0), coalesce(accept_until, 0), coalesce(settle_until, 0), coalesce(released_at, 0), coalesce(done_at, 0),
	prev_status, prev_reason, prev_note`

func scanBandMove(sc interface{ Scan(...any) error }) (BandMoveRec, error) {
	var m BandMoveRec
	err := sc.Scan(&m.ID, &m.Move, &m.Role, &m.Workspace, &m.State, &m.PeerOrigin, &m.PeerKey, &m.PeerPub, &m.Offer, &m.Receipt, &m.Release, &m.Abort, &m.Decline,
		&m.PublicRedirect, &m.FencedAt, &m.AcceptUntil, &m.SettleUntil, &m.ReleasedAt, &m.DoneAt, &m.PrevStatus, &m.PrevReason, &m.PrevNote)
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// BandMoveByID is a move by its id (either role).
func (s *Store) BandMoveByID(ctx context.Context, move string) (BandMoveRec, error) {
	return scanBandMove(s.DB.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
}

// Moves lists every move on this server, newest first.
func (s *Store) BandMoves(ctx context.Context) ([]BandMoveRec, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []BandMoveRec
	for rows.Next() {
		m, err := scanBandMove(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// openBandMove is a band's move that is not finished (fenced, released,
// received or accepted).
func openBandMove(ctx context.Context, q queryer, ws int64) (BandMoveRec, error) {
	return scanBandMove(q.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE workspace_id = ? AND state IN ('fenced', 'released', 'received', 'accepted') ORDER BY id DESC LIMIT 1`, ws))
}

// OpenBandMove is the band's unfinished move, if any.
func (s *Store) OpenBandMove(ctx context.Context, ws int64) (BandMoveRec, error) {
	return openBandMove(ctx, s.DB, ws)
}

// FenceForMove fences band ws for a move to target (offer, M3): the band
// turns read-only with reason move and the move row is written, in one
// transaction. Rerun on a band already fenced for the same target returns
// that move unchanged, so a killed offer continues with the same id and
// the same frozen state.
func (s *Store) FenceForMove(ctx context.Context, ws int64, move, target string, publicRedirect bool) (BandMoveRec, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if m, err := openBandMove(ctx, tx, ws); err == nil {
			if m.Role == "source" && m.State == MoveFenced && m.PeerOrigin == target {
				move = m.Move
				return nil
			}
			return ErrMoving
		}
		var status, reason, note string
		if err := tx.QueryRowContext(ctx, `SELECT status, status_reason, status_note FROM workspaces WHERE id = ?`, ws).Scan(&status, &reason, &note); err != nil {
			return ErrNotFound
		}
		if status == BandReadonly {
			return fmt.Errorf("the band is read-only (%s): make it active first", reason)
		}
		now := s.clock()
		// The band first (the fence trigger guards it from the move row on).
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status = 'readonly', status_reason = 'move', status_note = '', status_at = ? WHERE id = ?`, now, ws); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO band_moves(move, role, workspace_id, state, peer_origin, public_redirect, fenced_at, accept_until, prev_status, prev_reason, prev_note)
			VALUES (?, 'source', ?, 'fenced', ?, ?, ?, ?, ?, ?, ?)`, move, ws, target, publicRedirect, now, now+int64(MoveAcceptFor/time.Second), status, reason, note)
		return err
	})
	if err != nil {
		return BandMoveRec{}, err
	}
	return s.BandMoveByID(ctx, move)
}

// PackMove stores what the source exported for a fenced move: the id map
// (from the export) and the signed offer. The offer is kept as first
// written: a rerun must produce the same bytes, and a different offer for
// the same move is refused.
func (s *Store) PackMove(ctx context.Context, move, offer string, maps []MoveMap) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
		if err != nil {
			return err
		}
		if m.Role != "source" || m.State != MoveFenced {
			return ErrMoveState
		}
		if m.Offer != "" && m.Offer != offer {
			return errors.New("this move already has another offer: the band changed while fenced")
		}
		if err := putMaps(ctx, tx, move, maps); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE band_moves SET offer = ? WHERE move = ?`, offer, move)
		return err
	})
}

func putMaps(ctx context.Context, tx *sql.Tx, move string, maps []MoveMap) error {
	for _, x := range maps {
		if _, err := tx.ExecContext(ctx, `INSERT INTO band_move_map(move, kind, bundle_id, row_id) VALUES (?,?,?,?)
			ON CONFLICT(move, kind, bundle_id) DO UPDATE SET row_id = excluded.row_id`, move, x.Kind, x.Bundle, x.RowID); err != nil {
			return err
		}
	}
	return nil
}

// MoveRelease is what the source records when it releases (M8).
type MoveRelease struct {
	Move, Receipt, Release, PeerKey string
	PeerPub                         []byte
	ReleasedAt                      int64
}

// ReleaseMove ends the source side (M8), in one transaction: the receipt
// and the release are stored, the peer key pinned, the tombstone written
// for the band's slug and the accounts of its seats kept for "Verhuisd".
// The band stays read-only (the rows are deleted after MoveWipeAfter).
// A rerun with the same receipt changes nothing and returns the stored
// release.
func (s *Store) ReleaseMove(ctx context.Context, r MoveRelease) (BandMoveRec, error) {
	var derived []keptLink
	if m, err := s.BandMoveByID(ctx, r.Move); err == nil && m.Workspace != 0 {
		derived = s.derivedLinks(ctx, m.Workspace) // outside the transaction: the MAC secret may be made
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, r.Move))
		if err != nil {
			return err
		}
		if m.Role != "source" {
			return ErrMoveState
		}
		if m.State == MoveReleased && m.Receipt == r.Receipt {
			return nil
		}
		if m.State != MoveFenced || m.Offer == "" {
			return ErrMoveState
		}
		var slug, name string
		var public sql.NullString
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(w.slug, ''), w.name, p.public_slug FROM workspaces w LEFT JOIN band_pages p ON p.workspace_id = w.id WHERE w.id = ?`,
			m.Workspace).Scan(&slug, &name, &public); err != nil {
			return ErrNotFound
		}
		at := r.ReleasedAt
		if _, err := tx.ExecContext(ctx, `UPDATE band_moves SET state = 'released', receipt = ?, release = ?, peer_key = ?, peer_pub = ?, released_at = ?,
			settle_until = ? WHERE move = ?`, r.Receipt, r.Release, r.PeerKey, r.PeerPub, at, at+int64(MoveSettleFor/time.Second), r.Move); err != nil {
			return err
		}
		// With the lids' tick the band's old paths point to the new server
		// whatever its page's state there (an imported band page starts
		// off): the new server's resolver decides what a visitor sees.
		var target any
		if m.PublicRedirect && m.PeerOrigin != "" {
			target = m.PeerOrigin
		}
		members := at + int64(MoveMembersFor/time.Second)
		if slug != "" {
			// An earlier tombstone of the same names (a band that came back and left again) gives way.
			if _, err := tx.ExecContext(ctx, `DELETE FROM band_tombstones WHERE slug = ? OR public_slug = ?`, slug, public); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO band_tombstones(slug, move, band, public_slug, target_origin, public_until, members_until, slug_until) VALUES (?,?,?,?,?,?,?,?)`,
				slug, r.Move, name, public, target, at+int64(MovePublicFor/time.Second), members, at+int64(MoveSlugFor/time.Second)); err != nil {
				return err
			}
		}
		// The band's old links explain where it went, also after the wipe:
		// their hashes stay for the public or the members' period.
		pubUntil, memUntil := movedLinkPeriods(at)
		if err := keepMovedLinksTx(ctx, tx, m.Workspace, r.Move, pubUntil, memUntil, derived); err != nil {
			return err
		}
		// Followers by e-mail (rule 5, e-mail): one last mail each with the
		// band's new public page, then the address is deleted; addresses
		// never travel. The queue outlives the band's rows.
		// The link is the new server's resolver of the band's page: it opens
		// the public page once the band switched it on there (an imported
		// band starts with it off), else says it is not public (yet). The
		// link goes in also without the band's public-redirect tick (the
		// band leader's decision of 23 Dec 2026, "Wel de link"): the tick
		// governs only this server's own public pages (the tombstone).
		link := ""
		if m.PeerOrigin != "" {
			link = m.PeerOrigin + "/verhuisd/" + r.Move + "/page/0"
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO mail_follow_moved(move, band, address, lookup, lang, link, queued_at)
			SELECT ?, ?, address, lookup, lang, ?, ? FROM mail_follows WHERE workspace_id = ? AND verified_at IS NOT NULL AND failures < 3 ORDER BY id`,
			r.Move, name, link, at, m.Workspace); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM mail_follows WHERE workspace_id = ?`, m.Workspace); err != nil {
			return err
		}
		// Who held a seat: told where the band went, also after the wipe.
		rows, err := tx.QueryContext(ctx, `SELECT id, account_id FROM members WHERE workspace_id = ? AND account_id IS NOT NULL AND removed_at IS NULL AND tier != 'wacht'`, m.Workspace)
		if err != nil {
			return err
		}
		var maps []MoveMap
		for rows.Next() {
			var id, acct int64
			if err := rows.Scan(&id, &acct); err != nil {
				rows.Close()
				return err
			}
			maps = append(maps, MoveMap{Kind: "account", Bundle: id, RowID: acct})
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		if err := putMaps(ctx, tx, r.Move, maps); err != nil {
			return err
		}
		return s.logTx(ctx, tx, CLI, "band_moved", fmt.Sprintf("band %d", m.Workspace), "verhuisd naar "+m.PeerOrigin)
	})
	if err != nil {
		return BandMoveRec{}, err
	}
	return s.BandMoveByID(ctx, r.Move)
}

// AbortMove returns a fenced source band to its earlier status (rollback
// before M8): after the source's own afbreking, or after a weigering of
// the target. A move that was released cannot come back this way.
func (s *Store) AbortMove(ctx context.Context, move, abort, decline string) (BandMoveRec, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
		if err != nil {
			return err
		}
		if m.Role != "source" {
			return ErrMoveState
		}
		if m.State == MoveActive {
			return nil
		}
		if m.State != MoveFenced {
			return ErrMoveState
		}
		// The move first: the fence lets the band go from here.
		if _, err := tx.ExecContext(ctx, `UPDATE band_moves SET state = 'active', abort = ?, decline = ?, done_at = ? WHERE move = ?`, abort, decline, s.clock(), move); err != nil {
			return err
		}
		if m.Workspace == 0 {
			return nil
		}
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status = ?, status_reason = ?, status_note = ?, status_at = ? WHERE id = ? AND status_reason = 'move'`,
			m.PrevStatus, m.PrevReason, m.PrevNote, s.clock(), m.Workspace); err != nil {
			return err
		}
		return s.logTx(ctx, tx, CLI, "band_move_stopped", fmt.Sprintf("band %d", m.Workspace), "verhuizing gestopt; de band blijft hier")
	})
	if err != nil {
		return BandMoveRec{}, err
	}
	return s.BandMoveByID(ctx, move)
}

// ReceivedMove is what the target writes with the imported band (M5).
type ReceivedMove struct {
	Move, PeerOrigin, PeerKey, Offer string
	PeerPub                          []byte
	AcceptUntil                      int64
	Maps                             []MoveMap
}

// ReceiveMoveTx marks band ws, just imported in tx, as a received move:
// read-only with reason move (hidden: an imported band has no public
// surface) and the bundle ids mapped to its rows.
func (s *Store) ReceiveMoveTx(ctx context.Context, tx *sql.Tx, ws int64, r ReceivedMove) error {
	now := s.clock()
	if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status = 'readonly', status_reason = 'move', status_note = '', status_at = ? WHERE id = ?`, now, ws); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO band_moves(move, role, workspace_id, state, peer_origin, peer_key, peer_pub, offer, fenced_at, accept_until, prev_status)
		VALUES (?, 'target', ?, 'received', ?, ?, ?, ?, ?, ?, 'active')`, r.Move, ws, r.PeerOrigin, r.PeerKey, r.PeerPub, r.Offer, now, r.AcceptUntil); err != nil {
		return err
	}
	return putMaps(ctx, tx, r.Move, r.Maps)
}

// AcceptMove signs off the received band on the target (M6 Klopt): the
// receipt is stored and the settle deadline starts. A rerun returns the
// stored receipt.
func (s *Store) AcceptMove(ctx context.Context, move, receipt string, at int64) (BandMoveRec, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
		if err != nil {
			return err
		}
		if m.Role != "target" {
			return ErrMoveState
		}
		if m.State == MoveAccepted && m.Receipt != "" {
			return nil
		}
		if m.State != MoveReceived {
			return ErrMoveState
		}
		_, err = tx.ExecContext(ctx, `UPDATE band_moves SET state = 'accepted', receipt = ?, settle_until = ? WHERE move = ?`,
			receipt, at+int64(MoveSettleFor/time.Second), move)
		return err
	})
	if err != nil {
		return BandMoveRec{}, err
	}
	return s.BandMoveByID(ctx, move)
}

// SettleMove makes the band writable on the target (M9) with a release the
// caller verified. The release is kept.
func (s *Store) SettleMove(ctx context.Context, move, release string) (BandMoveRec, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
		if err != nil {
			return err
		}
		if m.Role != "target" {
			return ErrMoveState
		}
		if m.State == MoveHome {
			return nil
		}
		if m.State != MoveAccepted {
			return ErrMoveState
		}
		if s.clock() > m.SettleUntil {
			return ErrMoveState
		}
		if _, err := tx.ExecContext(ctx, `UPDATE band_moves SET state = 'home', release = ?, done_at = ? WHERE move = ?`, release, s.clock(), move); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE workspaces SET status = 'active', status_reason = '', status_note = '', status_at = ? WHERE id = ? AND status_reason = 'move'`, s.clock(), m.Workspace)
		return err
	})
	if err != nil {
		return BandMoveRec{}, err
	}
	return s.BandMoveByID(ctx, move)
}

// EndReceivedMove deletes the target's copy (M6 Klopt niet: declined; an
// afbreking or a late release: dropped). The move id stays, refused.
// The caller removes the media files Wiped names.
func (s *Store) EndReceivedMove(ctx context.Context, move, state, decline, abort string) (BandMoveRec, Wiped, error) {
	w := Wiped{Members: map[int64]int64{}}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
		if err != nil {
			return err
		}
		if m.Role != "target" || (state != MoveDeclined && state != MoveDropped) {
			return ErrMoveState
		}
		if m.State == state {
			return nil
		}
		if m.State != MoveReceived && m.State != MoveAccepted {
			return ErrMoveState
		}
		if state == MoveDeclined && m.State != MoveReceived {
			return ErrMoveState // once the receipt went out only the source ends it
		}
		if _, err := tx.ExecContext(ctx, `UPDATE band_moves SET state = ?, decline = CASE WHEN ? != '' THEN ? ELSE decline END,
			abort = CASE WHEN ? != '' THEN ? ELSE abort END, done_at = ? WHERE move = ?`, state, decline, decline, abort, abort, s.clock(), move); err != nil {
			return err
		}
		if m.Workspace == 0 {
			return nil
		}
		if err := tx.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, m.Workspace).Scan(&w.Name); err != nil {
			return nil // already gone
		}
		return s.wipeBandTx(ctx, tx, m.Workspace, &w)
	})
	if err != nil {
		return BandMoveRec{}, w, err
	}
	m, err := s.BandMoveByID(ctx, move)
	return m, w, err
}

// DeclinedWithoutBand records a weigering for an offer this server never
// received (it expired before receive), so the same move id stays refused.
func (s *Store) DeclinedWithoutBand(ctx context.Context, move, peer, peerKey string, peerPub []byte, offer, decline string) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO band_moves(move, role, state, peer_origin, peer_key, peer_pub, offer, decline, done_at)
		VALUES (?, 'target', 'declined', ?, ?, ?, ?, ?, ?) ON CONFLICT(move) DO NOTHING`, move, peer, peerKey, peerPub, offer, decline, s.clock())
	return err
}

// MoveMapped is the row id of a bundle id in a move's map (0: none).
func (s *Store) MoveMapped(ctx context.Context, move, kind string, bundle int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT row_id FROM band_move_map WHERE move = ? AND kind = ? AND bundle_id = ?`, move, kind, bundle).Scan(&id)
	return id
}

// MoveBundleID is the bundle id of a row in a move's map (0: none).
func (s *Store) MoveBundleID(ctx context.Context, move, kind string, row int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT bundle_id FROM band_move_map WHERE move = ? AND kind = ? AND row_id = ?`, move, kind, row).Scan(&id)
	return id
}

// MovedTo says where a band went, for the old server's answers.
type MovedTo struct {
	Move     string `json:"move"`
	Target   string `json:"target,omitempty"` // named only when the viewer may know it
	Resolver string `json:"resolver,omitempty"`
	Band     string `json:"band,omitempty"`
	// Members: an old link only members held (MovedLink): Target is the
	// new server whatever the public-redirect tick.
	Members bool `json:"-"`
}

// MovedFor is the move of the band with this slug when account held a seat
// in it and the members' period runs: a former member is told where the
// band went (410), also after the rows were wiped.
func (s *Store) MovedFor(ctx context.Context, slug string, account int64) (MovedTo, bool) {
	var mv MovedTo
	if slug == "" || account == 0 {
		return mv, false
	}
	err := s.DB.QueryRowContext(ctx, `SELECT t.move, t.band, m.peer_origin FROM band_tombstones t JOIN band_moves m ON m.move = t.move
		WHERE t.slug = ? AND t.members_until > ? AND m.state IN ('released', 'wiped')
		AND EXISTS (SELECT 1 FROM band_move_map x WHERE x.move = t.move AND x.kind = 'account' AND x.row_id = ?)`, slug, s.clock(), account).Scan(&mv.Move, &mv.Band, &mv.Target)
	if err != nil {
		return mv, false
	}
	mv.Resolver = "/verhuisd/" + mv.Move
	return mv, true
}

// MovedPublic answers a public path /p/{slug} of a band that moved away,
// until public_until: Target and Resolver are set while the public
// redirect runs (the band chose it);
// otherwise the old server only says that the band moved.
func (s *Store) MovedPublic(ctx context.Context, slug string) (MovedTo, bool) {
	var mv MovedTo
	var target sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT t.move, t.target_origin FROM band_tombstones t JOIN band_moves m ON m.move = t.move
		WHERE t.public_slug = ? AND t.public_until > ? AND m.state IN ('released', 'wiped')`, slug, s.clock()).Scan(&mv.Move, &target)
	if err != nil {
		return mv, false
	}
	if target.Valid {
		mv.Target, mv.Resolver = target.String, "/verhuisd/"+mv.Move
	}
	return mv, true
}

// BandMove is a band's move as its members see it (the read-only bar).
type BandMove struct {
	Role  string `json:"role"`
	State string `json:"state"`
	Peer  string `json:"peer"` // the other server's host
}

func (s *Store) bandMove(ctx context.Context, ws int64) *BandMove {
	m, err := openBandMove(ctx, s.DB, ws)
	if err != nil {
		return nil
	}
	peer := m.PeerOrigin
	if i := strings.Index(peer, "://"); i >= 0 {
		peer = peer[i+3:]
	}
	return &BandMove{Role: m.Role, State: m.State, Peer: peer}
}

// DueMoves lists what the sweep finishes: source bands released longer
// than MoveWipeAfter ago (wipe), and target copies whose release did not
// come before the settle deadline (drop).
func (s *Store) DueMoves(ctx context.Context) (wipe, drop []string, err error) {
	now := s.clock()
	rows, err := s.DB.QueryContext(ctx, `SELECT move, role FROM band_moves WHERE (role = 'source' AND state = 'released' AND (released_at <= ? OR wipe_now = 1))
		OR (role = 'target' AND state = 'accepted' AND settle_until < ?)`, now-int64(MoveWipeAfter/time.Second), now)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var mv, role string
		if err := rows.Scan(&mv, &role); err != nil {
			return nil, nil, err
		}
		if role == "source" {
			wipe = append(wipe, mv)
		} else {
			drop = append(drop, mv)
		}
	}
	return wipe, drop, rows.Err()
}

// WipeMovedBand deletes the rows of a band released longer than
// MoveWipeAfter ago. The move row, the id map and the tombstone stay until
// the members' period ends.
func (s *Store) WipeMovedBand(ctx context.Context, move string) (Wiped, error) {
	w := Wiped{Members: map[int64]int64{}}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		m, err := scanBandMove(tx.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE move = ?`, move))
		if err != nil {
			return err
		}
		var now bool
		tx.QueryRowContext(ctx, `SELECT wipe_now FROM band_moves WHERE move = ?`, move).Scan(&now)
		if m.Role != "source" || m.State != MoveReleased || (!now && m.ReleasedAt > s.clock()-int64(MoveWipeAfter/time.Second)) {
			return ErrMoveState
		}
		if _, err := tx.ExecContext(ctx, `UPDATE band_moves SET state = 'wiped', done_at = ? WHERE move = ?`, s.clock(), move); err != nil {
			return err
		}
		if m.Workspace == 0 || tx.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, m.Workspace).Scan(&w.Name) != nil {
			return nil
		}
		if err := s.wipeBandTx(ctx, tx, m.Workspace, &w); err != nil {
			return err
		}
		why := "verhuisd; na 30 dagen gewist"
		if now {
			why = "verhuisd; meteen gewist, zoals de leden kozen"
		}
		return s.logTx(ctx, tx, Actor{Name: "Akkoord"}, "band_closed", fmt.Sprintf("%s (band %d)", w.Name, m.Workspace), why)
	})
	return w, err
}

// SweepMoveTombstones forgets tombstones, id maps and finished move rows
// whose members' period ended: then the slug is free and old paths are an
// ordinary 404.
func (s *Store) SweepMoveTombstones(ctx context.Context) error {
	now := s.clock()
	if err := sweepMovedLinks(ctx, s.DB, now); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM band_move_map WHERE move IN (SELECT move FROM band_tombstones WHERE members_until <= ? AND slug_until <= ?)`, now, now)
	if err == nil {
		_, err = s.DB.ExecContext(ctx, `DELETE FROM band_tombstones WHERE members_until <= ? AND slug_until <= ?`, now, now)
	}
	return err
}

// ---------- the new band page is public (the followers' last mail) ----------

// PeerPublic records, on the old server, that the new server says the
// band page of move is public there: the followers' last mails go now. Only
// for a move this server released (or already wiped) within the wait; a
// second word changes nothing. ok false: not a move that waits for this.
func (s *Store) PeerPublic(ctx context.Context, move string) (bool, error) {
	res, err := s.DB.ExecContext(ctx, `UPDATE band_moves SET peer_public_at = ? WHERE move = ? AND role = 'source' AND state IN ('released', 'wiped')
		AND released_at > ? AND peer_public_at IS NULL`, s.clock(), move, s.clock()-int64(MovedFollowHold/time.Second))
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return true, nil
	}
	var at sql.NullInt64
	err = s.DB.QueryRowContext(ctx, `SELECT peer_public_at FROM band_moves WHERE move = ? AND role = 'source'`, move).Scan(&at)
	return err == nil && at.Valid, nil
}

// MovesToTell are the moves that brought band ws here (target, home) within
// the wait whose old server has not been told the band page is public.
func (s *Store) MovesToTell(ctx context.Context, ws int64) []string {
	rows, err := s.DB.QueryContext(ctx, `SELECT move FROM band_moves WHERE workspace_id = ? AND role = 'target' AND state = 'home'
		AND public_told_at IS NULL AND done_at > ?`, ws, s.clock()-int64(MovedFollowHold/time.Second))
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var m string
		if rows.Scan(&m) == nil {
			out = append(out, m)
		}
	}
	return out
}

// PublicTold marks that the old server of move took the word.
func (s *Store) PublicTold(ctx context.Context, move string) {
	s.DB.ExecContext(ctx, `UPDATE band_moves SET public_told_at = ? WHERE move = ? AND role = 'target' AND public_told_at IS NULL`, s.clock(), move)
}

// PublicToldAt: when the old server of move took the word (0: not yet).
func (s *Store) PublicToldAt(ctx context.Context, move string) int64 {
	var at int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(public_told_at, 0) FROM band_moves WHERE move = ?`, move).Scan(&at)
	return at
}
