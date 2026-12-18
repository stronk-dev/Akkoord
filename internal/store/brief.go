package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"time"
)

// Event brief links (DESIGN §13): a revocable, read-only page for one
// confirmed gig, for crew or an organiser without an account. What the page
// may show is fixed (server/brief.go); the band only ticks the optional parts.

// BriefShow: the optional parts a link shows.
type BriefShow struct {
	Contact  bool `json:"contact"`  // the draaiboek's contact person and phone
	Plot     bool `json:"plot"`     // the band's stage plot and input list
	Setlist  bool `json:"setlist"`  // the linked setlist's song titles
	Catering bool `json:"catering"` // the draaiboek's catering
}

type BriefLink struct {
	Ref       string `json:"ref"`
	By        string `json:"by"`
	CreatedAt int64  `json:"created_at"`
	BriefShow
}

// ErrNotBriefable: the event is not a confirmed gig.
var ErrNotBriefable = errors.New("not a confirmed gig")

// BriefOpen reports whether an event may be shown on a brief link on day
// today (YYYY-MM-DD): a confirmed gig, until the end of the day after it.
func BriefOpen(e Event, today string) bool {
	if e.Kind != "optreden" || e.State != "bevestigd" {
		return false
	}
	d, err := time.Parse("2006-01-02", e.Day)
	if err != nil {
		return false
	}
	return today <= BriefUntil(d)
}

// BriefUntil: the last day a brief link for a gig on day d works.
func BriefUntil(d time.Time) string { return d.AddDate(0, 0, 1).Format("2006-01-02") }

// NewBriefLink makes a brief link for a confirmed gig of the member's band.
func (s *Store) NewBriefLink(ctx context.Context, m Member, event int64, show BriefShow) (token, ref string, err error) {
	e, err := s.Event(ctx, m.Workspace.ID, event)
	if err != nil {
		return "", "", err
	}
	if e.Kind != "optreden" || e.State != "bevestigd" {
		return "", "", ErrNotBriefable
	}
	tok, h := NewToken()
	b := make([]byte, 12)
	rand.Read(b)
	ref = hex.EncodeToString(b)
	_, err = s.DB.ExecContext(ctx, `INSERT INTO event_brief_links(token_hash, ref, workspace_id, event_id, show_contact, show_plot, show_setlist, show_catering, created_by)
		VALUES (?,?,?,?,?,?,?,?,?)`, h, ref, m.Workspace.ID, event, show.Contact, show.Plot, show.Setlist, show.Catering, m.ID)
	return tok, ref, err
}

// BriefLinks lists the brief links of one event.
func (s *Store) BriefLinks(ctx context.Context, ws, event int64) ([]BriefLink, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT l.ref, coalesce(c.display_name, ''), l.created_at, l.show_contact, l.show_plot, l.show_setlist, l.show_catering
		FROM event_brief_links l LEFT JOIN members c ON c.id = l.created_by
		WHERE l.workspace_id = ? AND l.event_id = ? ORDER BY l.created_at, l.ref`, ws, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BriefLink{}
	for rows.Next() {
		var l BriefLink
		if err := rows.Scan(&l.Ref, &l.By, &l.CreatedAt, &l.Contact, &l.Plot, &l.Setlist, &l.Catering); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// RevokeBriefLink deletes a brief link of one event.
func (s *Store) RevokeBriefLink(ctx context.Context, ws, event int64, ref string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM event_brief_links WHERE workspace_id = ? AND event_id = ? AND ref = ?`, ws, event, ref)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// BriefByToken resolves a brief link to its band, event and parts. It does
// not check the event's state or day: BriefOpen does.
func (s *Store) BriefByToken(ctx context.Context, token string) (Workspace, Event, BriefShow, error) {
	var w Workspace
	var ev int64
	var show BriefShow
	err := s.DB.QueryRowContext(ctx, `SELECT w.id, w.name, l.event_id, l.show_contact, l.show_plot, l.show_setlist, l.show_catering
		FROM event_brief_links l JOIN workspaces w ON w.id = l.workspace_id WHERE l.token_hash = ?`,
		HashToken(token)).Scan(&w.ID, &w.Name, &ev, &show.Contact, &show.Plot, &show.Setlist, &show.Catering)
	if errors.Is(err, sql.ErrNoRows) {
		return w, Event{}, show, ErrNotFound
	}
	if err != nil {
		return w, Event{}, show, err
	}
	e, err := s.Event(ctx, w.ID, ev)
	return w, e, show, err
}
