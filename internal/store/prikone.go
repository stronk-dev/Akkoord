package store

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
)

// One way to propose a date (M26; band leader, 25 Dec 2026: "Voorstel wordt
// prikken"). A lid who is not sure of one date asks the band with Datum
// prikken holding that one date; the answers are the ordinary availability
// of that day part, so nothing is lost on the way. The voorstel state stays
// for what an invaller or coach proposes (a round is the band's own) and for
// a proposal that already carries more than its date.

// bareProposal: an event that is only its date, time and place, so it can
// become a round without losing anything that hangs off it.
const bareProposal = `e.setlist_id IS NULL AND e.note = '' AND e.details IN ('{}', '') AND e.series_id IS NULL AND e.owner_account IS NULL
	AND NOT EXISTS (SELECT 1 FROM agendas x WHERE x.event_id = e.id)
	AND NOT EXISTS (SELECT 1 FROM conversations x WHERE x.event_id = e.id)
	AND NOT EXISTS (SELECT 1 FROM event_lineup x WHERE x.event_id = e.id)
	AND NOT EXISTS (SELECT 1 FROM event_needs x WHERE x.event_id = e.id)
	AND NOT EXISTS (SELECT 1 FROM social_events x WHERE x.event_id = e.id)
	AND NOT EXISTS (SELECT 1 FROM band_page_gigs x WHERE x.event_id = e.id)`

// ProposalToRound turns one bare voorstel of a lid's band into Datum
// prikken with that one date and removes the voorstel. The title is the one
// the band sees on the round's card and link page. ErrNotFound: not this
// band's or not a lid; ErrStale: the date changed meanwhile; ErrConflict:
// not a voorstel to come, or it carries more than its date.
func (s *Store) ProposalToRound(ctx context.Context, m Member, id, rev int64, title string) (Round, error) {
	if m.Tier != TierLid {
		return Round{}, ErrNotFound
	}
	var day, part, kind, start, place string
	var cur int64
	var bare bool
	err := s.DB.QueryRowContext(ctx, `SELECT e.day, e.part, e.kind, coalesce(e.start, ''), e.place, e.rev, e.state = 'voorstel' AND (`+bareProposal+`)
		FROM events e WHERE e.workspace_id = ? AND e.id = ?`, m.Workspace.ID, id).Scan(&day, &part, &kind, &start, &place, &cur, &bare)
	if errors.Is(err, sql.ErrNoRows) {
		return Round{}, ErrNotFound
	}
	if err != nil {
		return Round{}, err
	}
	if cur != rev {
		return Round{}, ErrStale
	}
	if !bare || day < roundToday() {
		return Round{}, ErrConflict
	}
	r, _, err := s.CreateRound(ctx, m, Round{Kind: kind, Title: title, Start: start, Place: place, Options: []RoundOption{{Day: day, Part: part}}})
	if err != nil {
		return Round{}, err
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM events WHERE workspace_id = ? AND id = ? AND rev = ? AND state = 'voorstel'`, m.Workspace.ID, id, rev)
	n := int64(0)
	if err == nil {
		n, _ = res.RowsAffected()
	}
	if err != nil || n == 0 {
		s.DB.ExecContext(ctx, `DELETE FROM date_rounds WHERE id = ?`, r.ID)
		if err != nil {
			return Round{}, err
		}
		return Round{}, ErrStale
	}
	return r, nil
}

// settingProposals marks that the voorstel dates of before M26 were turned
// into rounds once; the voorstel dates made later through the API stay.
const settingProposals = "m26_proposals_converted"

// ConvertProposals turns every bare voorstel to come that a lid made into a
// one-date round, once per server (M26). A proposal by an invaller or coach,
// or one with a set, a note, a conversation or a line-up, stays a voorstel.
func (s *Store) ConvertProposals(ctx context.Context, title func(kind, day string) string) (int, error) {
	if s.Setting(ctx, settingProposals) != "" {
		return 0, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.rev, e.day, e.kind, e.workspace_id, m.id, coalesce(m.display_name, '')
		FROM events e JOIN members m ON m.id = e.created_by AND m.workspace_id = e.workspace_id
		WHERE e.state = 'voorstel' AND e.day >= ? AND coalesce(m.tier, 'lid') = 'lid' AND (`+bareProposal+`)
		ORDER BY e.id`, roundToday())
	if err != nil {
		return 0, err
	}
	type prop struct {
		id, rev, ws, member int64
		day, kind, name     string
	}
	var ps []prop
	for rows.Next() {
		var p prop
		if err := rows.Scan(&p.id, &p.rev, &p.day, &p.kind, &p.ws, &p.member, &p.name); err != nil {
			rows.Close()
			return 0, err
		}
		ps = append(ps, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	n := 0
	for _, p := range ps {
		m := Member{ID: p.member, DisplayName: p.name, Workspace: Workspace{ID: p.ws}, Tier: TierLid}
		if _, err := s.ProposalToRound(ctx, m, p.id, p.rev, title(p.kind, p.day)); err != nil {
			slog.Warn("proposal to round", "event", p.id, "err", err)
			continue
		}
		n++
	}
	return n, s.setSetting(ctx, nil, settingProposals, "1")
}
