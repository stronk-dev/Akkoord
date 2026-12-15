package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Overleg: rehearsal agendas, comments (song threads and agenda notes) and polls.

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

// Talk is, per song, how many comments by others m has not read, how many
// comments there are and how many polls are open (for the songs list and the
// "Overleg (n)" button).
type Talk struct {
	Unread   int `json:"unread"`
	Comments int `json:"comments"`
	Polls    int `json:"polls"`
}

func (s *Store) TalkCounts(ctx context.Context, m Member) (map[int64]Talk, error) {
	ws := m.Workspace.ID
	if err := s.settlePolls(ctx, ws); err != nil {
		return nil, err
	}
	out := map[int64]Talk{}
	rows, err := s.DB.QueryContext(ctx, `SELECT c.song_id, count(*),
		sum(coalesce(c.author_id, 0) != ?1 AND c.created_at > coalesce(r.seen_at, (SELECT created_at * 1000 FROM members WHERE id = ?1)))
		FROM comments c JOIN songs sg ON sg.id = c.song_id AND sg.deleted_at IS NULL
		LEFT JOIN comment_reads r ON r.member_id = ?1 AND r.song_id = c.song_id
		WHERE c.workspace_id = ?2 GROUP BY c.song_id`, m.ID, ws)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var t Talk
		if err := rows.Scan(&id, &t.Comments, &t.Unread); err != nil {
			rows.Close()
			return nil, err
		}
		out[id] = t
	}
	rows.Close()
	rows, err = s.DB.QueryContext(ctx, `SELECT song_id, count(*) FROM polls WHERE workspace_id = ? AND song_id IS NOT NULL AND closed_at IS NULL GROUP BY song_id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		t := out[id]
		t.Polls = n
		out[id] = t
	}
	return out, rows.Err()
}

// ---------- polls ----------

type PollOption struct {
	Label  string `json:"label"`
	Status string `json:"status,omitempty"` // a song status this option moves the song to
}

type PollVote struct {
	Member int64  `json:"member"`
	Name   string `json:"name"`
	Choice int    `json:"choice"`
}

type Poll struct {
	ID        int64        `json:"id"`
	Song      int64        `json:"song,omitempty"`
	SongTitle string       `json:"song_title,omitempty"`
	Question  string       `json:"question"`
	Options   []PollOption `json:"options"`
	Quorum    string       `json:"quorum"`             // meerderheid | iedereen
	Deadline  int64        `json:"deadline,omitempty"` // unix seconds
	CreatedBy int64        `json:"created_by"`
	Creator   string       `json:"creator"`
	CreatedAt int64        `json:"created_at"`
	ClosedAt  int64        `json:"closed_at,omitempty"`
	ClosedBy  string       `json:"closed_by,omitempty"` // quorum | deadline | hand
	Result    *int         `json:"result"`              // winning option; nil: none (yet)
	AppliedAt int64        `json:"applied_at,omitempty"`
	Votes     []PollVote   `json:"votes"`
	Members   int          `json:"members"` // active members: who can vote
}

// Plurality is the option with the most votes, or -1 on a tie or no votes.
func Plurality(counts []int) int {
	best, win := 0, -1
	for i, n := range counts {
		switch {
		case n > best:
			best, win = n, i
		case n == best && n > 0:
			win = -1
		}
	}
	return win
}

// PollOutcome tells whether a poll's quorum is reached, and its winner (-1: none).
// meerderheid: an option has more than half of the members, or everyone voted
// (then the plurality wins, if there is one). iedereen: everyone voted.
func PollOutcome(counts []int, members int, quorum string) (bool, int) {
	total := 0
	for i, n := range counts {
		total += n
		if quorum == "meerderheid" && 2*n > members {
			return true, i
		}
	}
	if members > 0 && total >= members {
		return true, Plurality(counts)
	}
	return false, -1
}

func activeMembers(ctx context.Context, db interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, ws int64) (int, error) {
	var n int
	err := db.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL`, ws).Scan(&n)
	return n, err
}

