package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// ErrBadRef: a played entry names a song, setlist or event the band doesn't have.
var ErrBadRef = errors.New("unknown song, setlist or event")

// PlayedItem is one song as it was played. Title, artist, key and revision
// are frozen when the song first enters the entry.
type PlayedItem struct {
	Song      int64  `json:"song"`
	Revision  int64  `json:"revision,omitempty"`
	Title     string `json:"title"`
	Artist    string `json:"artist,omitempty"`
	Key       string `json:"key,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	Capo      *int   `json:"capo,omitempty"`
	Encore    bool   `json:"encore,omitempty"`
}

// Played is one gig or rehearsal in the played log.
type Played struct {
	ID          int64        `json:"id"`
	Day         string       `json:"day"`
	Kind        string       `json:"kind"`
	Place       string       `json:"place"`
	Note        string       `json:"note"`
	Setlist     int64        `json:"setlist,omitempty"`
	SetlistName string       `json:"setlist_name,omitempty"`
	Event       int64        `json:"event,omitempty"`
	CreatedBy   string       `json:"created_by"`
	Rev         int64        `json:"rev"`
	CreatedAt   int64        `json:"created_at"`
	UpdatedAt   int64        `json:"updated_at"`
	Items       []PlayedItem `json:"items"`
}

// PlayedFilter narrows the log: entries that contain Song, within [From, To].
type PlayedFilter struct {
	Song     int64
	From, To string
}

// PlayedLog lists a band's entries, newest first.
func (s *Store) PlayedLog(ctx context.Context, ws int64, f PlayedFilter) ([]Played, error) {
	where, args := []string{"p.workspace_id = ?"}, []any{ws}
	if f.Song > 0 {
		where = append(where, "p.id IN (SELECT played_id FROM played_songs WHERE song_id = ?)")
		args = append(args, f.Song)
	}
	if f.From != "" {
		where = append(where, "p.day >= ?")
		args = append(args, f.From)
	}
	if f.To != "" {
		where = append(where, "p.day <= ?")
		args = append(args, f.To)
	}
	return s.played(ctx, strings.Join(where, " AND "), args...)
}

func (s *Store) PlayedEntry(ctx context.Context, ws, id int64) (Played, error) {
	ps, err := s.played(ctx, "p.workspace_id = ? AND p.id = ?", ws, id)
	if err != nil {
		return Played{}, err
	}
	if len(ps) == 0 {
		return Played{}, ErrNotFound
	}
	return ps[0], nil
}

func (s *Store) played(ctx context.Context, where string, args ...any) ([]Played, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.id, p.day, p.kind, p.place, p.note, coalesce(p.setlist_id, 0), p.setlist_name,
		coalesce(p.event_id, 0), coalesce(m.display_name, ''), p.rev, p.created_at, p.updated_at
		FROM played p LEFT JOIN members m ON m.id = p.created_by
		WHERE `+where+` ORDER BY p.day DESC, p.id DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Played{}
	idx := map[int64]int{}
	for rows.Next() {
		var p Played
		if err := rows.Scan(&p.ID, &p.Day, &p.Kind, &p.Place, &p.Note, &p.Setlist, &p.SetlistName, &p.Event, &p.CreatedBy, &p.Rev, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		p.Items = []PlayedItem{}
		idx[p.ID] = len(out)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	items, err := s.DB.QueryContext(ctx, `SELECT i.played_id, i.song_id, coalesce(i.revision_id, 0), i.title, i.artist, i.key, i.transpose, i.capo, i.encore
		FROM played_songs i JOIN played p ON p.id = i.played_id WHERE `+where+` ORDER BY i.played_id, i.pos`, args...)
	if err != nil {
		return nil, err
	}
	defer items.Close()
	for items.Next() {
		var pid int64
		var it PlayedItem
		var capo sql.NullInt64
		if err := items.Scan(&pid, &it.Song, &it.Revision, &it.Title, &it.Artist, &it.Key, &it.Transpose, &capo, &it.Encore); err != nil {
			return nil, err
		}
		if capo.Valid {
			c := int(capo.Int64)
			it.Capo = &c
		}
		if i, ok := idx[pid]; ok {
			out[i].Items = append(out[i].Items, it)
		}
	}
	return out, items.Err()
}

// freeze fills title, artist, key and revision for each item: from the
// previous snapshot when the song was already in it (history stays put),
// otherwise from the song as it is now (it must exist and not be deleted).
func freeze(ctx context.Context, tx *sql.Tx, ws int64, items []PlayedItem, prev []PlayedItem) error {
	old := map[int64]PlayedItem{}
	for _, it := range prev {
		old[it.Song] = it
	}
	for i := range items {
		it := &items[i]
		if o, ok := old[it.Song]; ok {
			it.Revision, it.Title, it.Artist, it.Key = o.Revision, o.Title, o.Artist, o.Key
			continue
		}
		err := tx.QueryRowContext(ctx, `SELECT title, artist, key, coalesce(head_revision_id, 0) FROM songs
			WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL`, ws, it.Song).Scan(&it.Title, &it.Artist, &it.Key, &it.Revision)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrBadRef
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// refs checks that a linked setlist and event belong to the band and returns
// the setlist's name (frozen into the entry).
func refs(ctx context.Context, tx *sql.Tx, ws int64, p Played) (string, error) {
	name := ""
	if p.Setlist > 0 {
		err := tx.QueryRowContext(ctx, `SELECT name FROM setlists WHERE workspace_id = ? AND id = ?`, ws, p.Setlist).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return "", ErrBadRef
		}
		if err != nil {
			return "", err
		}
	}
	if p.Event > 0 {
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE workspace_id = ? AND id = ?)`, ws, p.Event).Scan(&ok); err != nil {
			return "", err
		}
		if !ok {
			return "", ErrBadRef
		}
	}
	return name, nil
}

