package store

import (
	"context"
	"encoding/json"
	"errors"
	"sort"
	"time"
)

// Usage per band (E50, DESIGN §6.4 "Hosten voor andere bands"): what a
// place that hosts bands needs to settle up with each band outside
// Akkoord, for one calendar month in the server's time zone. Derived on
// every read: nothing here is typed or kept, so it can never go stale.
// Counts and sizes only, never band content or member names.

// UsageMonth is one calendar month in the server's time zone.
type UsageMonth struct {
	Month string `json:"month"` // YYYY-MM
	From  int64  `json:"from"`  // first second (unix)
	To    int64  `json:"to"`    // first second of the next month
	Now   int64  `json:"now"`   // the moment the sizes were read
}

// ErrMonth: not a month as YYYY-MM.
var ErrMonth = errors.New("month must be YYYY-MM")

// MonthOf reads "YYYY-MM" ("" is the current month) in the server's time zone.
func (s *Store) MonthOf(v string) (UsageMonth, error) {
	now := time.Unix(s.clock(), 0).In(time.Local)
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	if v != "" {
		t, err := time.ParseInLocation("2006-01", v, time.Local)
		if err != nil || t.Year() < 2000 || t.Year() > 9999 {
			return UsageMonth{}, ErrMonth
		}
		start = t
	}
	return UsageMonth{Month: start.Format("2006-01"), From: start.Unix(), To: start.AddDate(0, 1, 0).Unix(), Now: now.Unix()}, nil
}

// PlanChange is one capability revision of a band within the month: a new
// plan, or new exceptions on the same plan.
type PlanChange struct {
	At         int64           `json:"at"`
	Kind       string          `json:"kind"` // first | plan | exceptions | plan_edit (the plan itself was changed)
	Plan       string          `json:"plan"`
	PlanLabel  string          `json:"plan_label"`
	From       string          `json:"from,omitempty"` // the plan before a plan change
	FromLabel  string          `json:"from_label,omitempty"`
	Exceptions json.RawMessage `json:"exceptions"` // the band's overrides after the change
}

// HostedUsage is one band's line in the export.
type HostedUsage struct {
	Band      int64  `json:"band"`
	Name      string `json:"name"`
	State     string `json:"state"`
	Created   int64  `json:"created"`
	Plan      string `json:"plan"`
	PlanLabel string `json:"plan_label"`
	PlanSince int64  `json:"plan_since"` // when the band got its current plan
	// SinceAtLatest: the band had the plan at least since PlanSince (it was
	// set before any revision named another plan).
	SinceAtLatest bool         `json:"since_at_latest,omitempty"`
	PlanUntil     int64        `json:"plan_until,omitempty"` // the plan period's end, if any
	Members       int          `json:"members"`              // now
	MaxMembers    int64        `json:"max_members"`
	Joined        int          `json:"joined"`       // memberships started in the month
	Left          int          `json:"left"`         // memberships ended in the month
	Storage       int64        `json:"storage"`      // bytes now: recordings, parts and media
	Media         int64        `json:"media"`        // of which photos and videos
	StorageMax    int64        `json:"storage_max"`  // the plan's limit in bytes (0: none)
	LiveSecs      int64        `json:"live_seconds"` // streamed in the month
	LiveHours     int64        `json:"live_hours"`   // the plan's hours a month (0: none)
	FWBytes       int64        `json:"frameworks_bytes"`
	FWMax         int64        `json:"frameworks_max"`
	Changes       []PlanChange `json:"changes"`
}

