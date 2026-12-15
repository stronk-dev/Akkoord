package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Recording is a session recording's metadata. The audio itself is a file
// owned by the server package; Ext is empty until the first chunk was sniffed.
type Recording struct {
	Edition    int64           `json:"edition,omitempty"` // active band copy of this private draft
	Rendered   bool            `json:"rendered,omitempty"`
	Owner      int64           `json:"-"` // uploader of the original
	Shared     bool            `json:"-"` // original is published
	ID         int64           `json:"id"`
	Name       string          `json:"name"`
	Day        string          `json:"day"`
	Part       string          `json:"part"`
	Event      int64           `json:"event,omitempty"`
	EventKind  string          `json:"event_kind,omitempty"`
	Setlist    int64           `json:"setlist,omitempty"` // own link, else the event's setlist
	OwnSetlist int64           `json:"own_setlist,omitempty"`
	SetName    string          `json:"setlist_name,omitempty"`
	Uploader   int64           `json:"uploader"`
	UploadedBy string          `json:"uploaded_by"`
	Ext        string          `json:"ext"`
	Mime       string          `json:"type"`
	Size       int64           `json:"size"`
	Received   int64           `json:"received"`
	State      string          `json:"state"`
	Duration   float64         `json:"duration"`
	Chapters   json.RawMessage `json:"chapters"`
	Skips      json.RawMessage `json:"skips"`
	Peaks      json.RawMessage `json:"peaks,omitempty"`
	Rev        int64           `json:"rev"`
	Parent     int64           `json:"parent,omitempty"` // set on a condensed version
	Cuts       json.RawMessage `json:"cuts,omitempty"`   // condensed version: what was cut from the parent
	Short      *Recording      `json:"short,omitempty"`  // the parent's newest complete condensed version
	CreatedAt  int64           `json:"created_at"`
	UpdatedAt  int64           `json:"updated_at"`
}

const recCols = `r.id, r.name, r.day, coalesce(r.part, ''), coalesce(r.event_id, 0), coalesce(e.kind, ''),
	coalesce(r.setlist_id, e.setlist_id, 0), coalesce(r.setlist_id, 0), coalesce(l.name, ''),
	coalesce(r.uploaded_by, 0), coalesce(m.display_name, ''), r.ext, r.mime, r.size, r.received, r.state,
	r.duration, r.chapters_json, r.skips_json, r.rev, coalesce(r.parent_id, 0), r.cuts_json, r.created_at, r.updated_at, r.source_rev > 0,
	coalesce((SELECT dest.id FROM recordings dest WHERE dest.source_id = r.id AND dest.state = 'published'), 0)`

const recFrom = ` FROM recordings r
	LEFT JOIN events e ON e.id = r.event_id AND e.workspace_id = r.workspace_id
	LEFT JOIN setlists l ON l.id = coalesce(r.setlist_id, e.setlist_id) AND l.workspace_id = r.workspace_id
	LEFT JOIN members m ON m.id = r.uploaded_by`

func scanRecording(row interface{ Scan(...any) error }, extra ...any) (Recording, error) {
	var r Recording
	var ch, sk, cuts string
	err := row.Scan(append([]any{&r.ID, &r.Name, &r.Day, &r.Part, &r.Event, &r.EventKind, &r.Setlist, &r.OwnSetlist, &r.SetName,
		&r.Uploader, &r.UploadedBy, &r.Ext, &r.Mime, &r.Size, &r.Received, &r.State,
		&r.Duration, &ch, &sk, &r.Rev, &r.Parent, &cuts, &r.CreatedAt, &r.UpdatedAt, &r.Rendered, &r.Edition}, extra...)...)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	r.Chapters, r.Skips = json.RawMessage(ch), json.RawMessage(sk)
	if r.Parent != 0 {
		r.Cuts = json.RawMessage(cuts)
	}
	return r, err
}

