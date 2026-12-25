package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Setlist is an ordered list of songs and breaks. Body is validated JSON
// ({"date","place","items":[...]}) owned by the server package.
type Setlist struct {
	ID        int64           `json:"id"`
	Name      string          `json:"name"`
	Rev       int64           `json:"rev"`
	Body      json.RawMessage `json:"body"`
	UpdatedAt int64           `json:"updated_at"`
}

func scanSetlist(row interface{ Scan(...any) error }) (Setlist, error) {
	var sl Setlist
	var body string
	err := row.Scan(&sl.ID, &sl.Name, &sl.Rev, &body, &sl.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return sl, ErrNotFound
	}
	sl.Body = json.RawMessage(body)
	return sl, err
}

func (s *Store) Setlists(ctx context.Context, workspaceID int64) ([]Setlist, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT id, name, rev, body_json, updated_at FROM setlists WHERE workspace_id = ? ORDER BY updated_at DESC, id DESC`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Setlist{}
	for rows.Next() {
		sl, err := scanSetlist(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, sl)
	}
	return out, rows.Err()
}

// UpcomingSet is a pedal suggestion. Only a tap loads the songs, and only
// if the offered revision is still current.
type UpcomingSet struct {
	ID   int64  `json:"id"`
	Rev  int64  `json:"rev"`
	Date string `json:"date"`
}

// NextPlayableSet uses a linked appointment's actual day, or the date on
// the set itself if unlinked. Never revive a cancelled gig via its set date.
func (s *Store) NextPlayableSet(ctx context.Context, workspaceID int64, today string) (*UpcomingSet, error) {
	var v UpcomingSet
	err := s.DB.QueryRowContext(ctx, `SELECT l.id, l.rev, coalesce(e.day, json_extract(l.body_json, '$.date')) AS due
		FROM setlists l LEFT JOIN events e ON e.workspace_id=l.workspace_id AND e.setlist_id=l.id
		WHERE l.workspace_id=? AND (e.id IS NULL OR e.state<>'geschrapt')
		  AND coalesce(e.day, json_extract(l.body_json, '$.date')) >= ?
		  AND EXISTS (SELECT 1 FROM json_each(l.body_json, '$.items') i WHERE json_extract(i.value, '$.song') > 0)
		ORDER BY due, e.part='avond', e.start, l.updated_at DESC, l.id DESC LIMIT 1`, workspaceID, today).
		Scan(&v.ID, &v.Rev, &v.Date)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &v, err
}

// SetlistVersionNames resolves a single set in one query. A fixed entry is
// indexed by the version id, an entry following the band by the song id.
// Names belong to this particular read and never enter the saved set body.
func (s *Store) SetlistVersionNames(ctx context.Context, ws int64, body json.RawMessage) (map[int64]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT coalesce(nullif(json_extract(i.value,'$.version'),0),r.id), v.version_name
		FROM json_each(?, '$.items') i
		JOIN songs r ON r.id=json_extract(i.value,'$.song') AND r.workspace_id=? AND r.deleted_at IS NULL
		JOIN songs v ON v.id=coalesce(nullif(json_extract(i.value,'$.version'),0),r.band_row)
			AND v.workspace_id=r.workspace_id AND v.version_of=r.id AND v.deleted_at IS NULL`, string(body), ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	names := make(map[int64]string)
	for rows.Next() {
		var id int64
		var name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		names[id] = name
	}
	return names, rows.Err()
}

