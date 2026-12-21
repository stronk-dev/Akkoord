package store

import (
	"context"
	"database/sql"
	"errors"
)

// Takes for the band (docs/TAKES.md, migration 0023): the publish batch
// ("sessie"), the band's reference take per song, and who follows a take.
//
// Privacy: a batch is one per source recording, but nothing about the source
// leaves this file. A batch is only ever shown through its takes the viewer
// may see (visibility 'band' or visibleSQL), and says only what those takes
// carry plus the uploader's text. A batch without a visible take does not
// exist for the viewer.

// Batch is a publish batch as a viewer sees it.
type Batch struct {
	Processed  bool    `json:"processed,omitempty"`
	ID         int64   `json:"id"`
	Uploader   int64   `json:"uploader"`
	UploadedBy string  `json:"uploaded_by"`
	Text       string  `json:"text,omitempty"`
	CreatedAt  int64   `json:"created_at"` // unix ms
	Takes      []int64 `json:"takes"`      // visible takes, in chapter order of the source
	Unread     int     `json:"unread,omitempty"`
	// Night is the night page the batch belongs to (NightKey of its takes): /opnames/sessie/{batch} redirects there.
	Night string `json:"night"`
}

// EnsureBatch returns the batch of source (made on first publish) and saves
// the uploader's text and digest choice when given.
func (s *Store) EnsureBatch(ctx context.Context, ws, source, uploader int64, text *string, post *bool) (int64, error) {
	at := nowMS()
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO publish_batches(workspace_id, source_id, uploader_id, created_at, updated_at) VALUES (?,?,?,?,?)
		ON CONFLICT(source_id) DO NOTHING`, ws, source, uploader, at, at); err != nil {
		return 0, err
	}
	var id int64
	if err := s.DB.QueryRowContext(ctx, `SELECT id FROM publish_batches WHERE workspace_id = ? AND source_id = ?`, ws, source).Scan(&id); err != nil {
		return 0, err
	}
	if text != nil {
		s.DB.ExecContext(ctx, `UPDATE publish_batches SET text = ?, updated_at = ? WHERE id = ?`, *text, at, id)
	}
	if post != nil {
		s.DB.ExecContext(ctx, `UPDATE publish_batches SET post = ?, updated_at = ? WHERE id = ?`, *post, at, id)
	}
	return id, nil
}

// Announce is what the server does once per batch: tell the band.
type Announce struct {
	Batch    int64
	Uploader int64
	Text     string
	Post     bool
}

// AnnounceTake marks the batch of take announced the first time one of its
// takes is shared. ok: this call is the first (the caller notifies and posts).
func (s *Store) AnnounceTake(ctx context.Context, ws, take int64) (Announce, bool, error) {
	var a Announce
	var up sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `UPDATE publish_batches SET announced_at = ?
		WHERE workspace_id = ? AND announced_at IS NULL AND id = (SELECT batch_id FROM recordings WHERE workspace_id = ? AND id = ?)
		RETURNING id, uploader_id, text, post`, nowMS(), ws, ws, take).Scan(&a.Batch, &up, &a.Text, &a.Post)
	if errors.Is(err, sql.ErrNoRows) {
		return a, false, nil
	}
	a.Uploader = up.Int64
	return a, err == nil, err
}

// SetBatchMessage remembers the digest message of a batch.
func (s *Store) SetBatchMessage(ctx context.Context, batch, msg int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE publish_batches SET message_id = ? WHERE id = ?`, msg, batch)
	return err
}

// Batches lists the band's batches that have a take viewer may see, newest first.
func (s *Store) Batches(ctx context.Context, ws, viewer int64) ([]Batch, error) {
	return s.batches(ctx, ws, viewer, 0)
}

// BatchOf returns one batch as viewer sees it (ErrNotFound without a visible take).
func (s *Store) BatchOf(ctx context.Context, ws, viewer, id int64) (Batch, error) {
	bs, err := s.batches(ctx, ws, viewer, id)
	if err != nil {
		return Batch{}, err
	}
	if len(bs) == 0 {
		return Batch{}, ErrNotFound
	}
	return bs[0], nil
}