func writeItems(ctx context.Context, tx *sql.Tx, id int64, items []PlayedItem) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM played_songs WHERE played_id = ?`, id); err != nil {
		return err
	}
	for i, it := range items {
		var capo any
		if it.Capo != nil {
			capo = *it.Capo
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO played_songs(played_id, pos, song_id, revision_id, title, artist, key, transpose, capo, encore)
			VALUES (?,?,?,?,?,?,?,?,?,?)`, id, i, it.Song, nullable(it.Revision), it.Title, it.Artist, it.Key, it.Transpose, capo, it.Encore); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) CreatePlayed(ctx context.Context, m Member, p Played) (Played, error) {
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Played{}, err
	}
	defer tx.Rollback()
	name, err := refs(ctx, tx, ws, p)
	if err != nil {
		return Played{}, err
	}
	p.SetlistName = name
	if err := freeze(ctx, tx, ws, p.Items, nil); err != nil {
		return Played{}, err
	}
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO played(workspace_id, day, kind, place, note, setlist_id, setlist_name, event_id, created_by, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)`, ws, p.Day, p.Kind, p.Place, p.Note, nullable(p.Setlist), p.SetlistName, nullable(p.Event), m.ID, t, t)
	if err != nil {
		return Played{}, err
	}
	id, _ := res.LastInsertId()
	if err := writeItems(ctx, tx, id, p.Items); err != nil {
		return Played{}, err
	}
	if err := tx.Commit(); err != nil {
		return Played{}, err
	}
	return s.PlayedEntry(ctx, ws, id)
}

// UpdatePlayed saves only on the current rev (else ErrStale with the current
// entry). Songs already in the entry keep their frozen snapshot, and so does
// the setlist name while the entry points at the same setlist.
func (s *Store) UpdatePlayed(ctx context.Context, m Member, baseRev int64, p Played) (Played, error) {
	ws := m.Workspace.ID
	cur, err := s.PlayedEntry(ctx, ws, p.ID)
	if err != nil {
		return Played{}, err
	}
	if cur.Rev != baseRev {
		return cur, ErrStale
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Played{}, err
	}
	defer tx.Rollback()
	name, err := refs(ctx, tx, ws, p)
	if err != nil {
		return Played{}, err
	}
	if p.Setlist == cur.Setlist { // also 0 after the setlist was deleted
		name = cur.SetlistName
	}
	p.SetlistName = name
	if err := freeze(ctx, tx, ws, p.Items, cur.Items); err != nil {
		return Played{}, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE played SET day = ?, kind = ?, place = ?, note = ?, setlist_id = ?, setlist_name = ?, event_id = ?,
		rev = rev + 1, updated_at = ? WHERE workspace_id = ? AND id = ? AND rev = ?`,
		p.Day, p.Kind, p.Place, p.Note, nullable(p.Setlist), p.SetlistName, nullable(p.Event), now(), ws, p.ID, baseRev)
	if err != nil {
		return Played{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		tx.Rollback()
		cur, err := s.PlayedEntry(ctx, ws, p.ID)
		if err != nil {
			return Played{}, err
		}
		return cur, ErrStale
	}
	if err := writeItems(ctx, tx, p.ID, p.Items); err != nil {
		return Played{}, err
	}
	if err := tx.Commit(); err != nil {
		return Played{}, err
	}
	return s.PlayedEntry(ctx, ws, p.ID)
}

func (s *Store) DeletePlayed(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM played WHERE workspace_id = ? AND id = ?`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