// HostedUsage lists every band (or only band, when not 0) for the month m.
func (s *Store) HostedUsage(ctx context.Context, m UsageMonth, band int64) ([]HostedUsage, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, w.created_at, w.plan, coalesce(p.label, w.plan), coalesce(w.plan_until, 0),
 coalesce(p.max_members, 0), coalesce(p.storage_mb, 0), coalesce(p.live_hours, 0), coalesce(p.frameworks_gb, 0),
 (SELECT count(*) FROM members x WHERE x.workspace_id = w.id AND x.removed_at IS NULL),
 (SELECT count(*) FROM members x WHERE x.workspace_id = w.id AND x.created_at >= ?1 AND x.created_at < ?2),
 (SELECT count(*) FROM members x WHERE x.workspace_id = w.id AND x.removed_at >= ?1 AND x.removed_at < ?2),
 (SELECT coalesce(sum(max(0, min(coalesce(nullif(stopped_at, 0), ?3), ?2) - max(started_at, ?1))), 0) FROM live_time
  WHERE workspace_id = w.id AND started_at < ?2 AND (stopped_at = 0 OR stopped_at > ?1)),
 (SELECT coalesce(sum(bytes), 0) FROM fw_objects WHERE workspace_id = w.id AND state <> 'gone')
 FROM workspaces w LEFT JOIN plans p ON p.key = w.plan
 WHERE ?4 = 0 OR w.id = ?4 ORDER BY w.name COLLATE NOCASE, w.id`, m.From, m.To, m.Now, band)
	if err != nil {
		return nil, err
	}
	out := []HostedUsage{}
	for rows.Next() {
		var u HostedUsage
		var storageMB, gb int64
		if err := rows.Scan(&u.Band, &u.Name, &u.Created, &u.Plan, &u.PlanLabel, &u.PlanUntil, &u.MaxMembers, &storageMB, &u.LiveHours, &gb,
			&u.Members, &u.Joined, &u.Left, &u.LiveSecs, &u.FWBytes); err != nil {
			rows.Close()
			return nil, err
		}
		u.StorageMax, u.FWMax = storageMB<<20, gb<<30
		out = append(out, u)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if band != 0 && len(out) == 0 {
		return nil, ErrNotFound
	}
	for i := range out {
		u := &out[i]
		var err error
		u.State = BandActive
		if l, e := s.BandLimits(ctx, u.Band); e == nil && l.Status.State != "" {
			u.State = l.Status.State
		}
		u.Storage = s.BandStorage(ctx, u.Band)
		u.Media, _ = s.BandMediaBytes(ctx, u.Band)
		var known bool
		if u.Changes, u.PlanSince, known, err = s.planChanges(ctx, u.Band, u.Plan, u.Created, m); err != nil {
			return nil, err
		}
		u.SinceAtLatest = !known
	}
	return out, nil
}

// planChanges reads the band's capability revisions (capability_revisions,
// written by every plan assignment and every change of the band's
// exceptions): the ones in the month, and since when it has its plan now.
func (s *Store) planChanges(ctx context.Context, ws int64, plan string, created int64, m UsageMonth) ([]PlanChange, int64, bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.created_at, r.plan_key, coalesce(p.label, r.plan_key), r.snapshot
 FROM capability_revisions r LEFT JOIN plans p ON p.key = r.plan_key
 WHERE r.workspace_id = ? ORDER BY r.id`, ws)
	if err != nil {
		return nil, 0, false, err
	}
	defer rows.Close()
	out := []PlanChange{}
	since, known := created, true
	prev, prevLabel, prevSnap := "", "", ""
	type held struct {
		at   int64
		plan string
	}
	var spans []held // the band's plan from each revision on
	for rows.Next() {
		var c PlanChange
		var snap string
		if err := rows.Scan(&c.At, &c.Plan, &c.PlanLabel, &snap); err != nil {
			return nil, 0, false, err
		}
		c.Exceptions = json.RawMessage(snap)
		spans = append(spans, held{c.At, c.Plan})
		switch {
		case prev == "":
			// A band gets its first revision only when an admin first sets
			// its plan or exceptions; which plan it had before is not kept.
			c.Kind = "first"
			since, known = c.At, false
		case c.Plan != prev:
			c.Kind, c.From, c.FromLabel = "plan", prev, prevLabel
			since, known = c.At, true
		case snap == prevSnap:
			continue // saved again without a change
		default:
			c.Kind = "exceptions"
		}
		prev, prevLabel, prevSnap = c.Plan, c.PlanLabel, snap
		if c.At >= m.From && c.At < m.To {
			out = append(out, c)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, 0, false, err
	}
	rows.Close()
	// holds: whether the band was on plan at t. Without any revision it has
	// had its plan since it started; before its first revision it is not
	// known, so nothing is claimed.
	holds := func(key string, t int64) bool {
		if len(spans) == 0 {
			return key == plan && t >= created
		}
		on := ""
		for _, h := range spans {
			if h.at <= t {
				on = h.plan
			}
		}
		return on == key
	}
	// An admin who changes a plan while the band is on it changes what the
	// band gets: those edits are in the band's history too. Only what a
	// band gets counts: not the plan's order, whether bands may ask for it
	// or its revision number.
	edits, err := s.DB.QueryContext(ctx, `SELECT r.created_at, r.plan_key, coalesce(p.label, r.plan_key), r.snapshot
 FROM capability_revisions r LEFT JOIN plans p ON p.key = r.plan_key
 WHERE r.workspace_id IS NULL AND r.created_at < ? ORDER BY r.id`, m.To)
	if err != nil {
		return nil, 0, false, err
	}
	defer edits.Close()
	last := map[string]string{}
	for edits.Next() {
		c := PlanChange{Kind: "plan_edit", Exceptions: json.RawMessage("null")}
		var snap string
		if err := edits.Scan(&c.At, &c.Plan, &c.PlanLabel, &snap); err != nil {
			return nil, 0, false, err
		}
		was, seen := last[c.Plan]
		now := planTerms(snap)
		last[c.Plan] = now
		if seen && was != now && c.At >= m.From && holds(c.Plan, c.At) {
			out = append(out, c)
		}
	}
	if err := edits.Err(); err != nil {
		return nil, 0, false, err
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At < out[j].At })
	return out, since, known, nil
}

// planTerms: what a plan snapshot gives a band, comparable as text.
func planTerms(snapshot string) string {
	var v map[string]any
	if json.Unmarshal([]byte(snapshot), &v) != nil {
		return snapshot
	}
	for _, k := range []string{"rank", "rev", "bands", "offered"} {
		delete(v, k)
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// BandNameOf is a band's name (ErrNotFound for an unknown band).
func (s *Store) BandNameOf(ctx context.Context, ws int64) (string, error) {
	var n string
	if err := s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, ws).Scan(&n); err != nil {
		return "", ErrNotFound
	}
	return n, nil
}
