package store

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Moment cards (DESIGN §10.13, docs/SOCIAL.md §8.5, Decision 4): a
// calm card at the top of Liedjes that suggests the right discovery tool
// when a moment calls for it. The band leader's rules:
//
//   - In-app only, never a push, never the bell.
//   - Shown a day after the trigger (MomentDelay).
//   - At most one card per kind per week per person (MomentWeek), counted
//     from when a card of that kind was first shown. A shown card stays
//     until the person acts on it or closes it, or its moment is over.
//   - Niet nu mutes the kind for 30 days (MomentMute).
//   - A global switch (Ik → Instellingen, "Tips op het juiste moment"), on
//     by default.
//   - One card at a time: the first kind in MomentKinds that has one.
//
// Cards are derived on every call from what the person may already see;
// only the shown/done state per kind and subject, the mutes and the switch
// are stored (0058_moments.sql). Everyone is 16 or older (U12), so every
// kind may reach every account.

const (
	MomentDelay     = 24 * time.Hour      // shown a day after the trigger
	MomentWeek      = 7 * 24 * time.Hour  // one card per kind per week
	MomentMute      = 30 * 24 * time.Hour // Niet nu
	MomentKeep      = 60 * 24 * time.Hour // rows of the repeating kinds are dropped after this
	MomentLeftDays  = 14                  // member_left: offered until this many days after the departure
	MomentGapDays   = 10                  // gig_gap: events within this many days
	MomentJamDays   = 3                   // after_jam: offered until this many days after the jam
	MomentQuietDays = 28                  // be_found: after 4 weeks of use
	MomentDemand    = 60                  // sub_list: an invaller request in the region within this many days
)

// MomentKinds in the order they win when more than one is due.
var MomentKinds = []string{"gig_gap", "member_left", "after_jam", "be_found", "sub_list", "prep"}

// momentOnce: kinds offered once per subject forever (no row pruning).
func momentOnce(kind string) bool { return kind == "be_found" || kind == "sub_list" }

// MomentCard is one card, as its person sees it. The client writes the
// words; the server only says what the moment is.
type MomentCard struct {
	PrepCheck
	Kind    string `json:"kind"`
	Subject string `json:"subject"`
	Band    string `json:"band,omitempty"` // member_left, gig_gap, be_found: the band; after_jam: the host
	// member_left: who left and what they played (the prikbord's list).
	Name        string   `json:"name,omitempty"`
	Instruments []string `json:"instruments,omitempty"`
	Roles       []string `json:"roles,omitempty"` // their planner roles as written; gig_gap: the roles nobody covers
	// gig_gap: the event; member_left: the next bevestigd event (Invaller
	// zoeken), when there is one; after_jam: the jam.
	Event     int64  `json:"event,omitempty"`
	Day       string `json:"day,omitempty"`
	Part      string `json:"part,omitempty"`
	EventKind string `json:"event_kind,omitempty"`
	Region    string `json:"region,omitempty"` // sub_list: the region of the Muzikantkaart
}

// MomentMay: what the server's trust rules allow this person here (they
// live in the server: invalMay).
type MomentMay struct {
	Ask  bool // may ask invallers for this band (gig_gap, member_left's second action)
	List bool // may switch on the invallerlijst (sub_list)
}

