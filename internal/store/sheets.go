package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Sheet is a voicing sheet (the app's "set"). Body holds {"chords":[...]}.
type Sheet struct {
	ID        int64           `json:"id"`
	Name      string          `json:"name"`
	Rev       int64           `json:"rev"`
	Body      json.RawMessage `json:"body"`
	UpdatedAt int64           `json:"updated_at"`
}

func (s *Store) Sheets(ctx context.Context, workspaceID int64) ([]Sheet, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT id, name, rev, body_json, updated_at FROM voicing_sheets WHERE workspace_id = ? ORDER BY id`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Sheet{}
	for rows.Next() {
		var sh Sheet
		var body string
		if err := rows.Scan(&sh.ID, &sh.Name, &sh.Rev, &body, &sh.UpdatedAt); err != nil {
			return nil, err
		}
		sh.Body = json.RawMessage(body)
		out = append(out, sh)
	}
	return out, rows.Err()
}

func (s *Store) Sheet(ctx context.Context, workspaceID, id int64) (Sheet, error) {
	var sh Sheet
	var body string
	err := s.DB.QueryRowContext(ctx,
		`SELECT id, name, rev, body_json, updated_at FROM voicing_sheets WHERE workspace_id = ? AND id = ?`,
		workspaceID, id).Scan(&sh.ID, &sh.Name, &sh.Rev, &body, &sh.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return sh, ErrNotFound
	}
	sh.Body = json.RawMessage(body)
	return sh, err
}

func (s *Store) CreateSheet(ctx context.Context, workspaceID int64, name string, body []byte) (Sheet, error) {
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx,
		`INSERT INTO voicing_sheets(workspace_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?)`,
		workspaceID, name, string(body), t, t)
	if err != nil {
		return Sheet{}, err
	}
	id, _ := res.LastInsertId()
	return Sheet{ID: id, Name: name, Rev: 1, Body: body, UpdatedAt: t}, nil
}

// UpdateSheet saves only if baseRev is still current; otherwise ErrStale and
// the current sheet are returned.
func (s *Store) UpdateSheet(ctx context.Context, workspaceID, id, baseRev int64, name string, body []byte) (Sheet, error) {
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx, `
		UPDATE voicing_sheets SET name = ?, body_json = ?, rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ?`,
		name, string(body), t, workspaceID, id, baseRev)
	if err != nil {
		return Sheet{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		cur, err := s.Sheet(ctx, workspaceID, id)
		if err != nil {
			return Sheet{}, err
		}
		return cur, ErrStale
	}
	return Sheet{ID: id, Name: name, Rev: baseRev + 1, Body: body, UpdatedAt: t}, nil
}

// DeleteSheet deletes a sheet and its share links. baseRev < 0 skips the check.
func (s *Store) DeleteSheet(ctx context.Context, workspaceID, id, baseRev int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx,
		`DELETE FROM voicing_sheets WHERE workspace_id = ? AND id = ? AND (? < 0 OR rev = ?)`,
		workspaceID, id, baseRev, baseRev)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err := s.Sheet(ctx, workspaceID, id); err != nil {
			return err
		}
		return ErrStale
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM share_links WHERE workspace_id = ? AND kind = 'voicing_sheet' AND target_id = ?`, workspaceID, id); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------- share links ----------

type ShareLink struct {
	WorkspaceID int64
	Kind        string
	TargetID    int64
	Rights      string
}

func (s *Store) CreateShareLink(ctx context.Context, l ShareLink, createdBy int64) (string, error) {
	tok, h := NewToken()
	_, err := s.DB.ExecContext(ctx, `
		INSERT INTO share_links(token_hash, workspace_id, kind, target_id, rights, created_by)
		VALUES (?,?,?,?,?,?)`, h, l.WorkspaceID, l.Kind, l.TargetID, l.Rights, createdBy)
	return tok, err
}

func (s *Store) ResolveShareLink(ctx context.Context, token string) (ShareLink, error) {
	var l ShareLink
	err := s.DB.QueryRowContext(ctx, `
		SELECT workspace_id, kind, target_id, rights FROM share_links
		WHERE token_hash = ? AND (expires_at IS NULL OR expires_at > ?)`,
		HashToken(token), now()).Scan(&l.WorkspaceID, &l.Kind, &l.TargetID, &l.Rights)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	return l, err
}