// Recordings lists a band's recordings, newest day first, without peaks.
// Only the uploader can see unfinished uploads and drafts.
func (s *Store) Recordings(ctx context.Context, ws, viewer int64) ([]Recording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+recFrom+`
		WHERE r.workspace_id = ? AND r.parent_id IS NULL AND (r.state = 'published' OR r.uploaded_by = ?)
		ORDER BY r.day DESC, r.part = 'avond' DESC, r.id DESC`, ws, viewer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Recording{}
	for rows.Next() {
		r, err := scanRecording(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RecordingFor applies the original recording's visibility even to a direct
// request for a condensed file uploaded by another member.
func (s *Store) RecordingFor(ctx context.Context, m Member, id int64) (Recording, error) {
	r, err := s.recording(ctx, m.Workspace.ID, id)
	if err != nil {
		return Recording{}, err
	}
	if r.State == "uploading" && r.Uploader != m.ID || !r.Shared && r.Owner != m.ID {
		return Recording{}, ErrNotFound
	}
	return r, nil
}

// recording loads one recording with its peaks and, for a parent, its newest
// complete condensed version.
func (s *Store) recording(ctx context.Context, ws, id int64) (Recording, error) {
	var peaks string
	var owner int64
	var shared bool
	r, err := scanRecording(s.DB.QueryRowContext(ctx, `SELECT `+recCols+`, r.peaks_json, coalesce(root.uploaded_by, 0), root.state = 'published'`+recFrom+`
		JOIN recordings root ON root.id = coalesce(r.parent_id, r.id) AND root.workspace_id = r.workspace_id
		WHERE r.workspace_id = ? AND r.id = ?`, ws, id), &peaks, &owner, &shared)
	r.Owner, r.Shared = owner, shared
	if err != nil {
		return r, err
	}
	r.Peaks = json.RawMessage(peaks)
	if r.Parent == 0 {
		sh, err := scanRecording(s.DB.QueryRowContext(ctx, `SELECT `+recCols+recFrom+`
			WHERE r.workspace_id = ? AND r.parent_id = ? AND r.state != 'uploading' ORDER BY r.id DESC LIMIT 1`, ws, id))
		if err == nil {
			sh.Chapters, sh.Skips = nil, nil
			r.Short = &sh
		} else if !errors.Is(err, ErrNotFound) {
			return r, err
		}
	}
	return r, nil
}

// Shorts lists the condensed versions of a recording (complete or not).
func (s *Store) Shorts(ctx context.Context, ws, parent int64) ([]Recording, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCols+recFrom+` WHERE r.workspace_id = ? AND r.parent_id = ?`, ws, parent)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Recording
	for rows.Next() {
		r, err := scanRecording(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// SetRecordingSize shrinks the declared size of an upload in progress to what
// was received (a recording made in the browser does not know its size up front).
func (s *Store) SetRecordingSize(ctx context.Context, id, size int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET size = ? WHERE id = ? AND state = 'uploading' AND received = ?`, size, id, size)
	return err
}

// checkLinks: a linked event and setlist must belong to the same band.
func (s *Store) checkLinks(ctx context.Context, ws int64, r Recording) error {
	if r.Event != 0 {
		if _, err := s.Event(ctx, ws, r.Event); err != nil {
			return err
		}
	}
	return s.checkSetlist(ctx, ws, r.OwnSetlist)
}

// CreateRecording starts an upload of size bytes.
func (s *Store) CreateRecording(ctx context.Context, m Member, r Recording) (Recording, error) {
	if err := s.checkLinks(ctx, m.Workspace.ID, r); err != nil {
		return Recording{}, err
	}
	cuts := "[]"
	if r.Cuts != nil {
		cuts = string(r.Cuts)
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO recordings(workspace_id, name, day, part, event_id, setlist_id, uploaded_by, size, parent_id, cuts_json, duration, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, r.Name, r.Day, nullable(r.Part), nullable(r.Event), nullable(r.OwnSetlist), m.ID, r.Size,
		nullable(r.Parent), cuts, r.Duration, now(), now())
	if err != nil {
		return Recording{}, err
	}
	id, _ := res.LastInsertId()
	return s.RecordingFor(ctx, m, id)
}

// SetRecordingType records what the first chunk turned out to be.
func (s *Store) SetRecordingType(ctx context.Context, id int64, ext, mime string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET ext = ?, mime = ? WHERE id = ?`, ext, mime, id)
	return err
}

// SetReceived records how many contiguous bytes are on disk.
func (s *Store) SetReceived(ctx context.Context, id, n int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE recordings SET received = ?, updated_at = ? WHERE id = ?`, n, now(), id)
	return err
}

// CompleteRecording turns a finished upload into a draft.
func (s *Store) CompleteRecording(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET state = 'draft', rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND state = 'uploading' AND received = size`, now(), ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}

// UpdateRecording saves metadata, chapters and skips (and peaks when not nil)
// only on the current rev; otherwise ErrStale with the current recording.
func (s *Store) UpdateRecording(ctx context.Context, m Member, baseRev int64, r Recording) (Recording, error) {
	ws := m.Workspace.ID
	if err := s.checkLinks(ctx, ws, r); err != nil {
		return Recording{}, err
	}
	peaks := sql.NullString{String: string(r.Peaks), Valid: r.Peaks != nil}
	res, err := s.DB.ExecContext(ctx, `UPDATE recordings SET name = ?, day = ?, part = ?, event_id = ?, setlist_id = ?,
		state = ?, duration = ?, chapters_json = ?, skips_json = ?, peaks_json = coalesce(?, peaks_json), rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ? AND state != 'uploading' AND parent_id IS NULL
		AND (uploaded_by = ? OR (state = 'published' AND ? = 'published')) AND (state = 'published' OR ? = 'draft')`,
		r.Name, r.Day, nullable(r.Part), nullable(r.Event), nullable(r.OwnSetlist), r.State, r.Duration,
		string(r.Chapters), string(r.Skips), peaks, now(), ws, r.ID, baseRev, m.ID, r.State, r.State)
	if err != nil {
		return Recording{}, err
	}
	cur, err := s.RecordingFor(ctx, m, r.ID)
	if err != nil {
		return Recording{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return cur, ErrStale
	}
	return cur, nil
}

// DeleteRecording removes the row and returns it, so the caller can remove the file.
func (s *Store) DeleteRecording(ctx context.Context, ws, id int64) (Recording, error) {
	r, err := s.recording(ctx, ws, id)
	if err != nil {
		return r, err
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM recordings WHERE workspace_id = ? AND id = ?`, ws, id)
	return r, err
}

// Abandoned is an unfinished upload nobody touched for a long time.
type Abandoned struct{ ID, Workspace int64 }

// AbandonedUploads lists unfinished uploads not touched since before (unix s).
func (s *Store) AbandonedUploads(ctx context.Context, before int64) ([]Abandoned, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, workspace_id FROM recordings WHERE state = 'uploading' AND updated_at < ?`, before)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Abandoned
	for rows.Next() {
		var a Abandoned
		if err := rows.Scan(&a.ID, &a.Workspace); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// SongIDs returns the ids of a band's songs (to validate chapter links).
func (s *Store) SongIDs(ctx context.Context, ws int64) (map[int64]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM songs WHERE workspace_id = ? AND deleted_at IS NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// CreateEdition makes the finished audio visible only after a revision-checked
// insert and file installation. A source change while encoding cancels the job.
func (s *Store) CreateEdition(ctx context.Context, m Member, src Recording, out Recording, install func(int64) error) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO recordings
		(workspace_id,name,day,part,event_id,setlist_id,uploaded_by,ext,mime,size,received,state,duration,chapters_json,peaks_json,source_id,source_rev)
		SELECT workspace_id,name,day,part,event_id,setlist_id,uploaded_by, 'mp3','audio/mpeg',?,?,'published',?,?,?,id,rev
		FROM recordings WHERE id=? AND workspace_id=? AND uploaded_by=? AND rev=? AND state='draft' AND parent_id IS NULL`,
		out.Size, out.Size, out.Duration, string(out.Chapters), string(out.Peaks), src.ID, m.Workspace.ID, m.ID, src.Rev)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return 0, ErrStale
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err = install(id); err != nil {
		return 0, err
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	return id, nil
}
