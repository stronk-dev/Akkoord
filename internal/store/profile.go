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
// grow, so a URL with ?v=<version> never names two different images. One
// picture for all bands (docs/BANDS.md): every member of the same account
// gets it.
func (s *Store) SetAvatar(ctx context.Context, memberID int64, mime string, b []byte) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var v int64
	err = tx.QueryRowContext(ctx, `INSERT INTO member_avatars(member_id, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
		ON CONFLICT(member_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = max(excluded.updated_at, updated_at + 1)
		RETURNING updated_at`, memberID, mime, b, nowMS()).Scan(&v)
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO member_avatars(member_id, mime, bytes, updated_at)
		SELECT o.id, ?2, ?3, ?4 FROM members o WHERE o.account_id = (SELECT account_id FROM members WHERE id = ?1) AND o.id <> ?1 AND o.removed_at IS NULL
		ON CONFLICT(member_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = max(excluded.updated_at, updated_at + 1)`,
		memberID, mime, b, v); err != nil {
		return 0, err
	}
	return v, tx.Commit()
}

func (s *Store) DeleteAvatar(ctx context.Context, memberID int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM member_avatars WHERE member_id IN (SELECT o.id FROM members o
		WHERE o.id = ?1 OR o.account_id = (SELECT account_id FROM members WHERE id = ?1))`, memberID)
	return err
}

// copyAvatar gives a new member of account acct the picture its other members have.
func copyAvatar(ctx context.Context, tx *sql.Tx, acct, member int64) error {
	_, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO member_avatars(member_id, mime, bytes, updated_at)
		SELECT ?, a.mime, a.bytes, a.updated_at FROM member_avatars a JOIN members o ON o.id = a.member_id
		WHERE o.account_id = ? AND o.id <> ? ORDER BY a.updated_at DESC LIMIT 1`, member, acct, member)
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

// AvatarVersion: the version of the avatar of an active member of band ws (0: none).
func (s *Store) AvatarVersion(ctx context.Context, ws, memberID int64) int64 {
	var v int64
	s.DB.QueryRowContext(ctx, `SELECT a.updated_at FROM member_avatars a JOIN members m ON m.id = a.member_id
		WHERE a.member_id = ? AND m.workspace_id = ? AND m.removed_at IS NULL`, memberID, ws).Scan(&v)
	return v
}

// LogoVersion: the version of band ws's logo (0: none).
func (s *Store) LogoVersion(ctx context.Context, ws int64) int64 {
	var v int64
	s.DB.QueryRowContext(ctx, `SELECT updated_at FROM workspace_logos WHERE workspace_id = ?`, ws).Scan(&v)
	return v
}
