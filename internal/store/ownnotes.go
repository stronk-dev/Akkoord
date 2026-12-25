package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Own notes (P61 A/B/C, DESIGN §4d): a member's private pen layer and own
// margin notes. Every read and write names the member; nothing here lists
// another member's rows, counts them or says that they exist.

// PrivateLayer is the layer number the author's page gets for their private
// strokes: never a member id, never the band layer.
const PrivateLayer = -1

// PrivateInk returns the member's own private layer of a song, or ok false
// when it is empty.
func (s *Store) PrivateInk(ctx context.Context, workspaceID, songID, member int64) (InkLayer, bool, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return InkLayer{}, false, err
	}
	var l InkLayer
	var strokes string
	err := s.DB.QueryRowContext(ctx, `SELECT strokes, rev, updated_at FROM ink_private WHERE song_id = ? AND member_id = ?`, songID, member).Scan(&strokes, &l.Rev, &l.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return InkLayer{Layer: PrivateLayer, Private: true, Strokes: json.RawMessage("[]")}, false, nil
	}
	if err != nil {
		return InkLayer{}, false, err
	}
	l.Layer, l.Private, l.Strokes = PrivateLayer, true, json.RawMessage(strokes)
	return l, strokes != "[]", nil
}

// SavePrivateInk replaces the member's private strokes if base is the
// current rev (0: none yet), otherwise ErrStale with the current layer.
func (s *Store) SavePrivateInk(ctx context.Context, workspaceID, songID, member, base int64, strokes []byte) (InkLayer, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return InkLayer{}, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return InkLayer{}, err
	}
	defer tx.Rollback()
	var rev int64
	err = tx.QueryRowContext(ctx, `SELECT rev FROM ink_private WHERE song_id = ? AND member_id = ?`, songID, member).Scan(&rev)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return InkLayer{}, err
	}
	if rev != base {
		tx.Rollback()
		l, _, err := s.PrivateInk(ctx, workspaceID, songID, member)
		if err != nil {
			return InkLayer{}, err
		}
		return l, ErrStale
	}
	t := now()
	if _, err := tx.ExecContext(ctx, `INSERT INTO ink_private(song_id, member_id, strokes, rev, updated_at) VALUES (?,?,?,1,?)
		ON CONFLICT(song_id, member_id) DO UPDATE SET strokes = excluded.strokes, rev = ink_private.rev + 1, updated_at = excluded.updated_at`,
		songID, member, string(strokes), t); err != nil {
		return InkLayer{}, err
	}
	if err := tx.Commit(); err != nil {
		return InkLayer{}, err
	}
	return InkLayer{Layer: PrivateLayer, Private: true, Strokes: json.RawMessage(strokes), Rev: rev + 1, UpdatedAt: t}, nil
}

// MarginNote is one own kanttekening. RevID is the revision its rows are
// positions in, Row that revision's version row (derived), Band whether that
// row is the song's Bandversie now (the song itself when it has none).
type MarginNote struct {
	ID        int64  `json:"id"`
	Row       int64  `json:"row"`
	Band      bool   `json:"band"`
	RevID     int64  `json:"rev_id"`
	From      int64  `json:"from"`
	To        int64  `json:"to"`
	Whole     bool   `json:"whole"`
	Text      string `json:"text"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updated_at"`
}

// ErrBadAnchor: the row is not this song or one of its versions, or the
// revision is not one of that row.
var ErrBadAnchor = errors.New("not a revision of this song")