func (s *Store) polls(ctx context.Context, ws int64, where string, args ...any) ([]Poll, error) {
	n, err := activeMembers(ctx, s.DB, ws)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT p.id, coalesce(p.song_id, 0), coalesce(sg.title, ''), p.question, p.options_json, p.quorum, coalesce(p.deadline, 0),
		coalesce(p.created_by, 0), coalesce(m.display_name, ''), p.created_at, coalesce(p.closed_at, 0), coalesce(p.closed_by, ''), p.result, coalesce(p.applied_at, 0)
		FROM polls p LEFT JOIN songs sg ON sg.id = p.song_id LEFT JOIN members m ON m.id = p.created_by
		WHERE p.workspace_id = ? AND (`+where+`) ORDER BY p.closed_at IS NOT NULL, coalesce(p.closed_at, 0) DESC, p.id DESC`, append([]any{ws}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Poll{}
	for rows.Next() {
		p := Poll{Votes: []PollVote{}, Members: n}
		var opts string
		var result sql.NullInt64
		if err := rows.Scan(&p.ID, &p.Song, &p.SongTitle, &p.Question, &opts, &p.Quorum, &p.Deadline, &p.CreatedBy, &p.Creator, &p.CreatedAt,
			&p.ClosedAt, &p.ClosedBy, &result, &p.AppliedAt); err != nil {
			rows.Close()
			return nil, err
		}
		json.Unmarshal([]byte(opts), &p.Options)
		if result.Valid {
			r := int(result.Int64)
			p.Result = &r
		}
		out = append(out, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		vr, err := s.DB.QueryContext(ctx, `SELECT v.member_id, m.display_name, v.choice FROM poll_votes v JOIN members m ON m.id = v.member_id
			WHERE v.poll_id = ? AND m.removed_at IS NULL ORDER BY v.at, m.id`, out[i].ID)
		if err != nil {
			return nil, err
		}
		for vr.Next() {
			var v PollVote
			if err := vr.Scan(&v.Member, &v.Name, &v.Choice); err != nil {
				vr.Close()
				return nil, err
			}
			out[i].Votes = append(out[i].Votes, v)
		}
		vr.Close()
	}
	return out, nil
}

// Polls lists the band's polls: open ones first. song > 0 limits to one song;
// open limits to polls that are still open.
func (s *Store) Polls(ctx context.Context, ws, song int64, open bool) ([]Poll, error) {
	if err := s.settlePolls(ctx, ws); err != nil {
		return nil, err
	}
	where, args := "1", []any{}
	if song > 0 {
		where += " AND p.song_id = ?"
		args = append(args, song)
	}
	if open {
		where += " AND p.closed_at IS NULL"
	}
	return s.polls(ctx, ws, where, args...)
}

func (s *Store) Poll(ctx context.Context, ws, id int64) (Poll, error) {
	ps, err := s.polls(ctx, ws, "p.id = ?", id)
	if err != nil {
		return Poll{}, err
	}
	if len(ps) == 0 {
		return Poll{}, ErrNotFound
	}
	return ps[0], nil
}

func (s *Store) CreatePoll(ctx context.Context, m Member, p Poll) (Poll, error) {
	ws := m.Workspace.ID
	if err := s.checkSong(ctx, ws, p.Song); err != nil {
		return Poll{}, err
	}
	opts, _ := json.Marshal(p.Options)
	res, err := s.DB.ExecContext(ctx, `INSERT INTO polls(workspace_id, song_id, question, options_json, quorum, deadline, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		ws, nullable(p.Song), p.Question, string(opts), p.Quorum, nullable(p.Deadline), m.ID, now())
	if err != nil {
		return Poll{}, err
	}
	id, _ := res.LastInsertId()
	return s.Poll(ctx, ws, id)
}

// counts tallies the votes of active members per option.
func counts(ctx context.Context, tx *sql.Tx, poll int64, nopts int) ([]int, error) {
	c := make([]int, nopts)
	rows, err := tx.QueryContext(ctx, `SELECT v.choice, count(*) FROM poll_votes v JOIN members m ON m.id = v.member_id
		WHERE v.poll_id = ? AND m.removed_at IS NULL GROUP BY v.choice`, poll)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var ch, n int
		if err := rows.Scan(&ch, &n); err != nil {
			return nil, err
		}
		if ch >= 0 && ch < nopts {
			c[ch] = n
		}
	}
	return c, rows.Err()
}

