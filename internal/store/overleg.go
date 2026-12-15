package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Overleg: rehearsal agendas and comments (song threads and agenda notes).

// ErrForbidden: the thing exists but belongs to someone else (edit/delete own only).
var ErrForbidden = errors.New("forbidden")

// ---------- agendas ----------

// Agenda is the agenda of one rehearsal. Rev 0 means none was saved yet.
type Agenda struct {
	Event     Event           `json:"event"`
	Rev       int64           `json:"rev"`
	Body      json.RawMessage `json:"body"`
	UpdatedBy string          `json:"updated_by"`
	UpdatedAt int64           `json:"updated_at"`
	Next      *Event          `json:"next,omitempty"` // the next rehearsal, for carrying open items over
	Notes     []Comment       `json:"notes"`
}

// Agenda loads the agenda of event id (in band ws), its notes and the next rehearsal.
func (s *Store) Agenda(ctx context.Context, ws, eventID int64) (Agenda, error) {
	ev, err := s.Event(ctx, ws, eventID)
	if err != nil {
		return Agenda{}, err
	}
	a := Agenda{Event: ev, Body: json.RawMessage(`{"items":[]}`)}
	var body string
	err = s.DB.QueryRowContext(ctx, `SELECT a.body_json, a.rev, coalesce(m.display_name, ''), a.updated_at FROM agendas a
		LEFT JOIN members m ON m.id = a.updated_by WHERE a.event_id = ? AND a.workspace_id = ?`, eventID, ws).Scan(&body, &a.Rev, &a.UpdatedBy, &a.UpdatedAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return a, err
	}
	if err == nil {
		a.Body = json.RawMessage(body)
	}
	next, err := s.events(ctx, `e.workspace_id = ? AND e.kind = 'repetitie' AND e.id != ? AND (e.day > ? OR (e.day = ? AND (e.part = 'avond') > (? = 'avond')))`,
		ws, ev.ID, ev.Day, ev.Day, ev.Part)
	if err != nil {
		return a, err
	}
	if len(next) > 0 {
		a.Next = &next[0]
	}
	a.Notes, err = s.comments(ctx, `c.workspace_id = ? AND c.event_id = ?`, ws, eventID)
	return a, err
}

// SaveAgenda stores body on top of baseRev (0: the first save). A stale rev
// gives ErrStale and the current agenda.
func (s *Store) SaveAgenda(ctx context.Context, m Member, eventID, baseRev int64, body []byte) (Agenda, error) {
	ws := m.Workspace.ID
	if _, err := s.Event(ctx, ws, eventID); err != nil {
		return Agenda{}, err
	}
	var res sql.Result
	var err error
	if baseRev == 0 {
		res, err = s.DB.ExecContext(ctx, `INSERT INTO agendas(event_id, workspace_id, body_json, rev, updated_by, updated_at) VALUES (?,?,?,1,?,?)
			ON CONFLICT(event_id) DO NOTHING`, eventID, ws, string(body), m.ID, now())
	} else {
		res, err = s.DB.ExecContext(ctx, `UPDATE agendas SET body_json = ?, rev = rev + 1, updated_by = ?, updated_at = ?
			WHERE event_id = ? AND workspace_id = ? AND rev = ?`, string(body), m.ID, now(), eventID, ws, baseRev)
	}
	if err != nil {
		return Agenda{}, err
	}
	cur, err := s.Agenda(ctx, ws, eventID)
	if err != nil {
		return cur, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return cur, ErrStale
	}
	return cur, nil
}

// ---------- comments ----------

// Comment is a message in a song's thread, or a note on an agenda item (or both).
type Comment struct {
	ID         int64  `json:"id"`
	Song       int64  `json:"song,omitempty"`
	SongTitle  string `json:"song_title,omitempty"`
	Section    string `json:"section,omitempty"`
	Event      int64  `json:"event,omitempty"`
	EventDay   string `json:"event_day,omitempty"`
	Item       string `json:"item,omitempty"`
	Author     int64  `json:"author"`
	AuthorName string `json:"author_name"`
	Body       string `json:"body"`
	Promoted   int64  `json:"promoted,omitempty"` // revision id
	CreatedAt  int64  `json:"created_at"`         // unix ms
	EditedAt   int64  `json:"edited_at,omitempty"`
}

