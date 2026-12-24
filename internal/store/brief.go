package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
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
	Needs    bool `json:"needs"`    // what the band needs from the room: counts and kinds, never names (S87)
}

type BriefLink struct {
	Ref       string `json:"ref"`
	By        string `json:"by"`
	CreatedAt int64  `json:"created_at"`
	BriefShow
	BriefPerson
	// Answer: the person's reply on the page: "ja", "nee" or "" (not yet).
	Answer string `json:"answer,omitempty"`
}

// BriefPerson: the one person a personal gig brief is for (migration 0204).
// Member is 0 for someone outside the band, named by Name. Role is the part
// as tapped in the line-up; Fee the offer in cents typed on the link.
type BriefPerson struct {
	Member int64  `json:"member,omitempty"`
	Name   string `json:"person,omitempty"`
	Role   string `json:"role,omitempty"`
	Fee    int64  `json:"fee,omitempty"`
	// Lyrics: a lid ticked *Met echte tekst* for this one person's link
	// (W85, AGENTS.md rule 1): the page shows the real song text, not scat.
	// Never set on a link without a person.
	Lyrics bool `json:"lyrics,omitempty"`
}

// Personal: the link is for one person (a name is always set on one).
func (p BriefPerson) Personal() bool { return p.Name != "" }

// BriefFeeMax: the highest fee a link may carry, in cents (as invaller requests).
const BriefFeeMax = 10_000_000

// ErrNotBriefable: the event is not a confirmed gig (or, for one person's
// link, a confirmed rehearsal).
var ErrNotBriefable = errors.New("not a confirmed gig")

// Briefable: a confirmed gig gets every kind of brief link; a confirmed
// rehearsal only one person's own (W33: the personal briefing for a
// rehearsal; a rehearsal has no crew or room to brief).
func Briefable(e Event, personal bool) bool {
	return e.State == "bevestigd" && (e.Kind == "optreden" || personal && e.Kind == "repetitie")
}

// BriefOpen reports whether an event may be shown on a brief link on day
// today (YYYY-MM-DD): Briefable, until the end of the day after it.
func BriefOpen(e Event, personal bool, today string) bool {
	if !Briefable(e, personal) {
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

// ErrBriefPerson: a personal link for a member outside the band, or without a name.
var ErrBriefPerson = errors.New("invalid brief person")

// NewBriefLink makes a brief link for a confirmed gig of the member's band.
// With a person it is that person's own link: one per person and gig, so a
// new one replaces (revokes) the older one for the same member or name.
func (s *Store) NewBriefLink(ctx context.Context, m Member, event int64, show BriefShow, p BriefPerson) (token, ref string, err error) {
	e, err := s.Event(ctx, m.Workspace.ID, event)
	if err != nil {
		return "", "", err
	}
	// A member's link gets its name below; it is one person's link already.
	if !Briefable(e, p.Member != 0 || p.Personal()) {
		return "", "", ErrNotBriefable
	}
	if p.Member != 0 {
		var name string
		err := s.DB.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, p.Member, m.Workspace.ID).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return "", "", ErrBriefPerson
		}
		if err != nil {
			return "", "", err
		}
		if p.Name == "" {
			p.Name = name
		}
	}
	if p.Fee < 0 || p.Fee > BriefFeeMax || (p.Member != 0 || p.Fee != 0 || p.Role != "") && p.Name == "" {
		return "", "", ErrBriefPerson
	}
	tok, h := NewToken()
	b := make([]byte, 12)
	rand.Read(b)
	ref = hex.EncodeToString(b)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback()
	if !p.Personal() {
		p.Lyrics = false // the real text only ever goes to one named person
	}
	if p.Personal() {
		show = BriefShow{Contact: true, Setlist: true, Catering: true}
		if _, err := tx.ExecContext(ctx, `DELETE FROM event_brief_links WHERE workspace_id = ? AND event_id = ? AND person != ''
			AND (?3 != 0 AND member_id = ?3 OR ?3 = 0 AND member_id IS NULL AND lower(person) = lower(?4))`, m.Workspace.ID, event, p.Member, p.Name); err != nil {
			return "", "", err
		}
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO event_brief_links(token_hash, ref, workspace_id, event_id, show_contact, show_plot, show_setlist, show_catering, show_needs, created_by, member_id, person, role, fee, lyrics)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, h, ref, m.Workspace.ID, event, show.Contact, show.Plot, show.Setlist, show.Catering, show.Needs, m.ID, nullable(p.Member), p.Name, p.Role, p.Fee, p.Lyrics)
	if err != nil {
		return "", "", err
	}
	return tok, ref, tx.Commit()
}