// settle closes poll id in tx if its quorum is reached, the deadline passed or
// force is set.
func settle(ctx context.Context, tx *sql.Tx, ws, id int64, force bool) error {
	var opts string
	var quorum string
	var deadline sql.NullInt64
	var closed sql.NullInt64
	err := tx.QueryRowContext(ctx, `SELECT options_json, quorum, deadline, closed_at FROM polls WHERE id = ? AND workspace_id = ?`, id, ws).Scan(&opts, &quorum, &deadline, &closed)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil || closed.Valid {
		return err
	}
	var o []PollOption
	json.Unmarshal([]byte(opts), &o)
	c, err := counts(ctx, tx, id, len(o))
	if err != nil {
		return err
	}
	n, err := activeMembers(ctx, tx, ws)
	if err != nil {
		return err
	}
	done, win := PollOutcome(c, n, quorum)
	why := "quorum"
	switch {
	case done:
	case force:
		done, win, why = true, Plurality(c), "hand"
	case deadline.Valid && deadline.Int64 <= now():
		done, win, why = true, Plurality(c), "deadline"
	}
	if !done {
		return nil
	}
	var result any
	if win >= 0 {
		result = win
	}
	_, err = tx.ExecContext(ctx, `UPDATE polls SET closed_at = ?, closed_by = ?, result = ? WHERE id = ?`, now(), why, result, id)
	return err
}

// settlePolls closes the band's open polls whose quorum is reached (members
// may have left) or whose deadline passed.
func (s *Store) settlePolls(ctx context.Context, ws int64) error {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM polls WHERE workspace_id = ? AND closed_at IS NULL`, ws)
	if err != nil {
		return err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(ids) == 0 {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, n := range ids {
		if err := settle(ctx, tx, ws, n, false); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Vote records (or changes) m's vote while the poll is open, then closes it
// if that reached the quorum. ErrConflict: the poll is closed.
func (s *Store) Vote(ctx context.Context, m Member, id int64, choice int) (Poll, error) {
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Poll{}, err
	}
	defer tx.Rollback()
	if err := settle(ctx, tx, ws, id, false); err != nil { // a passed deadline closes first
		return Poll{}, err
	}
	var opts string
	var closed sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT options_json, closed_at FROM polls WHERE id = ? AND workspace_id = ?`, id, ws).Scan(&opts, &closed); err != nil {
		return Poll{}, err
	}
	var o []PollOption
	json.Unmarshal([]byte(opts), &o)
	if closed.Valid {
		tx.Commit()
		p, _ := s.Poll(ctx, ws, id)
		return p, ErrConflict
	}
	if choice < 0 || choice >= len(o) {
		return Poll{}, ErrBadChoice
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO poll_votes(poll_id, member_id, choice, at) VALUES (?,?,?,?)
		ON CONFLICT(poll_id, member_id) DO UPDATE SET choice = excluded.choice, at = excluded.at`, id, m.ID, choice, now()); err != nil {
		return Poll{}, err
	}
	if err := settle(ctx, tx, ws, id, false); err != nil {
		return Poll{}, err
	}
	if err := tx.Commit(); err != nil {
		return Poll{}, err
	}
	return s.Poll(ctx, ws, id)
}

// ErrBadChoice: a vote for an option the poll does not have.
var ErrBadChoice = errors.New("no such option")

// ClosePoll closes an open poll by hand; the plurality wins (if any).
func (s *Store) ClosePoll(ctx context.Context, m Member, id int64) (Poll, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Poll{}, err
	}
	defer tx.Rollback()
	if err := settle(ctx, tx, m.Workspace.ID, id, true); err != nil {
		return Poll{}, err
	}
	if err := tx.Commit(); err != nil {
		return Poll{}, err
	}
	return s.Poll(ctx, m.Workspace.ID, id)
}

// MarkApplied records that a closed status poll's result was applied to the
// song. It reports false when someone else already did (or nothing to apply).
func (s *Store) MarkApplied(ctx context.Context, ws, id int64) (bool, error) {
	res, err := s.DB.ExecContext(ctx, `UPDATE polls SET applied_at = ? WHERE id = ? AND workspace_id = ? AND closed_at IS NOT NULL AND applied_at IS NULL`, now(), id, ws)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		if _, err := s.Poll(ctx, ws, id); err != nil {
			return false, err
		}
	}
	return n > 0, nil
}

// DeletePoll: only who made it.
func (s *Store) DeletePoll(ctx context.Context, m Member, id int64) error {
	var by sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT created_by FROM polls WHERE id = ? AND workspace_id = ?`, id, m.Workspace.ID).Scan(&by)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if !by.Valid || by.Int64 != m.ID {
		return ErrForbidden
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM polls WHERE id = ?`, id)
	return err
}
