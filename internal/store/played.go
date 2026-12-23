package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// ErrBadRef: a played entry names a song, setlist or event the band doesn't have.
var ErrBadRef = errors.New("unknown song, setlist or event")

// ErrPlayedExists: a planner event already has its played entry (one per event).
var ErrPlayedExists = errors.New("this event already has a played entry")

// Performance is a deliberate band observation for one occurrence. Nothing
// from a private note, setlist instruction or take review is imported.
// The former energy field (rustig/stevig/voluit) is gone: its column stays
// empty and an old client's "energy" is ignored on decode.
type Performance struct {
	Note  string `json:"note,omitempty"`
	Segue string `json:"segue,omitempty"` // transition to the following occurrence
}

// PlayedItem is one song as it was played. Title, artist, key and revision
// are frozen when the song first enters the entry. Song 0 is a song that is
// not a band song ("los nummer"), logged by its title only.
type PlayedItem struct {
	Song      int64  `json:"song"`
	Revision  int64  `json:"revision,omitempty"`
	Title     string `json:"title"`
	Artist    string `json:"artist,omitempty"`
	Key       string `json:"key,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	Capo      *int   `json:"capo,omitempty"`
	// Version: the song version played (migration 0049); a new entry gets
	// the Bandversie of that moment.
	Version int64 `json:"version,omitempty"`
	// Take: the band's published take of this song from that night (a
	// recording id), derived on read from the recordings the whole band sees
	// (playednight.go). Never stored.
	Take        int64       `json:"take,omitempty"`
	Performance Performance `json:"performance,omitzero"`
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
	// Auto: the songs come from the night's recordings and follow them
	// (playednight.go); false once someone edited the list by hand.
	Auto bool `json:"auto"`
	// Recorded: how many songs the night's band recordings hold (event
	// entries only), so the app can offer "Terug naar opname".
	Recorded int `json:"recorded"`
}

// PlayedFilter narrows the log: entries that contain Song, within [From, To],
// or the entry of one planner event. Entries without songs (a night taken
// out of the log by hand) are only listed for their event.
type PlayedFilter struct {
	Song, Event int64
	From, To    string
}

// PlayedLog lists a band's entries, newest first.
func (s *Store) PlayedLog(ctx context.Context, ws int64, f PlayedFilter) ([]Played, error) {
	nights, err := s.syncNights(ctx, ws, f.Event)
	if err != nil {
		return nil, err
	}
	where, args := []string{"p.workspace_id = ?"}, []any{ws}
	if f.Event > 0 {
		where = append(where, "p.event_id = ?")
		args = append(args, f.Event)
	} else {
		where = append(where, "EXISTS (SELECT 1 FROM played_songs i WHERE i.played_id = p.id)")
	}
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
	ps, err := readPlayed(ctx, s.DB, strings.Join(where, " AND "), args...)
	if err != nil {
		return nil, err
	}
	attachTakes(ps, nights)
	return ps, nil
}

// PlayedEntry is one entry, brought up to date with its night's recordings.
func (s *Store) PlayedEntry(ctx context.Context, ws, id int64) (Played, error) {
	var ev int64
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(event_id, 0) FROM played WHERE workspace_id = ? AND id = ?`, ws, id).Scan(&ev)
	if errors.Is(err, sql.ErrNoRows) {
		return Played{}, ErrNotFound
	}
	if err != nil {
		return Played{}, err
	}
	var nights map[int64][]PlayedItem
	if ev > 0 {
		if nights, err = s.syncNights(ctx, ws, ev); err != nil {
			return Played{}, err
		}
	}
	p, err := s.playedRow(ctx, ws, id)
	if err != nil {
		return Played{}, err
	}
	ps := []Played{p}
	attachTakes(ps, nights)
	return ps[0], nil
}

// playedRow reads one entry as stored.
func (s *Store) playedRow(ctx context.Context, ws, id int64) (Played, error) {
	ps, err := readPlayed(ctx, s.DB, "p.workspace_id = ? AND p.id = ?", ws, id)
	if err != nil {
		return Played{}, err
	}
	if len(ps) == 0 {
		return Played{}, ErrNotFound
	}
	return ps[0], nil
}