func (s *Store) batches(ctx context.Context, ws, viewer, only int64) ([]Batch, error) {
	q := `SELECT b.id, coalesce(b.uploader_id, 0), coalesce(m.display_name, ''), b.text, b.created_at, coalesce(b.processed_at IS NOT NULL AND b.uploader_id=?2,0), r.id, ` + unreadSQL + `, ` + NightSQL + `
		FROM publish_batches b JOIN recordings r ON r.batch_id = b.id AND r.workspace_id = b.workspace_id
		LEFT JOIN members m ON m.id = b.uploader_id
		WHERE b.workspace_id = ?1 AND r.parent_id IS NULL AND r.state != 'uploading' AND ` + visibleSQL("?2")
	args := []any{ws, viewer}
	if only != 0 {
		q += ` AND b.id = ?3`
		args = append(args, only)
	}
	rows, err := s.DB.QueryContext(ctx, q+` ORDER BY b.id DESC,
		coalesce((SELECT CAST(j.key AS INTEGER) FROM recordings sr, json_each(sr.chapters_json) j WHERE sr.id = r.source_id AND json_extract(j.value, '$.id') = r.source_chapter), r.batch_position, 1e9), r.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Batch{}
	for rows.Next() {
		var b Batch
		var take int64
		var unread bool
		if err := rows.Scan(&b.ID, &b.Uploader, &b.UploadedBy, &b.Text, &b.CreatedAt, &b.Processed, &take, &unread, &b.Night); err != nil {
			return nil, err
		}
		if n := len(out); n > 0 && out[n-1].ID == b.ID {
			out[n-1].Takes = append(out[n-1].Takes, take)
			if unread {
				out[n-1].Unread++
			}
			continue
		}
		b.Takes = []int64{take}
		if unread {
			b.Unread = 1
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// SeenBatch marks every take of the batch m may see as opened.
func (s *Store) SeenBatch(ctx context.Context, m Member, id int64) error {
	b, err := s.BatchOf(ctx, m.Workspace.ID, m.ID, id)
	if err != nil {
		return err
	}
	for _, t := range b.Takes {
		if err := s.MarkRecordingSeen(ctx, m, t); err != nil {
			return err
		}
	}
	return nil
}

// ---------- the reference take of a song ----------

// SongRef is the band's reference take of a song: an explicit pick.
type SongRef struct {
	Song      int64  `json:"song"`
	Recording int64  `json:"recording"`
	Chapter   string `json:"chapter,omitempty"`
	SetBy     int64  `json:"set_by"`
	SetByName string `json:"set_by_name"`
	SetAt     int64  `json:"set_at"` // unix ms
}

// SongRefs returns the reference takes of the band that viewer may see (by song).
func (s *Store) SongRefs(ctx context.Context, ws, viewer int64, song int64) (map[int64]SongRef, error) {
	q := `SELECT x.song_id, x.recording_id, x.chapter, coalesce(x.set_by, 0), coalesce(m.display_name, ''), x.set_at
		FROM song_refs x JOIN recordings r ON r.id = x.recording_id AND r.workspace_id = x.workspace_id
		LEFT JOIN members m ON m.id = x.set_by
		WHERE x.workspace_id = ?1 AND r.parent_id IS NULL AND r.state != 'uploading' AND r.visibility = 'band'
        AND EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value,'$.song') = x.song_id
          AND (x.chapter = '' OR json_extract(j.value,'$.id') = x.chapter)) AND ` + visibleSQL("?2")
	args := []any{ws, viewer}
	if song != 0 {
		q += ` AND x.song_id = ?3`
		args = append(args, song)
	}
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]SongRef{}
	for rows.Next() {
		var x SongRef
		if err := rows.Scan(&x.Song, &x.Recording, &x.Chapter, &x.SetBy, &x.SetByName, &x.SetAt); err != nil {
			return nil, err
		}
		out[x.Song] = x
	}
	return out, rows.Err()
}

// SetSongRef makes rec the band's reference take of song. Any lid may; the
// recording must be one the whole band sees (never a private round) with a
// chapter of that song.
func (s *Store) SetSongRef(ctx context.Context, m Member, song, rec int64, chapter string) error {
	if tier, err := s.MemberTier(ctx, m); err != nil || tier != TierLid {
		return errors.Join(err, ErrForbidden)
	}
	return setSongRef(ctx, s.DB, m, song, rec, chapter)
}

// Callers have checked active membership. A decision and its reference
// must commit under the same lock as a direct reference edit.
func setSongRef(ctx context.Context, db queryExec, m Member, song, rec int64, chapter string) error {
	// Select the precise visible chapter and its version in the write itself.
	// Older clients omitted chapter and picked the first run-through.
	res, err := db.ExecContext(ctx, `INSERT INTO song_refs(workspace_id, song_id, recording_id, set_by, set_at, version_id, chapter)
		SELECT r.workspace_id, ?2, r.id, ?4, ?5, coalesce(json_extract(j.value, '$.version'), r.version_id),
		  coalesce(json_extract(j.value, '$.id'), '')
		FROM recordings r, json_each(r.chapters_json) j
		WHERE r.workspace_id = ?1 AND r.id = ?3 AND r.visibility = 'band' AND r.parent_id IS NULL
		  AND r.state != 'uploading' AND r.kind IN ('session','home') AND json_extract(j.value, '$.song') = ?2
		  AND (?6 = '' OR json_extract(j.value, '$.id') = ?6) LIMIT 1
		ON CONFLICT(workspace_id, song_id) DO UPDATE SET recording_id = excluded.recording_id,
		  set_by = excluded.set_by, set_at = excluded.set_at, version_id = excluded.version_id, chapter = excluded.chapter`,
		m.Workspace.ID, song, rec, m.ID, nowMS(), chapter)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ClearSongRef removes the song's reference take (any lid).
func (s *Store) ClearSongRef(ctx context.Context, m Member, song int64) error {
	if tier, err := s.MemberTier(ctx, m); err != nil || tier != TierLid {
		return errors.Join(err, ErrForbidden)
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM song_refs WHERE workspace_id = ? AND song_id = ?`, m.Workspace.ID, song)
	return err
}