// BriefLinks lists the brief links of one event.
func (s *Store) BriefLinks(ctx context.Context, ws, event int64) ([]BriefLink, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT l.ref, coalesce(c.display_name, ''), l.created_at, l.show_contact, l.show_plot, l.show_setlist, l.show_catering, l.show_needs,
		coalesce(l.member_id, 0), l.person, l.role, l.fee, l.lyrics, l.answer
		FROM event_brief_links l LEFT JOIN members c ON c.id = l.created_by
		WHERE l.workspace_id = ? AND l.event_id = ? ORDER BY l.created_at, l.ref`, ws, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BriefLink{}
	for rows.Next() {
		var l BriefLink
		if err := rows.Scan(&l.Ref, &l.By, &l.CreatedAt, &l.Contact, &l.Plot, &l.Setlist, &l.Catering, &l.Needs, &l.Member, &l.Name, &l.Role, &l.Fee, &l.Lyrics, &l.Answer); err != nil {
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

// Brief is a brief link as its public page reads it.
type Brief struct {
	Ref string
	BriefShow
	BriefPerson
	// MemberFee: the member's invaller fee for this gig (event_invaller_fees), 0 if none.
	MemberFee int64
	Answer    string
	By        int64 // who made the link (0: gone)
	Band      int64 // the band's workspace id
	CreatedAt int64 // unix s: what changed after this is "gewijzigd" on the page (S87)
}

// BriefByToken resolves a brief link to its band, event and parts. It does
// not check the event's state or day: BriefOpen does. A personal link of a
// member who left the band is not found.
func (s *Store) BriefByToken(ctx context.Context, token string) (Workspace, Event, Brief, error) {
	var w Workspace
	var ev int64
	var b Brief
	var gone bool
	err := s.DB.QueryRowContext(ctx, `SELECT w.id, w.name, l.event_id, l.ref, l.show_contact, l.show_plot, l.show_setlist, l.show_catering, l.show_needs,
		coalesce(l.member_id, 0), l.person, l.role, l.fee, l.lyrics AND l.person != '', coalesce(f.fee, 0), l.answer, coalesce(l.created_by, 0), l.created_at,
		l.member_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM members m WHERE m.id = l.member_id AND m.removed_at IS NULL)
		FROM event_brief_links l JOIN workspaces w ON w.id = l.workspace_id
		LEFT JOIN event_invaller_fees f ON f.event_id = l.event_id AND f.member_id = l.member_id
		WHERE l.token_hash = ?`,
		HashToken(token)).Scan(&w.ID, &w.Name, &ev, &b.Ref, &b.Contact, &b.Plot, &b.Setlist, &b.Catering, &b.Needs, &b.Member, &b.Name, &b.Role, &b.Fee, &b.Lyrics, &b.MemberFee, &b.Answer, &b.By, &b.CreatedAt, &gone)
	if errors.Is(err, sql.ErrNoRows) || gone {
		return w, Event{}, b, ErrNotFound
	}
	if err != nil {
		return w, Event{}, b, err
	}
	b.Band = w.ID
	e, err := s.Event(ctx, w.ID, ev)
	return w, e, b, err
}

// GigChange: what changed on a gig after a moment (S87): the last day it
// changed and which parts ("set", "tijden"), from the event's own stamps
// (migration 0264: triggers on the event and its setlist).
type GigChange struct {
	At    int64    // unix s of the newest change after since; 0: nothing changed
	Parts []string // "set" and/or "tijden", in that order
}

// GigChanges reads what changed on a gig after since (unix s). withSet
// false leaves the set out (a link that does not show it).
func (s *Store) GigChanges(ctx context.Context, ws, event, since int64, withSet bool) (GigChange, error) {
	var set, times int64
	err := s.DB.QueryRowContext(ctx, `SELECT set_changed_at, times_changed_at FROM events WHERE workspace_id = ? AND id = ?`, ws, event).Scan(&set, &times)
	if errors.Is(err, sql.ErrNoRows) {
		return GigChange{}, ErrNotFound
	}
	if err != nil {
		return GigChange{}, err
	}
	var c GigChange
	if withSet && set > since {
		c.Parts, c.At = append(c.Parts, "set"), set
	}
	if times > since {
		c.Parts, c.At = append(c.Parts, "tijden"), max(c.At, times)
	}
	return c, nil
}

// ErrBriefClosed: the gig of a brief can no longer be answered (it was played).
var ErrBriefClosed = errors.New("brief closed")

// AnswerBrief stores the reply of the person a personal brief is for, on
// day today: "ja" (Ik speel mee) or "nee" (Toch niet), until the gig's day.
// The token is the authority. A member's own link also gives that member's
// answer for the gig's date (kan or niet), as if they answered in the app.
// changed is false when the same answer was given before (idempotent).
func (s *Store) AnswerBrief(ctx context.Context, token, answer, today string) (b Brief, e Event, changed bool, err error) {
	if answer != "ja" && answer != "nee" {
		return b, e, false, ErrBriefPerson
	}
	var w Workspace
	w, e, b, err = s.BriefByToken(ctx, token)
	if err != nil {
		return b, e, false, err
	}
	if !b.Personal() {
		return b, e, false, ErrNotFound
	}
	if !BriefOpen(e, true, today) || e.Day < today {
		return b, e, false, ErrBriefClosed
	}
	if b.Member != 0 {
		m, err := s.MemberByID(ctx, w.ID, b.Member)
		if err != nil {
			return b, e, false, err
		}
		if err := s.SetAvailability(ctx, m, e.Day, e.Part, map[string]string{"ja": "kan", "nee": "niet"}[answer]); err != nil {
			return b, e, false, err
		}
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE event_brief_links SET answer = ? WHERE token_hash = ? AND answer != ?`, answer, HashToken(token), answer)
	if err != nil {
		return b, e, false, err
	}
	n, _ := res.RowsAffected()
	b.Answer = answer
	return b, e, n > 0, nil
}