func readPlayed(ctx context.Context, q queryer, where string, args ...any) ([]Played, error) {
	rows, err := q.QueryContext(ctx, `SELECT p.id, p.day, p.kind, p.place, p.note, coalesce(p.setlist_id, 0), p.setlist_name,
		coalesce(p.event_id, 0), coalesce(m.display_name, ''), p.rev, p.created_at, p.updated_at, p.auto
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
		if err := rows.Scan(&p.ID, &p.Day, &p.Kind, &p.Place, &p.Note, &p.Setlist, &p.SetlistName, &p.Event, &p.CreatedBy, &p.Rev, &p.CreatedAt, &p.UpdatedAt, &p.Auto); err != nil {
			return nil, err
		}
		p.Items = []PlayedItem{}
		idx[p.ID] = len(out)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	items, err := q.QueryContext(ctx, `SELECT i.played_id, i.song_id, coalesce(i.revision_id, 0), i.title, i.artist, i.key, i.transpose, i.capo, coalesce(i.version_id, 0), i.play_note, i.segue
		FROM played_songs i JOIN played p ON p.id = i.played_id WHERE `+where+` ORDER BY i.played_id, i.pos`, args...)
	if err != nil {
		return nil, err
	}
	defer items.Close()
	for items.Next() {
		var pid int64
		var it PlayedItem
		var capo sql.NullInt64
		if err := items.Scan(&pid, &it.Song, &it.Revision, &it.Title, &it.Artist, &it.Key, &it.Transpose, &capo, &it.Version, &it.Performance.Note, &it.Performance.Segue); err != nil {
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
// A title-only item (song 0) keeps its title and nothing else.
func freeze(ctx context.Context, tx *sql.Tx, ws int64, items []PlayedItem, prev []PlayedItem) error {
	_, err := freezeItems(ctx, tx, ws, items, prev, true)
	return err
}

// freezeItems is freeze; with strict false, songs that are gone are left
// out instead of refused (an entry derived from a recording).
func freezeItems(ctx context.Context, tx *sql.Tx, ws int64, items []PlayedItem, prev []PlayedItem, strict bool) ([]PlayedItem, error) {
	type arrangement struct{ song, version int64 }
	old := map[arrangement]PlayedItem{}
	for _, it := range prev {
		if it.Song > 0 {
			old[arrangement{it.Song, it.Version}] = it
			old[arrangement{song: it.Song}] = it
		}
	}
	out := items[:0]
	for _, it := range items {
		it.Take = 0
		if it.Song == 0 {
			it.Revision, it.Artist, it.Key = 0, "", ""
			if it.Title = strings.TrimSpace(it.Title); it.Title == "" {
				return nil, ErrBadRef
			}
			out = append(out, it)
			continue
		}
		// Repeats may use different pinned versions. A reorder must not
		// substitute the last played version's revision for every occurrence.
		o, ok := old[arrangement{it.Song, it.Version}]
		if prior, exists := old[arrangement{song: it.Song}]; !ok && exists && !isVersionOf(ctx, tx, it.Version, it.Song) {
			o, ok = prior, true
		}
		if ok {
			it.Revision, it.Title, it.Artist, it.Key = o.Revision, o.Title, o.Artist, o.Key
			it.Version = o.Version
			out = append(out, it)
			continue
		}
		var band int64
		err := tx.QueryRowContext(ctx, `SELECT title, artist, key, coalesce(head_revision_id, 0), coalesce(band_row, 0) FROM songs
			WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL AND version_of IS NULL`, ws, it.Song).Scan(&it.Title, &it.Artist, &it.Key, &it.Revision, &band)
		if err == nil && it.Version != 0 && it.Version != band {
			// A pinned version (a setlist item): its own head.
			if !isVersionOf(ctx, tx, it.Version, it.Song) {
				it.Version = band
			} else if err = tx.QueryRowContext(ctx, `SELECT coalesce(head_revision_id, 0) FROM songs WHERE id = ?`, it.Version).Scan(&it.Revision); err != nil {
				return nil, err
			}
		} else if err == nil {
			it.Version = band
		}
		if errors.Is(err, sql.ErrNoRows) {
			if strict {
				return nil, ErrBadRef
			}
			continue
		}
		if err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, nil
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
	return appendPlayedItems(ctx, tx, id, 0, items)
}

func appendPlayedItems(ctx context.Context, tx *sql.Tx, id int64, start int, items []PlayedItem) error {
	for i, it := range items {
		var capo any
		if it.Capo != nil {
			capo = *it.Capo
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO played_songs(played_id, pos, song_id, revision_id, title, artist, key, transpose, capo, version_id, play_note, segue)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, start+i, it.Song, nullable(it.Revision), it.Title, it.Artist, it.Key, it.Transpose, capo, nullable(it.Version), it.Performance.Note, it.Performance.Segue); err != nil {
			return err
		}
	}
	return nil
}

// CreatePlayed logs an entry by hand. A planner event has one entry: when it
// already has one (also one filled from its recording) the answer is
// ErrPlayedExists with that entry.
func (s *Store) CreatePlayed(ctx context.Context, m Member, p Played) (Played, error) {
	ws := m.Workspace.ID
	if p.Event > 0 {
		if cur, err := s.PlayedLog(ctx, ws, PlayedFilter{Event: p.Event}); err != nil {
			return Played{}, err
		} else if len(cur) > 0 {
			return cur[0], ErrPlayedExists
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Played{}, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `UPDATE played SET rev=rev WHERE 0`); err != nil {
		return Played{}, err
	}
	name, err := refs(ctx, tx, ws, p)
	if err != nil {
		return Played{}, err
	}
	p.SetlistName = name
	if err := freeze(ctx, tx, ws, p.Items, nil); err != nil {
		return Played{}, err
	}
	id, err := insertPlayed(ctx, tx, m, p)
	if errors.Is(err, ErrPlayedExists) {
		tx.Rollback()
		entries, err := s.PlayedLog(ctx, ws, PlayedFilter{Event: p.Event})
		if err != nil {
			return Played{}, err
		}
		if len(entries) == 0 {
			return Played{}, ErrNotFound
		}
		return entries[0], ErrPlayedExists
	}
	if err != nil {
		return Played{}, err
	}
	if err := tx.Commit(); err != nil {
		return Played{}, err
	}
	return s.PlayedEntry(ctx, ws, id)
}

// insertPlayed runs with the SQLite writer held. An event can acquire an
// entry between the first log read and a manual save from a different tab.
func insertPlayed(ctx context.Context, tx *sql.Tx, m Member, p Played) (int64, error) {
	if p.Event > 0 {
		var exists bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM played WHERE workspace_id=? AND event_id=?)`, m.Workspace.ID, p.Event).Scan(&exists); err != nil {
			return 0, err
		}
		if exists {
			return 0, ErrPlayedExists
		}
	}
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO played(workspace_id, day, kind, place, note, setlist_id, setlist_name, event_id, created_by, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, p.Day, p.Kind, p.Place, p.Note, nullable(p.Setlist), p.SetlistName, nullable(p.Event), m.ID, t, t)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	if err := syncNights(ctx, tx, m.Workspace.ID, m.ID, nightPlayed.name); err != nil {
		return 0, err
	}
	if err := writeItems(ctx, tx, id, p.Items); err != nil {
		return 0, err
	}
	return id, nil
}

