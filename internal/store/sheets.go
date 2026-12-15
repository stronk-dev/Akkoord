package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Sheet is a voicing sheet (the app's "set"). Body holds {"chords":[...]}.
type Sheet struct {
	ID        int64           `json:"id"`
	Name      string          `json:"name"`
	Rev       int64           `json:"rev"`
	Body      json.RawMessage `json:"body"`
	UpdatedAt int64           `json:"updated_at"`
	Owner     int64           `json:"-"` // 0: the band's; else the member whose personal collectie it is
}

// visible: a loose sheet (collectie) is the band's, or the member's own.
const visibleSheet = `(owner_id IS NULL OR owner_id = ?)`

const sheetCols = `id, name, rev, body_json, updated_at, coalesce(owner_id, 0)`

func scanSheet(sc interface{ Scan(...any) error }) (Sheet, error) {
	var sh Sheet
	var body string
	err := sc.Scan(&sh.ID, &sh.Name, &sh.Rev, &body, &sh.UpdatedAt, &sh.Owner)
	sh.Body = json.RawMessage(body)
	return sh, err
}

// Sheets lists the band's collecties and the member's own personal ones.
func (s *Store) Sheets(ctx context.Context, workspaceID, memberID int64) ([]Sheet, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT `+sheetCols+` FROM voicing_sheets WHERE workspace_id = ? AND song_id IS NULL AND `+visibleSheet+` ORDER BY id`, workspaceID, memberID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Sheet{}
	for rows.Next() {
		sh, err := scanSheet(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, sh)
	}
	return out, rows.Err()
}

// Sheet reads any sheet of the band, personal or not (song sheets, share
// links). Member-facing handlers use SheetFor.
func (s *Store) Sheet(ctx context.Context, workspaceID, id int64) (Sheet, error) {
	sh, err := scanSheet(s.DB.QueryRowContext(ctx,
		`SELECT `+sheetCols+` FROM voicing_sheets WHERE workspace_id = ? AND id = ?`, workspaceID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return sh, ErrNotFound
	}
	return sh, err
}

// SheetFor reads a sheet the member may see: ErrNotFound for another
// member's personal collectie, so its existence does not leak.
func (s *Store) SheetFor(ctx context.Context, workspaceID, memberID, id int64) (Sheet, error) {
	sh, err := s.Sheet(ctx, workspaceID, id)
	if err == nil && sh.Owner != 0 && sh.Owner != memberID {
		return Sheet{}, ErrNotFound
	}
	return sh, err
}

// CreateSheet makes a collectie: personal (owner = member) or the band's
// (owner 0). source is where a snapshot came from, as JSON ('' = none).
func (s *Store) CreateSheet(ctx context.Context, workspaceID, owner int64, name string, body []byte, source string) (Sheet, error) {
	t := time.Now().Unix()
	if source == "" {
		source = "{}"
	}
	res, err := s.DB.ExecContext(ctx,
		`INSERT INTO voicing_sheets(workspace_id, owner_id, name, body_json, source_json, created_at, updated_at) VALUES (?,nullif(?,0),?,?,?,?,?)`,
		workspaceID, owner, name, string(body), source, t, t)
	if err != nil {
		return Sheet{}, err
	}
	id, _ := res.LastInsertId()
	return Sheet{ID: id, Name: name, Rev: 1, Body: body, UpdatedAt: t, Owner: owner}, nil
}

// UpdateSheet saves only if baseRev is still current; otherwise ErrStale and
// the current sheet are returned. Only sheets the member may see are found;
// share = true moves the member's personal collectie to the band (one way).
func (s *Store) UpdateSheet(ctx context.Context, workspaceID, memberID, id, baseRev int64, name string, body []byte, share bool) (Sheet, error) {
	cur, err := s.SheetFor(ctx, workspaceID, memberID, id)
	if err != nil {
		return Sheet{}, err
	}
	owner := cur.Owner
	if share {
		owner = 0
	}
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx, `
		UPDATE voicing_sheets SET name = ?, body_json = ?, owner_id = nullif(?,0), rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ? AND `+visibleSheet,
		name, string(body), owner, t, workspaceID, id, baseRev, memberID)
	if err != nil {
		return Sheet{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		cur, err := s.SheetFor(ctx, workspaceID, memberID, id)
		if err != nil {
			return Sheet{}, err
		}
		return cur, ErrStale
	}
	return Sheet{ID: id, Name: name, Rev: baseRev + 1, Body: body, UpdatedAt: t, Owner: owner}, nil
}

// DeleteSheet deletes a sheet and its share links. baseRev < 0 skips the check.
func (s *Store) DeleteSheet(ctx context.Context, workspaceID, memberID, id, baseRev int64) error {
	if _, err := s.SheetFor(ctx, workspaceID, memberID, id); err != nil {
		return err
	}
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
		if _, err := s.SheetFor(ctx, workspaceID, memberID, id); err != nil {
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
	Expires     int64  // unix seconds; 0 = until revoked
	Ref         string // set by ResolveShareLink; secret from link holders, random per link
}

func (s *Store) CreateShareLink(ctx context.Context, l ShareLink, createdBy int64) (Issued, error) {
	var ref string
	tok := invite.Share()
	err := s.DB.QueryRowContext(ctx, `
		INSERT INTO share_links(token_hash, workspace_id, kind, target_id, rights, created_by, expires_at, ref)
		VALUES (?,?,?,?,?,?,nullif(?,0),lower(hex(randomblob(12)))) RETURNING ref`, HashToken(tok), l.WorkspaceID, l.Kind, l.TargetID, l.Rights, createdBy, l.Expires).Scan(&ref)
	return Issued{tok, ref}, err
}

func (s *Store) ResolveShareLink(ctx context.Context, token string) (ShareLink, error) {
	var l ShareLink
	err := s.DB.QueryRowContext(ctx, `
		SELECT workspace_id, kind, target_id, rights, coalesce(expires_at,0), ref FROM share_links
		WHERE token_hash = ? AND (expires_at IS NULL OR expires_at > ?)`,
		HashToken(token), now()).Scan(&l.WorkspaceID, &l.Kind, &l.TargetID, &l.Rights, &l.Expires, &l.Ref)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	return l, err
}

// ErrExists: the song already has a sheet (returned with it).
var ErrExists = errors.New("already exists")

// CreateSongSheet creates the song's own sheet and links it. If the song
// already has one, it returns that sheet and ErrExists.
func (s *Store) CreateSongSheet(ctx context.Context, workspaceID, songID int64, body []byte) (Sheet, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Sheet{}, err
	}
	defer tx.Rollback()
	var cur sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT voicing_sheet_id FROM songs WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`,
		workspaceID, songID).Scan(&cur)
	if errors.Is(err, sql.ErrNoRows) {
		return Sheet{}, ErrNotFound
	}
	if err != nil {
		return Sheet{}, err
	}
	if cur.Valid {
		tx.Rollback()
		sh, err := s.Sheet(ctx, workspaceID, cur.Int64)
		if err != nil {
			return Sheet{}, err
		}
		return sh, ErrExists
	}
	t := time.Now().Unix()
	res, err := tx.ExecContext(ctx,
		`INSERT INTO voicing_sheets(workspace_id, song_id, name, body_json, created_at, updated_at) VALUES (?,?,'',?,?,?)`,
		workspaceID, songID, string(body), t, t)
	if err != nil {
		return Sheet{}, err
	}
	id, _ := res.LastInsertId()
	if _, err := tx.ExecContext(ctx, `UPDATE songs SET voicing_sheet_id = ? WHERE id = ?`, id, songID); err != nil {
		return Sheet{}, err
	}
	if err := tx.Commit(); err != nil {
		return Sheet{}, err
	}
	return Sheet{ID: id, Rev: 1, Body: body, UpdatedAt: t}, nil
}
