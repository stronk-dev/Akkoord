package store

import (
	"context"
	"database/sql"
	"errors"
)

// ErrConflict: the request is valid but refers to things that don't fit
// together (e.g. merging members of different bands).
var ErrConflict = errors.New("conflict")

// PlanMember is a band member as the planner sees them.
type PlanMember struct {
	ID    int64    `json:"id"`
	Name  string   `json:"name"`
	Roles []string `json:"roles"`
}

type Availability struct {
	Member int64  `json:"member"`
	Day    string `json:"day"`
	Part   string `json:"part"`
	Answer string `json:"answer"`
}

type Event struct {
	ID          int64  `json:"id"`
	Day         string `json:"day"`
	Part        string `json:"part"`
	Kind        string `json:"kind"`
	Start       string `json:"start"`
	Place       string `json:"place"`
	Note        string `json:"note"`
	Setlist     int64  `json:"setlist,omitempty"`
	SetlistName string `json:"setlist_name,omitempty"`
	CreatedBy   string `json:"created_by"`
	Rev         int64  `json:"rev"`
	UpdatedAt   int64  `json:"updated_at"`
}

// Planner is everything the planner view needs for a date range.
type Planner struct {
	Members      []PlanMember   `json:"members"`
	Required     []string       `json:"required"`
	Availability []Availability `json:"availability"`
	Events       []Event        `json:"events"`
	Feed         bool           `json:"feed"`
}

func column(ctx context.Context, db *sql.DB, q string, args ...any) ([]string, error) {
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (s *Store) Planner(ctx context.Context, ws int64, from, to string) (Planner, error) {
	p := Planner{Members: []PlanMember{}, Availability: []Availability{}}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, display_name FROM members WHERE workspace_id = ? AND removed_at IS NULL ORDER BY id`, ws)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		m := PlanMember{Roles: []string{}}
		if err := rows.Scan(&m.ID, &m.Name); err != nil {
			rows.Close()
			return p, err
		}
		p.Members = append(p.Members, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return p, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT r.member_id, r.role FROM member_roles r JOIN members m ON m.id = r.member_id
		WHERE m.workspace_id = ? AND m.removed_at IS NULL ORDER BY r.role`, ws)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var id int64
		var role string
		if err := rows.Scan(&id, &role); err != nil {
			rows.Close()
			return p, err
		}
		for i := range p.Members {
			if p.Members[i].ID == id {
				p.Members[i].Roles = append(p.Members[i].Roles, role)
			}
		}
	}
	rows.Close()
	if p.Required, err = column(ctx, s.DB, `SELECT role FROM required_roles WHERE workspace_id = ? ORDER BY role`, ws); err != nil {
		return p, err
	}
	rows, err = s.DB.QueryContext(ctx, `SELECT a.member_id, a.day, a.part, a.answer FROM availability a JOIN members m ON m.id = a.member_id
		WHERE a.workspace_id = ? AND m.workspace_id = a.workspace_id AND m.removed_at IS NULL AND a.day BETWEEN ? AND ? ORDER BY a.day, a.part, a.member_id`, ws, from, to)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var a Availability
		if err := rows.Scan(&a.Member, &a.Day, &a.Part, &a.Answer); err != nil {
			rows.Close()
			return p, err
		}
		p.Availability = append(p.Availability, a)
	}
	rows.Close()
	if p.Events, err = s.events(ctx, `e.workspace_id = ? AND e.day BETWEEN ? AND ?`, ws, from, to); err != nil {
		return p, err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM calendar_feeds WHERE workspace_id = ?)`, ws).Scan(&p.Feed)
	return p, err
}

// SetAvailability stores a member's answer; answer "" clears it.
func (s *Store) SetAvailability(ctx context.Context, m Member, day, part, answer string) error {
	if answer == "" {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM availability WHERE member_id = ? AND day = ? AND part = ?`, m.ID, day, part)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at) VALUES (?,?,?,?,?,?)
		ON CONFLICT(member_id, day, part) DO UPDATE SET answer = excluded.answer, updated_at = excluded.updated_at`,
		m.Workspace.ID, m.ID, day, part, answer, now())
	return err
}

func (s *Store) replaceRoles(ctx context.Context, del, ins string, key int64, roles []string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, del, key); err != nil {
		return err
	}
	for _, r := range roles {
		if _, err := tx.ExecContext(ctx, ins, key, r); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) SetMemberRoles(ctx context.Context, memberID int64, roles []string) error {
	return s.replaceRoles(ctx, `DELETE FROM member_roles WHERE member_id = ?`,
		`INSERT OR IGNORE INTO member_roles(member_id, role) VALUES (?,?)`, memberID, roles)
}

func (s *Store) SetRequiredRoles(ctx context.Context, ws int64, roles []string) error {
	return s.replaceRoles(ctx, `DELETE FROM required_roles WHERE workspace_id = ?`,
		`INSERT OR IGNORE INTO required_roles(workspace_id, role) VALUES (?,?)`, ws, roles)
}

// ---------- events ----------

func (s *Store) events(ctx context.Context, where string, args ...any) ([]Event, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.day, e.part, e.kind, coalesce(e.start, ''), e.place, e.note,
		coalesce(e.setlist_id, 0), coalesce(l.name, ''), coalesce(c.display_name, ''), e.rev, e.updated_at
		FROM events e LEFT JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		LEFT JOIN members c ON c.id = e.created_by
		WHERE `+where+` ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Event{}
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.ID, &e.Day, &e.Part, &e.Kind, &e.Start, &e.Place, &e.Note, &e.Setlist, &e.SetlistName, &e.CreatedBy, &e.Rev, &e.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (s *Store) Event(ctx context.Context, ws, id int64) (Event, error) {
	es, err := s.events(ctx, `e.workspace_id = ? AND e.id = ?`, ws, id)
	if err != nil {
		return Event{}, err
	}
	if len(es) == 0 {
		return Event{}, ErrNotFound
	}
	return es[0], nil
}

// AllEvents lists a band's events from a day on (the calendar feed).
func (s *Store) AllEvents(ctx context.Context, ws int64, from string) ([]Event, error) {
	return s.events(ctx, `e.workspace_id = ? AND e.day >= ?`, ws, from)
}

func nullable[T comparable](v T) any {
	var zero T
	if v == zero {
		return nil
	}
	return v
}

// checkSetlist: a linked setlist must belong to the same band.
func (s *Store) checkSetlist(ctx context.Context, ws, id int64) error {
	if id == 0 {
		return nil
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM setlists WHERE id = ? AND workspace_id = ?)`, id, ws).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

