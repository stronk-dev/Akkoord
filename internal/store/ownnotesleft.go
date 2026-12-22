package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Own notes after access ends (E93, leader 22 Dec, C21): what a membership
// handed to the person (own_notes_left, leaveOwnNotesTx) is theirs under
// Ik → Eigen aantekeningen: readable by song title and section, deletable,
// in their own export, and put back on the chart as their own private notes
// when they read that band again. Never a line of the song (rule 1), and
// nothing goes back to the band: every function here works on the caller's
// account only, and none of them tells anyone else.

// ReadsCharts: a tier that opens the band's songs (lid, invaller). Any other
// tier (aanhang, wacht, oud-lid) has no chart to keep own notes on.
func ReadsCharts(tier string) bool { return tier == TierLid || tier == TierInvaller }

// KeptNotes is one membership's own notes as they left with the person.
// Back: the person reads that band's charts again (a membership of theirs
// there is lid or invaller), so Terugzetten can put them back.
type KeptNotes struct {
	ID     int64        `json:"id"`
	Band   string       `json:"band"`
	LeftAt int64        `json:"left_at"`
	Notes  OwnNotesLeft `json:"notes"`
	Back   bool         `json:"back"`
}

// KeptInk is the list's view of one song's private strokes: a count, since
// strokes without the chart mean nothing (they stay whole in the export).
type KeptInk struct {
	Song    int64  `json:"song"`
	Title   string `json:"title"`
	Strokes int    `json:"strokes"`
	At      int64  `json:"updated_at"`
}

// KeptView is KeptNotes for the page: the ink as counts.
type KeptView struct {
	ID     int64      `json:"id"`
	Band   string     `json:"band"`
	LeftAt int64      `json:"left_at"`
	Ink    []KeptInk  `json:"eigen_inkt"`
	Notes  []LeftNote `json:"kanttekeningen"`
	Back   bool       `json:"back"`
}

// View is k for the page.
func (k KeptNotes) View() KeptView {
	v := KeptView{ID: k.ID, Band: k.Band, LeftAt: k.LeftAt, Ink: []KeptInk{}, Notes: k.Notes.Notes, Back: k.Back}
	if v.Notes == nil {
		v.Notes = []LeftNote{}
	}
	for _, l := range k.Notes.Ink {
		var strokes []json.RawMessage
		json.Unmarshal(l.Strokes, &strokes)
		v.Ink = append(v.Ink, KeptInk{Song: l.Song, Title: l.Title, Strokes: len(strokes), At: l.At})
	}
	return v
}

// returnMember is the account's membership in the band that member was of,
// when it reads charts there again (0: none).
func returnMember(ctx context.Context, q queryer, acct, member int64) int64 {
	var id int64
	err := q.QueryRowContext(ctx, `SELECT n.id FROM members o JOIN members n ON n.workspace_id = o.workspace_id
		WHERE o.id = ? AND n.account_id = ? AND n.removed_at IS NULL AND n.tier IN ('lid', 'invaller') ORDER BY n.id LIMIT 1`, member, acct).Scan(&id)
	if err != nil {
		return 0
	}
	return id
}

// OwnNotesKept lists what the account's memberships left with it, newest first.
func (s *Store) OwnNotesKept(ctx context.Context, acct int64) ([]KeptNotes, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, member_id, band, left_at, notes FROM own_notes_left WHERE account_id = ? ORDER BY left_at DESC, id DESC`, acct)
	if err != nil {
		return nil, err
	}
	type row struct {
		k      KeptNotes
		member int64
	}
	var all []row
	for rows.Next() {
		var r row
		var b string
		if err := rows.Scan(&r.k.ID, &r.member, &r.k.Band, &r.k.LeftAt, &b); err != nil {
			rows.Close()
			return nil, err
		}
		json.Unmarshal([]byte(b), &r.k.Notes)
		all = append(all, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]KeptNotes, 0, len(all))
	for _, r := range all {
		r.k.Back = returnMember(ctx, s.DB, acct, r.member) != 0
		out = append(out, r.k)
	}
	return out, nil
}

// OwnNotesKeptCount: how many notes and pen layers the account keeps (Ik → Overzicht).
func (s *Store) OwnNotesKeptCount(ctx context.Context, acct int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(json_array_length(notes, '$.kanttekeningen') + json_array_length(notes, '$.eigen_inkt')), 0)
		FROM own_notes_left WHERE account_id = ?`, acct).Scan(&n)
	return n
}

// ErrGone: the item was changed or removed meanwhile (another device).
var ErrGone = errors.New("changed meanwhile")

