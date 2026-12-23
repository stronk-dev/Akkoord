package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"time"
)

// Walk-ins on a jam's night list (DESIGN §7.0.3, migration 0224): someone
// who walked in without signing up. The host puts them on the list with a
// name and an instrument, the rotation counts them like a confirmed player,
// and from the list the host may invite them for the next time: a musician
// invite (accountinvites.go) on the host's own quota and probation, whose
// account lands on the night's series.
//
// Only the night's hosts see walk-ins. Nobody has to clean them up: they go
// with the night, and WalkInKeepDays after it (PurgeWalkIns) at the latest.

// WalkInKeepDays: how long after the night its walk-ins are kept (the
// invite link lives 14 days; the list says who it was for meanwhile).
const WalkInKeepDays = 30

// MaxWalkIns: walk-ins on one night.
const MaxWalkIns = 60

// ErrWalkInInvited: the walk-in already has an open or used invite.
var ErrWalkInInvited = errors.New("walk-in already invited")

// WalkIn is one walk-in as the host sees it.
type WalkIn struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Instrument string `json:"instrument,omitempty"`
	Created    int64  `json:"created"`           // unix s
	Invited    int64  `json:"invited,omitempty"` // unix s: an invite link is open
	Expires    int64  `json:"expires,omitempty"` // unix s: when that link ends
	Joined     bool   `json:"joined,omitempty"`  // they made an account with it
}

// WalkIns lists a night's walk-ins in the order they came in. An invite that
// ended unused reads as none: the host may invite again.
func (s *Store) WalkIns(ctx context.Context, ev int64) ([]WalkIn, error) {
	now := s.clock()
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, w.instrument, w.created_at,
		coalesce(i.created_at, 0), coalesce(i.expires_at, 0), coalesce(i.used_at, 0)
		FROM event_walkins w LEFT JOIN account_invites i ON i.id = w.invite_id
		WHERE w.event_id = ? ORDER BY w.created_at, w.id`, ev)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WalkIn{}
	for rows.Next() {
		var w WalkIn
		var made, exp, used int64
		if err := rows.Scan(&w.ID, &w.Name, &w.Instrument, &w.Created, &made, &exp, &used); err != nil {
			return nil, err
		}
		switch {
		case used != 0:
			w.Joined = true
		case made != 0 && exp > now:
			w.Invited, w.Expires = made, exp
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// AddWalkIn puts someone who walked in on the night's list.
func (s *Store) AddWalkIn(ctx context.Context, ev, by int64, name, instrument string) (WalkIn, error) {
	if name == "" {
		return WalkIn{}, ErrNameRequired
	}
	w := WalkIn{Name: name, Instrument: instrument, Created: s.clock()}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var n int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM event_walkins WHERE event_id = ?`, ev).Scan(&n); err != nil {
			return err
		}
		if n >= MaxWalkIns {
			return ErrLimit
		}
		var who any
		if by != 0 {
			who = by
		}
		return tx.QueryRowContext(ctx, `INSERT INTO event_walkins(event_id, name, instrument, added_by, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id`,
			ev, name, instrument, who, w.Created).Scan(&w.ID)
	})
	return w, err
}

// RemoveWalkIn takes a walk-in off the list (an invite already sent stays
// the host's, under Ik → Uitnodigen).
func (s *Store) RemoveWalkIn(ctx context.Context, ev, id int64) error {
	return affected(s.DB.ExecContext(ctx, `DELETE FROM event_walkins WHERE id = ? AND event_id = ?`, id, ev))
}