// MarginNotes lists the member's own notes on a song (all its versions).
func (s *Store) MarginNotes(ctx context.Context, workspaceID, songID, member int64) ([]MarginNote, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT n.id, n.row_id, n.row_id = coalesce(s.band_row, s.id), n.rev_id, n.from_row, n.to_row, n.whole, n.text, n.rev, n.updated_at
		FROM margin_notes n JOIN songs s ON s.id = n.song_id WHERE n.song_id = ? AND n.member_id = ? ORDER BY n.id`, songID, member)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MarginNote{}
	for rows.Next() {
		var n MarginNote
		if err := rows.Scan(&n.ID, &n.Row, &n.Band, &n.RevID, &n.From, &n.To, &n.Whole, &n.Text, &n.Rev, &n.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// anchorRow: the version row of revision rev, when that is the song or a live
// version of it.
func anchorRow(ctx context.Context, q queryer, songID, rev int64) (int64, error) {
	var row int64
	err := q.QueryRowContext(ctx, `SELECT v.id FROM revisions r JOIN songs v ON v.id = r.song_id
		WHERE r.id = ? AND (v.id = ? OR v.version_of = ?) AND v.deleted_at IS NULL`, rev, songID, songID).Scan(&row)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrBadAnchor
	}
	return row, err
}

// AddMarginNote saves a new own note.
func (s *Store) AddMarginNote(ctx context.Context, workspaceID, songID, member int64, n MarginNote) (MarginNote, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return MarginNote{}, err
	}
	row, err := anchorRow(ctx, s.DB, songID, n.RevID)
	if err != nil {
		return MarginNote{}, err
	}
	n.Row = row
	t := now()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO margin_notes(song_id, member_id, row_id, rev_id, from_row, to_row, whole, text, rev, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,1,?,?)`, songID, member, n.Row, n.RevID, n.From, n.To, n.Whole, n.Text, t, t)
	if err != nil {
		return MarginNote{}, err
	}
	id, _ := res.LastInsertId()
	return s.marginNote(ctx, songID, member, id)
}

func (s *Store) marginNote(ctx context.Context, songID, member, id int64) (MarginNote, error) {
	var n MarginNote
	err := s.DB.QueryRowContext(ctx, `SELECT n.id, n.row_id, n.row_id = coalesce(s.band_row, s.id), n.rev_id, n.from_row, n.to_row, n.whole, n.text, n.rev, n.updated_at
		FROM margin_notes n JOIN songs s ON s.id = n.song_id WHERE n.id = ? AND n.song_id = ? AND n.member_id = ?`, id, songID, member).Scan(&n.ID, &n.Row, &n.Band, &n.RevID, &n.From, &n.To, &n.Whole, &n.Text, &n.Rev, &n.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return n, ErrNotFound
	}
	return n, err
}

// UpdateMarginNote changes the member's own note if base is its rev;
// ErrStale with the current note otherwise. Somebody else's id: ErrNotFound.
func (s *Store) UpdateMarginNote(ctx context.Context, workspaceID, songID, member, id, base int64, n MarginNote) (MarginNote, error) {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return MarginNote{}, err
	}
	cur, err := s.marginNote(ctx, songID, member, id)
	if err != nil {
		return MarginNote{}, err
	}
	if cur.Rev != base {
		return cur, ErrStale
	}
	row, err := anchorRow(ctx, s.DB, songID, n.RevID)
	if err != nil {
		return MarginNote{}, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE margin_notes SET row_id = ?, rev_id = ?, from_row = ?, to_row = ?, whole = ?, text = ?, rev = rev + 1, updated_at = ?
		WHERE id = ? AND member_id = ? AND rev = ?`, row, n.RevID, n.From, n.To, n.Whole, n.Text, now(), id, member, base)
	if err != nil {
		return MarginNote{}, err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		cur, err := s.marginNote(ctx, songID, member, id)
		if err != nil {
			return MarginNote{}, err
		}
		return cur, ErrStale
	}
	return s.marginNote(ctx, songID, member, id)
}

// DeleteMarginNote removes the member's own note.
func (s *Store) DeleteMarginNote(ctx context.Context, workspaceID, songID, member, id int64) error {
	if err := s.songInWorkspace(ctx, workspaceID, songID); err != nil {
		return err
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM margin_notes WHERE id = ? AND song_id = ? AND member_id = ?`, id, songID, member)
	if err != nil {
		return err
	}
	if k, _ := res.RowsAffected(); k == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- when a membership ends ----------

