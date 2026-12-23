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
	return s.mediaWhere(ctx, `m.workspace_id IS NULL AND NOT m.card_video AND m.owner_account = ? ORDER BY m.taken_at DESC, m.id DESC`, acct)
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
	if err = s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(size), 0) FROM (
		SELECT size FROM recordings WHERE workspace_id IS NULL AND owner_account = ?1
		UNION ALL SELECT size FROM card_recordings WHERE kind='audio' AND account_id = ?1
	)`, acct).Scan(&o.Recordings, &rb); err != nil {
		return
	}
	if err = s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(max(bytes, size)), 0) FROM media WHERE workspace_id IS NULL AND owner_account = ?`, acct).Scan(&o.Media, &mb); err != nil {
		return
	}
	o.Bytes = rb + mb
	return
}

// ChangeAudience snapshots every share in recording_revisions in the
// same transaction. Withdrawing clears shared_at but keeps that history.
// A published cut belongs to the band. Its private source can still go
// with its owner, just as when the uploader deletes that source.
const neverSharedRound = `visibility='private' AND shared_at IS NULL
 AND kind IN ('session','home') AND parent_id IS NULL AND sample IS NULL
 AND source_id IS NULL AND source_rev=0
 AND NOT EXISTS (SELECT 1 FROM recording_revisions h WHERE h.recording_id=recordings.id AND h.band=1)
 AND NOT EXISTS (SELECT 1 FROM lesson_pupil_takes pt WHERE pt.recording_id=recordings.id)`

// detachOwnTx moves finished private originals out of a band. A zero
// member means everyone (at final closure). Reuse the same IDs throughout
// the transaction, including after clearing the band and member columns.
// No audio or photo needs moving. Stored copies keep their object keys.
func detachOwnTx(ctx context.Context, tx *sql.Tx, ws, member int64) error {
	// A pupil's take (S98) never leaves with its teacher: it is erased with
	// the membership, in the same transaction (the row's trigger deletes the
	// recording and queues its files).
	if _, err := tx.ExecContext(ctx, `DELETE FROM lesson_pupil_takes WHERE recording_id IN (SELECT id FROM recordings WHERE workspace_id=?1 AND (?2=0 OR uploaded_by=?2))`, ws, member); err != nil {
		return err
	}
	const scope = `workspace_id=?1 AND owner_account IS NOT NULL AND (?2=0 OR owner_account=(
		SELECT account_id FROM members WHERE id=?2 AND workspace_id=?1))`
	const ids = ` IN (SELECT value FROM json_each(?1))`
	var recs, media string
	if err := tx.QueryRowContext(ctx, `SELECT json_group_array(id) FROM recordings WHERE `+scope+` AND state!='uploading' AND `+neverSharedRound, ws, member).Scan(&recs); err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, `SELECT json_group_array(id) FROM media WHERE `+scope+` AND shared_at IS NULL AND state='ready' AND conversation_id IS NULL`, ws, member).Scan(&media); err != nil {
		return err
	}
	if recs != "[]" {
		for _, q := range []string{
			// End helper access and band work. Published cuts survive, with
			// their own audio but no route back to the original.
			`DELETE FROM recording_helpers WHERE recording_id` + ids,
			`DELETE FROM recordings WHERE parent_id` + ids,
			`UPDATE recordings SET source_id=NULL WHERE source_id` + ids,
			`UPDATE recordings SET continuation_of=NULL WHERE continuation_of` + ids,
			`UPDATE publish_batches SET source_id=NULL WHERE source_id` + ids,
			`UPDATE capture_requests SET recording_id=NULL WHERE recording_id` + ids,
			`DELETE FROM jobs WHERE recording_id` + ids,
			`DELETE FROM recording_parts WHERE recording_id` + ids,
			`DELETE FROM part_requests WHERE recording_id` + ids,
			`DELETE FROM song_alignment_proposals WHERE recording_id` + ids,
			`DELETE FROM song_alignment_revisions WHERE recording_id` + ids,
			`DELETE FROM recording_takes WHERE recording_id` + ids,
			`DELETE FROM song_refs WHERE recording_id` + ids,
			`DELETE FROM lesson_brief_takes WHERE recording_id` + ids,
			`UPDATE recording_copies SET workspace_id=0 WHERE recording_id` + ids + ` OR retired_id` + ids,
			// Migration 0127 checks that no band anchors remain. Keep
			// chapter names and timing, including the original order.
			`UPDATE recordings SET workspace_id=NULL, uploaded_by=NULL, song_id=NULL, version_id=NULL,
				event_id=NULL, setlist_id=NULL, batch_id=NULL, for_aanhang=0, stem_group=NULL, continuation_of=NULL,
				chapters_json=(SELECT json_group_array(json_remove(j.value,'$.song','$.version','$.item')) FROM json_each(chapters_json) j)
				WHERE id` + ids,
			`DELETE FROM alignment_pending WHERE recording_id` + ids,
		} {
			if _, err := tx.ExecContext(ctx, q, recs); err != nil {
				return err
			}
		}
	}
	if media != "[]" {
		for _, q := range []string{
			`DELETE FROM jobs WHERE media_id` + ids,
			`UPDATE media_copies SET workspace_id=0 WHERE media_id` + ids + ` OR retired_id` + ids,
			`UPDATE media SET workspace_id=NULL, uploader_id=NULL, event_id=0, song_id=NULL, night_id=NULL WHERE id` + ids,
		} {
			if _, err := tx.ExecContext(ctx, q, media); err != nil {
				return err
			}
		}
	}
	return nil
}

// dropOwnTx deletes personal files with the account, including unshared
// uploads still in a band (unfinished, or from a previous membership).
// Recording files follow the recording_deleted trigger's cleanup queue.
func dropOwnTx(ctx context.Context, tx *sql.Tx, acct int64) ([]int64, error) {
	if _, err := tx.ExecContext(ctx, `DELETE FROM recordings WHERE owner_account=? AND (workspace_id IS NULL OR (`+neverSharedRound+`))`, acct); err != nil {
		return nil, err
	}
	return deleteMediaTx(ctx, tx, `owner_account=? AND shared_at IS NULL`, acct)
}

// Only remove local files after the transaction actually commits.
func deleteMediaTx(ctx context.Context, tx *sql.Tx, where string, id int64) ([]int64, error) {
	rows, err := tx.QueryContext(ctx, `DELETE FROM media WHERE `+where+` RETURNING id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