// SetlistSources reads each referenced current revision once, including pinned
// versions. The caller derives timing metadata without sending song text.
func (s *Store) SetlistSources(ctx context.Context, workspaceID int64, ids []int64, visit func(int64, string)) error {
	if len(ids) == 0 {
		return nil
	}
	selected, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id,r.body FROM songs s
 JOIN revisions r ON r.id=s.head_revision_id
 WHERE s.workspace_id=? AND s.deleted_at IS NULL AND s.id IN (SELECT value FROM json_each(?))`, workspaceID, string(selected))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var body string
		if err := rows.Scan(&id, &body); err != nil {
			return err
		}
		visit(id, body)
	}
	return rows.Err()
}

func (s *Store) Setlist(ctx context.Context, workspaceID, id int64) (Setlist, error) {
	return scanSetlist(s.DB.QueryRowContext(ctx,
		`SELECT id, name, rev, body_json, updated_at FROM setlists WHERE workspace_id = ? AND id = ?`, workspaceID, id))
}

func (s *Store) CreateSetlist(ctx context.Context, workspaceID int64, name string, body []byte) (Setlist, error) {
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx,
		`INSERT INTO setlists(workspace_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?)`,
		workspaceID, name, string(body), t, t)
	if err != nil {
		return Setlist{}, err
	}
	id, _ := res.LastInsertId()
	return Setlist{ID: id, Name: name, Rev: 1, Body: body, UpdatedAt: t}, nil
}

// UpdateSetlist saves only on the current rev; otherwise ErrStale with the current list.
func (s *Store) UpdateSetlist(ctx context.Context, workspaceID, id, baseRev int64, name string, body []byte) (Setlist, error) {
	t := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx, `
		UPDATE setlists SET name = ?, body_json = ?, rev = rev + 1, updated_at = ?
		WHERE workspace_id = ? AND id = ? AND rev = ?`, name, string(body), t, workspaceID, id, baseRev)
	if err != nil {
		return Setlist{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		cur, err := s.Setlist(ctx, workspaceID, id)
		if err != nil {
			return Setlist{}, err
		}
		return cur, ErrStale
	}
	return Setlist{ID: id, Name: name, Rev: baseRev + 1, Body: body, UpdatedAt: t}, nil
}

// DeleteSetlist deletes a setlist and its share links; ErrNotFound when the
// band has no such setlist.
func (s *Store) DeleteSetlist(ctx context.Context, workspaceID, id int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `DELETE FROM setlists WHERE workspace_id = ? AND id = ?`, workspaceID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM share_links WHERE workspace_id = ? AND kind = 'setlist' AND target_id = ?`, workspaceID, id); err != nil {
		return err
	}
	return tx.Commit()
}

// SetGig is an appointment a set belongs to (events.setlist_id), the one
// home of the gig's day and place (S52). Cancelled appointments are left out.
type SetGig struct {
	ID    int64  `json:"id"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Kind  string `json:"kind"`
	Start string `json:"start,omitempty"`
	Place string `json:"place,omitempty"`
	State string `json:"state"`
}

// SetGigs maps each set of the band to the appointments linked to it, by day.
// one = 0 reads every set; otherwise only that set.
func (s *Store) SetGigs(ctx context.Context, workspaceID, one int64) (map[int64][]SetGig, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT setlist_id, id, day, part, kind, coalesce(start, ''), coalesce(place, ''), state
		FROM events WHERE workspace_id = ? AND setlist_id IS NOT NULL AND state <> 'geschrapt' AND (? = 0 OR setlist_id = ?)
		ORDER BY day, part = 'avond', start, id`, workspaceID, one, one)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]SetGig{}
	for rows.Next() {
		var set int64
		var g SetGig
		if err := rows.Scan(&set, &g.ID, &g.Day, &g.Part, &g.Kind, &g.Start, &g.Place, &g.State); err != nil {
			return nil, err
		}
		out[set] = append(out[set], g)
	}
	return out, rows.Err()
}

// querier reads and writes inside a transaction or on the database.
type querier interface {
	execer
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// CopySetlist makes a new set from one of the band's sets (Kopie als nieuwe
// set, Begin met de vorige set; M19): its order, breaks, medleys, keys and
// targets under name (empty: the same name). The evening's own reserve
// changes (Alleen vanavond, Niet vanavond) stay with the evening they were
// made for.
func (s *Store) CopySetlist(ctx context.Context, workspaceID, id int64, name string) (Setlist, error) {
	nid, err := copySet(ctx, s.DB, workspaceID, id, name)
	if err != nil {
		return Setlist{}, err
	}
	return s.Setlist(ctx, workspaceID, nid)
}

func copySet(ctx context.Context, db querier, workspaceID, id int64, name string) (int64, error) {
	var old, body string
	err := db.QueryRowContext(ctx, `SELECT name, body_json FROM setlists WHERE workspace_id = ? AND id = ?`, workspaceID, id).Scan(&old, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	if name == "" {
		name = old
	}
	var b map[string]json.RawMessage
	if json.Unmarshal([]byte(body), &b) == nil && b["reserve"] != nil {
		delete(b, "reserve")
		if out, err := json.Marshal(b); err == nil {
			body = string(out)
		}
	}
	t := time.Now().Unix()
	res, err := db.ExecContext(ctx, `INSERT INTO setlists(workspace_id, name, body_json, created_at, updated_at) VALUES (?,?,?,?,?)`, workspaceID, name, body, t, t)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// ownSet is the set appointment event may link (one set per gig, A2 R1-1):
// id itself while no other appointment holds it, else a copy. The copy keeps
// the set's name; the set picker and Setlijsten tell them apart by date.
func ownSet(ctx context.Context, db querier, workspaceID, event, id int64) (int64, error) {
	if id == 0 {
		return 0, nil
	}
	var held bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE setlist_id = ? AND id <> ?)`, id, event).Scan(&held); err != nil || !held {
		return id, err
	}
	return copySet(ctx, db, workspaceID, id, "")
}