// OwnNotesLeft is a member's own notes as they go with them when their
// membership ends (leader, 22 Dec): their private ink and own
// kanttekeningen, by song title, with the section name and rows of the
// revision a note was anchored to. Never a line of the song.
type OwnNotesLeft struct {
	Ink   []LeftInk  `json:"eigen_inkt"`
	Notes []LeftNote `json:"kanttekeningen"`
}

// LeftInk is one song's private strokes.
type LeftInk struct {
	Song    int64           `json:"song"`
	Title   string          `json:"title"`
	Strokes json.RawMessage `json:"strokes"`
	At      int64           `json:"updated_at"`
}

// LeftNote is one own kanttekening.
type LeftNote struct {
	Song    int64  `json:"song"`
	Title   string `json:"title"`
	Section string `json:"section,omitempty"`
	// Nth: which appearance of that section (1 the first; 0 unknown, E93).
	Nth   int    `json:"nth,omitempty"`
	Text  string `json:"text"`
	Row   int64  `json:"row"`
	RevID int64  `json:"rev_id"`
	From  int64  `json:"from"`
	To    int64  `json:"to"`
	Whole bool   `json:"whole"`
	At    int64  `json:"updated_at"`
}

// Empty: nothing of their own on any song.
func (o OwnNotesLeft) Empty() bool { return len(o.Ink) == 0 && len(o.Notes) == 0 }

