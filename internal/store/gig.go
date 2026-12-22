package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"
)

// Gig-band gaps (docs/DESIGN.md §12): the draaiboek of a gig (event
// details), PDFs attached to a song, and the band's stage plot with its
// read-only links for the sound engineer.

// GigDetails is the draaiboek of an event. Times are HH:MM (validated by the
// server). Contact and Phone are band-internal: never in the calendar feed,
// never for aanhang, never on a stage plot link.
type GigDetails struct {
	LoadIn     string `json:"load_in,omitempty"`
	Soundcheck string `json:"soundcheck,omitempty"`
	Doors      string `json:"doors,omitempty"`
	SetStart   string `json:"set_start,omitempty"`
	SetEnd     string `json:"set_end,omitempty"` // read-only, from the band’s agreement
	Curfew     string `json:"curfew,omitempty"`
	Contact    string `json:"contact,omitempty"`
	Phone      string `json:"phone,omitempty"`
	Address    string `json:"address,omitempty"`
	Parking    string `json:"parking,omitempty"`
	Catering   string `json:"catering,omitempty"`
	Notes      string `json:"notes,omitempty"`
}

// Empty: nothing filled in.
func (d GigDetails) Empty() bool { return d == GigDetails{} }

// Public is what may leave the band (aanhang, the calendar feed): the times,
// address and parking. No contact person, phone, catering or notes.
func (d GigDetails) Public() GigDetails {
	return GigDetails{LoadIn: d.LoadIn, Soundcheck: d.Soundcheck, Doors: d.Doors, SetStart: d.SetStart, SetEnd: d.SetEnd, Curfew: d.Curfew,
		Address: d.Address, Parking: d.Parking}
}

func parseDetails(s string) *GigDetails {
	var d GigDetails
	if json.Unmarshal([]byte(s), &d) != nil || d.Empty() {
		return nil
	}
	return &d
}

func detailsJSON(d *GigDetails) string {
	if d == nil || d.Empty() {
		return "{}"
	}
	b, _ := json.Marshal(d)
	return string(b)
}

// detailsArg: nil keeps the stored details (an older client that does not
// send them); an empty object clears them.
func detailsArg(d *GigDetails) any {
	if d == nil {
		return nil
	}
	return detailsJSON(d)
}

// ---------- files attached to a song ----------

type SongFile struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Mime      string `json:"mime"`
	Size      int64  `json:"size"`
	By        string `json:"by"`
	CreatedAt int64  `json:"created_at"`
}

// MaxSongFiles per song.
const MaxSongFiles = 8

func (s *Store) AddSongFile(ctx context.Context, m Member, song int64, name, mime string, data []byte) (SongFile, error) {
	var ok bool
	var n int
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND workspace_id = ?),
		(SELECT count(*) FROM song_files WHERE song_id = ? AND workspace_id = ?)`, song, m.Workspace.ID, song, m.Workspace.ID).Scan(&ok, &n); err != nil {
		return SongFile{}, err
	}
	if !ok {
		return SongFile{}, ErrNotFound
	}
	if n >= MaxSongFiles {
		return SongFile{}, ErrConflict
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO song_files(workspace_id, song_id, name, mime, size, data, created_by) VALUES (?,?,?,?,?,?,?)`,
		m.Workspace.ID, song, name, mime, len(data), data, m.ID)
	if err != nil {
		return SongFile{}, err
	}
	id, _ := res.LastInsertId()
	return SongFile{ID: id, Name: name, Mime: mime, Size: int64(len(data)), By: m.DisplayName, CreatedAt: now()}, nil
}

