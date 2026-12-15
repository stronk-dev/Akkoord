package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Overleg: rehearsal agendas, threads (a subject, band-wide or anchored to a
// song, section, setlist or rehearsal) with their messages, and proposals to
// add or drop a song, which members vote on and a person applies.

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

// ---------- threads ----------

// Thread kinds: a conversation on a subject, or a proposal to add or drop a song.
const (
	KindTopic = "topic"
	KindAdd   = "add"
	KindDrop  = "drop"
)

// Vote choices on a proposal.
var Choices = []string{"ja", "nee", "neutraal"}

// Proposal results (computed from the votes, never applied by themselves).
const (
	ResultOpen     = "open"
	ResultAccepted = "aangenomen"
	ResultRejected = "verworpen"
)

type ThreadVote struct {
	Member int64  `json:"member"`
	Name   string `json:"name"`
	Choice string `json:"choice"`
}

// Thread is a subject the band talks about. Song, Setlist and Event are
// optional anchors; Item marks the thread that collects an agenda item's notes.
type Thread struct {
	ID           int64  `json:"id"`
	Kind         string `json:"kind"`
	Title        string `json:"title"`
	Song         int64  `json:"song,omitempty"`
	SongTitle    string `json:"song_title,omitempty"`
	SongStatus   string `json:"song_status,omitempty"`
	SongArchived bool   `json:"song_archived,omitempty"`
	Section      string `json:"section,omitempty"`
	Setlist      int64  `json:"setlist,omitempty"`
	SetlistName  string `json:"setlist_name,omitempty"`
	Event        int64  `json:"event,omitempty"`
	EventDay     string `json:"event_day,omitempty"`
	Item         string `json:"item,omitempty"`
	Artist       string `json:"artist,omitempty"`
	Link         string `json:"link,omitempty"`
	CreatedBy    int64  `json:"created_by"`
	Creator      string `json:"creator"`
	CreatedAt    int64  `json:"created_at"` // unix ms
	LastAt       int64  `json:"last_at"`    // unix ms
	LastBy       string `json:"last_by,omitempty"`
	LastBody     string `json:"last_body,omitempty"`
	Messages     int    `json:"messages"`
	Unread       int    `json:"unread"` // messages by others I have not read (1 for a new thread without any)
	// Proposals only.
	ClosedAt int64        `json:"closed_at,omitempty"`
	Closer   string       `json:"closer,omitempty"`
	Outcome  string       `json:"outcome,omitempty"` // applied | closed
	Votes    []ThreadVote `json:"votes,omitempty"`
	Members  int          `json:"members,omitempty"` // who can vote
	Result   string       `json:"result,omitempty"`  // open | aangenomen | verworpen
}

// ProposalResult: aangenomen once ja beats nee even if everyone who has not
// voted yet says nee; verworpen once ja can no longer beat nee. Neutral votes
// count as having voted, for neither side.
func ProposalResult(ja, nee, neutraal, members int) string {
	left := max(0, members-ja-nee-neutraal)
	switch {
	case ja > nee+left:
		return ResultAccepted
	case ja+left <= nee:
		return ResultRejected
	}
	return ResultOpen
}

func activeMembers(ctx context.Context, ws int64, db interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}) (int, error) {
	var n int
	err := db.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL`, ws).Scan(&n)
	return n, err
}

// threads lists m's band's threads, newest activity first. where may use ?3, ?4, ...
func (s *Store) threads(ctx context.Context, m Member, where string, args ...any) ([]Thread, error) {
	ws := m.Workspace.ID
	seen := `coalesce(r.seen_at, (SELECT created_at * 1000 FROM members WHERE id = ?1))`
	rows, err := s.DB.QueryContext(ctx, `SELECT t.id, t.kind, t.title, coalesce(t.song_id, 0), coalesce(sg.title, ''), coalesce(sg.status, ''), sg.archived_at IS NOT NULL,
		t.section, coalesce(t.setlist_id, 0), coalesce(sl.name, ''), coalesce(t.event_id, 0), coalesce(e.day, ''), t.item, t.artist, t.link,
		coalesce(t.created_by, 0), coalesce(cm.display_name, ''), t.created_at, t.last_at, coalesce(t.closed_at, 0), coalesce(xm.display_name, ''), coalesce(t.outcome, ''),
		(SELECT count(*) FROM comments c WHERE c.thread_id = t.id),
		(SELECT count(*) FROM comments c WHERE c.thread_id = t.id AND coalesce(c.author_id, 0) != ?1 AND c.created_at > `+seen+`)
			+ (coalesce(t.created_by, 0) != ?1 AND t.created_at > `+seen+` AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.thread_id = t.id)),
		coalesce((SELECT coalesce(lm.display_name, '') || char(10) || c.body FROM comments c LEFT JOIN members lm ON lm.id = c.author_id
			WHERE c.thread_id = t.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1), '')
		FROM threads t LEFT JOIN songs sg ON sg.id = t.song_id LEFT JOIN setlists sl ON sl.id = t.setlist_id LEFT JOIN events e ON e.id = t.event_id
		LEFT JOIN members cm ON cm.id = t.created_by LEFT JOIN members xm ON xm.id = t.closed_by
		LEFT JOIN thread_reads r ON r.thread_id = t.id AND r.member_id = ?1
		WHERE t.workspace_id = ?2 AND (t.song_id IS NULL OR sg.deleted_at IS NULL) AND (`+where+`)
		ORDER BY t.last_at DESC, t.id DESC`, append([]any{m.ID, ws}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Thread{}
	for rows.Next() {
		var t Thread
		var last string
		if err := rows.Scan(&t.ID, &t.Kind, &t.Title, &t.Song, &t.SongTitle, &t.SongStatus, &t.SongArchived, &t.Section, &t.Setlist, &t.SetlistName,
			&t.Event, &t.EventDay, &t.Item, &t.Artist, &t.Link, &t.CreatedBy, &t.Creator, &t.CreatedAt, &t.LastAt, &t.ClosedAt, &t.Closer, &t.Outcome,
			&t.Messages, &t.Unread, &last); err != nil {
			rows.Close()
			return nil, err
		}
		if t.Song == 0 { // the song is gone: no anchor
			t.SongStatus, t.SongArchived = "", false
		}
		if by, body, ok := strings.Cut(last, "\n"); ok {
			t.LastBy, t.LastBody = by, body
			if r := []rune(body); len(r) > 140 {
				t.LastBody = string(r[:140]) + "…"
			}
		}
		out = append(out, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	n, err := activeMembers(ctx, ws, s.DB)
	if err != nil {
		return nil, err
	}
	for i := range out {
		t := &out[i]
		if t.Kind == KindTopic {
			continue
		}
		t.Members, t.Votes = n, []ThreadVote{}
		vr, err := s.DB.QueryContext(ctx, `SELECT v.member_id, m.display_name, v.choice FROM thread_votes v JOIN members m ON m.id = v.member_id
			WHERE v.thread_id = ? AND m.removed_at IS NULL ORDER BY v.at, m.id`, t.ID)
		if err != nil {
			return nil, err
		}
		c := map[string]int{}
		for vr.Next() {
			var v ThreadVote
			if err := vr.Scan(&v.Member, &v.Name, &v.Choice); err != nil {
				vr.Close()
				return nil, err
			}
			c[v.Choice]++
			t.Votes = append(t.Votes, v)
		}
		vr.Close()
		t.Result = ProposalResult(c["ja"], c["nee"], c["neutraal"], n)
	}
	return out, nil
}

// Threads lists the band's threads; song > 0: only those anchored to that song.
func (s *Store) Threads(ctx context.Context, m Member, song int64) ([]Thread, error) {
	if song > 0 {
		return s.threads(ctx, m, `t.song_id = ?3`, song)
	}
	return s.threads(ctx, m, `1`)
}

func (s *Store) Thread(ctx context.Context, m Member, id int64) (Thread, error) {
	ts, err := s.threads(ctx, m, `t.id = ?3`, id)
	if err != nil {
		return Thread{}, err
	}
	if len(ts) == 0 {
		return Thread{}, ErrNotFound
	}
	return ts[0], nil
}

// checkIn: id (0: none) is a row of table in band ws. table is a constant.
func (s *Store) checkIn(ctx context.Context, table string, ws, id int64) error {
	if id == 0 {
		return nil
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM `+table+` WHERE id = ? AND workspace_id = ?)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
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

// CreateThread starts t (Kind, Title, anchors; Artist and Link for a proposal
// to add) by m, with an optional first message. A proposal to drop needs a song
// that is not archived yet.
func (s *Store) CreateThread(ctx context.Context, m Member, t Thread, first string) (Thread, error) {
	ws := m.Workspace.ID
	if err := s.checkSong(ctx, ws, t.Song); err != nil {
		return Thread{}, err
	}
	if err := s.checkIn(ctx, "setlists", ws, t.Setlist); err != nil {
		return Thread{}, err
	}
	if err := s.checkIn(ctx, "events", ws, t.Event); err != nil {
		return Thread{}, err
	}
	if t.Kind == KindDrop {
		var archived bool
		if err := s.DB.QueryRowContext(ctx, `SELECT archived_at IS NOT NULL FROM songs WHERE id = ?`, t.Song).Scan(&archived); err != nil {
			return Thread{}, err
		}
		if archived {
			return Thread{}, ErrConflict
		}
	}
	at := nowMS()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO threads(workspace_id, kind, title, song_id, section, setlist_id, event_id, artist, link, created_by, created_at, last_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, ws, t.Kind, t.Title, nullable(t.Song), t.Section, nullable(t.Setlist), nullable(t.Event), t.Artist, t.Link, m.ID, at, at)
	if err != nil {
		return Thread{}, err
	}
	id, _ := res.LastInsertId()
	if first != "" {
		if _, err := s.AddComment(ctx, m, Comment{Thread: id, Body: first}); err != nil {
			return Thread{}, err
		}
	}
	s.MarkThreadRead(ctx, m, id)
	return s.Thread(ctx, m, id)
}

// RenameThread: anyone in the band may sharpen a thread's subject.
func (s *Store) RenameThread(ctx context.Context, m Member, id int64, title string) (Thread, error) {
	res, err := s.DB.ExecContext(ctx, `UPDATE threads SET title = ? WHERE id = ? AND workspace_id = ?`, title, id, m.Workspace.ID)
	if err != nil {
		return Thread{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Thread{}, ErrNotFound
	}
	return s.Thread(ctx, m, id)
}

// DeleteThread: only who started it, and only while nobody else wrote in it.
func (s *Store) DeleteThread(ctx context.Context, m Member, id int64) error {
	var by sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT created_by FROM threads WHERE id = ? AND workspace_id = ?`, id, m.Workspace.ID).Scan(&by)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if !by.Valid || by.Int64 != m.ID {
		return ErrForbidden
	}
	var others bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM comments WHERE thread_id = ? AND coalesce(author_id, 0) != ?)`, id, m.ID).Scan(&others); err != nil {
		return err
	}
	if others {
		return ErrConflict
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM threads WHERE id = ?`, id)
	return err
}