// ownNotesOf reads member's own notes (for their takeaway or before they go).
func ownNotesOf(ctx context.Context, q queryer, member int64) (OwnNotesLeft, error) {
	o := OwnNotesLeft{Ink: []LeftInk{}, Notes: []LeftNote{}}
	rows, err := q.QueryContext(ctx, `SELECT i.song_id, s.title, i.strokes, i.updated_at FROM ink_private i JOIN songs s ON s.id = i.song_id
		WHERE i.member_id = ? AND i.strokes != '[]' ORDER BY s.title COLLATE NOCASE, s.id`, member)
	if err != nil {
		return o, err
	}
	for rows.Next() {
		var l LeftInk
		var strokes string
		if err := rows.Scan(&l.Song, &l.Title, &strokes, &l.At); err != nil {
			rows.Close()
			return o, err
		}
		l.Strokes = json.RawMessage(strokes)
		o.Ink = append(o.Ink, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return o, err
	}
	rows, err = q.QueryContext(ctx, `SELECT n.song_id, s.title, coalesce(r.body, ''), n.text, n.row_id, n.rev_id, n.from_row, n.to_row, n.whole, n.updated_at
		FROM margin_notes n JOIN songs s ON s.id = n.song_id LEFT JOIN revisions r ON r.id = n.rev_id
		WHERE n.member_id = ? ORDER BY s.title COLLATE NOCASE, s.id, n.id`, member)
	if err != nil {
		return o, err
	}
	defer rows.Close()
	for rows.Next() {
		var n LeftNote
		var body string
		if err := rows.Scan(&n.Song, &n.Title, &body, &n.Text, &n.Row, &n.RevID, &n.From, &n.To, &n.Whole, &n.At); err != nil {
			return o, err
		}
		n.Section, n.Nth = sectionAt(body, n.From)
		o.Notes = append(o.Notes, n)
	}
	return o, rows.Err()
}

// sectionAt is the name of the [Section] that source row r is in (or
// heads) and which appearance of that name it is (1 the first); "", 0
// before the first one. Only the header's name, never a line.
func sectionAt(body string, r int64) (string, int) {
	name, seen := "", map[string]int{}
	for i, line := range strings.Split(body, "\n") {
		if int64(i) > r {
			break
		}
		t := strings.TrimSpace(line)
		if len(t) > 2 && t[0] == '[' && t[len(t)-1] == ']' {
			name = strings.TrimSpace(t[1 : len(t)-1])
			seen[strings.ToLower(name)]++
		}
	}
	if name == "" {
		return "", 0
	}
	return name, seen[strings.ToLower(name)]
}

// leaveOwnNotesTx: member's membership ends. Their own notes are handed to
// them first (own_notes_left, read by their own export; the copy returned
// goes into a departure's takeaway) and then removed from the band.
func (s *Store) leaveOwnNotesTx(ctx context.Context, tx *sql.Tx, member int64) (OwnNotesLeft, error) {
	o, err := ownNotesOf(ctx, tx, member)
	if err != nil || o.Empty() {
		if err == nil {
			_, err = tx.ExecContext(ctx, `DELETE FROM ink_private WHERE member_id = ?`, member)
		}
		return o, err
	}
	b, _ := json.Marshal(o)
	if _, err := tx.ExecContext(ctx, `INSERT INTO own_notes_left(account_id, member_id, band, left_at, notes)
		SELECT m.account_id, m.id, w.name, ?, ? FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.id = ?`, s.clock(), string(b), member); err != nil {
		return o, err
	}
	for _, q := range []string{`DELETE FROM ink_private WHERE member_id = ?`, `DELETE FROM margin_notes WHERE member_id = ?`} {
		if _, err := tx.ExecContext(ctx, q, member); err != nil {
			return o, err
		}
	}
	return o, nil
}

// restoreOwnNotesTx puts back what member's membership handed over since
// (unix s): an In memoriam that the person undid. A song or version that
// went meanwhile stays out; the copy in own_notes_left goes.
func restoreOwnNotesTx(ctx context.Context, tx *sql.Tx, member, since int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT id, notes FROM own_notes_left WHERE member_id = ? AND left_at >= ? ORDER BY id`, member, since)
	if err != nil {
		return err
	}
	type kept struct {
		id int64
		o  OwnNotesLeft
	}
	var all []kept
	for rows.Next() {
		var k kept
		var b string
		if err := rows.Scan(&k.id, &b); err != nil {
			rows.Close()
			return err
		}
		if json.Unmarshal([]byte(b), &k.o) == nil {
			all = append(all, k)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, k := range all {
		for _, l := range k.o.Ink {
			if _, err := tx.ExecContext(ctx, `INSERT INTO ink_private(song_id, member_id, strokes, rev, updated_at)
				SELECT id, ?, ?, 1, ? FROM songs WHERE id = ? ON CONFLICT(song_id, member_id) DO NOTHING`, member, string(l.Strokes), l.At, l.Song); err != nil {
				return err
			}
		}
		for _, n := range k.o.Notes {
			if _, err := tx.ExecContext(ctx, `INSERT INTO margin_notes(song_id, member_id, row_id, rev_id, from_row, to_row, whole, text, rev, created_at, updated_at)
				SELECT s.id, ?, ?, ?, ?, ?, ?, ?, 1, ?, ? FROM songs s WHERE s.id = ?`, member, n.Row, n.RevID, n.From, n.To, n.Whole, n.Text, n.At, n.At, n.Song); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM own_notes_left WHERE id = ?`, k.id); err != nil {
			return err
		}
	}
	return nil
}

