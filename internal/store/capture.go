package store

import (
	"context"
	"database/sql"
	"errors"
)

// CaptureRequest binds a local draft once, including after a lost response.
// Its fingerprint covers the supplied metadata, before resolving a planner
// appointment (which can change while a device is offline).
type CaptureRequest struct {
	Token, Fingerprint [32]byte
	Broadcast          int64
	Prior              *[32]byte
}

var ErrCapturePending = errors.New("previous recording has not registered yet")

// CaptureReplay returns an empty result for a new token. Tombstones,
// other metadata or lost ownership cannot bind a token to a new upload.
func (s *Store) CaptureReplay(ctx context.Context, m Member, q *CaptureRequest) (Recording, error) {
	var known bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM capture_requests WHERE member_id=? AND token_hash=?)`, m.ID, q.Token[:]).Scan(&known); err != nil || !known {
		return Recording{}, err
	}
	r, err := scanRecording(s.DB.QueryRowContext(ctx, `SELECT `+recCols+recFrom+` JOIN capture_requests c ON c.recording_id=r.id AND c.member_id=r.uploaded_by
 WHERE r.workspace_id=? AND c.member_id=? AND c.token_hash=? AND c.request_hash=?`, m.Workspace.ID, m.ID, q.Token[:], q.Fingerprint[:]))
	if errors.Is(err, ErrNotFound) {
		return Recording{}, ErrConflict
	}
	return r, err
}

// CaptureBound additionally checks the registration of an already-authorized
// recording before resuming an upload. Recording IDs alone can be reused.
func (s *Store) CaptureBound(ctx context.Context, m Member, id int64, token [32]byte) (bool, error) {
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM capture_requests WHERE member_id=? AND recording_id=? AND token_hash=?)`, m.ID, id, token[:]).Scan(&ok)
	return ok, err
}

// The earlier round may still be uploading. Read its current grouping in
// the same transaction as the insert. Never copy its audience or editors.
func inheritCapture(ctx context.Context, tx *sql.Tx, m Member, r *Recording, request *CaptureRequest) error {
	if request != nil && request.Prior != nil {
		err := tx.QueryRowContext(ctx, `SELECT coalesce(recording_id,0) FROM capture_requests WHERE member_id=? AND token_hash=?`, m.ID, request.Prior[:]).Scan(&r.ContinuationOf)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrCapturePending
		}
		if err != nil {
			return err
		}
		if r.ContinuationOf == 0 {
			return ErrConflict
		}
	}
	if r.ContinuationOf == 0 {
		return nil
	}
	err := tx.QueryRowContext(ctx, `SELECT day,coalesce(part,''),coalesce(event_id,0),coalesce(setlist_id,0),coalesce(version_id,0)
 FROM recordings WHERE workspace_id=? AND uploaded_by=? AND id=? AND parent_id IS NULL AND source_rev=0
 AND kind=? AND kind IN ('session','home') AND coalesce(song_id,0)=?`, m.Workspace.ID, m.ID, r.ContinuationOf, r.Kind, r.SongID).Scan(&r.Day, &r.Part, &r.Event, &r.OwnSetlist, &r.Version)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrConflict
	}
	return err
}
