package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Recordings and media without a band (route C, ownership step 5; DESIGN
// DESIGN §9 "Without a band"). A row with workspace_id NULL is its owner's alone: owner_account
// is the only key that reaches it. Migration 0127 fixes what such a row may
// be (private, never shared, finished, no band anchors), so nothing here
// re-checks that. Every band query filters on workspace_id = ?, which never
// matches NULL: band routes cannot reach these rows, and these functions
// reach nothing of a band.

// OwnRecording is a recording without a band, as its owner sees it.
type OwnRecording struct {
	ID        int64           `json:"id"`
	Name      string          `json:"name"`
	Day       string          `json:"day"`
	Kind      string          `json:"kind"`
	Ext       string          `json:"ext"`
	Mime      string          `json:"type"`
	Size      int64           `json:"size"`
	Duration  float64         `json:"duration"`
	Proxy     string          `json:"proxy,omitempty"`
	Chapters  json.RawMessage `json:"chapters"`
	CreatedAt int64           `json:"created_at"`
	// For playback (server only).
	LocalToken string `json:"-"`
}

const ownRecCols = `r.id, r.name, r.day, r.kind, r.ext, r.mime, r.size, r.duration, r.proxy_ext, r.chapters_json, r.created_at, r.local_token
	FROM recordings r WHERE r.workspace_id IS NULL AND r.owner_account = ?`

func scanOwnRec(sc interface{ Scan(...any) error }) (OwnRecording, error) {
	var o OwnRecording
	var ch string
	err := sc.Scan(&o.ID, &o.Name, &o.Day, &o.Kind, &o.Ext, &o.Mime, &o.Size, &o.Duration, &o.Proxy, &ch, &o.CreatedAt, &o.LocalToken)
	if errors.Is(err, sql.ErrNoRows) {
		return o, ErrNotFound
	}
	o.Chapters = json.RawMessage(ch)
	return o, err
}

// OwnRecordings lists acct's recordings without a band, newest first.
func (s *Store) OwnRecordings(ctx context.Context, acct int64) ([]OwnRecording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+ownRecCols+` ORDER BY r.day DESC, r.id DESC`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OwnRecording{}
	for rows.Next() {
		o, err := scanOwnRec(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// OwnRecordingOf is one of acct's recordings without a band (ErrNotFound
// for anyone else's, and for every recording of a band).
func (s *Store) OwnRecordingOf(ctx context.Context, acct, id int64) (OwnRecording, error) {
	return scanOwnRec(s.DB.QueryRowContext(ctx, `SELECT `+ownRecCols+` AND r.id = ?`, acct, id))
}

// RenameOwnRecording sets the name of one of acct's recordings without a band.
func (s *Store) RenameOwnRecording(ctx context.Context, acct, id int64, name string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET name = ?, updated_at = unixepoch()
		WHERE workspace_id IS NULL AND owner_account = ? AND id = ?`, strings.TrimSpace(name), acct, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteOwnRecording removes one of acct's recordings without a band. The
// row's file cleanup is queued by the recording_deleted trigger; the caller
// removes the files now.
func (s *Store) DeleteOwnRecording(ctx context.Context, acct, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id IS NULL AND owner_account = ? AND id = ?`, acct, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// OwnMedia lists acct's photos and videos without a band, newest first.
func (s *Store) OwnMedia(ctx context.Context, acct int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id IS NULL AND m.owner_account = ? ORDER BY m.taken_at DESC, m.id DESC`, acct)
}

// OwnMediaOf is one of acct's items without a band (ErrNotFound otherwise).
func (s *Store) OwnMediaOf(ctx context.Context, acct, id int64) (Media, error) {
	m, err := scanMedia(s.DB.QueryRowContext(ctx, `SELECT `+mediaCols+` WHERE m.workspace_id IS NULL AND m.owner_account = ? AND m.id = ?`, acct, id))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// DeleteOwnMedia removes one of acct's items without a band; the caller
// removes its files.
func (s *Store) DeleteOwnMedia(ctx context.Context, acct, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM media WHERE workspace_id IS NULL AND owner_account = ? AND id = ?`, acct, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// OwnSummary: how many recordings and items acct keeps without a band, and their bytes.
type OwnSummary struct {
	Recordings int   `json:"recordings"`
	Media      int   `json:"media"`
	Bytes      int64 `json:"bytes"`
}

// OwnTotals counts acct's recordings and media without a band.
func (s *Store) OwnTotals(ctx context.Context, acct int64) (o OwnSummary, err error) {
	var rb, mb int64
	if err = s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(size), 0) FROM recordings WHERE workspace_id IS NULL AND owner_account = ?`, acct).Scan(&o.Recordings, &rb); err != nil {
		return
	}
	if err = s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(max(bytes, size)), 0) FROM media WHERE workspace_id IS NULL AND owner_account = ?`, acct).Scan(&o.Media, &mb); err != nil {
		return
	}
	o.Bytes = rb + mb
	return
}

// dropOwnTx deletes acct's recordings and media without a band (account
// deletion: no band keeps them, U32 §3 route C) and returns the media ids
// whose files the caller removes. Recording files follow the
// recording_deleted trigger's cleanup queue.
func dropOwnTx(ctx context.Context, tx *sql.Tx, acct int64) ([]int64, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM media WHERE workspace_id IS NULL AND owner_account = ?`, acct)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if _, err := tx.ExecContext(ctx, `DELETE FROM media WHERE workspace_id IS NULL AND owner_account = ?`, acct); err != nil {
		return nil, err
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id IS NULL AND owner_account = ?`, acct)
	return ids, err
}
