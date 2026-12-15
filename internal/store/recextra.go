package store

import (
	"context"
	"database/sql"
	"errors"
)

// ---------- timed comments on a recording ----------

// RecComment is a comment at a moment of a recording, or a reply to one.
type RecComment struct {
	ID        int64   `json:"id"`
	Parent    int64   `json:"parent,omitempty"`
	At        float64 `json:"at"`
	Body      string  `json:"body"`
	Deleted   bool    `json:"deleted,omitempty"`
	Member    int64   `json:"member"`
	Name      string  `json:"name"`
	CreatedAt int64   `json:"created_at"`
	UpdatedAt int64   `json:"updated_at"`
}

const recCommentCols = `c.id, coalesce(c.parent_id, 0), c.at, c.body, c.deleted, coalesce(c.member_id, 0), coalesce(m.display_name, ''), c.created_at, c.updated_at
	FROM recording_comments c LEFT JOIN members m ON m.id = c.member_id`

func scanRecComment(row interface{ Scan(...any) error }) (RecComment, error) {
	var c RecComment
	err := row.Scan(&c.ID, &c.Parent, &c.At, &c.Body, &c.Deleted, &c.Member, &c.Name, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return c, ErrNotFound
	}
	return c, err
}

// RecComments lists a recording's comments by time (replies after their parent's time, by id).
func (s *Store) RecComments(ctx context.Context, ws, rec int64) ([]RecComment, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+recCommentCols+`
		WHERE c.workspace_id = ? AND c.recording_id = ? ORDER BY c.at, c.id`, ws, rec)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RecComment{}
	for rows.Next() {
		c, err := scanRecComment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// RecComment loads one comment of a recording.
func (s *Store) RecComment(ctx context.Context, ws, rec, id int64) (RecComment, error) {
	return scanRecComment(s.DB.QueryRowContext(ctx, `SELECT `+recCommentCols+`
		WHERE c.workspace_id = ? AND c.recording_id = ? AND c.id = ?`, ws, rec, id))
}

// AddRecComment stores a comment (or a reply, when c.Parent is set).
func (s *Store) AddRecComment(ctx context.Context, m Member, rec int64, c RecComment) (RecComment, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO recording_comments(workspace_id, recording_id, member_id, parent_id, at, body, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?)`, m.Workspace.ID, rec, m.ID, nullable(c.Parent), c.At, c.Body, now(), now())
	if err != nil {
		return RecComment{}, err
	}
	id, _ := res.LastInsertId()
	return s.RecComment(ctx, m.Workspace.ID, rec, id)
}

// EditRecComment changes the text of a member's own comment.
func (s *Store) EditRecComment(ctx context.Context, m Member, rec, id int64, body string) (RecComment, error) {
	res, err := s.DB.ExecContext(ctx, `UPDATE recording_comments SET body = ?, updated_at = ?
		WHERE workspace_id = ? AND recording_id = ? AND id = ? AND member_id = ? AND deleted = 0`, body, now(), m.Workspace.ID, rec, id, m.ID)
	if err != nil {
		return RecComment{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return RecComment{}, ErrNotFound
	}
	return s.RecComment(ctx, m.Workspace.ID, rec, id)
}

// DeleteRecComment removes a member's own comment; one with replies is
// blanked instead, so the replies keep their thread.
func (s *Store) DeleteRecComment(ctx context.Context, m Member, rec, id int64) error {
	var replies int
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM recording_comments WHERE parent_id = ?`, id).Scan(&replies); err != nil {
		return err
	}
	q := `DELETE FROM recording_comments WHERE workspace_id = ? AND recording_id = ? AND id = ? AND member_id = ?`
	if replies > 0 {
		q = `UPDATE recording_comments SET body = '', deleted = 1, updated_at = unixepoch() WHERE workspace_id = ? AND recording_id = ? AND id = ? AND member_id = ?`
	}
	res, err := s.DB.ExecContext(ctx, q, m.Workspace.ID, rec, id, m.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- "kies de take": favourite chapter per member and song ----------

// Take is one member's favourite take of a song.
type Take struct {
	Member    int64  `json:"member"`
	Name      string `json:"name"`
	Song      int64  `json:"song"`
	Recording int64  `json:"recording"`
	Chapter   string `json:"chapter"`
}

// Takes lists the band's favourite takes, of one song when song != 0, on
// recordings the viewer may see (a take on someone's private round stays
// hidden until it is shared).
func (s *Store) Takes(ctx context.Context, ws, song, viewer int64) ([]Take, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT t.member_id, coalesce(m.display_name, ''), t.song_id, t.recording_id, t.chapter
		FROM recording_takes t LEFT JOIN members m ON m.id = t.member_id JOIN recordings r ON r.id = t.recording_id
		WHERE t.workspace_id = ?1 AND (?3 = 0 OR t.song_id = ?3) AND `+visibleSQL("?2")+` ORDER BY t.song_id, t.updated_at`, ws, viewer, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Take{}
	for rows.Next() {
		var t Take
		if err := rows.Scan(&t.Member, &t.Name, &t.Song, &t.Recording, &t.Chapter); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// SetTake makes a chapter the member's favourite take of the song.
func (s *Store) SetTake(ctx context.Context, m Member, song, rec int64, chapter string) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO recording_takes(member_id, song_id, workspace_id, recording_id, chapter, updated_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT(member_id, song_id) DO UPDATE SET recording_id = excluded.recording_id, chapter = excluded.chapter, updated_at = excluded.updated_at`,
		m.ID, song, m.Workspace.ID, rec, chapter, now())
	return err
}

// ClearTake removes the member's favourite take of the song.
func (s *Store) ClearTake(ctx context.Context, m Member, song int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM recording_takes WHERE member_id = ? AND song_id = ?`, m.ID, song)
	return err
}
