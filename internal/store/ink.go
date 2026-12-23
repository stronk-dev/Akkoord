package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// InkLayer is one member's (or the band's, Layer 0) ink on a song.
type InkLayer struct {
	Layer     int64           `json:"layer"`
	Name      string          `json:"name"`              // member name; "" for the band layer
	Part      string          `json:"part,omitempty"`    // a former member's kept part: "Partij van Sanne (drums)", read-only (lineup.go)
	Private   bool            `json:"private,omitempty"` // the reader's own private layer (ownnotes.go), only ever in their own response
	Strokes   json.RawMessage `json:"strokes"`
	Rev       int64           `json:"rev"`
	UpdatedBy string          `json:"updated_by"`
	UpdatedAt int64           `json:"updated_at"`
	// Erased: on a band layer save, the strokes of others it gummed away,
	// kept 30 days (inkerased.go). Only in the saver's own response.
	Erased []InkErased `json:"erased,omitempty"`
}

func (s *Store) songInWorkspace(ctx context.Context, workspaceID, songID int64) error {
	var one int
	err := s.DB.QueryRowContext(ctx, `SELECT 1 FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`, workspaceID, songID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// Ink returns every non-empty layer on a song of the workspace.
func (s *Store) Ink(ctx context.Context, workspaceID, songID int64) ([]InkLayer, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT i.layer, COALESCE(lm.display_name, ''), COALESCE(bp.label, ''), i.strokes, i.rev, COALESCE(um.display_name, ''), i.updated_at
		FROM ink i LEFT JOIN members lm ON lm.id = i.layer LEFT JOIN members um ON um.id = i.updated_by
		LEFT JOIN band_parts bp ON bp.song_id = i.song_id AND bp.member_id = i.layer
		WHERE i.song_id = ? AND i.strokes != '[]' ORDER BY i.layer`, songID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []InkLayer{}
	for rows.Next() {
		var l InkLayer
		var strokes string
		if err := rows.Scan(&l.Layer, &l.Name, &l.Part, &strokes, &l.Rev, &l.UpdatedBy, &l.UpdatedAt); err != nil {
			return nil, err
		}
		l.Strokes = json.RawMessage(strokes)
		out = append(out, l)
	}
	return out, rows.Err()
}

// SaveInk replaces a layer's strokes if base is its current rev (0 = layer does
// not exist yet). Otherwise ErrStale with the current layer.
func (s *Store) SaveInk(ctx context.Context, workspaceID, songID, layer, authorID, base int64, strokes []byte) (InkLayer, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return InkLayer{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return InkLayer{}, err
	}
	defer tx.Rollback()
	var rev int64
	old := "[]"
	err = tx.QueryRowContext(ctx, `SELECT rev, strokes FROM ink WHERE song_id = ? AND layer = ?`, songID, layer).Scan(&rev, &old)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return InkLayer{}, err
	}
	cur := func() (InkLayer, error) {
		ls, err := s.Ink(ctx, workspaceID, songID)
		if err != nil {
			return InkLayer{}, err
		}
		for _, l := range ls {
			if l.Layer == layer {
				return l, nil
			}
		}
		return InkLayer{Layer: layer, Strokes: json.RawMessage("[]"), Rev: rev}, nil
	}
	if rev != base {
		tx.Rollback()
		l, err := cur()
		if err != nil {
			return InkLayer{}, err
		}
		return l, ErrStale
	}
	var erased []InkErased
	if layer == 0 {
		if strokes, erased, err = stampBandInk(ctx, tx, songID, authorID, []byte(old), strokes); err != nil {
			return InkLayer{}, err
		}
	}
	t := now()
	if _, err := tx.ExecContext(ctx, `INSERT INTO ink(song_id, layer, strokes, rev, updated_by, updated_at) VALUES (?,?,?,1,?,?)
		ON CONFLICT(song_id, layer) DO UPDATE SET strokes = excluded.strokes, rev = ink.rev + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
		songID, layer, string(strokes), authorID, t); err != nil {
		return InkLayer{}, err
	}
	if err := tx.Commit(); err != nil {
		return InkLayer{}, err
	}
	l, err := cur()
	if err != nil {
		return InkLayer{}, err
	}
	l.Rev = rev + 1
	l.Erased = erased
	return l, nil
}
