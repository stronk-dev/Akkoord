package store

import (
	"context"
	"errors"
	"sort"
)

// ---------- timed comments on a recording ----------
//
// Since 0018 these are the messages with a position in the recording's
// conversation (conversations.go). The functions below keep the old
// /api/recordings/{id}/comments shape (times in unix seconds) as thin wrappers.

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

func recComment(c Message) RecComment {
	r := RecComment{ID: c.ID, Parent: c.Parent, Body: c.Body, Deleted: c.Deleted, Member: c.Author, Name: c.AuthorName,
		CreatedAt: c.CreatedAt / 1000, UpdatedAt: c.CreatedAt / 1000}
	if c.At != nil {
		r.At = *c.At
	}
	if c.EditedAt > 0 {
		r.UpdatedAt = c.EditedAt / 1000
	}
	return r
}

// recConv is the recording's conversation, or 0 when nobody wrote yet.
func (s *Store) recConv(ctx context.Context, m Member, rec int64) (int64, error) {
	cs, err := s.convs(ctx, m, ConvFilter{Recording: rec})
	if err != nil || len(cs) == 0 {
		return 0, err
	}
	return cs[0].ID, nil
}

// RecComments lists a recording's timed comments by time (replies after their parent's time, by id).
func (s *Store) RecComments(ctx context.Context, m Member, rec int64) ([]RecComment, error) {
	out := []RecComment{}
	conv, err := s.recConv(ctx, m, rec)
	if err != nil || conv == 0 {
		return out, err
	}
	ms, err := s.AllMessages(ctx, m, conv)
	if err != nil {
		return nil, err
	}
	for _, c := range ms {
		if c.At != nil {
			out = append(out, recComment(c))
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].At != out[j].At {
			return out[i].At < out[j].At
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

// RecComment loads one comment of a recording.
func (s *Store) RecComment(ctx context.Context, m Member, rec, id int64) (RecComment, error) {
	conv, err := s.recConv(ctx, m, rec)
	if err != nil {
		return RecComment{}, err
	}
	c, err := s.Message(ctx, m, id)
	if err != nil || c.Conv != conv || conv == 0 || c.At == nil {
		return RecComment{}, errors.Join(err, ErrNotFound)
	}
	return recComment(c), nil
}

// AddRecComment stores a comment (or a reply, when c.Parent is set).
func (s *Store) AddRecComment(ctx context.Context, m Member, rec int64, c RecComment) (RecComment, error) {
	conv, err := s.RecordingConv(ctx, m, rec)
	if err != nil {
		return RecComment{}, err
	}
	at := c.At
	msg, err := s.AddMessage(ctx, m, Message{Conv: conv.ID, Parent: c.Parent, At: &at, Body: c.Body})
	if err != nil {
		return RecComment{}, err
	}
	return recComment(msg), nil
}

// EditRecComment changes the text of a member's own comment.
func (s *Store) EditRecComment(ctx context.Context, m Member, rec, id int64, body string) (RecComment, error) {
	if _, err := s.RecComment(ctx, m, rec, id); err != nil {
		return RecComment{}, err
	}
	c, err := s.EditMessage(ctx, m, id, body)
	if errors.Is(err, ErrForbidden) {
		return RecComment{}, ErrNotFound
	}
	return recComment(c), err
}

// DeleteRecComment removes a member's own comment (blanked while it has replies).
func (s *Store) DeleteRecComment(ctx context.Context, m Member, rec, id int64) error {
	if _, err := s.RecComment(ctx, m, rec, id); err != nil {
		return err
	}
	_, err := s.DeleteMessage(ctx, m, id)
	if errors.Is(err, ErrForbidden) {
		return ErrNotFound
	}
	return err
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
	// The version tag is the chapter's (migration 0049).
	_, err := s.DB.ExecContext(ctx, `INSERT INTO recording_takes(member_id, song_id, workspace_id, recording_id, chapter, updated_at, version_id) VALUES (?1,?2,?3,?4,?5,?6,
		(SELECT json_extract(j.value, '$.version') FROM recordings r, json_each(r.chapters_json) j WHERE r.id = ?4 AND json_extract(j.value, '$.id') = ?5))
		ON CONFLICT(member_id, song_id) DO UPDATE SET recording_id = excluded.recording_id, chapter = excluded.chapter, updated_at = excluded.updated_at, version_id = excluded.version_id`,
		m.ID, song, m.Workspace.ID, rec, chapter, now())
	return err
}

// ClearTake removes the member's favourite take of the song.
func (s *Store) ClearTake(ctx context.Context, m Member, song int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM recording_takes WHERE member_id = ? AND song_id = ?`, m.ID, song)
	return err
}