// InviteWalkIn makes a musician invite for a walk-in, by acct (the host who
// taps it, on their own quota: the caller checked probation, freezing, the
// server pause and the allowlist). The link's note names the walk-in so it
// reads clearly under Ik → Uitnodigen; the account it makes lands on the
// night's series (InviteLanding).
func (s *Store) InviteWalkIn(ctx context.Context, ev, id, acct int64) (string, AccountInvite, error) {
	var name, inst string
	var made, exp, used int64
	err := s.DB.QueryRowContext(ctx, `SELECT w.name, w.instrument, coalesce(i.created_at, 0), coalesce(i.expires_at, 0), coalesce(i.used_at, 0)
		FROM event_walkins w LEFT JOIN account_invites i ON i.id = w.invite_id WHERE w.id = ? AND w.event_id = ?`, id, ev).
		Scan(&name, &inst, &made, &exp, &used)
	if errors.Is(err, sql.ErrNoRows) {
		return "", AccountInvite{}, ErrNotFound
	}
	if err != nil {
		return "", AccountInvite{}, err
	}
	if used != 0 || made != 0 && exp > s.clock() {
		return "", AccountInvite{}, ErrWalkInInvited
	}
	note := name
	if inst != "" {
		note += " · " + inst
	}
	return s.createAccountInvite(ctx, acct, note, ev, func(tx *sql.Tx, invite int64) error {
		// Another tap may have been first: one open link per walk-in.
		return affected(tx.ExecContext(ctx, `UPDATE event_walkins SET invite_id = ? WHERE id = ? AND event_id = ?
			AND (invite_id IS NULL OR NOT EXISTS (SELECT 1 FROM account_invites i WHERE i.id = event_walkins.invite_id
				AND (i.used_at IS NOT NULL OR i.expires_at > ?)))`, invite, id, ev, s.clock()))
	})
}

// WalkInInvite: what the invite's page may fill in for the newcomer (the
// name and instrument the host typed). ok=false: the link is no walk-in's.
func (s *Store) WalkInInvite(ctx context.Context, token string) (name, instrument string, ok bool) {
	err := s.DB.QueryRowContext(ctx, `SELECT w.name, w.instrument FROM event_walkins w JOIN account_invites i ON i.id = w.invite_id
		WHERE i.token_hash = ?`, HashToken(token)).Scan(&name, &instrument)
	return name, instrument, err == nil
}

// InviteLanding: where an account made with a musician invite from a night
// opens first: the series date after that night it may see, else the
// night itself while it may see it, else "" (Vandaag).
func (s *Store) InviteLanding(ctx context.Context, acct int64) string {
	var ev int64
	if s.DB.QueryRowContext(ctx, `SELECT coalesce(event_id, 0) FROM account_invites WHERE used_by = ? ORDER BY used_at DESC LIMIT 1`, acct).Scan(&ev) != nil || ev == 0 {
		return ""
	}
	tiers, _ := s.AccountTiers(ctx, acct)
	today := time.Unix(s.clock(), 0).Format(time.DateOnly)
	ids := []int64{}
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id FROM events e JOIN events o ON o.id = ? AND o.series_id IS NOT NULL AND e.series_id = o.series_id
		WHERE e.day > o.day AND e.day >= ? AND e.state = 'bevestigd' ORDER BY e.day, e.id LIMIT 6`, ev, today)
	if err == nil {
		for rows.Next() {
			var id int64
			if rows.Scan(&id) == nil {
				ids = append(ids, id)
			}
		}
		rows.Close()
	}
	for _, id := range append(ids, ev) {
		e, err := s.SceneEvent(ctx, id)
		if err != nil {
			continue
		}
		if SceneVisible(e.Visibility, e.State, tiers[e.Band], false) {
			return "/scene/" + strconv.FormatInt(id, 10)
		}
	}
	return ""
}

// PurgeWalkIns drops walk-ins, and the board's places, WalkInKeepDays after their night.
func (s *Store) PurgeWalkIns(ctx context.Context) {
	last := time.Unix(s.clock(), 0).AddDate(0, 0, -WalkInKeepDays).Format(time.DateOnly)
	s.DB.ExecContext(ctx, `DELETE FROM event_walkins WHERE event_id IN (SELECT id FROM events WHERE day < ?)`, last)
	// The board's places (nightplaces.go) go with them.
	s.DB.ExecContext(ctx, `DELETE FROM event_places WHERE event_id IN (SELECT id FROM events WHERE day < ?)`, last)
}