func (s *Store) comments(ctx context.Context, where string, args ...any) ([]Comment, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, coalesce(c.song_id, 0), coalesce(sg.title, ''), c.section, coalesce(c.event_id, 0), coalesce(e.day, ''),
		c.item, coalesce(c.author_id, 0), coalesce(m.display_name, ''), c.body, coalesce(c.promoted_rev, 0), c.created_at, coalesce(c.edited_at, 0)
		FROM comments c LEFT JOIN songs sg ON sg.id = c.song_id LEFT JOIN events e ON e.id = c.event_id LEFT JOIN members m ON m.id = c.author_id
		WHERE `+where+` ORDER BY c.created_at, c.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Comment{}
	for rows.Next() {
		var c Comment
		if err := rows.Scan(&c.ID, &c.Song, &c.SongTitle, &c.Section, &c.Event, &c.EventDay, &c.Item, &c.Author, &c.AuthorName, &c.Body, &c.Promoted, &c.CreatedAt, &c.EditedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// SongComments lists a song's thread, agenda notes on it included.
func (s *Store) SongComments(ctx context.Context, ws, songID int64) ([]Comment, error) {
	return s.comments(ctx, `c.workspace_id = ? AND c.song_id = ?`, ws, songID)
}

func (s *Store) Comment(ctx context.Context, ws, id int64) (Comment, error) {
	cs, err := s.comments(ctx, `c.workspace_id = ? AND c.id = ?`, ws, id)
	if err != nil {
		return Comment{}, err
	}
	if len(cs) == 0 {
		return Comment{}, ErrNotFound
	}
	return cs[0], nil
}

// checkSong: a song must be a live song of the same band.
func (s *Store) checkSong(ctx context.Context, ws, id int64) error {
	if id == 0 {
		return nil
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// AddComment stores c (Song and/or Event + Item, Section, Body) by member m.
func (s *Store) AddComment(ctx context.Context, m Member, c Comment) (Comment, error) {
	ws := m.Workspace.ID
	if err := s.checkSong(ctx, ws, c.Song); err != nil {
		return Comment{}, err
	}
	if c.Event != 0 {
		if _, err := s.Event(ctx, ws, c.Event); err != nil {
			return Comment{}, err
		}
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO comments(workspace_id, song_id, section, event_id, item, author_id, body, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		ws, nullable(c.Song), c.Section, nullable(c.Event), c.Item, m.ID, c.Body, nowMS())
	if err != nil {
		return Comment{}, err
	}
	id, _ := res.LastInsertId()
	if c.Song != 0 { // my own comment doesn't make the thread unread for me
		s.MarkRead(ctx, m, c.Song)
	}
	return s.Comment(ctx, ws, id)
}

// own checks that comment id exists in m's band and was written by m.
func (s *Store) own(ctx context.Context, m Member, id int64) error {
	var author sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT author_id FROM comments WHERE id = ? AND workspace_id = ?`, id, m.Workspace.ID).Scan(&author)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if !author.Valid || author.Int64 != m.ID {
		return ErrForbidden
	}
	return nil
}

func (s *Store) EditComment(ctx context.Context, m Member, id int64, body string) (Comment, error) {
	if err := s.own(ctx, m, id); err != nil {
		return Comment{}, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE comments SET body = ?, edited_at = ? WHERE id = ?`, body, nowMS(), id); err != nil {
		return Comment{}, err
	}
	return s.Comment(ctx, m.Workspace.ID, id)
}

func (s *Store) DeleteComment(ctx context.Context, m Member, id int64) error {
	if err := s.own(ctx, m, id); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM comments WHERE id = ?`, id)
	return err
}

// MarkPromoted records that revision rev of the note's song took the note in.
// Anyone in the band may promote a note (it is a normal song edit).
func (s *Store) MarkPromoted(ctx context.Context, m Member, id, rev int64) (Comment, error) {
	c, err := s.Comment(ctx, m.Workspace.ID, id)
	if err != nil {
		return c, err
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM revisions WHERE id = ? AND song_id = ?)`, rev, c.Song).Scan(&ok); err != nil {
		return c, err
	}
	if c.Song == 0 || !ok {
		return c, ErrConflict
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE comments SET promoted_rev = ? WHERE id = ?`, rev, id); err != nil {
		return c, err
	}
	return s.Comment(ctx, m.Workspace.ID, id)
}

// MarkRead records that m has read the song's thread up to now.
func (s *Store) MarkRead(ctx context.Context, m Member, songID int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO comment_reads(member_id, song_id, seen_at) SELECT ?, id, ? FROM songs WHERE id = ? AND workspace_id = ?
		ON CONFLICT(member_id, song_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, m.ID, nowMS(), songID, m.Workspace.ID)
	return err
}

// Talk is, per song, how many comments by others m has not read and how many
// comments there are (for the songs list and the "Overleg (n)" button).
type Talk struct {
	Unread   int `json:"unread"`
	Comments int `json:"comments"`
}

func (s *Store) TalkCounts(ctx context.Context, m Member) (map[int64]Talk, error) {
	ws := m.Workspace.ID
	out := map[int64]Talk{}
	rows, err := s.DB.QueryContext(ctx, `SELECT c.song_id, count(*),
		sum(coalesce(c.author_id, 0) != ?1 AND c.created_at > coalesce(r.seen_at, (SELECT created_at * 1000 FROM members WHERE id = ?1)))
		FROM comments c JOIN songs sg ON sg.id = c.song_id AND sg.deleted_at IS NULL
		LEFT JOIN comment_reads r ON r.member_id = ?1 AND r.song_id = c.song_id
		WHERE c.workspace_id = ?2 GROUP BY c.song_id`, m.ID, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var t Talk
		if err := rows.Scan(&id, &t.Comments, &t.Unread); err != nil {
			return nil, err
		}
		out[id] = t
	}
	return out, rows.Err()
}

// ErrBadChoice: a vote for an option the proposal does not have.
var ErrBadChoice = errors.New("no such option")
