package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

// The third parameter is the author, with 0 for an inherited attribution.
const recordingSnapshot = `INSERT INTO recording_revisions(recording_id,rev,author_id,created_at,band,edit_json)
 SELECT id,rev,CASE WHEN ?3<0 THEN NULL ELSE coalesce(nullif(?3,0),uploaded_by) END,updated_at,visibility='band',
 json_object('chapters',json(chapters_json),'skips',json(skips_json),'cuts',json(cuts_json),
 'gain',gain,'norm',json(CASE WHEN norm THEN 'true' ELSE 'false' END),'duration',duration)`

// Preserve a preexisting edit the first time a legacy recording is changed.
// Publishing the same revision upgrades that snapshot only. Earlier private
// drafts are never silently released to the band.
func snapshotEdit(ctx context.Context, tx *sql.Tx, ws, id, author int64, baseline bool) error {
	_, err := tx.ExecContext(ctx, recordingSnapshot+` FROM recordings WHERE workspace_id=?1 AND id=?2 AND state!='uploading' AND parent_id IS NULL
 AND (NOT ?4 OR rev>2 OR visibility='band' OR duration>0 AND (chapters_json!='[]' OR skips_json!='[]'))
 ON CONFLICT(recording_id,rev) DO UPDATE SET band=1,edit_json=excluded.edit_json
 WHERE excluded.band=1 AND recording_revisions.band=0`, ws, id, author, baseline)
	if err == nil && !baseline {
		return inviteJudge(ctx, tx, ws, id)
	}
	return err
}

type RecordingRevision struct {
	Rev    int64           `json:"rev"`
	Author int64           `json:"author"`
	Name   string          `json:"name"`
	At     int64           `json:"at"`
	Edit   json.RawMessage `json:"edit"`
}

// RecordingChanges returns the last reviewed snapshot and all subsequent
// ones, on the same audio. The first accessible edit is the initial baseline.
func (s *Store) RecordingChanges(ctx context.Context, m Member, r Recording) ([]RecordingRevision, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT h.rev,coalesce(h.author_id,0),coalesce(a.display_name,''),h.created_at,h.edit_json
 FROM recording_revisions h JOIN recordings r ON r.id=h.recording_id
 LEFT JOIN members a ON a.id=h.author_id
 WHERE r.workspace_id=?1 AND r.id=?2 AND r.rev=?3 AND h.rev>=r.audio_rev
 AND EXISTS (SELECT 1 FROM members WHERE id=?4 AND workspace_id=?1 AND removed_at IS NULL AND tier IN ('lid','invaller'))
 AND (r.uploaded_by=?4 OR EXISTS (SELECT 1 FROM recording_helpers WHERE recording_id=r.id AND member_id=?4)
 OR (r.visibility='band' AND h.band))
 AND h.rev>=coalesce((SELECT rev FROM recording_review_seen WHERE recording_id=r.id AND member_id=?4),0)
 ORDER BY h.rev`, m.Workspace.ID, r.ID, r.Rev, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RecordingRevision{}
	for rows.Next() {
		var h RecordingRevision
		var edit string
		if err := rows.Scan(&h.Rev, &h.Author, &h.Name, &h.At, &edit); err != nil {
			return nil, err
		}
		h.Edit = json.RawMessage(edit)
		out = append(out, h)
	}
	return out, rows.Err()
}

// ReviewRecording also checks the current head so finishing a stale review
// can never consume new edits. An ordinary /seen call never touches this.
func (s *Store) ReviewRecording(ctx context.Context, m Member, id, rev int64) error {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO recording_review_seen(member_id,recording_id,rev)
 SELECT ?1,r.id,r.rev FROM recordings r WHERE r.id=?2 AND r.rev=?3 AND r.workspace_id=?4
 AND EXISTS (SELECT 1 FROM members WHERE id=?1 AND workspace_id=?4 AND removed_at IS NULL AND tier IN ('lid','invaller'))
 AND (r.visibility='band' OR r.uploaded_by=?1 OR EXISTS(SELECT 1 FROM recording_helpers WHERE recording_id=r.id AND member_id=?1))
 ON CONFLICT(member_id,recording_id) DO UPDATE SET rev=max(rev,excluded.rev)`, m.ID, id, rev, m.Workspace.ID)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrStale
	}
	return err
}
