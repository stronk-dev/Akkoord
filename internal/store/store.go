// Package store holds the SQL behind the HTTP API and the admin CLI.
package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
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
	return res.LastInsertId()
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

// CreateInvite returns a new invite token for the workspace. createdBy may be 0
// (admin CLI). ttl <= 0 means no expiry.
func (s *Store) CreateInvite(ctx context.Context, workspaceID, createdBy int64, ttl time.Duration) (string, error) {
	tok, h := NewToken()
	var exp any
	if ttl > 0 {
		exp = now() + int64(ttl/time.Second)
	}
	var by any
	if createdBy > 0 {
		by = createdBy
	}
	_, err := s.DB.ExecContext(ctx,
		`INSERT INTO invites(token_hash, workspace_id, created_by, expires_at) VALUES (?,?,?,?)`,
		h, workspaceID, by, exp)
	return tok, err
}

// CreateDeviceLink returns a single-use, short-lived token that logs another
// device in as memberID.
func (s *Store) CreateDeviceLink(ctx context.Context, workspaceID, memberID int64, ttl time.Duration) (string, error) {
	tok, h := NewToken()
	_, err := s.DB.ExecContext(ctx,
		`INSERT INTO invites(token_hash, workspace_id, created_by, member_id, expires_at, max_uses) VALUES (?,?,?,?,?,1)`,
		h, workspaceID, memberID, memberID, now()+int64(ttl/time.Second))
	return tok, err
}

// InviteInfo describes a valid invite; Member is set for device links.
type InviteInfo struct {
	Workspace Workspace `json:"workspace"`
	Member    string    `json:"member,omitempty"`
}

// Invite returns what a valid invite token grants.
func (s *Store) Invite(ctx context.Context, token string) (InviteInfo, error) {
	var in InviteInfo
	var name sql.NullString
	err := s.DB.QueryRowContext(ctx, `
		SELECT w.id, w.name, m.display_name FROM invites i JOIN workspaces w ON w.id = i.workspace_id
		LEFT JOIN members m ON m.id = i.member_id
		WHERE i.token_hash = ?
		  AND (i.expires_at IS NULL OR i.expires_at > ?)
		  AND (i.max_uses IS NULL OR i.uses < i.max_uses)
		  AND (i.member_id IS NULL OR m.removed_at IS NULL)`,
		HashToken(token), now()).Scan(&in.Workspace.ID, &in.Workspace.Name, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return in, ErrNotFound
	}
	in.Member = name.String
	return in, err
}

// Join redeems an invite: creates a member and a session, returns the session token.
func (s *Store) Join(ctx context.Context, inviteToken, displayName string) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var wsID int64
	var bound sql.NullInt64
	err = tx.QueryRowContext(ctx, `
		UPDATE invites SET uses = uses + 1
		WHERE token_hash = ?
		  AND (expires_at IS NULL OR expires_at > ?)
		  AND (max_uses IS NULL OR uses < max_uses)
		  AND (member_id IS NULL OR member_id IN (SELECT id FROM members WHERE removed_at IS NULL))
		RETURNING workspace_id, member_id`, HashToken(inviteToken), now()).Scan(&wsID, &bound)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	memberID := bound.Int64
	if !bound.Valid {
		if displayName == "" {
			return "", ErrNameRequired
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO members(workspace_id, display_name) VALUES (?,?)`, wsID, displayName)
		if err != nil {
			return "", err
		}
		memberID, _ = res.LastInsertId()
	}
	tok, h := NewToken()
	if _, err := tx.ExecContext(ctx, `INSERT INTO sessions(token_hash, member_id) VALUES (?,?)`, h, memberID); err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

// ---------- sessions & members ----------

type Member struct {
	ID          int64     `json:"id"`
	DisplayName string    `json:"name"`
	Workspace   Workspace `json:"workspace"`
}

// SessionMember resolves a session token. It refreshes last_seen_at at most
// daily; Refreshed tells the caller to re-issue the cookie (sliding expiry).
func (s *Store) SessionMember(ctx context.Context, token string) (Member, error) {
	m, _, err := s.SessionMemberRefresh(ctx, token)
	return m, err
}

func (s *Store) SessionMemberRefresh(ctx context.Context, token string) (Member, bool, error) {
	var m Member
	var lastSeen int64
	h := HashToken(token)
	err := s.DB.QueryRowContext(ctx, `
		SELECT m.id, m.display_name, w.id, w.name, s.last_seen_at
		FROM sessions s JOIN members m ON m.id = s.member_id JOIN workspaces w ON w.id = m.workspace_id
		WHERE s.token_hash = ? AND m.removed_at IS NULL`, h).Scan(&m.ID, &m.DisplayName, &m.Workspace.ID, &m.Workspace.Name, &lastSeen)
	if errors.Is(err, sql.ErrNoRows) {
		return m, false, ErrNotFound
	}
	if err != nil {
		return m, false, err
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
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL ORDER BY id`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Member
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ID, &m.DisplayName); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// RemoveMember ends all sessions of a member and blocks future logins. Their
// name stays on revisions they wrote.
func (s *Store) RemoveMember(ctx context.Context, workspaceID, memberID int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE members SET removed_at = ? WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, now(), memberID, workspaceID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE member_id = ?`, memberID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM invites WHERE member_id = ?`, memberID); err != nil {
		return err
	}
	return tx.Commit()
}
