package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Own notes (P61 A/B/C, DESIGN §4d): a member's private pen layer and own
// margin notes. Every read and write names the member; nothing here lists
// another member's rows, counts them or says that they exist.

// PrivateLayer is the layer number the author's page gets for their private
// strokes: never a member id, never the band layer.
const PrivateLayer = -1

// PrivateInk returns the member's own private layer of a song, or ok false
// when it is empty.
func (s *Store) PrivateInk(ctx context.Context, workspaceID, songID, member int64) (InkLayer, bool, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return InkLayer{}, false, err
	}
	var l InkLayer
	var strokes string
	err := s.DB.QueryRowContext(ctx, `SELECT strokes, rev, updated_at FROM ink_private WHERE song_id = ? AND member_id = ?`, songID, member).Scan(&strokes, &l.Rev, &l.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return InkLayer{Layer: PrivateLayer, Private: true, Strokes: json.RawMessage("[]")}, false, nil
	}
	if err != nil {
		return InkLayer{}, false, err
	}
	l.Layer, l.Private, l.Strokes = PrivateLayer, true, json.RawMessage(strokes)
	return l, strokes != "[]", nil
}

// SavePrivateInk replaces the member's private strokes if base is the
// current rev (0: none yet), otherwise ErrStale with the current layer.
func (s *Store) SavePrivateInk(ctx context.Context, workspaceID, songID, member, base int64, strokes []byte) (InkLayer, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return InkLayer{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return InkLayer{}, err
	}
	defer tx.Rollback()
	var rev int64
	err = tx.QueryRowContext(ctx, `SELECT rev FROM ink_private WHERE song_id = ? AND member_id = ?`, songID, member).Scan(&rev)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return InkLayer{}, err
	}
	if rev != base {
		tx.Rollback()
		l, _, err := s.PrivateInk(ctx, workspaceID, songID, member)
		if err != nil {
			return InkLayer{}, err
		}
		return l, ErrStale
	}
	t := now()
	if _, err := tx.ExecContext(ctx, `INSERT INTO ink_private(song_id, member_id, strokes, rev, updated_at) VALUES (?,?,?,1,?)
		ON CONFLICT(song_id, member_id) DO UPDATE SET strokes = excluded.strokes, rev = ink_private.rev + 1, updated_at = excluded.updated_at`,
		songID, member, string(strokes), t); err != nil {
		return InkLayer{}, err
	}
	if err := tx.Commit(); err != nil {
		return InkLayer{}, err
	}
	return InkLayer{Layer: PrivateLayer, Private: true, Strokes: json.RawMessage(strokes), Rev: rev + 1, UpdatedAt: t}, nil
}

// MarginNote is one own kanttekening. RevID is the revision its rows are
// positions in, Row that revision's version row (derived), Band whether that
// row is the song's Bandversie now (the song itself when it has none).
type MarginNote struct {
	ID        int64  `json:"id"`
	Row       int64  `json:"row"`
	Band      bool   `json:"band"`
	RevID     int64  `json:"rev_id"`
	From      int64  `json:"from"`
	To        int64  `json:"to"`
	Whole     bool   `json:"whole"`
	Text      string `json:"text"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updated_at"`
}

// ErrBadAnchor: the row is not this song or one of its versions, or the
// revision is not one of that row.
var ErrBadAnchor = errors.New("not a revision of this song")

// MarginNotes lists the member's own notes on a song (all its versions).
func (s *Store) MarginNotes(ctx context.Context, workspaceID, songID, member int64) ([]MarginNote, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT n.id, n.row_id, n.row_id = coalesce(s.band_row, s.id), n.rev_id, n.from_row, n.to_row, n.whole, n.text, n.rev, n.updated_at
		FROM margin_notes n JOIN songs s ON s.id = n.song_id WHERE n.song_id = ? AND n.member_id = ? ORDER BY n.id`, songID, member)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MarginNote{}
	for rows.Next() {
		var n MarginNote
		if err := rows.Scan(&n.ID, &n.Row, &n.Band, &n.RevID, &n.From, &n.To, &n.Whole, &n.Text, &n.Rev, &n.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// anchorRow: the version row of revision rev, when that is the song or a live
// version of it.
func anchorRow(ctx context.Context, q queryer, songID, rev int64) (int64, error) {
	var row int64
	err := q.QueryRowContext(ctx, `SELECT v.id FROM revisions r JOIN songs v ON v.id = r.song_id
		WHERE r.id = ? AND (v.id = ? OR v.version_of = ?) AND v.deleted_at IS NULL`, rev, songID, songID).Scan(&row)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrBadAnchor
	}
	return row, err
}

// AddMarginNote saves a new own note.
func (s *Store) AddMarginNote(ctx context.Context, workspaceID, songID, member int64, n MarginNote) (MarginNote, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return MarginNote{}, err
	}
	row, err := anchorRow(ctx, s.DB, songID, n.RevID)
	if err != nil {
		return MarginNote{}, err
	}
	n.Row = row
	t := now()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO margin_notes(song_id, member_id, row_id, rev_id, from_row, to_row, whole, text, rev, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,1,?,?)`, songID, member, n.Row, n.RevID, n.From, n.To, n.Whole, n.Text, t, t)
	if err != nil {
		return MarginNote{}, err
	}
	id, _ := res.LastInsertId()
	return s.marginNote(ctx, songID, member, id)
}

func (s *Store) marginNote(ctx context.Context, songID, member, id int64) (MarginNote, error) {
	var n MarginNote
	err := s.DB.QueryRowContext(ctx, `SELECT n.id, n.row_id, n.row_id = coalesce(s.band_row, s.id), n.rev_id, n.from_row, n.to_row, n.whole, n.text, n.rev, n.updated_at
		FROM margin_notes n JOIN songs s ON s.id = n.song_id WHERE n.id = ? AND n.song_id = ? AND n.member_id = ?`, id, songID, member).Scan(&n.ID, &n.Row, &n.Band, &n.RevID, &n.From, &n.To, &n.Whole, &n.Text, &n.Rev, &n.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return n, ErrNotFound
	}
	return n, err
}

// UpdateMarginNote changes the member's own note if base is its rev;
// ErrStale with the current note otherwise. Somebody else's id: ErrNotFound.
func (s *Store) UpdateMarginNote(ctx context.Context, workspaceID, songID, member, id, base int64, n MarginNote) (MarginNote, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return MarginNote{}, err
	}
	cur, err := s.marginNote(ctx, songID, member, id)
	if err != nil {
		return MarginNote{}, err
	}
	if cur.Rev != base {
		return cur, ErrStale
	}
	row, err := anchorRow(ctx, s.DB, songID, n.RevID)
	if err != nil {
		return MarginNote{}, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE margin_notes SET row_id = ?, rev_id = ?, from_row = ?, to_row = ?, whole = ?, text = ?, rev = rev + 1, updated_at = ?
		WHERE id = ? AND member_id = ? AND rev = ?`, row, n.RevID, n.From, n.To, n.Whole, n.Text, now(), id, member, base)
	if err != nil {
		return MarginNote{}, err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		cur, err := s.marginNote(ctx, songID, member, id)
		if err != nil {
			return MarginNote{}, err
		}
		return cur, ErrStale
	}
	return s.marginNote(ctx, songID, member, id)
}

// DeleteMarginNote removes the member's own note.
func (s *Store) DeleteMarginNote(ctx context.Context, workspaceID, songID, member, id int64) error {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return err
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM margin_notes WHERE id = ? AND song_id = ? AND member_id = ?`, id, songID, member)
	if err != nil {
		return err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		return ErrNotFound
	}
	return nil
}