// MomentsOff: the person switched the cards off.
func (s *Store) MomentsOff(ctx context.Context, acct int64) bool {
	var off bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM moment_off WHERE account_id = ?)`, acct).Scan(&off)
	return off
}

// SetMomentsOff sets the global switch.
func (s *Store) SetMomentsOff(ctx context.Context, acct int64, off bool) error {
	if off {
		_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO moment_off(account_id, at) VALUES (?, ?)`, acct, s.nowTime().UnixMilli())
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM moment_off WHERE account_id = ?`, acct)
	return err
}

// MomentDone: the person acted on a card (act), closed it (dismiss) or
// said Niet nu (mute: the kind is muted for MomentMute). ErrNotFound for a
// card that was never shown to them.
func (s *Store) MomentDone(ctx context.Context, acct int64, kind, subject, how string) error {
	if !slices.Contains(MomentKinds, kind) || (how != "act" && how != "dismiss" && how != "mute") {
		return ErrBadChoice
	}
	now := s.nowTime().UnixMilli()
	res, err := s.DB.ExecContext(ctx, `UPDATE moment_cards SET done_at = ?, how = ? WHERE account_id = ? AND kind = ? AND subject = ? AND done_at IS NULL`,
		now, how, acct, kind, subject)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if how == "mute" {
		_, err = s.DB.ExecContext(ctx, `INSERT INTO moment_mutes(account_id, kind, until) VALUES (?, ?, ?)
			ON CONFLICT(account_id, kind) DO UPDATE SET until = excluded.until`, acct, kind, now+MomentMute.Milliseconds())
	}
	return err
}

// Moment returns the card v should see now in v's band (nil: none), and
// records it as shown the first time.
func (s *Store) Moment(ctx context.Context, v Member, may MomentMay) (*MomentCard, error) {
	return s.MomentFor(ctx, v, may, "")
}

// MomentFor limits selection before recording an impression. Opening Liedjes
// cannot consume a Scene tip and a rehearsal reminder cannot hide one.
func (s *Store) MomentFor(ctx context.Context, v Member, may MomentMay, place string) (*MomentCard, error) {
	if s.MomentsOff(ctx, v.Account) {
		return nil, nil
	}
	now := s.nowTime()
	nowMs := now.UnixMilli()
	s.DB.ExecContext(ctx, `DELETE FROM moment_cards WHERE account_id = ? AND kind NOT IN ('be_found', 'sub_list') AND shown_at < ?`, v.Account, nowMs-MomentKeep.Milliseconds())
	s.DB.ExecContext(ctx, `DELETE FROM moment_mutes WHERE account_id = ? AND until <= ?`, v.Account, nowMs)
	type row struct {
		shown int64
		done  bool
	}
	seen := map[string]row{}
	last := map[string]int64{}
	rows, err := s.DB.QueryContext(ctx, `SELECT kind, subject, shown_at, done_at IS NOT NULL FROM moment_cards WHERE account_id = ?`, v.Account)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var kind, subject string
		var r row
		if err := rows.Scan(&kind, &subject, &r.shown, &r.done); err != nil {
			rows.Close()
			return nil, err
		}
		seen[kind+"/"+subject] = r
		last[kind] = max(last[kind], r.shown)
	}
	rows.Close()
	muted := map[string]bool{}
	if ks, err := column(ctx, s.DB, `SELECT kind FROM moment_mutes WHERE account_id = ? AND until > ?`, v.Account, nowMs); err == nil {
		for _, k := range ks {
			muted[k] = true
		}
	}
	var fresh *MomentCard
	for _, kind := range MomentKinds {
		if muted[kind] || place == "songs" && kind != "prep" || place == "scene" && kind == "prep" {
			continue
		}
		for _, c := range s.momentsOf(ctx, kind, v, may, now) {
			r, ok := seen[kind+"/"+c.Subject]
			switch {
			case ok && !r.done:
				return &c, nil // still showing: it stays until it is done or its moment is over
			case !ok && fresh == nil && nowMs-last[kind] >= MomentWeek.Milliseconds():
				fresh = &c
			}
		}
	}
	if fresh == nil {
		return nil, nil
	}
	_, err = s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO moment_cards(account_id, kind, subject, shown_at) VALUES (?, ?, ?, ?)`,
		v.Account, fresh.Kind, fresh.Subject, nowMs)
	return fresh, err
}

// momentsOf: the cards of one kind that are due for v now.
func (s *Store) momentsOf(ctx context.Context, kind string, v Member, may MomentMay, now time.Time) []MomentCard {
	switch kind {
	case "prep":
		checks, _ := s.bandChecks(ctx, v, 0, now)
		return checks
	case "member_left":
		return s.momentLeft(ctx, v, may, now)
	case "gig_gap":
		return s.momentGap(ctx, v, may, now)
	case "after_jam":
		return s.momentJam(ctx, v, now)
	case "be_found":
		return s.momentFound(ctx, v, now)
	case "sub_list":
		return s.momentList(ctx, v, may, now)
	}
	return nil
}

// bandActive: ws is not read-only (resting bands are read-only too).
func (s *Store) bandActive(ctx context.Context, ws int64) bool {
	var status string
	s.DB.QueryRowContext(ctx, `SELECT status FROM workspaces WHERE id = ?`, ws).Scan(&status)
	return status != "readonly"
}

// prikOf: the prikbord's instruments for planner roles or a profile
// instrument (free text), in order, without doubles.
func prikOf(words ...string) []string {
	out := []string{}
	for _, w := range words {
		for _, x := range InvalMatch(w) {
			if !slices.Contains(out, x) {
				out = append(out, x)
				break // the first meaning is enough to prefill ("bas": basgitaar)
			}
		}
	}
	return out
}