// MarkThreadRead records that m has read the thread up to now.
func (s *Store) MarkThreadRead(ctx context.Context, m Member, id int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO thread_reads(member_id, thread_id, seen_at) SELECT ?, id, ? FROM threads WHERE id = ? AND workspace_id = ?
		ON CONFLICT(member_id, thread_id) DO UPDATE SET seen_at = max(seen_at, excluded.seen_at)`, m.ID, nowMS(), id, m.Workspace.ID)
	return err
}

// Talk is, per song, what its "Overleg (n)" button and the dot in the songs
// list show: threads, messages, unread messages and open proposals.
type Talk struct {
	Threads   int `json:"threads"`
	Comments  int `json:"comments"`
	Unread    int `json:"unread"`
	Proposals int `json:"proposals"`
}

// TalkCounts gives the Talk per song and how many threads have unread messages
// in all (for a dot on the Band page).
func (s *Store) TalkCounts(ctx context.Context, m Member) (map[int64]Talk, int, error) {
	ts, err := s.Threads(ctx, m, 0)
	if err != nil {
		return nil, 0, err
	}
	out, unread := map[int64]Talk{}, 0
	for _, t := range ts {
		if t.Unread > 0 {
			unread++
		}
		if t.Song == 0 {
			continue
		}
		c := out[t.Song]
		c.Threads++
		c.Comments += t.Messages
		c.Unread += t.Unread
		if t.Kind != KindTopic && t.ClosedAt == 0 {
			c.Proposals++
		}
		out[t.Song] = c
	}
	return out, unread, nil
}

// ---------- votes and applying a proposal ----------

// ErrBadChoice: a vote that is not ja, nee or neutraal, or not on a proposal.
var ErrBadChoice = errors.New("no such option")

// ErrNotAccepted: applying a proposal the vote does not carry.
var ErrNotAccepted = errors.New("not accepted")

// Vote records (or changes) m's vote on an open proposal. ErrConflict: closed.
func (s *Store) Vote(ctx context.Context, m Member, id int64, choice string) (Thread, error) {
	t, err := s.Thread(ctx, m, id)
	if err != nil {
		return t, err
	}
	if t.Kind == KindTopic {
		return t, ErrBadChoice
	}
	if t.ClosedAt != 0 {
		return t, ErrConflict
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO thread_votes(thread_id, member_id, choice, at) VALUES (?,?,?,?)
		ON CONFLICT(thread_id, member_id) DO UPDATE SET choice = excluded.choice, at = excluded.at`, id, m.ID, choice, nowMS()); err != nil {
		return t, err
	}
	return s.Thread(ctx, m, id)
}