// NotifyBriefAnswer tells whoever made a personal brief link (a lid, in the
// bell) that its person said they play along (what "playing") or not
// ("notplaying"). The name typed on the link is the subject.
func (s *Store) NotifyBriefAnswer(ctx context.Context, b Brief, e Event) []int64 {
	if b.By == 0 {
		return nil
	}
	what := map[string]string{"ja": "playing", "nee": "notplaying"}[b.Answer]
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, event_id, day, what, created_at)
		SELECT id, 'event', ?, ?, ?, ? FROM members WHERE id = ? AND removed_at IS NULL`,
		e.ID, e.Day, what+":"+e.Kind+":"+b.Name, nowMS(), b.By); err != nil {
		return nil
	}
	s.noticed(0, b.By, 0)
	return []int64{b.By}
}

// BriefFees: the invaller fees of one gig per member (event_invaller_fees),
// for prefilling a personal link's fee. A lid's view only.
func (s *Store) BriefFees(ctx context.Context, ws, event int64) (map[int64]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT f.member_id, f.fee FROM event_invaller_fees f JOIN events e ON e.id = f.event_id
		WHERE e.workspace_id = ? AND e.id = ?`, ws, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]int64{}
	for rows.Next() {
		var m, fee int64
		if err := rows.Scan(&m, &fee); err != nil {
			return nil, err
		}
		out[m] = fee
	}
	return out, rows.Err()
}

// SweepBriefLinks deletes personal brief links once they stopped working
// (after the day following their gig, or the gig is gone or cancelled):
// the name and fee of someone outside the band are kept no longer than the link.
func (s *Store) SweepBriefLinks(ctx context.Context, today string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM event_brief_links WHERE person != '' AND event_id IN (
		SELECT id FROM events WHERE date(day, '+1 day') < ? OR state = 'geschrapt')`, today)
	return err
}

// BriefRef: the band's reference take of one song as a personal brief may
// play it: a chapter of a recording the whole band sees.
type BriefRef struct {
	Recording int64
	Chapter   string
}

// BriefRefs: the reference takes of songs that a personal brief may carry:
// only what an invaller of the band would hear (a complete, band-wide
// recording; never a private round, a helper's or a release master).
func (s *Store) BriefRefs(ctx context.Context, ws int64, songs []int64) (map[int64]BriefRef, error) {
	out := map[int64]BriefRef{}
	if len(songs) == 0 {
		return out, nil
	}
	args := []any{ws}
	for _, id := range songs {
		args = append(args, id)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT x.song_id, x.recording_id, x.chapter
		FROM song_refs x JOIN recordings r ON r.id = x.recording_id AND r.workspace_id = x.workspace_id
		WHERE x.workspace_id = ? AND r.parent_id IS NULL AND r.state != 'uploading' AND r.visibility = 'band' AND r.release_master = 0
		AND EXISTS (SELECT 1 FROM json_each(r.chapters_json) j WHERE json_extract(j.value,'$.song') = x.song_id
		  AND (x.chapter = '' OR json_extract(j.value,'$.id') = x.chapter))
		AND x.song_id IN (`+strings.TrimSuffix(strings.Repeat("?,", len(songs)), ",")+`)`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var song int64
		var x BriefRef
		if err := rows.Scan(&song, &x.Recording, &x.Chapter); err != nil {
			return nil, err
		}
		out[song] = x
	}
	return out, rows.Err()
}