// ---------- followers of a take ----------

// recFollowers: who follows recording rec: its uploader, everyone who wrote
// in its conversation conv, and everyone who made a chapter of it their
// favourite take.
func (s *Store) recFollowers(ctx context.Context, rec, conv int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT uploaded_by FROM recordings WHERE id = ?1 AND uploaded_by IS NOT NULL
		UNION SELECT author_id FROM messages WHERE conversation_id = ?2 AND author_id IS NOT NULL
		UNION SELECT member_id FROM recording_takes WHERE recording_id = ?1`, rec, conv)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out = append(out, id)
		}
	}
	return out
}

// IsHelper reports whether m was invited to help with recording rec ("meekijken").
func (s *Store) IsHelper(ctx context.Context, rec, m int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM recording_helpers WHERE recording_id = ? AND member_id = ?)`, rec, m).Scan(&ok)
	return ok
}

// MemberByID loads an active member of band ws as a session would.
func (s *Store) MemberByID(ctx context.Context, ws, id int64) (Member, error) {
	var m Member
	err := s.DB.QueryRowContext(ctx, `SELECT m.id, m.display_name, w.id, w.name FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.id = ? AND w.id = ? AND m.removed_at IS NULL`, id, ws).Scan(&m.ID, &m.DisplayName, &m.Workspace.ID, &m.Workspace.Name)
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// BandChannel finds the band's open channel called title (the oldest one), as m sees it.
func (s *Store) BandChannel(ctx context.Context, m Member, title string) (Conv, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM conversations WHERE workspace_id = ? AND space_id IS NULL AND kind = 'channel' AND title = ?
		AND archived_at IS NULL ORDER BY id LIMIT 1`, m.Workspace.ID, title).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return Conv{}, ErrNotFound
	}
	if err != nil {
		return Conv{}, err
	}
	return s.Conv(ctx, m, id)
}

// RecCommentCount counts the messages in a recording's own conversation (the
// band's, never a space's discussion of a shared item).
func (s *Store) RecCommentCount(ctx context.Context, rec int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM messages g JOIN conversations c ON c.id = g.conversation_id
		WHERE c.recording_id = ? AND c.space_id IS NULL AND g.deleted = 0`, rec).Scan(&n)
	return n
}