// NewSongBody is the text of a song made from an accepted proposal: just its
// metadata, to be filled in by the band.
func NewSongBody(title, artist, link string) string {
	b := "Title: " + title + "\n"
	if artist != "" {
		b += "Artist: " + artist + "\n"
	}
	if link != "" {
		b += "Link: " + link + "\n"
	}
	return b
}

// ApplyProposal closes an accepted proposal and does what it says, at once:
// add → the linked song (else a new one with the proposal's title, artist and
// link) is in the repertoire with status uitzoeken; drop → the song is
// archived. ErrConflict: someone already closed it.
func (s *Store) ApplyProposal(ctx context.Context, m Member, id int64) (Thread, error) {
	ws := m.Workspace.ID
	t, err := s.Thread(ctx, m, id)
	if err != nil {
		return t, err
	}
	if t.Kind == KindTopic {
		return t, ErrBadChoice
	}
	if t.ClosedAt != 0 {
		return t, ErrConflict
	}
	if t.Result != ResultAccepted {
		return t, ErrNotAccepted
	}
	if t.Kind == KindDrop && t.Song == 0 {
		return t, ErrNotFound
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return t, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE threads SET closed_at = ?, closed_by = ?, outcome = 'applied' WHERE id = ? AND closed_at IS NULL`, nowMS(), m.ID, id)
	if err != nil {
		return t, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return t, ErrConflict
	}
	switch {
	case t.Kind == KindDrop:
		_, err = tx.ExecContext(ctx, `UPDATE songs SET archived_at = ? WHERE id = ? AND archived_at IS NULL`, now(), t.Song)
	case t.Song != 0:
		_, err = tx.ExecContext(ctx, `UPDATE songs SET status = 'uitzoeken', archived_at = NULL WHERE id = ?`, t.Song)
	default:
		var song int64
		song, err = createSong(ctx, tx, ws, m.ID, NewSongBody(t.Title, t.Artist, t.Link))
		if err == nil {
			_, err = tx.ExecContext(ctx, `UPDATE threads SET song_id = ? WHERE id = ?`, song, id)
		}
	}
	if err != nil {
		return t, err
	}
	if err := tx.Commit(); err != nil {
		return t, err
	}
	return s.Thread(ctx, m, id)
}

// CloseProposal closes an open proposal without doing anything (rejected,
// withdrawn or no longer relevant). ErrConflict: it was closed already.
func (s *Store) CloseProposal(ctx context.Context, m Member, id int64) (Thread, error) {
	res, err := s.DB.ExecContext(ctx, `UPDATE threads SET closed_at = ?, closed_by = ?, outcome = 'closed'
		WHERE id = ? AND workspace_id = ? AND kind != 'topic' AND closed_at IS NULL`, nowMS(), m.ID, id, m.Workspace.ID)
	if err != nil {
		return Thread{}, err
	}
	t, err := s.Thread(ctx, m, id)
	if err != nil {
		return t, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if t.Kind == KindTopic {
			return t, ErrBadChoice
		}
		return t, ErrConflict
	}
	return t, nil
}

// SetArchived takes a song out of the repertoire (or brings it back).
func (s *Store) SetArchived(ctx context.Context, ws, id int64, archived bool) error {
	var at any
	if archived {
		at = now()
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE songs SET archived_at = CASE WHEN ?1 IS NULL THEN NULL ELSE coalesce(archived_at, ?1) END
		WHERE workspace_id = ?2 AND id = ?3 AND deleted_at IS NULL`, at, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- messages ----------

// Comment is a message in a thread. Agenda notes carry their rehearsal and
// item too; Song and Section follow the thread's anchor.
type Comment struct {
	ID         int64  `json:"id"`
	Thread     int64  `json:"thread"`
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
	rows, err := s.DB.QueryContext(ctx, `SELECT c.id, coalesce(c.thread_id, 0), coalesce(c.song_id, 0), coalesce(sg.title, ''), c.section, coalesce(c.event_id, 0), coalesce(e.day, ''),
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
		if err := rows.Scan(&c.ID, &c.Thread, &c.Song, &c.SongTitle, &c.Section, &c.Event, &c.EventDay, &c.Item, &c.Author, &c.AuthorName, &c.Body, &c.Promoted, &c.CreatedAt, &c.EditedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ThreadComments lists a thread's messages, oldest first.
func (s *Store) ThreadComments(ctx context.Context, ws, thread int64) ([]Comment, error) {
	return s.comments(ctx, `c.workspace_id = ? AND c.thread_id = ?`, ws, thread)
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

// noteThread finds (or starts) the thread of an agenda item's notes: titled
// after the item's topic, or "Repetitienotities" on a song item.
func (s *Store) noteThread(ctx context.Context, m Member, c Comment) (int64, error) {
	ws := m.Workspace.ID
	if _, err := s.Event(ctx, ws, c.Event); err != nil {
		return 0, err
	}
	if err := s.checkSong(ctx, ws, c.Song); err != nil {
		return 0, err
	}
	find := func() (int64, error) {
		var id int64
		err := s.DB.QueryRowContext(ctx, `SELECT id FROM threads WHERE workspace_id = ? AND event_id = ? AND item = ?`, ws, c.Event, c.Item).Scan(&id)
		return id, err
	}
	id, err := find()
	if !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	title := "Repetitienotities"
	if c.Song == 0 {
		var topic sql.NullString
		s.DB.QueryRowContext(ctx, `SELECT json_extract(j.value, '$.topic') FROM agendas a, json_each(a.body_json, '$.items') j
			WHERE a.event_id = ? AND json_extract(j.value, '$.id') = ?`, c.Event, c.Item).Scan(&topic)
		if topic.String != "" {
			title = topic.String
		}
	}
	at := nowMS()
	if _, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO threads(workspace_id, title, song_id, section, event_id, item, created_by, created_at, last_at)
		VALUES (?,?,?,?,?,?,?,?,?)`, ws, title, nullable(c.Song), c.Section, c.Event, c.Item, m.ID, at, at); err != nil {
		return 0, err
	}
	return find()
}

// AddComment stores a message by m in thread c.Thread. An agenda note (Event +
// Item, no Thread) goes to the item's thread, which it starts if need be.
func (s *Store) AddComment(ctx context.Context, m Member, c Comment) (Comment, error) {
	ws := m.Workspace.ID
	if c.Thread == 0 {
		if c.Event == 0 || c.Item == "" {
			return Comment{}, ErrNotFound
		}
		id, err := s.noteThread(ctx, m, c)
		if err != nil {
			return Comment{}, err
		}
		c.Thread = id
	}
	var song sql.NullInt64
	var section string
	err := s.DB.QueryRowContext(ctx, `SELECT song_id, section FROM threads WHERE id = ? AND workspace_id = ?`, c.Thread, ws).Scan(&song, &section)
	if errors.Is(err, sql.ErrNoRows) {
		return Comment{}, ErrNotFound
	}
	if err != nil {
		return Comment{}, err
	}
	if c.Section == "" {
		c.Section = section
	}
	at := nowMS()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO comments(workspace_id, thread_id, song_id, section, event_id, item, author_id, body, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
		ws, c.Thread, song, c.Section, nullable(c.Event), c.Item, m.ID, c.Body, at)
	if err != nil {
		return Comment{}, err
	}
	id, _ := res.LastInsertId()
	if _, err := s.DB.ExecContext(ctx, `UPDATE threads SET last_at = max(last_at, ?) WHERE id = ?`, at, c.Thread); err != nil {
		return Comment{}, err
	}
	s.MarkThreadRead(ctx, m, c.Thread) // my own message doesn't make the thread unread for me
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