func (s *Store) CreateEvent(ctx context.Context, m Member, e Event) (Event, error) {
	if err := s.checkSetlist(ctx, m.Workspace.ID, e.Setlist); err != nil {
		return Event{}, err
	}
	t := now()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO events(workspace_id, day, part, kind, start, place, note, setlist_id, created_by, updated_by, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, e.Day, e.Part, e.Kind, nullable(e.Start), e.Place, e.Note, nullable(e.Setlist), m.ID, m.ID, t, t)
	if err != nil {
		return Event{}, err
	}
	id, _ := res.LastInsertId()
	return s.Event(ctx, m.Workspace.ID, id)
}

// UpdateEvent saves only on the current rev; otherwise ErrStale with the current event.
func (s *Store) UpdateEvent(ctx context.Context, m Member, baseRev int64, e Event) (Event, error) {
	if err := s.checkSetlist(ctx, m.Workspace.ID, e.Setlist); err != nil {
		return Event{}, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE events SET day = ?, part = ?, kind = ?, start = ?, place = ?, note = ?, setlist_id = ?,
		updated_by = ?, rev = rev + 1, updated_at = ? WHERE workspace_id = ? AND id = ? AND rev = ?`,
		e.Day, e.Part, e.Kind, nullable(e.Start), e.Place, e.Note, nullable(e.Setlist), m.ID, now(), m.Workspace.ID, e.ID, baseRev)
	if err != nil {
		return Event{}, err
	}
	cur, err := s.Event(ctx, m.Workspace.ID, e.ID)
	if err != nil {
		return Event{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return cur, ErrStale
	}
	return cur, nil
}

func (s *Store) DeleteEvent(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM events WHERE workspace_id = ? AND id = ?`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---------- calendar feed ----------

// NewFeed replaces the band's calendar feed token: old subscription URLs stop working.
func (s *Store) NewFeed(ctx context.Context, m Member) (string, error) {
	tok, h := NewToken()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM calendar_feeds WHERE workspace_id = ?`, m.Workspace.ID); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO calendar_feeds(token_hash, workspace_id, created_by) VALUES (?,?,?)`, h, m.Workspace.ID, m.ID); err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

func (s *Store) RevokeFeed(ctx context.Context, ws int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM calendar_feeds WHERE workspace_id = ?`, ws)
	return err
}

// Feed resolves a calendar token to its band.
func (s *Store) Feed(ctx context.Context, token string) (Workspace, error) {
	var w Workspace
	err := s.DB.QueryRowContext(ctx, `SELECT w.id, w.name FROM calendar_feeds f JOIN workspaces w ON w.id = f.workspace_id WHERE f.token_hash = ?`,
		HashToken(token)).Scan(&w.ID, &w.Name)
	if errors.Is(err, sql.ErrNoRows) {
		return w, ErrNotFound
	}
	return w, err
}

// ---------- merging duplicate members ----------

// MergeMember folds member `from` into member `into` (same band, both active):
// devices, availability (into's answer wins), roles (union) and authorship
// move over, then `from` is deleted.
func (s *Store) MergeMember(ctx context.Context, ws, from, into int64) error {
	if from == into {
		return ErrConflict
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE id IN (?, ?) AND workspace_id = ? AND removed_at IS NULL`, from, into, ws).Scan(&n); err != nil {
		return err
	}
	if n != 2 {
		return ErrNotFound
	}
	for _, q := range []string{
		`UPDATE sessions SET member_id = ?2 WHERE member_id = ?1`,
		`UPDATE invites SET member_id = ?2 WHERE member_id = ?1`,
		`UPDATE invites SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE revisions SET author_id = ?2 WHERE author_id = ?1`,
		`UPDATE share_links SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE join_requests SET approved_by = ?2 WHERE approved_by = ?1`,
		`UPDATE events SET created_by = ?2 WHERE created_by = ?1`,
		`UPDATE events SET updated_by = ?2 WHERE updated_by = ?1`,
		`UPDATE calendar_feeds SET created_by = ?2 WHERE created_by = ?1`,
		`INSERT OR IGNORE INTO availability(workspace_id, member_id, day, part, answer, updated_at)
			SELECT workspace_id, ?2, day, part, answer, updated_at FROM availability WHERE member_id = ?1`,
		`INSERT OR IGNORE INTO member_roles(member_id, role) SELECT ?2, role FROM member_roles WHERE member_id = ?1`,
		`DELETE FROM members WHERE id = ?1`,
	} {
		if _, err := tx.ExecContext(ctx, q, from, into); err != nil {
			return err
		}
	}
	return tx.Commit()
}