// SweepOwnNotes hands over the own notes of any membership that ended by
// a path that did not do it itself. Returns how many memberships it handled.
func (s *Store) SweepOwnNotes(ctx context.Context) (int, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT m.id FROM members m
		WHERE (m.tier NOT IN ('lid', 'invaller') OR m.removed_at IS NOT NULL)
		AND (EXISTS (SELECT 1 FROM ink_private i WHERE i.member_id = m.id) OR EXISTS (SELECT 1 FROM margin_notes n WHERE n.member_id = m.id))`)
	if err != nil {
		return 0, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err := s.tx(ctx, func(tx *sql.Tx) error { _, err := s.leaveOwnNotesTx(ctx, tx, id); return err }); err != nil {
			return 0, err
		}
	}
	return len(ids), nil
}

// OwnWords is what Ik → Mijn notities lists for a member in this band (M54,
// A2 COH-2): their own notes on the sheets and their own kladblok lines.
// Only ever read for the member themself; band lines stay in the kladblok.
type OwnWords struct {
	Songs []OwnSongNote `json:"songs"`
	Pad   []OwnPadLine  `json:"pad"`
}

// OwnSongNote is one own note on a sheet: the song's title, never its text.
type OwnSongNote struct {
	ID    int64  `json:"id"`
	Song  int64  `json:"song"`
	Title string `json:"title"`
	Text  string `json:"text"`
	At    int64  `json:"at"`
}

// OwnPadLine is one own line of an evening's kladblok, at its night.
type OwnPadLine struct {
	ID    int64  `json:"id"`
	Night string `json:"night"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Kind  string `json:"kind,omitempty"`
	Body  string `json:"body"`
	At    int64  `json:"at"`
}

// ownWordsLimit keeps the list a list: the newest of each kind.
const ownWordsLimit = 500

// OwnWordsOf lists m's own sheet notes and own kladblok lines in m's band,
// newest first. Empty for a tier without sheets.
func (s *Store) OwnWordsOf(ctx context.Context, m Member) (OwnWords, error) {
	out := OwnWords{Songs: []OwnSongNote{}, Pad: []OwnPadLine{}}
	if !Full(m.Tier) {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT n.id, s.id, s.title, n.text, n.updated_at FROM margin_notes n JOIN songs s ON s.id = n.song_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND n.member_id = ? ORDER BY n.updated_at DESC, n.id DESC LIMIT ?`, m.Workspace.ID, m.ID, ownWordsLimit)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var n OwnSongNote
		if err := rows.Scan(&n.ID, &n.Song, &n.Title, &n.Text, &n.At); err != nil {
			rows.Close()
			return out, err
		}
		out.Songs = append(out.Songs, n)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	prow, err := s.DB.QueryContext(ctx, `SELECT p.id, coalesce(g.day, e.day, p.day), coalesce(g.part, e.part, p.part),
		CASE WHEN g.id IS NULL THEN coalesce(p.event_id, 0) ELSE coalesce(g.event_id, 0) END, coalesce(e.kind, ''), p.body, p.taken_at
		FROM pad_lines p LEFT JOIN nights g ON g.id = p.night_id LEFT JOIN events e ON e.id = coalesce(g.event_id, p.event_id)
		WHERE p.workspace_id = ? AND p.scope = 'me' AND p.author_id = ? ORDER BY p.taken_at DESC, p.id DESC LIMIT ?`, m.Workspace.ID, m.ID, ownWordsLimit)
	if err != nil {
		return out, err
	}
	defer prow.Close()
	for prow.Next() {
		var l OwnPadLine
		var ev int64
		if err := prow.Scan(&l.ID, &l.Day, &l.Part, &ev, &l.Kind, &l.Body, &l.At); err != nil {
			return out, err
		}
		l.Night = NightKey(l.Day, l.Part, ev)
		out.Pad = append(out.Pad, l)
	}
	return out, prow.Err()
}

// OwnWordsCount: how many own notes and own kladblok lines m has in m's band (Ik → Overzicht).
func (s *Store) OwnWordsCount(ctx context.Context, m Member) int {
	if !Full(m.Tier) {
		return 0
	}
	var n int
	s.DB.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM margin_notes n JOIN songs s ON s.id = n.song_id WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL AND n.member_id = ?2)
		+ (SELECT count(*) FROM pad_lines WHERE workspace_id = ?1 AND scope = 'me' AND author_id = ?2)`, m.Workspace.ID, m.ID).Scan(&n)
	return n
}
