package store

import (
	"context"
	"database/sql"
	"sort"
)

// Moderators picked before the show (LIVE.md, "Moderators before the show").
// The organiser or a lid picks up to three people in the night's Live
// settings; they moderate every stream of that event from its first second.
// The pick names a membership the picker could already see: a member of the
// event's band (also aanhang and invallers, so a partner or roadie can do
// it), a person who said they come and shows their name, or, at a person's
// night, a bandmate of the organiser. Eligibility is checked again on every
// use, so a pick lapses by itself when that membership or RSVP ends.

// MaxModerators is the cap shared by picks before the show and appointments
// from a chat line during it.
const MaxModerators = 3

type ModeratorCandidate struct {
	Member int64  `json:"member"` // membership id, never an account id
	Name   string `json:"name"`
	Band   string `json:"band,omitempty"`
	Role   string `json:"role"` // lid | invaller | aanhang | komt
	Sees   string `json:"sees"` // the narrowest audience this person can watch: band | aanhang | hub
	Picked bool   `json:"picked,omitempty"`
	Self   bool   `json:"self,omitempty"`

	account int64
}

// One membership is eligible for event e while this holds. ?1 event, ?2 the
// event's band or NULL, ?3 the organiser's account; m is the membership.
const preModEligible = `m.removed_at IS NULL AND m.tier<>'wacht' AND m.account_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM memoriam x WHERE x.member_id=m.id AND x.set_at IS NOT NULL)
 AND (m.workspace_id IS ?2
  OR EXISTS(SELECT 1 FROM event_rsvps r WHERE r.event_id=?1 AND r.member_id=m.id AND r.account_id=m.account_id AND r.status='going')
  OR ?2 IS NULL AND EXISTS(SELECT 1 FROM members h WHERE h.account_id=?3 AND h.workspace_id=m.workspace_id AND h.removed_at IS NULL AND h.tier IN ('lid','invaller')))`

// EventModeratorCandidates lists who viewer may pick for event e, with the
// current picks marked. Names follow the membership; an RSVP counts only
// when the person shows their name on it.
func (s *Store) EventModeratorCandidates(ctx context.Context, e SceneEvent, viewer int64) ([]ModeratorCandidate, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id,m.account_id,m.display_name,coalesce(w.name,''),m.tier,
 CASE WHEN m.workspace_id IS ?2 THEN 0 WHEN EXISTS(SELECT 1 FROM event_rsvps r WHERE r.event_id=?1 AND r.member_id=m.id AND r.status='going') THEN 2 ELSE 1 END,
 EXISTS(SELECT 1 FROM live_event_moderators lm WHERE lm.event_id=?1 AND lm.member_id=m.id)
 FROM members m LEFT JOIN workspaces w ON w.id=m.workspace_id
 WHERE `+preModEligible+`
 AND (m.workspace_id IS ?2 OR ?2 IS NULL AND m.workspace_id IN (SELECT workspace_id FROM members WHERE account_id=?3 AND removed_at IS NULL AND tier IN ('lid','invaller'))
  OR EXISTS(SELECT 1 FROM event_rsvps r WHERE r.event_id=?1 AND r.member_id=m.id AND r.status='going' AND r.show_name=1))
 AND NOT EXISTS(SELECT 1 FROM person_blocks p WHERE (p.account_id=?4 AND p.blocked_account=m.account_id) OR (p.blocked_account=?4 AND p.account_id=m.account_id))
 ORDER BY 6, m.display_name COLLATE NOCASE, m.id`, e.ID, nullable(e.Band), e.HostAccount, viewer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ModeratorCandidate{}
	seen := map[int64]int{}
	for rows.Next() {
		var c ModeratorCandidate
		var source int
		if err := rows.Scan(&c.Member, &c.account, &c.Name, &c.Band, &c.Role, &source, &c.Picked); err != nil {
			return nil, err
		}
		if source == 2 {
			c.Role = "komt"
		}
		if source == 0 {
			c.Band = "" // the night's own band needs no label
		}
		c.Sees = "hub"
		if e.Band != 0 && source == 0 {
			switch {
			case Full(c.Role):
				c.Sees = "band"
			case c.Role == TierAanhang:
				c.Sees = "aanhang"
			}
		}
		c.Self = c.account == viewer
		// One line per person: the first source (the night's band) wins,
		// but a pick on another membership keeps its own line marked.
		if i, ok := seen[c.account]; ok {
			if c.Picked && !out[i].Picked {
				out[i].Picked, out[i].Member = true, c.Member
			}
			continue
		}
		seen[c.account] = len(out)
		out = append(out, c)
	}
	return out, rows.Err()
}

// SetEventModerators replaces the picks for event e with the given
// memberships, each of which must be a current candidate for viewer.
func (s *Store) SetEventModerators(ctx context.Context, e SceneEvent, viewer int64, members []int64) error {
	if len(members) > MaxModerators {
		return ErrConflict
	}
	pool, err := s.EventModeratorCandidates(ctx, e, viewer)
	if err != nil {
		return err
	}
	byMember := map[int64]int64{}
	for _, c := range pool {
		byMember[c.Member] = c.account
	}
	accounts := map[int64]int64{}
	for _, m := range members {
		a, ok := byMember[m]
		if !ok {
			return ErrNotFound
		}
		if _, dup := accounts[a]; dup {
			return ErrBadChoice
		}
		accounts[a] = m
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM live_event_moderators WHERE event_id=?`, e.ID); err != nil {
			return err
		}
		for a, m := range accounts {
			if _, err := tx.ExecContext(ctx, `INSERT INTO live_event_moderators(event_id,member_id,account) VALUES(?,?,?)`, e.ID, m, a); err != nil {
				return err
			}
		}
		return nil
	})
}

// eventModerators: the accounts that currently moderate event e's streams
// because they were picked before the show, with the name to show.
func eventModerators(ctx context.Context, q queryer, event, band, host int64) (map[int64]ChatPerson, error) {
	out := map[int64]ChatPerson{}
	if event <= 0 {
		return out, nil
	}
	rows, err := q.QueryContext(ctx, `SELECT lm.id,lm.account,m.display_name FROM live_event_moderators lm JOIN members m ON m.id=lm.member_id AND m.account_id=lm.account
 WHERE lm.event_id=?1 AND `+preModEligible+` ORDER BY lm.id`, event, nullable(band), host)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var p ChatPerson
		var acct int64
		if err := rows.Scan(&p.ID, &acct, &p.Name); err != nil {
			return nil, err
		}
		out[acct] = p
	}
	return out, rows.Err()
}

// EventModeratorNames: the names of the current picks, in pick order, for
// the start sheet's summary.
func (s *Store) EventModeratorNames(ctx context.Context, e SceneEvent) ([]string, error) {
	m, err := eventModerators(ctx, s.DB, e.ID, e.Band, e.HostAccount)
	if err != nil {
		return nil, err
	}
	people := make([]ChatPerson, 0, len(m))
	for _, p := range m {
		people = append(people, p)
	}
	sort.Slice(people, func(i, j int) bool { return people[i].ID < people[j].ID })
	names := make([]string, len(people))
	for i, p := range people {
		names[i] = p.Name
	}
	return names, nil
}