// momentLeft: a lid left v's band between MomentLeftDays and one day ago.
// Only for lids who were there before it happened. Not a departure: a row
// that shares its name with someone still in the band (a second profile or
// account of the same person, tidied up), or a membership that lasted under
// a day (a declined join, an invite used by mistake).
func (s *Store) momentLeft(ctx context.Context, v Member, may MomentMay, now time.Time) []MomentCard {
	if v.Tier != TierLid || !s.bandActive(ctx, v.Workspace.ID) {
		return nil
	}
	nowS := now.Unix()
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.display_name, m.instrument FROM members m
		WHERE m.workspace_id = ?1 AND m.tier = 'lid' AND m.removed_at BETWEEN ?2 AND ?3 AND coalesce(m.account_id, 0) != ?4
		AND m.removed_at > (SELECT created_at FROM members WHERE id = ?5)
		AND NOT EXISTS(SELECT 1 FROM members o WHERE o.workspace_id = m.workspace_id AND o.removed_at IS NULL
			AND (o.account_id = m.account_id OR lower(trim(o.display_name)) = lower(trim(m.display_name))))
		AND m.removed_at - m.created_at >= 86400
		ORDER BY m.removed_at DESC`, v.Workspace.ID, nowS-MomentLeftDays*86400, nowS-int64(MomentDelay.Seconds()), v.Account, v.ID)
	if err != nil {
		return nil
	}
	type left struct {
		id         int64
		name, inst string
	}
	var ls []left
	for rows.Next() {
		var l left
		rows.Scan(&l.id, &l.name, &l.inst)
		ls = append(ls, l)
	}
	rows.Close()
	var out []MomentCard
	for _, l := range ls {
		roles, _ := column(ctx, s.DB, `SELECT role FROM member_roles WHERE member_id = ? AND usual = 1 ORDER BY role`, l.id)
		c := MomentCard{Kind: "member_left", Subject: "m" + strconv.FormatInt(l.id, 10), Band: v.Workspace.Name, Name: l.name, Roles: roles}
		c.Instruments = prikOf(append(slices.Clone(roles), l.inst)...)
		if may.Ask {
			today := now.Format(time.DateOnly)
			s.DB.QueryRowContext(ctx, `SELECT id, day, part, kind FROM events WHERE workspace_id = ? AND state = 'bevestigd' AND day >= ? AND day <= ?
				ORDER BY day, part = 'avond', id LIMIT 1`, v.Workspace.ID, today, now.AddDate(0, 0, 60).Format(time.DateOnly)).Scan(&c.Event, &c.Day, &c.Part, &c.EventKind)
		}
		out = append(out, c)
	}
	return out
}

// momentGap: a bevestigd gig or rehearsal of v's band within MomentGapDays
// with a part of its saved line-up (the band's standing line-up or the
// date's own, eventlineup.go; not the automatic one) that nobody covers: missing
// (the planner's Mist: nobody who plays it said kan) and settled (nobody
// who plays it is still open or misschien: no member plays it, or all said
// kan niet, by hand or because they are booked in another band). Roles the
// band already asks an invaller for on that event do not count. The
// trigger is the latest of the event's confirmation and the answers of
// those who play the role.
func (s *Store) momentGap(ctx context.Context, v Member, may MomentMay, now time.Time) []MomentCard {
	if !may.Ask || !s.bandActive(ctx, v.Workspace.ID) {
		return nil
	}
	from, to := now.Format(time.DateOnly), now.AddDate(0, 0, MomentGapDays).Format(time.DateOnly)
	p, err := s.Planner(ctx, v, from, to, false)
	if err != nil {
		return nil
	}
	full := map[int64]bool{}
	if rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller')`, v.Workspace.ID); err == nil {
		for rows.Next() {
			var id int64
			rows.Scan(&id)
			full[id] = true
		}
		rows.Close()
	}
	norm := func(r string) string { return strings.ToLower(strings.TrimSpace(r)) }
	type slot struct{ day, part string }
	answers := map[slot]map[int64]Availability{}
	for _, a := range p.Availability {
		k := slot{a.Day, a.Part}
		if answers[k] == nil {
			answers[k] = map[int64]Availability{}
		}
		answers[k][a.Member] = a
	}
	limit := now.Add(-MomentDelay).UnixMilli()
	var out []MomentCard
	for _, e := range p.Events {
		if e.State != "bevestigd" || e.Day < from || e.Day > to {
			continue
		}
		asked, _ := column(ctx, s.DB, `SELECT instrument FROM invaller_requests WHERE event_id = ? AND kind = 'invaller' AND state IN ('open', 'found')`, e.ID)
		if !p.LineupSet && !e.LineupOwn {
			continue
		}
		trigger := e.StateAt
		var missing []string
		for _, sl := range e.Lineup {
			req := sl.Role
			r := norm(req)
			if r == "" || slices.ContainsFunc(missing, func(x string) bool { return norm(x) == r }) {
				continue
			}
			if a, ok := answers[slot{e.Day, e.Part}][sl.Member]; sl.Member != 0 && ok && a.Answer == "kan" {
				continue // the player the line-up names comes
			}
			settled, covered := true, false
			at := int64(0)
			for _, m := range p.Members {
				if !full[m.ID] || !slices.ContainsFunc(m.Roles, func(x string) bool { return norm(x) == r }) {
					continue
				}
				a, ok := answers[slot{e.Day, e.Part}][m.ID]
				switch {
				case ok && a.Answer == "kan":
					covered = true
				case !ok || a.Answer != "niet":
					settled = false
				default:
					at = max(at, a.Updated*1000)
				}
			}
			if covered || !settled {
				continue
			}
			if slices.ContainsFunc(asked, func(x string) bool { return x == r || slices.Contains(InvalMatch(r), x) }) {
				continue
			}
			missing = append(missing, req)
			trigger = max(trigger, at)
		}
		if len(missing) == 0 || trigger > limit {
			continue
		}
		out = append(out, MomentCard{Kind: "gig_gap", Subject: "e" + strconv.FormatInt(e.ID, 10), Band: v.Workspace.Name, Roles: missing,
			Instruments: prikOf(missing...), Event: e.ID, Day: e.Day, Part: e.Part, EventKind: e.Kind})
	}
	return out
}