// sameItems: the same songs (or titles) in the same order with the same
// transpose, capo and observations. Annotating an occurrence freezes the
// list so a retag cannot silently erase or reassign a note to another take.
func sameItems(a, b []PlayedItem) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		x, y := a[i], b[i]
		if x.Performance != y.Performance || x.Song != y.Song || x.Transpose != y.Transpose || (x.Capo == nil) != (y.Capo == nil) || (x.Capo != nil && *x.Capo != *y.Capo) ||
			(x.Song == 0 && !strings.EqualFold(strings.TrimSpace(x.Title), strings.TrimSpace(y.Title))) {
			return false
		}
	}
	return true
}

func (p Played) hasDetails() bool {
	for _, it := range p.Items {
		if it.Performance != (Performance{}) {
			return true
		}
	}
	return false
}

// UpdatePlayed saves only on the current rev (else ErrStale with the current
// entry). Songs already in the entry keep their frozen snapshot, and so does
// the setlist name while the entry points at the same setlist. A different
// list of songs is a hand edit: the entry stops following its recording.
func (s *Store) UpdatePlayed(ctx context.Context, m Member, baseRev int64, p Played, reviewed bool) (Played, error) {
	ws := m.Workspace.ID
	cur, err := s.PlayedEntry(ctx, ws, p.ID)
	if err != nil {
		return Played{}, err
	}
	// Older clients omit the per-row observations entirely. Refuse a
	// destructive legacy write until the member reloads with a current client.
	if cur.Rev != baseRev || (!reviewed && cur.hasDetails()) {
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
	auto := cur.Auto && sameItems(p.Items, cur.Items)
	res, err := tx.ExecContext(ctx, `UPDATE played SET day = ?, kind = ?, place = ?, note = ?, setlist_id = ?, setlist_name = ?, event_id = ?, auto = ?,
		rev = rev + 1, updated_at = ? WHERE workspace_id = ? AND id = ? AND rev = ?`,
		p.Day, p.Kind, p.Place, p.Note, nullable(p.Setlist), p.SetlistName, nullable(p.Event), auto, now(), ws, p.ID, baseRev)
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
	// Moved to another evening: it gets that night.
	if err := unpinNight(ctx, tx, nightPlayed, p.ID); err != nil {
		return Played{}, err
	}
	if err := syncNights(ctx, tx, ws, 0, nightPlayed.name); err != nil {
		return Played{}, err
	}
	if err := tx.Commit(); err != nil {
		return Played{}, err
	}
	return s.PlayedEntry(ctx, ws, p.ID)
}

// DeletePlayed takes an entry out of the log. An event whose recordings hold
// songs keeps an empty entry by hand instead (the night is not logged),
// otherwise the next read would fill it again; ResetPlayed brings it back.
func (s *Store) DeletePlayed(ctx context.Context, ws, id, rev int64) error {
	cur, err := s.PlayedEntry(ctx, ws, id)
	if err != nil {
		return err
	}
	if (rev != 0 || cur.hasDetails()) && rev != cur.Rev {
		return ErrStale
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var current bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM played WHERE workspace_id=? AND id=? AND rev=?)`, ws, id, cur.Rev).Scan(&current); err != nil {
		return err
	}
	if !current {
		return ErrStale
	}
	if cur.Event > 0 && cur.Recorded > 0 {
		if _, err := tx.ExecContext(ctx, `UPDATE played SET auto = 0, rev = rev + 1, updated_at = ? WHERE id = ?`, now(), id); err != nil {
			return err
		}
		if err := writeItems(ctx, tx, id, nil); err != nil {
			return err
		}
	} else if _, err := tx.ExecContext(ctx, `DELETE FROM played WHERE workspace_id = ? AND id = ?`, ws, id); err != nil {
		return err
	}
	return tx.Commit()
}

// ResetPlayed ("Terug naar opname") makes an event's entry follow its
// recordings again. When they hold no songs the entry goes (ID 0).
func (s *Store) ResetPlayed(ctx context.Context, ws, id, rev int64) (Played, error) {
	cur, err := s.playedRow(ctx, ws, id)
	if err != nil {
		return Played{}, err
	}
	if cur.Event == 0 {
		return Played{}, ErrBadRef
	}
	if (rev != 0 || cur.hasDetails()) && rev != cur.Rev {
		return Played{}, ErrStale
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE played SET auto = 1, rev = rev + 1, updated_at = ? WHERE id = ? AND workspace_id=? AND rev=?`, now(), id, ws, cur.Rev)
	if err != nil {
		return Played{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Played{}, ErrStale
	}
	p, err := s.PlayedEntry(ctx, ws, id)
	if errors.Is(err, ErrNotFound) {
		return Played{}, nil // nothing recorded: the entry went
	}
	return p, err
}

// AdoptPlayed ("Maak er een liedje van"): a title-only song of entry id
// becomes a band song (status uitzoeken, the title as its only text), and
// every title-only item of the entry with that title points at it. The
// entry keeps following its recording when it did: an unlinked segment with
// that title now counts as the song (playednight.go matches titles).
func (s *Store) AdoptPlayed(ctx context.Context, m Member, id int64, title string) (int64, Played, error) {
	ws := m.Workspace.ID
	cur, err := s.PlayedEntry(ctx, ws, id)
	if err != nil {
		return 0, Played{}, err
	}
	title = strings.TrimSpace(title)
	found := false
	for _, it := range cur.Items {
		found = found || (it.Song == 0 && strings.EqualFold(strings.TrimSpace(it.Title), title))
	}
	if !found {
		return 0, Played{}, ErrBadRef
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, Played{}, err
	}
	defer tx.Rollback()
	song, err := createSong(ctx, tx, ws, m.ID, "Title: "+title+"\n")
	if err != nil {
		return 0, Played{}, err
	}
	items := append([]PlayedItem(nil), cur.Items...)
	for i := range items {
		if items[i].Song == 0 && strings.EqualFold(strings.TrimSpace(items[i].Title), title) {
			items[i].Song = song
		}
	}
	if err := freeze(ctx, tx, ws, items, cur.Items); err != nil {
		return 0, Played{}, err
	}
	res, err := tx.ExecContext(ctx, `UPDATE played SET rev = rev + 1, updated_at = ? WHERE id = ? AND workspace_id=? AND rev=?`, now(), id, ws, cur.Rev)
	if err != nil {
		return 0, Played{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return 0, Played{}, ErrStale
	}
	if err := writeItems(ctx, tx, id, items); err != nil {
		return 0, Played{}, err
	}
	if err := tx.Commit(); err != nil {
		return 0, Played{}, err
	}
	p, err := s.PlayedEntry(ctx, ws, id)
	return song, p, err
}
