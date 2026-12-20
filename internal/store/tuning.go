package store

import (
	"context"
	"database/sql"
	"errors"
)

// Tuning is the correction that applies to all variants of this audio.
// A personal semitone offset is a device preference and never sent here.
type Tuning struct {
	AudioRev int64  `json:"audio_rev"`
	Rev      int64  `json:"rev"`
	Cents    int    `json:"cents"`
	Writable bool   `json:"writable"`
	Author   string `json:"author,omitempty"`
	Updated  int64  `json:"updated,omitempty"`
}

const tuneEditor = `(r.uploaded_by=?2 OR EXISTS (
	SELECT 1 FROM recording_helpers h WHERE h.recording_id=r.id AND h.member_id=?2))`

const tuneVisible = `r.workspace_id=?1 AND r.id=?3 AND r.parent_id IS NULL AND r.state!='uploading'
	AND EXISTS (SELECT 1 FROM members v WHERE v.workspace_id=?1 AND v.id=?2 AND v.removed_at IS NULL
		AND v.tier IN ('lid','invaller')) AND (r.visibility='band' OR ` + tuneEditor + `)`

func (s *Store) RecordingTuning(ctx context.Context, m Member, id int64) (Tuning, error) {
	var t Tuning
	err := s.DB.QueryRowContext(ctx, `SELECT r.audio_rev,coalesce(t.rev,0),coalesce(t.cents,0),`+tuneEditor+`,coalesce(u.display_name,''),coalesce(t.created_at,0)
		FROM recordings r LEFT JOIN recording_tuning t ON t.recording_id=r.id AND t.audio_rev=r.audio_rev
		LEFT JOIN members u ON u.id=t.author_id AND u.workspace_id=r.workspace_id
		WHERE `+tuneVisible+` ORDER BY t.rev DESC LIMIT 1`, m.Workspace.ID, m.ID, id).
		Scan(&t.AudioRev, &t.Rev, &t.Cents, &t.Writable, &t.Author, &t.Updated)
	if errors.Is(err, sql.ErrNoRows) {
		return Tuning{}, ErrNotFound
	}
	return t, err
}

// Check membership, edit rights, the exact audio and the previous revision
// in the write itself, even if a helper was withdrawn after opening the UI.
func (s *Store) SetRecordingTuning(ctx context.Context, m Member, id int64, t Tuning) error {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO recording_tuning(recording_id,audio_rev,rev,cents,author_id,created_at)
		SELECT r.id,r.audio_rev,?4+1,?5,?2,?6 FROM recordings r WHERE `+tuneVisible+` AND `+tuneEditor+`
		AND r.audio_rev=?7 AND ?4=coalesce((SELECT max(v.rev) FROM recording_tuning v
		 WHERE v.recording_id=r.id AND v.audio_rev=r.audio_rev),0)`,
		m.Workspace.ID, m.ID, id, t.Rev, t.Cents, nowMS(), t.AudioRev)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}
