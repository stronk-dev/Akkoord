package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
)

type Device struct {
	Ref     string `json:"ref"`
	Label   string `json:"label"`
	Created int64  `json:"created"`
	Seen    int64  `json:"seen"`
	Current bool   `json:"current"`
}
type Account struct {
	Recovery bool     `json:"recovery"`
	Devices  []Device `json:"devices"`
}

func (s *Store) Account(ctx context.Context, id int64, token string) (Account, error) {
	var a Account
	rows, err := s.DB.QueryContext(ctx, `SELECT m.recovery_hash IS NOT NULL,s.ref,s.device,s.created_at,coalesce(s.seen,s.last_seen_at),s.token_hash=?
 FROM sessions s JOIN members m ON m.id=s.member_id WHERE s.member_id=? ORDER BY 6 DESC,5 DESC`, HashToken(token), id)
	if err != nil {
		return a, err
	}
	defer rows.Close()
	for rows.Next() {
		var d Device
		if err := rows.Scan(&a.Recovery, &d.Ref, &d.Label, &d.Created, &d.Seen, &d.Current); err != nil {
			return a, err
		}
		a.Devices = append(a.Devices, d)
	}
	return a, rows.Err()
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrNotFound
	}
	return err
}

func (s *Store) RevokeDevice(ctx context.Context, id int64, token, ref string) error {
	return affected(s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE member_id=? AND ref=? AND token_hash<>?
 AND EXISTS(SELECT 1 FROM sessions WHERE member_id=? AND token_hash=?)`, id, ref, HashToken(token), id, HashToken(token)))
}

func recoveryHash(phrase string) []byte {
	normal := strings.ToLower(strings.ReplaceAll(phrase, "-", " "))
	return HashToken("recovery:" + strings.Join(strings.Fields(normal), " "))
}

// A preview is scoped to the generating session. Closing the preview or
// losing the HTTP response never destroys the previous working credential.
func (s *Store) DraftRecovery(ctx context.Context, id int64, token string) (string, error) {
	phrase := invite.Recovery()
	err := affected(s.DB.ExecContext(ctx, `UPDATE sessions SET draft_hash=?,draft_until=unixepoch()+900 WHERE member_id=? AND token_hash=?`, recoveryHash(phrase), id, HashToken(token)))
	return phrase, err
}

func (s *Store) ActivateRecovery(ctx context.Context, id int64, token, phrase string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	h := recoveryHash(phrase)
	err = affected(tx.ExecContext(ctx, `UPDATE members SET recovery_hash=? WHERE id=? AND removed_at IS NULL AND EXISTS(
 SELECT 1 FROM sessions WHERE member_id=? AND token_hash=? AND draft_hash=? AND draft_until>unixepoch())`, h, id, id, HashToken(token), h))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "UPDATE sessions SET draft_hash=NULL,draft_until=NULL WHERE member_id=?", id); err != nil {
		return err
	}
	return tx.Commit()
}

// Recover consumes a phrase, revokes previous devices and pairing grants,
// and creates exactly one new session for the same member in one transaction.
func (s *Store) Recover(ctx context.Context, phrase string) (string, int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRowContext(ctx, `UPDATE members SET recovery_hash=NULL WHERE recovery_hash=? AND removed_at IS NULL RETURNING id`, recoveryHash(phrase)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	for _, q := range []string{"DELETE FROM sessions WHERE member_id=?", "DELETE FROM invites WHERE member_id=?", "DELETE FROM join_requests WHERE approved_by=?"} {
		if _, err = tx.ExecContext(ctx, q, id); err != nil {
			return "", 0, err
		}
	}
	token, err := newSession(ctx, tx, id)
	if err != nil {
		return "", 0, err
	}
	return token, id, tx.Commit()
}

func newSession(ctx context.Context, tx *sql.Tx, id int64) (string, error) {
	tok, h := NewToken()
	_, err := tx.ExecContext(ctx, "INSERT INTO sessions(token_hash,member_id,ref) VALUES(?,?,lower(hex(randomblob(12))))", h, id)
	return tok, err
}

// Merge proof is issued by the departing account and can only be used
// by the selected surviving member, while the issuing session is active.
func (s *Store) MergeProof(ctx context.Context, m Member, token string, into int64) (string, error) {
	code, h := NewToken()
	err := affected(s.DB.ExecContext(ctx, `UPDATE sessions SET merge_hash=?,merge_into=?,merge_until=unixepoch()+300
 WHERE token_hash=? AND member_id=? AND member_id<>? AND EXISTS(
 SELECT 1 FROM members WHERE id=? AND workspace_id=? AND removed_at IS NULL)`, h, into, HashToken(token), m.ID, into, into, m.Workspace.ID))
	return code, err
}
