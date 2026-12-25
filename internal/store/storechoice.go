package store

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
)

// Store choices (migration 0291; M65): with both a recordings machine and
// the S3 backend, which of the two holds originals away from this server,
// for the server (workspace 0) and per band. The mode (local, a copy, or
// only away) stays in the placement policy; this only names the store.
// With one store configured the choice does not apply. Without a saved
// choice (""), a new original goes to the machine and every copy stays in
// the store that holds it.
const (
	StoreMachine  = "machine"
	StoreS3       = "s3"
	StoreOverflow = "machine>s3"
)

// ValidStore: a choice an admin may save ("" removes a band's own choice).
func ValidStore(v string) bool {
	return v == StoreMachine || v == StoreS3 || v == StoreOverflow
}

// storeSQL is the effective choice for the band in column ws.
func storeSQL(ws string) string {
	return `coalesce((SELECT store FROM storage_choices WHERE workspace_id=` + ws + `),(SELECT store FROM storage_choices WHERE workspace_id=0),'')`
}

// mediaStoreSQL: a video with its own policy names its store ('worker'
// is the machine); every other item follows its band's choice.
var mediaStoreSQL = `(CASE WHEN m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video) AND ` + videoRule + ` IN ('worker','worker+local') THEN 'machine'
 WHEN m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video) AND ` + videoRule + ` IN ('s3','s3+local') THEN 's3'
 ELSE ` + storeSQL("coalesce(m.workspace_id,0)") + ` END)`

// StoreChoices: the server's choice and the bands with their own.
func (s *Store) StoreChoices(ctx context.Context) (def string, bands map[int64]string, err error) {
	bands = map[int64]string{}
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id,store FROM storage_choices`)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var ws int64
		var v string
		if err = rows.Scan(&ws, &v); err != nil {
			return
		}
		if ws == 0 {
			def = v
		} else {
			bands[ws] = v
		}
	}
	err = rows.Err()
	return
}

// StoreFor is the effective choice for one band (0: the server's).
func (s *Store) StoreFor(ctx context.Context, ws int64) string {
	var v string
	if err := s.DB.QueryRowContext(ctx, `SELECT `+storeSQL("?1"), ws).Scan(&v); err != nil {
		return ""
	}
	return v
}

// SetStoreChoice saves the server's choice (ws 0) or a band's ("" removes
// the band's own), logs it, and queues a storage check for every original
// with a copy away from this server that the choice now covers, so each
// moves to the store it names (runOriginalStorage, runMediaStorage).
func (s *Store) SetStoreChoice(ctx context.Context, a Actor, ws int64, choice string) error {
	if ws < 0 || !ValidStore(choice) && !(ws > 0 && choice == "") {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var err error
		if choice == "" {
			_, err = tx.ExecContext(ctx, `DELETE FROM storage_choices WHERE workspace_id=?`, ws)
		} else {
			_, err = tx.ExecContext(ctx, `INSERT INTO storage_choices(workspace_id,store) VALUES(?,?) ON CONFLICT(workspace_id) DO UPDATE SET store=excluded.store`, ws, choice)
		}
		if err != nil {
			return err
		}
		// The bands the change covers: this band, or every band without its
		// own choice. A card recording follows the server's choice.
		scope := `(?2>0 AND %s=?2 OR ?2=0 AND NOT EXISTS(SELECT 1 FROM storage_choices x WHERE x.workspace_id=%s AND x.workspace_id>0))`
		rec := fmt.Sprintf(scope, "r.workspace_id", "r.workspace_id")
		if _, err = tx.ExecContext(ctx, `INSERT INTO jobs(workspace_id,recording_id,kind,spec_json,created_at,updated_at)
 SELECT r.workspace_id,r.id,'storage','{}',?1,?1 FROM recordings r JOIN recording_copies c ON c.recording_id=r.id
 WHERE r.workspace_id IS NOT NULL AND `+originalsSQL+` AND `+rec+`
 ON CONFLICT(recording_id,kind,chapter) DO UPDATE SET state='queued',failures=0,error='',not_before=0,updated_at=?1 WHERE jobs.state IN ('done','failed')`, nowMS(), ws); err != nil {
			return err
		}
		med := fmt.Sprintf(scope, "m.workspace_id", "m.workspace_id")
		if _, err = tx.ExecContext(ctx, `INSERT INTO jobs(workspace_id,media_id,kind,spec_json,created_at,updated_at)
 SELECT m.workspace_id,m.id,'storage','{}',?1,?1 FROM media m JOIN media_copies c ON c.media_id=m.id
 WHERE c.target!='frameworks' AND m.workspace_id IS NOT NULL AND `+mediaPlacedSQL+` AND `+med+`
 ON CONFLICT(media_id,kind) DO UPDATE SET state='queued',failures=0,error='',not_before=0,updated_at=?1 WHERE jobs.state IN ('done','failed')`, nowMS(), ws); err != nil {
			return err
		}
		detail := choice
		if detail == "" {
			detail = "follow"
		}
		return s.logTx(ctx, tx, a, "storage_store", strconv.FormatInt(ws, 10), detail)
	})
}

// RetireCopy turns a recording's copy into a tombstone for its own store
// once this server holds a verified original, so the next copy can go to
// the store the choice names. The old object is deleted by the usual
// cleanup, which checks the local original or a verified successor first.
func (s *Store) RetireCopy(ctx context.Context, id int64, key string) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE recording_copies SET retired_id=recording_id,recording_id=NULL WHERE recording_id=? AND object_key=? AND local_ok=1`, id, key)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		return nil
	})
}

// RetireMediaCopy does the same for a media original.
func (s *Store) RetireMediaCopy(ctx context.Context, id int64, key string) error {
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE media_copies SET retired_id=media_id,media_id=NULL WHERE media_id=? AND object_key=? AND local_ok=1`, id, key)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		return nil
	})
}
