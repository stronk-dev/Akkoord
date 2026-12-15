package store

import (
	"context"
	"database/sql"
	"errors"
)

// ---------- member profile: avatar + roles ----------

// Profile fills in the member's avatar version and roles.
func (s *Store) Profile(ctx context.Context, m Member) (Member, error) {
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT updated_at FROM member_avatars WHERE member_id = ?), 0)`, m.ID).Scan(&m.Avatar)
	if err != nil {
		return m, err
	}
	m.Roles, err = column(ctx, s.DB, `SELECT role FROM member_roles WHERE member_id = ? ORDER BY role`, m.ID)
	return m, err
}

// SetAvatar stores a member's avatar and returns its new version. Versions only
// grow, so a URL with ?v=<version> never names two different images.
func (s *Store) SetAvatar(ctx context.Context, memberID int64, mime string, b []byte) (int64, error) {
	var v int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO member_avatars(member_id, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
		ON CONFLICT(member_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = max(excluded.updated_at, updated_at + 1)
		RETURNING updated_at`, memberID, mime, b, nowMS()).Scan(&v)
	return v, err
}

func (s *Store) DeleteAvatar(ctx context.Context, memberID int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM member_avatars WHERE member_id = ?`, memberID)
	return err
}

// Avatar returns the avatar of an active member of band ws.
func (s *Store) Avatar(ctx context.Context, ws, memberID int64) (mime string, b []byte, version int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT a.mime, a.bytes, a.updated_at FROM member_avatars a JOIN members m ON m.id = a.member_id
		WHERE a.member_id = ? AND m.workspace_id = ? AND m.removed_at IS NULL`, memberID, ws).Scan(&mime, &b, &version)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}
