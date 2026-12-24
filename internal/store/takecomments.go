package store

import (
	"context"
	"database/sql"
)

// ---------- comment counts on take rows (G25 B3) ----------
//
// A take row in Opnames and the song dock's Takes list say how many remarks
// the take has ("3 opmerkingen"), so a member sees where the band is talking
// before opening it. Counted are only what the viewer would read on the take
// page: top-level remarks (replies belong to their remark), not deleted, not
// hidden by a moderator, not by someone the viewer blocked, in the band's own
// conversation of a recording the viewer may see (visibleSQL: a private round
// counts only for its uploader and helpers).

// CommentMarks is, per recording, the moment of each counted remark; a general
// remark (no moment) is -1.
type CommentMarks map[int64][]float64

// VisibleCommentMarks reads the counted remarks of the band's recordings for
// viewer m. Members only: aanhang reads no take conversation.
func (s *Store) VisibleCommentMarks(ctx context.Context, m Member) (CommentMarks, error) {
	out := CommentMarks{}
	if !Full(m.Tier) {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, g.at, coalesce(g.author_id, 0)
		FROM messages g JOIN conversations c ON c.id = g.conversation_id JOIN recordings r ON r.id = c.recording_id
		WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND r.state != 'uploading' AND c.space_id IS NULL
		AND g.parent_id IS NULL AND g.deleted = 0 AND g.mod_hidden = 0 AND g.hidden_at IS NULL AND `+visibleSQL("?2"),
		m.Workspace.ID, m.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type mark struct {
		rec, author int64
		at          sql.NullFloat64
	}
	var marks []mark
	for rows.Next() {
		var k mark
		if err := rows.Scan(&k.rec, &k.at, &k.author); err != nil {
			return nil, err
		}
		marks = append(marks, k)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	blocked := s.BlockedMembers(ctx, s.accountOf(ctx, m))
	for _, k := range marks {
		if k.author != 0 && blocked[k.author] {
			continue
		}
		at := -1.0
		if k.at.Valid {
			at = k.at.Float64
		}
		out[k.rec] = append(out[k.rec], at)
	}
	return out, nil
}

// Count is the number of remarks on the whole recording.
func (c CommentMarks) Count(rec int64) int { return len(c[rec]) }

// CountIn is the number of remarks on one chapter of a recording: the timed
// ones inside [start, end). A chapter of a whole recording shares that
// recording's conversation, so its general remarks belong to no one chapter.
func (c CommentMarks) CountIn(rec int64, start, end float64) int {
	n := 0
	for _, at := range c[rec] {
		if at >= start && at < end {
			n++
		}
	}
	return n
}