// momentJam: a jam or open rehearsal v played at yesterday (up to
// MomentJamDays ago) whose "Nog eens samen spelen?" round is open for v:
// it has people for v (samen.go; never for bandmates).
func (s *Store) momentJam(ctx context.Context, v Member, now time.Time) []MomentCard {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id, e.day, w.name FROM events e JOIN samen_rounds r ON r.event_id = e.id JOIN workspaces w ON w.id = e.workspace_id
		WHERE e.day < ?1 AND e.day >= ?2 AND EXISTS(SELECT 1 FROM samen_pairs p WHERE p.event_id = e.id AND (p.a = ?3 OR p.b = ?3))
		ORDER BY e.day DESC, e.id DESC`, now.Format(time.DateOnly), now.AddDate(0, 0, -MomentJamDays).Format(time.DateOnly), v.Account)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []MomentCard
	for rows.Next() {
		c := MomentCard{Kind: "after_jam"}
		rows.Scan(&c.Event, &c.Day, &c.Band)
		if !SamenOpen(c.Day, now) {
			continue
		}
		c.Subject = "j" + strconv.FormatInt(c.Event, 10)
		out = append(out, c)
	}
	return out
}

// momentFound: v's band has been on Akkoord for MomentQuietDays (and a
// day), is not in the bandgids and never shared anything on the scene
// agenda. Lids only, once per band.
func (s *Store) momentFound(ctx context.Context, v Member, now time.Time) []MomentCard {
	if v.Tier != TierLid || !s.bandActive(ctx, v.Workspace.ID) {
		return nil
	}
	var due bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM workspaces w WHERE w.id = ?1 AND w.created_at <= ?2
		AND NOT EXISTS(SELECT 1 FROM band_profiles p WHERE p.workspace_id = w.id AND p.listed = 1)
		AND NOT EXISTS(SELECT 1 FROM social_events e WHERE e.workspace_id = w.id AND e.visibility = 'hub'))`,
		v.Workspace.ID, now.Add(-MomentQuietDays*24*time.Hour-MomentDelay).Unix()).Scan(&due)
	if !due {
		return nil
	}
	return []MomentCard{{Kind: "be_found", Subject: "b" + strconv.FormatInt(v.Workspace.ID, 10), Band: v.Workspace.Name}}
}

// momentList: v shows a Muzikantkaart with a region, is not on the
// invallerlijst, and a band outside v's own asked for an invaller in that
// region within MomentDemand days (and at least a day ago): real demand,
// never made up. Once.
func (s *Store) momentList(ctx context.Context, v Member, may MomentMay, now time.Time) []MomentCard {
	if !may.List {
		return nil
	}
	var region string
	var shown bool
	if err := s.DB.QueryRowContext(ctx, `SELECT region, shown FROM musician_cards WHERE account_id = ?`, v.Account).Scan(&region, &shown); err != nil || !shown || region == "" {
		return nil
	}
	var listed, demand bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_instruments WHERE account_id = ?)`, v.Account).Scan(&listed)
	if listed {
		return nil
	}
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_requests q WHERE q.kind = 'invaller' AND q.region = ?1 AND q.created_at BETWEEN ?2 AND ?3
		AND q.workspace_id NOT IN (SELECT workspace_id FROM members WHERE account_id = ?4 AND removed_at IS NULL))`,
		region, now.AddDate(0, 0, -MomentDemand).UnixMilli(), now.Add(-MomentDelay).UnixMilli(), v.Account).Scan(&demand)
	if !demand {
		return nil
	}
	return []MomentCard{{Kind: "sub_list", Subject: "lijst", Region: region}}
}

// momentsGone: the account's moment rows (DeleteAccount).
var momentsGone = []string{
	`DELETE FROM moment_cards WHERE account_id = ?`,
	`DELETE FROM moment_mutes WHERE account_id = ?`,
	`DELETE FROM moment_off WHERE account_id = ?`,
}
