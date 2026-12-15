// Package store holds the SQL behind the HTTP API and the admin CLI.
package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"strings"
	"time"
)

var (
	ErrNotFound = errors.New("not found")
	ErrStale    = errors.New("stale revision")
	// ErrNameRequired: a band invite (not a device link) needs a display name.
	ErrNameRequired = errors.New("name required")
)

// Store wraps the database handle.
type Store struct{ DB *sql.DB }

// NewToken returns a random URL-safe token (128 bits) and its hash.
func NewToken() (token string, hash []byte) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashToken(token)
}

// HashToken is how tokens are stored and looked up.
func HashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func now() int64 { return time.Now().Unix() }

// ---------- workspaces & invites ----------

type Workspace struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

func (s *Store) CreateWorkspace(ctx context.Context, name string) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO workspaces(name) VALUES (?)`, name)
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	// Every band starts with its channels (DESIGN §10).
	at := nowMS()
	for _, c := range DefaultChannels {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES (?, ?, 'channel', ?, ?, ?)`, c[1], id, c[0], at, at); err != nil {
			return 0, err
		}
	}
	return id, nil
}

func (s *Store) Workspaces(ctx context.Context) ([]Workspace, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name FROM workspaces ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Workspace
	for rows.Next() {
		var w Workspace
		if err := rows.Scan(&w.ID, &w.Name); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// ---------- sessions & members ----------

type Member struct {
	ID          int64     `json:"id"`
	DisplayName string    `json:"name"`
	Workspace   Workspace `json:"workspace"`
	// Profile (filled by Members and Profile, not by session lookups).
	Avatar int64    `json:"avatar,omitempty"` // avatar version (unix ms), 0 = none
	Roles  []string `json:"roles,omitempty"`
	Joined int64    `json:"joined,omitempty"` // unix s; filled by Members (the band page marks new members)
}

// SessionMember resolves a session token. It refreshes last_seen_at at most
// daily; Refreshed tells the caller to re-issue the cookie (sliding expiry).
func (s *Store) SessionMember(ctx context.Context, token string) (Member, error) {
	m, _, err := s.SessionMemberRefresh(ctx, token, "")
	return m, err
}

func (s *Store) SessionMemberRefresh(ctx context.Context, token, label string) (Member, bool, error) {
	var m Member
	var lastSeen, seen int64
	h := HashToken(token)
	err := s.DB.QueryRowContext(ctx, `
		SELECT m.id, m.display_name, w.id, w.name, s.last_seen_at,coalesce(s.seen,0)
		FROM sessions s JOIN members m ON m.id = s.member_id JOIN workspaces w ON w.id = m.workspace_id
		WHERE s.token_hash = ? AND m.removed_at IS NULL`, h).Scan(&m.ID, &m.DisplayName, &m.Workspace.ID, &m.Workspace.Name, &lastSeen, &seen)
	if errors.Is(err, sql.ErrNoRows) {
		return m, false, ErrNotFound
	}
	if err != nil {
		return m, false, err
	}
	if label != "" && now()-seen > 300 {
		s.DB.ExecContext(ctx, `UPDATE sessions SET seen=unixepoch(),device=? WHERE token_hash=?`, label, h)
	}
	if now()-lastSeen > 86400 {
		s.DB.ExecContext(ctx, `UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?`, now(), h)
		return m, true, nil
	}
	return m, false, nil
}

func (s *Store) DeleteSession(ctx context.Context, token string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, HashToken(token))
	return err
}

func (s *Store) RenameMember(ctx context.Context, memberID int64, name string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE members SET display_name = ? WHERE id = ?`, name, memberID)
	return err
}

func (s *Store) Members(ctx context.Context, workspaceID int64) ([]Member, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, coalesce(a.updated_at, 0), m.created_at FROM members m LEFT JOIN member_avatars a ON a.member_id = m.id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL ORDER BY m.id`, workspaceID)
	if err != nil {
		return nil, err
	}
	var out []Member
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ID, &m.DisplayName, &m.Avatar, &m.Joined); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT r.member_id, r.role FROM member_roles r JOIN members m ON m.id = r.member_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL ORDER BY r.role`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var role string
		if err := rows.Scan(&id, &role); err != nil {
			return nil, err
		}
		for i := range out {
			if out[i].ID == id {
				out[i].Roles = append(out[i].Roles, role)
			}
		}
	}
	return out, rows.Err()
}

// NameTaken reports whether a band invite's band already has an active member
// with this name (case-insensitive, trimmed). Device links never conflict.
func (s *Store) NameTaken(ctx context.Context, token, name string) (bool, error) {
	in, err := s.Invite(ctx, token)
	if err != nil || in.Device {
		return false, err
	}
	ms, err := s.Members(ctx, in.Workspace.ID)
	if err != nil {
		return false, err
	}
	for _, m := range ms {
		if strings.EqualFold(strings.TrimSpace(m.DisplayName), strings.TrimSpace(name)) {
			return true, nil
		}
	}
	return false, nil
}

// RemoveMember ends all sessions of a member and blocks future logins. Their
// name stays on revisions they wrote.
func (s *Store) RemoveMember(ctx context.Context, workspaceID, memberID int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE members SET removed_at = ?, recovery_hash=NULL WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, now(), memberID, workspaceID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE member_id = ?`, memberID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM invites WHERE member_id = ? OR created_by = ?`, memberID, memberID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM member_avatars WHERE member_id = ?`, memberID); err != nil {
		return err
	}
	return tx.Commit()
}
