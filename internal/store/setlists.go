package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Setlist is an ordered list of songs and breaks. Body is validated JSON
// ({"date","place","items":[...]}) owned by the server package.
type Setlist struct {
	ID        int64           `json:"id"`
	Name      string          `json:"name"`
	Rev       int64           `json:"rev"`
	Body      json.RawMessage `json:"body"`
	UpdatedAt int64           `json:"updated_at"`
}

func scanSetlist(row interface{ Scan(...any) error }) (Setlist, error) {
	var sl Setlist
	var body string
	err := row.Scan(&sl.ID, &sl.Name, &sl.Rev, &body, &sl.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return sl, ErrNotFound
	}
	sl.Body = json.RawMessage(body)
	return sl, err
}

func (s *Store) Setlists(ctx context.Context, workspaceID int64) ([]Setlist, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT id, name, rev, body_json, updated_at FROM setlists WHERE workspace_id = ? ORDER BY updated_at DESC, id DESC`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Setlist{}
	for rows.Next() {
		sl, err := scanSetlist(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, sl)
	}
	return out, rows.Err()
}

// SetlistSources reads each referenced current revision once, including pinned
// versions. The caller derives timing metadata without sending song text.
func (s *Store) SetlistSources(ctx context.Context, workspaceID int64, ids []int64, visit func(int64, string)) error {
	if len(ids) == 0 {
		return nil
	}
	selected, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id,r.body FROM songs s
 JOIN revisions r ON r.id=s.head_revision_id
 WHERE s.workspace_id=? AND s.deleted_at IS NULL AND s.id IN (SELECT value FROM json_each(?))`, workspaceID, string(selected))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var body string
		if err := rows.Scan(&id, &body); err != nil {
			return err
		}
		visit(id, body)
	}
	return rows.Err()
}

func (s *Store) Setlist(ctx context.Context, workspaceID, id int64) (Setlist, error) {
	return scanSetlist(s.DB.QueryRowContext(ctx,
		`SELECT id, name, rev, body_json, updated_at FROM setlists WHERE workspace_id = ? AND id = ?`, workspaceID, id))
}

func (s *Store) CreateSetlist(ctx context.Context, workspaceID int64, name string, body []byte) (Setlist, error) {
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx,
		`INSERT INTO setlists(workspace_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?)`,
		workspaceID, name, string(body), t, t)
	if err != nil {
		return Setlist{}, err
	}
	id, _ := res.LastInsertId()
	return Setlist{ID: id, Name: name, Rev: 1, Body: body, UpdatedAt: t}, nil
}

// UpdateSetlist saves only on the current rev; otherwise ErrStale with the current list.
func (s *Store) UpdateSetlist(ctx context.Context, workspaceID, id, baseRev int64, name string, body []byte) (Setlist, error) {
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx, `
		UPDATE setlists SET name = ?, body_json = ?, rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ?`, name, string(body), t, workspaceID, id, baseRev)
	if err != nil {
		return Setlist{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		cur, err := s.Setlist(ctx, workspaceID, id)
		if err != nil {
			return Setlist{}, err
		}
		return cur, ErrStale
	}
	return Setlist{ID: id, Name: name, Rev: baseRev + 1, Body: body, UpdatedAt: t}, nil
}

// DeleteSetlist deletes a setlist and its share links.
func (s *Store) DeleteSetlist(ctx context.Context, workspaceID, id int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM setlists WHERE workspace_id = ? AND id = ?`, workspaceID, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM share_links WHERE workspace_id = ? AND kind = 'setlist' AND target_id = ?`, workspaceID, id); err != nil {
		return err
	}
	return tx.Commit()
}