// SongFiles lists a song's files; ErrNotFound when the band has no such song.
func (s *Store) SongFiles(ctx context.Context, ws, song int64) ([]SongFile, error) {
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL)`, song, ws).Scan(&ok); err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrNotFound
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT f.id, f.name, f.mime, f.size, coalesce(c.display_name, ''), f.created_at
		FROM song_files f LEFT JOIN members c ON c.id = f.created_by WHERE f.workspace_id = ? AND f.song_id = ? ORDER BY f.id`, ws, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SongFile{}
	for rows.Next() {
		var f SongFile
		if err := rows.Scan(&f.ID, &f.Name, &f.Mime, &f.Size, &f.By, &f.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *Store) SongFileData(ctx context.Context, ws, song, id int64) (SongFile, []byte, error) {
	var f SongFile
	var data []byte
	err := s.DB.QueryRowContext(ctx, `SELECT id, name, mime, size, created_at, data FROM song_files WHERE workspace_id = ? AND song_id = ? AND id = ?`,
		ws, song, id).Scan(&f.ID, &f.Name, &f.Mime, &f.Size, &f.CreatedAt, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return f, nil, ErrNotFound
	}
	return f, data, err
}

func (s *Store) DeleteSongFile(ctx context.Context, ws, song, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM song_files WHERE workspace_id = ? AND song_id = ? AND id = ?`, ws, song, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- stage plot ----------

type StagePlot struct {
	Day       string          `json:"day,omitempty"`
	Own       bool            `json:"own,omitempty"`
	BandRev   int64           `json:"band_rev,omitempty"`
	Body      json.RawMessage `json:"body"`
	Rev       int64           `json:"rev"` // 0: none saved yet
	By        string          `json:"by,omitempty"`
	UpdatedAt int64           `json:"updated_at,omitempty"`
}

func (s *Store) StagePlot(ctx context.Context, ws int64) (StagePlot, error) {
	return s.GigPlot(ctx, ws, 0)
}

// GigPlot inherits the band body until the first edit. BandRev protects
// that first edit against changes to the plan it was based on.
func (s *Store) GigPlot(ctx context.Context, ws, event int64) (StagePlot, error) {
	return gigPlot(ctx, s.DB, ws, event)
}

func gigPlot(ctx context.Context, q queryer, ws, event int64) (StagePlot, error) {
	var p StagePlot
	if event != 0 {
		err := q.QueryRowContext(ctx, `SELECT day FROM events WHERE workspace_id=? AND id=? AND kind='optreden'`, ws, event).Scan(&p.Day)
		if errors.Is(err, sql.ErrNoRows) {
			return p, ErrNotFound
		}
		if err != nil {
			return p, err
		}
	}
	var body string
	err := q.QueryRowContext(ctx, `SELECT p.body_json,p.rev,coalesce(c.display_name,''),p.updated_at,p.event_id IS NOT NULL
 FROM stage_plots p LEFT JOIN members c ON c.id=p.updated_by
 WHERE p.workspace_id=? AND (p.event_id IS NULL OR p.event_id=?)
 ORDER BY p.event_id DESC LIMIT 1`, ws, event).Scan(&body, &p.Rev, &p.By, &p.UpdatedAt, &p.Own)
	if errors.Is(err, sql.ErrNoRows) {
		p.Body = json.RawMessage(`{}`)
		return p, nil
	}
	if event != 0 && !p.Own {
		p.BandRev, p.Rev = p.Rev, 0
	}
	p.Body = json.RawMessage(body)
	return p, err
}

func (s *Store) SaveGigPlot(ctx context.Context, m Member, event, rev, bandRev int64, body []byte, reset bool) (StagePlot, error) {
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return StagePlot{}, err
	}
	defer tx.Rollback()
	p, err := gigPlot(ctx, tx, ws, event)
	if err != nil {
		return p, err
	}
	if rev != p.Rev || (!p.Own && event != 0 && bandRev != p.BandRev) {
		return p, ErrStale
	}
	if reset {
		if event == 0 || !p.Own {
			return p, ErrNotFound
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM stage_plots WHERE workspace_id=? AND event_id=?`, ws, event)
	} else {
		next := rev + 1
		// A date's first revision must be fresh even after returning to the
		// band plan and editing again. Keep it exact in a browser number.
		if event != 0 && rev == 0 {
			next = time.Now().UnixMicro()
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO stage_plots(workspace_id,event_id,body_json,updated_by,updated_at,rev)
   VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET body_json=excluded.body_json,updated_by=excluded.updated_by,updated_at=excluded.updated_at,rev=excluded.rev`,
			ws, nullable(event), string(body), m.ID, now(), next)
	}
	if err != nil {
		return p, err
	}
	p, err = gigPlot(ctx, tx, ws, event)
	if err != nil {
		return p, err
	}
	return p, tx.Commit()
}

type PlotLink struct {
	Ref       string `json:"ref"`
	By        string `json:"by"`
	CreatedAt int64  `json:"created_at"`
}

// NewPlotLink makes a read-only link to the band's stage plot.
func (s *Store) NewPlotLink(ctx context.Context, m Member) (token, ref string, err error) {
	tok, h := NewToken()
	b := make([]byte, 12)
	rand.Read(b)
	ref = hex.EncodeToString(b)
	_, err = s.DB.ExecContext(ctx, `INSERT INTO stage_plot_links(token_hash, ref, workspace_id, created_by) VALUES (?,?,?,?)`, h, ref, m.Workspace.ID, m.ID)
	return tok, ref, err
}

func (s *Store) PlotLinks(ctx context.Context, ws int64) ([]PlotLink, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT l.ref, coalesce(c.display_name, ''), l.created_at FROM stage_plot_links l
		LEFT JOIN members c ON c.id = l.created_by WHERE l.workspace_id = ? ORDER BY l.created_at, l.ref`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlotLink{}
	for rows.Next() {
		var l PlotLink
		if err := rows.Scan(&l.Ref, &l.By, &l.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func (s *Store) RevokePlotLink(ctx context.Context, ws int64, ref string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM stage_plot_links WHERE workspace_id = ? AND ref = ?`, ws, ref)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// PlotByToken resolves a stage plot link to its band and plot.
func (s *Store) PlotByToken(ctx context.Context, token string) (Workspace, StagePlot, error) {
	var w Workspace
	err := s.DB.QueryRowContext(ctx, `SELECT w.id, w.name FROM stage_plot_links l JOIN workspaces w ON w.id = l.workspace_id WHERE l.token_hash = ?`,
		HashToken(token)).Scan(&w.ID, &w.Name)
	if errors.Is(err, sql.ErrNoRows) {
		return w, StagePlot{}, ErrNotFound
	}
	if err != nil {
		return w, StagePlot{}, err
	}
	p, err := s.StagePlot(ctx, w.ID)
	return w, p, err
}