// keptTx reads one kept entry of the account, for a change.
func keptTx(ctx context.Context, tx *sql.Tx, acct, id int64) (OwnNotesLeft, int64, error) {
	var b string
	var member int64
	err := tx.QueryRowContext(ctx, `SELECT member_id, notes FROM own_notes_left WHERE id = ? AND account_id = ?`, id, acct).Scan(&member, &b)
	if errors.Is(err, sql.ErrNoRows) {
		return OwnNotesLeft{}, 0, ErrNotFound
	}
	if err != nil {
		return OwnNotesLeft{}, 0, err
	}
	var o OwnNotesLeft
	if err := json.Unmarshal([]byte(b), &o); err != nil {
		return o, 0, err
	}
	return o, member, nil
}

// putKeptTx writes o back, or removes the entry when nothing is left.
func putKeptTx(ctx context.Context, tx *sql.Tx, id int64, o OwnNotesLeft) error {
	if o.Empty() {
		_, err := tx.ExecContext(ctx, `DELETE FROM own_notes_left WHERE id = ?`, id)
		return err
	}
	if o.Ink == nil {
		o.Ink = []LeftInk{}
	}
	if o.Notes == nil {
		o.Notes = []LeftNote{}
	}
	b, _ := json.Marshal(o)
	_, err := tx.ExecContext(ctx, `UPDATE own_notes_left SET notes = ? WHERE id = ?`, string(b), id)
	return err
}

// DropKept deletes from the account's kept entry id: kind "" the whole
// entry; "note" or "ink" the item at index i, which must still be the one
// last changed at `at` (else ErrGone, nothing deleted).
func (s *Store) DropKept(ctx context.Context, acct, id int64, kind string, i int, at int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		o, _, err := keptTx(ctx, tx, acct, id)
		if err != nil {
			return err
		}
		switch kind {
		case "":
			o = OwnNotesLeft{}
		case "note":
			if i < 0 || i >= len(o.Notes) || o.Notes[i].At != at {
				return ErrGone
			}
			o.Notes = append(o.Notes[:i:i], o.Notes[i+1:]...)
		case "ink":
			if i < 0 || i >= len(o.Ink) || o.Ink[i].At != at {
				return ErrGone
			}
			o.Ink = append(o.Ink[:i:i], o.Ink[i+1:]...)
		default:
			return ErrGone
		}
		return putKeptTx(ctx, tx, id, o)
	})
}

// ErrNotBack: the person does not read that band's charts (any more).
var ErrNotBack = errors.New("not reading that band")

// RestoreKept puts the account's kept entry id back on the band's charts as
// the person's own private notes, when a membership of theirs there reads
// charts again. Strokes are added to private strokes already there; a note
// keeps its revision and rows (a changed song places it under Nog te
// plaatsen, E85). What belongs to a song that is gone stays kept. Returns
// the member it went to and how many items stayed kept.
func (s *Store) RestoreKept(ctx context.Context, acct, id int64) (member int64, left int, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		o, was, err := keptTx(ctx, tx, acct, id)
		if err != nil {
			return err
		}
		if member = returnMember(ctx, tx, acct, was); member == 0 {
			return ErrNotBack
		}
		var ws int64
		if err := tx.QueryRowContext(ctx, `SELECT workspace_id FROM members WHERE id = ?`, member).Scan(&ws); err != nil {
			return err
		}
		have := func(song int64) bool {
			var n int
			tx.QueryRowContext(ctx, `SELECT count(*) FROM songs WHERE id = ? AND workspace_id = ?`, song, ws).Scan(&n)
			return n > 0
		}
		stay := OwnNotesLeft{}
		t := s.clock()
		for _, l := range o.Ink {
			if !have(l.Song) {
				stay.Ink = append(stay.Ink, l)
				continue
			}
			var cur string
			err := tx.QueryRowContext(ctx, `SELECT strokes FROM ink_private WHERE song_id = ? AND member_id = ?`, l.Song, member).Scan(&cur)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			merged := l.Strokes
			if cur != "" {
				var a, b []json.RawMessage
				json.Unmarshal([]byte(cur), &a)
				json.Unmarshal(l.Strokes, &b)
				merged, _ = json.Marshal(append(a, b...))
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO ink_private(song_id, member_id, strokes, rev, updated_at) VALUES (?,?,?,1,?)
				ON CONFLICT(song_id, member_id) DO UPDATE SET strokes = excluded.strokes, rev = ink_private.rev + 1, updated_at = excluded.updated_at`,
				l.Song, member, string(merged), t); err != nil {
				return err
			}
		}
		for _, n := range o.Notes {
			if !have(n.Song) {
				stay.Notes = append(stay.Notes, n)
				continue
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO margin_notes(song_id, member_id, row_id, rev_id, from_row, to_row, whole, text, rev, created_at, updated_at)
				VALUES (?,?,?,?,?,?,?,?,1,?,?)`, n.Song, member, n.Row, n.RevID, n.From, n.To, n.Whole, n.Text, t, t); err != nil {
				return err
			}
		}
		left = len(stay.Ink) + len(stay.Notes)
		return putKeptTx(ctx, tx, id, stay)
	})
	return member, left, err
}
