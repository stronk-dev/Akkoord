package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"
)

// DraftScope selects either one band or one musician. It is always derived
// from the signed-in member, never decoded from the request.
type DraftScope struct{ Band, Account int64 }

// DraftFields is a whitelist. In particular rights confirmations and the
// choice to turn on a public page must be made again by the publisher.
type DraftFields struct {
	Work             string        `json:"work"`
	Makers           string        `json:"makers"`
	NewSong          bool          `json:"new_song"`
	SourceName       string        `json:"source_name"`
	Title            string        `json:"title"`
	SongID           int64         `json:"song_id,omitempty"`
	Audience         string        `json:"audience"`
	IncludeFollowers bool          `json:"include_followers"`
	ReleaseAt        int64         `json:"release_at"`
	Premiere         bool          `json:"premiere"`
	Kind             string        `json:"kind"`
	Credits          []DraftCredit `json:"credits"`
	Links            []string      `json:"links"`
	Note             string        `json:"note"`
	Replies          string        `json:"replies"`
	Download         bool          `json:"download"`
	Announce         *bool         `json:"announce,omitempty"`
	Day              string        `json:"day"`
	Cover            string        `json:"cover"`
	OwnWork          *bool         `json:"own_work,omitempty"`
}

type DraftCredit struct {
	Card   int64  `json:"card,omitempty"`
	Member int64  `json:"member,omitempty"`
	Name   string `json:"name,omitempty"`
	Role   string `json:"role"`
}

type ReleaseDraft struct {
	ID         int64       `json:"id"`
	CreatedBy  string      `json:"created_by,omitempty"`
	SourceKind string      `json:"source_kind"`
	SourceID   int64       `json:"source_id"`
	UploadID   int64       `json:"upload_id,omitempty"`
	Fields     DraftFields `json:"fields"`
	UpdatedAt  int64       `json:"updated_at"`
}

func (s *Store) draftCutoff() int64 { return s.nowTime().Add(-30 * 24 * time.Hour).UnixMilli() }

func (s *Store) ExpireReleaseDrafts(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, "DELETE FROM release_drafts WHERE updated_at<=?", s.draftCutoff())
	return err
}

const draftOwner = "workspace_id IS ? AND account_id IS ? AND updated_at>?"

func (s *Store) ReleaseDrafts(ctx context.Context, owner DraftScope) ([]ReleaseDraft, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,coalesce((SELECT display_name FROM members WHERE id=created_by),''),source_kind,source_id,upload_id,fields,updated_at
 FROM release_drafts WHERE `+draftOwner+` ORDER BY updated_at DESC,id DESC`, nullable(owner.Band), nullable(owner.Account), s.draftCutoff())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ReleaseDraft{}
	for rows.Next() {
		var d ReleaseDraft
		var fields string
		if err := rows.Scan(&d.ID, &d.CreatedBy, &d.SourceKind, &d.SourceID, &d.UploadID, &fields, &d.UpdatedAt); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(fields), &d.Fields); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) SaveReleaseDraft(ctx context.Context, owner DraftScope, creator int64, d ReleaseDraft) (ReleaseDraft, error) {
	fields, err := json.Marshal(d.Fields)
	if err != nil {
		return ReleaseDraft{}, err
	}
	now := s.nowTime().UnixMilli()
	if d.ID == 0 {
		err = s.DB.QueryRowContext(ctx, `INSERT INTO release_drafts(workspace_id,account_id,created_by,source_kind,source_id,upload_id,fields,updated_at)
  VALUES(?,?,?,?,?,?,?,?) RETURNING id,updated_at`, nullable(owner.Band), nullable(owner.Account), nullable(creator), d.SourceKind, d.SourceID, d.UploadID, string(fields), now).Scan(&d.ID, &d.UpdatedAt)
	} else {
		err = s.DB.QueryRowContext(ctx, `UPDATE release_drafts SET source_kind=?,source_id=?,upload_id=?,fields=?,updated_at=max(updated_at+1,?)
  WHERE `+draftOwner+` AND id=? AND updated_at=? RETURNING updated_at`, d.SourceKind, d.SourceID, d.UploadID, string(fields), now, nullable(owner.Band), nullable(owner.Account), s.draftCutoff(), d.ID, d.UpdatedAt).Scan(&d.UpdatedAt)
		if err == sql.ErrNoRows {
			return ReleaseDraft{}, ErrStale
		}
	}
	if err != nil {
		return ReleaseDraft{}, err
	}
	d.CreatedBy = ""
	if owner.Band != 0 {
		err = s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT display_name FROM members WHERE id=created_by),'') FROM release_drafts WHERE id=?`, d.ID).Scan(&d.CreatedBy)
	}
	return d, err
}

func (s *Store) DeleteReleaseDraft(ctx context.Context, owner DraftScope, id, updatedAt int64) error {
	var deleted int64
	err := s.DB.QueryRowContext(ctx, "DELETE FROM release_drafts WHERE "+draftOwner+" AND id=? AND updated_at=? RETURNING id",
		nullable(owner.Band), nullable(owner.Account), s.draftCutoff(), id, updatedAt).Scan(&deleted)
	if err == sql.ErrNoRows {
		return ErrStale
	}
	return err
}

// Publishing and consuming a draft are one operation. An edit in another
// tab or by another band member rolls back the release as well.
func (s *Store) consumeDraft(ctx context.Context, tx *sql.Tx, x Release) error {
	if x.DraftID == 0 {
		return nil
	}
	source := x.Recording
	if x.Account != 0 {
		source = x.CardRecording
	}
	if x.MediaID != 0 {
		source = x.MediaID
	}
	var deleted int64
	err := tx.QueryRowContext(ctx, `DELETE FROM release_drafts WHERE `+draftOwner+` AND id=? AND updated_at=?
 AND (source_kind='video')=? AND (source_id=? OR (source_kind='file' AND source_id=0)) RETURNING id`,
		nullable(x.Band), nullable(x.Account), s.draftCutoff(), x.DraftID, x.DraftUpdatedAt, x.MediaID != 0, source).Scan(&deleted)
	if err == sql.ErrNoRows {
		return ErrStale
	}
	return err
}
