package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// ---------- personal settings (follow the account) ----------

// Settings is a member's settings document. Rev 0 means none saved yet.
type Settings struct {
	Rev      int64           `json:"rev"`
	Settings json.RawMessage `json:"settings"`
}

// MemberSettings returns the account's settings (one document for every band), or {rev: 0, settings: {}}.
func (s *Store) MemberSettings(ctx context.Context, memberID int64) (Settings, error) {
	var out Settings
	var body string
	err := s.DB.QueryRowContext(ctx, `SELECT body_json, rev FROM account_settings WHERE account_id = ?`, memberID).Scan(&body, &out.Rev)
	if errors.Is(err, sql.ErrNoRows) {
		return Settings{Rev: 0, Settings: json.RawMessage(`{}`)}, nil
	}
	out.Settings = json.RawMessage(body)
	return out, err
}

// PutMemberSettings saves body when base names the current rev (0: none yet).
// Otherwise it returns ErrStale with the current document.
func (s *Store) PutMemberSettings(ctx context.Context, memberID, base int64, body []byte) (Settings, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Settings{}, err
	}
	defer tx.Rollback()
	var rev int64
	var cur string
	err = tx.QueryRowContext(ctx, `SELECT body_json, rev FROM account_settings WHERE account_id = ?`, memberID).Scan(&cur, &rev)
	if errors.Is(err, sql.ErrNoRows) {
		cur, err = "{}", nil
	}
	if err != nil {
		return Settings{}, err
	}
	if rev != base {
		return Settings{Rev: rev, Settings: json.RawMessage(cur)}, ErrStale
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO account_settings(account_id, body_json, rev, updated_at) VALUES (?1, ?2, ?3, ?4)
		ON CONFLICT(account_id) DO UPDATE SET body_json = excluded.body_json, rev = excluded.rev, updated_at = excluded.updated_at`,
		memberID, string(body), rev+1, nowMS()); err != nil {
		return Settings{}, err
	}
	return Settings{Rev: rev + 1, Settings: json.RawMessage(body)}, tx.Commit()
}

// ---------- band profile ----------

// Band is the band's public-to-members profile.
// City, style and "vindbaar in de bandgids" are added by the directory branch.
type Band struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Bio  string `json:"bio"`
	Logo int64  `json:"logo,omitempty"` // logo version (unix ms), 0 = none
	// Photo: the group photo's version (unix ms), 0 = none. Shown on the
	// band page next to the logo, behind the same switch (migration 0120).
	Photo int64 `json:"photo,omitempty"`
	// SecondLid: "Een tweede lid keurt goed" (tiers.go); false = one lid decides.
	SecondLid bool `json:"second_lid"`
	// Kind: band or solo (Solo of duo, E95), a manual choice; Lids: the
	// active lids now, which every count rule and its words follow.
	Kind string `json:"kind"`
	Lids int    `json:"lids"`
}

func (s *Store) Band(ctx context.Context, ws int64) (Band, error) {
	b := Band{ID: ws}
	err := s.DB.QueryRowContext(ctx, `SELECT w.name, w.bio, coalesce(l.updated_at, 0), coalesce(p.updated_at, 0), w.second_lid, w.kind,
		(SELECT count(*) FROM members m WHERE m.workspace_id = w.id AND m.removed_at IS NULL AND m.tier = 'lid') FROM workspaces w
		LEFT JOIN workspace_logos l ON l.workspace_id = w.id LEFT JOIN workspace_photos p ON p.workspace_id = w.id WHERE w.id = ?`, ws).Scan(&b.Name, &b.Bio, &b.Logo, &b.Photo, &b.SecondLid, &b.Kind, &b.Lids)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return b, err
}

// BandShape: the band's kind (band or solo, E95) and its active lids now.
func (s *Store) BandShape(ctx context.Context, ws int64) (kind string, lids int) {
	kind = KindBand
	s.DB.QueryRowContext(ctx, `SELECT kind, (SELECT count(*) FROM members m WHERE m.workspace_id = w.id AND m.removed_at IS NULL AND m.tier = 'lid') FROM workspaces w WHERE id = ?`, ws).Scan(&kind, &lids)
	return kind, lids
}

// SetBandKind: band or solo ("" is a band). ErrBadChoice for anything else.
func (s *Store) SetBandKind(ctx context.Context, ws int64, kind string) error {
	if !ValidBandKind(kind) {
		return ErrBadChoice
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET kind = ? WHERE id = ?`, BandKindOf(kind), ws)
	return err
}

// UpdateBand changes the fields that are not nil.
func (s *Store) UpdateBand(ctx context.Context, ws int64, name, bio *string) error {
	if name != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET name = ? WHERE id = ?`, *name, ws); err != nil {
			return err
		}
	}
	if bio != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE workspaces SET bio = ? WHERE id = ?`, *bio, ws); err != nil {
			return err
		}
	}
	return nil
}

// SetBandLogo stores the band's logo and returns its new (growing) version.
func (s *Store) SetBandLogo(ctx context.Context, ws int64, mime string, b []byte) (int64, error) {
	var v int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO workspace_logos(workspace_id, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
		ON CONFLICT(workspace_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = max(excluded.updated_at, updated_at + 1)
		RETURNING updated_at`, ws, mime, b, nowMS()).Scan(&v)
	return v, err
}

func (s *Store) DeleteBandLogo(ctx context.Context, ws int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM workspace_logos WHERE workspace_id = ?`, ws)
	return err
}

func (s *Store) BandLogo(ctx context.Context, ws int64) (mime string, b []byte, version int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT mime, bytes, updated_at FROM workspace_logos WHERE workspace_id = ?`, ws).Scan(&mime, &b, &version)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// SetBandPhoto stores the band's group photo (its metadata already stripped)
// and returns its new (growing) version.
func (s *Store) SetBandPhoto(ctx context.Context, ws int64, mime string, b []byte) (int64, error) {
	var v int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO workspace_photos(workspace_id, mime, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
		ON CONFLICT(workspace_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes, updated_at = max(excluded.updated_at, updated_at + 1)
		RETURNING updated_at`, ws, mime, b, nowMS()).Scan(&v)
	return v, err
}

func (s *Store) DeleteBandPhoto(ctx context.Context, ws int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM workspace_photos WHERE workspace_id = ?`, ws)
	return err
}

func (s *Store) BandPhoto(ctx context.Context, ws int64) (mime string, b []byte, version int64, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT mime, bytes, updated_at FROM workspace_photos WHERE workspace_id = ?`, ws).Scan(&mime, &b, &version)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}
