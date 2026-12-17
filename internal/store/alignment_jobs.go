package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// PrepareAlignmentJobs consumes one committed recording change. The outbox
// entry and all corresponding queue rows move together, so crashes between
// an upload, linking a song and waking the encoder cannot lose a trigger.
func (s *Store) PrepareAlignmentJobs(ctx context.Context) (bool, error) {
	var id, ws int64
	err := s.DB.QueryRowContext(ctx, `SELECT p.recording_id,r.workspace_id FROM alignment_pending p
 JOIN recordings r ON r.id=p.recording_id JOIN band_features f ON f.workspace_id=r.workspace_id AND f.alignment ORDER BY p.recording_id DESC LIMIT 1`).Scan(&id, &ws)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		result, err := tx.ExecContext(ctx, "DELETE FROM alignment_pending WHERE recording_id=? AND EXISTS(SELECT 1 FROM band_features WHERE workspace_id=? AND alignment)", id, ws)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n == 0 {
			return nil
		}
		records, err := (alignmentSheet{ws: ws}).recordings(ctx, tx, 0, id)
		if err != nil {
			return err
		}
		var gen int64
		err = tx.QueryRowContext(ctx, `SELECT coalesce(max(p.gen),0) FROM recording_parts p
 JOIN recordings r ON r.id=p.recording_id AND r.audio_rev=p.audio_rev WHERE p.recording_id=?`, id).Scan(&gen)
		if err != nil {
			return err
		}
		// Resolve each distinct arrangement once. Do not copy sheet text into
		// a job, its deduplication key or the admin view.
		type key struct{ kind, chapter string }
		pending := map[key]JobInput{}
		for _, rec := range records {
			targets := map[[2]int64]bool{}
			if rec.kind != KindSession && rec.kind != KindStem && rec.song > 0 {
				targets[[2]int64{rec.song, rec.version}] = true
			}
			for _, ch := range rec.chapters {
				if ch.Song > 0 && ch.ID != "" {
					targets[[2]int64{ch.Song, ch.Version}] = true
				}
			}
			for target := range targets {
				d := alignmentSheet{song: target[0], version: target[1], ws: ws}
				err := tx.QueryRowContext(ctx, `SELECT coalesce(s.band_row,0),v.head_revision_id FROM songs s
 JOIN songs v ON v.id=coalesce(nullif(?3,0),s.band_row,s.id) AND v.workspace_id=s.workspace_id
 WHERE s.id=?1 AND s.workspace_id=?2 AND s.version_of IS NULL AND s.deleted_at IS NULL
 AND (v.version_of=s.id OR v.id=s.id) AND v.deleted_at IS NULL AND v.head_revision_id IS NOT NULL`, d.song, ws, d.version).Scan(&d.band, &d.rev)
				if errors.Is(err, sql.ErrNoRows) {
					continue
				}
				if err != nil {
					return err
				}
				if d.version == 0 {
					d.version = d.band
				}
				for _, a := range d.audioSources(records, true) {
					if a.Duration <= 0 {
						continue
					}
					in := JobInput{Song: d.song, Sheet: d.rev, Clock: a.Signature}
					pending[key{"align", a.Chapter}] = in
					if gen > 0 {
						in.Gen = gen
						pending[key{"align-vocal", a.Chapter}] = in
					}
				}
			}
		}
		rows, err := tx.QueryContext(ctx, "SELECT id,kind,chapter FROM jobs WHERE recording_id=? AND kind IN ('align','align-vocal')", id)
		if err != nil {
			return err
		}
		defer rows.Close()
		var retired []int64
		for rows.Next() {
			var k key
			var job int64
			if err := rows.Scan(&job, &k.kind, &k.chapter); err != nil {
				return err
			}
			if _, keep := pending[k]; !keep {
				retired = append(retired, job)
			}
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for _, job := range retired {
			if _, err := tx.ExecContext(ctx, "DELETE FROM jobs WHERE id=?", job); err != nil {
				return err
			}
		}
		for k, input := range pending {
			raw, err := json.Marshal(input)
			if err != nil {
				return err
			}
			priority := -1
			if k.kind == "align-vocal" {
				priority = -2
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,created_at,updated_at,priority)
 VALUES(?1,?2,?3,?4,?5,?6,?6,?7)
 ON CONFLICT(recording_id,kind,chapter) DO UPDATE SET spec_json=excluded.spec_json,state='queued',updated_at=?6,
  error='',failures=0,runner_id='',lease_until=0,not_before=0,result=0
 WHERE jobs.spec_json<>excluded.spec_json`, ws, id, k.kind, k.chapter, string(raw), nowMS(), priority)
			if err != nil {
				return err
			}
		}
		return nil
	})
	return err == nil, err
}
