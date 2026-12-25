package store

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"strings"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// Shared costs between bands (DESIGN §10.6). A cost on an event (the jam
// room, a PA, a sound engineer) or a shared rehearsal room's monthly rent is
// split among the participating bands; each band's share is a proposal in
// its own pot until a lid of that band accepts it (it becomes a cost entry)
// or declines it. The bands see the item and its split, never a pot.

// SharedBand is one band's part of a shared cost.
type SharedBand struct {
	Band      int64  `json:"band"`
	Name      string `json:"name"`
	Players   int64  `json:"players"`
	Share     int64  `json:"share,omitempty"` // a room's agreed share (weight)
	Amount    int64  `json:"amount"`
	Status    string `json:"status"` // voorstel | geaccepteerd | afgewezen
	DecidedBy string `json:"decided_by,omitempty"`
	Mine      bool   `json:"mine,omitempty"`
	// Paid: on a shared evening's cost, this band's transfer to or from the
	// band that paid for both was marked paid (unix s).
	Paid int64 `json:"paid_at,omitempty"`
}

// SharedCost is a cost shared between bands, as one of them sees it.
type SharedCost struct {
	ID          int64        `json:"id"`
	Origin      int64        `json:"origin"`
	OriginName  string       `json:"origin_name"`
	Event       int64        `json:"event,omitempty"` // the origin band's event: only sent to that band
	Room        int64        `json:"room,omitempty"`
	RoomName    string       `json:"room_name,omitempty"`
	Month       string       `json:"month,omitempty"`
	Day         string       `json:"day"`
	Description string       `json:"description"`
	Amount      int64        `json:"amount"`
	Split       string       `json:"split"` // band | players | shares
	CreatedBy   string       `json:"created_by"`
	CreatedAt   int64        `json:"created_at"`
	Bands       []SharedBand `json:"bands"`
	// Bill: the shared evening (doublebill.go) it was entered on; Revenue:
	// a share is income (a gage proposal), not a cost; Advanced: the band
	// that paid it (or received it) for both; With: the other band.
	Bill     int64  `json:"bill,omitempty"`
	Revenue  bool   `json:"revenue,omitempty"`
	Advanced int64  `json:"advanced,omitempty"`
	With     string `json:"with,omitempty"`
}

// BandRef is a band by id and name.
type BandRef struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// CostCandidates: the bands m's band may put on a shared cost. For now the
// bands it shares a space with (the co-hosts and bands on a bill come from
// there), minus blocks either way. This is the function to grow: the social
// events branch adds an event's jam participants here.
func (s *Store) CostCandidates(ctx context.Context, m Member, event int64) ([]BandRef, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT w.id, w.name FROM space_bands x JOIN space_bands y ON y.space_id = x.space_id
		JOIN workspaces w ON w.id = y.workspace_id
		WHERE x.workspace_id = ?1 AND y.workspace_id != ?1
		AND NOT EXISTS (SELECT 1 FROM band_blocks b WHERE (b.workspace_id = ?1 AND b.blocked_ws = w.id) OR (b.workspace_id = w.id AND b.blocked_ws = ?1))
		ORDER BY w.name, w.id`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BandRef{}
	for rows.Next() {
		var b BandRef
		if err := rows.Scan(&b.ID, &b.Name); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// splitBands computes each band's amount, bands in id order.
func splitBands(total int64, split string, bands []SharedBand) error {
	sort.Slice(bands, func(i, j int) bool { return bands[i].Band < bands[j].Band })
	parts := make([]pot.Part, len(bands))
	rule := pot.RuleEqual
	for i, b := range bands {
		parts[i] = pot.Part{Key: b.Band, Fee: pot.NoFee}
		switch split {
		case "players":
			parts[i].Weight, rule = b.Players, pot.RuleCustom
		case "shares":
			parts[i].Weight, rule = b.Share, pot.RuleCustom
		}
	}
	a, err := pot.Split(rule, total, parts, 0)
	if err != nil {
		return ErrConflict
	}
	for i := range bands {
		bands[i].Amount = a[bands[i].Band]
	}
	return nil
}

// CreateSharedCost proposes a cost shared with other bands. m's band is the
// origin and always takes part; every other band must be a candidate.
func (s *Store) CreateSharedCost(ctx context.Context, m Member, c SharedCost) (SharedCost, error) {
	ws := m.Workspace.ID
	if c.Event != 0 {
		ev, err := s.Event(ctx, ws, c.Event)
		if err != nil {
			return SharedCost{}, ErrPotRef
		}
		c.Day = ev.Day
	}
	cands, err := s.CostCandidates(ctx, m, c.Event)
	if err != nil {
		return SharedCost{}, err
	}
	ok := map[int64]bool{ws: true}
	for _, b := range cands {
		ok[b.ID] = true
	}
	seen := map[int64]bool{}
	bands := []SharedBand{}
	for _, b := range c.Bands {
		if !ok[b.Band] {
			return SharedCost{}, ErrForbidden
		}
		if !seen[b.Band] {
			seen[b.Band] = true
			bands = append(bands, b)
		}
	}
	if !seen[ws] {
		bands = append(bands, SharedBand{Band: ws, Players: 1})
	}
	if len(bands) < 2 {
		return SharedCost{}, ErrConflict
	}
	return s.insertSharedCost(ctx, s.DB, m, c, bands)
}

func (s *Store) insertSharedCost(ctx context.Context, q queryer, m Member, c SharedCost, bands []SharedBand) (SharedCost, error) {
	if err := splitBands(c.Amount, c.Split, bands); err != nil {
		return SharedCost{}, err
	}
	res, err := q.ExecContext(ctx, `INSERT INTO shared_costs(origin_ws, event_id, room_id, month, day, description, amount, split, created_by, created_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, nullable(c.Event), nullable(c.Room), nullable(c.Month), c.Day, c.Description, c.Amount, c.Split, m.DisplayName, nowMS())
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return SharedCost{}, ErrExists
		}
		return SharedCost{}, err
	}
	id, _ := res.LastInsertId()
	for _, b := range bands {
		if _, err := q.ExecContext(ctx, `INSERT INTO shared_cost_bands(cost_id, workspace_id, players, amount) VALUES (?,?,?,?)`, id, b.Band, b.Players, b.Amount); err != nil {
			return SharedCost{}, err
		}
	}
	return s.SharedCost(ctx, m, id)
}

// sharedCosts loads the shared costs m's band is in (only open proposals for
// that band with open).
func (s *Store) sharedCosts(ctx context.Context, m Member, where string, args ...any) ([]SharedCost, error) {
	return s.sharedCostsQ(ctx, s.DB, m, where, args...)
}

func (s *Store) sharedCostsQ(ctx context.Context, q queryer, m Member, where string, args ...any) ([]SharedCost, error) {
	ws := m.Workspace.ID
	rows, err := q.QueryContext(ctx, `SELECT c.id, coalesce(c.origin_ws, 0), coalesce(o.name, ''), coalesce(c.event_id, 0), coalesce(c.room_id, 0), coalesce(r.name, ''),
		coalesce(c.month, ''), c.day, c.description, c.amount, c.split, c.created_by, c.created_at, coalesce(c.bill_id, 0), c.revenue, coalesce(c.advanced_ws, 0)
		FROM shared_costs c JOIN shared_cost_bands me ON me.cost_id = c.id AND me.workspace_id = ?
		LEFT JOIN workspaces o ON o.id = c.origin_ws LEFT JOIN rooms r ON r.id = c.room_id
		WHERE `+where+` ORDER BY c.day DESC, c.id DESC LIMIT 200`, append([]any{ws}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []SharedCost{}
	for rows.Next() {
		var c SharedCost
		if err := rows.Scan(&c.ID, &c.Origin, &c.OriginName, &c.Event, &c.Room, &c.RoomName, &c.Month, &c.Day, &c.Description, &c.Amount, &c.Split, &c.CreatedBy, &c.CreatedAt, &c.Bill, &c.Revenue, &c.Advanced); err != nil {
			rows.Close()
			return nil, err
		}
		if c.Origin != ws {
			c.Event = 0 // another band's event stays theirs
		}
		c.Bands = []SharedBand{}
		out = append(out, c)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		c := &out[i]
		br, err := q.QueryContext(ctx, `SELECT b.workspace_id, w.name, b.players, coalesce(rb.share, 0), b.amount, b.status, b.decided_by, coalesce(b.paid_at, 0)
			FROM shared_cost_bands b JOIN workspaces w ON w.id = b.workspace_id
			LEFT JOIN room_bands rb ON rb.room_id = ? AND rb.workspace_id = b.workspace_id
			WHERE b.cost_id = ? ORDER BY b.workspace_id`, c.Room, c.ID)
		if err != nil {
			return nil, err
		}
		for br.Next() {
			var b SharedBand
			if err := br.Scan(&b.Band, &b.Name, &b.Players, &b.Share, &b.Amount, &b.Status, &b.DecidedBy, &b.Paid); err != nil {
				br.Close()
				return nil, err
			}
			b.Mine = b.Band == ws
			if c.Bill != 0 && !b.Mine {
				c.With = b.Name
			}
			c.Bands = append(c.Bands, b)
		}
		br.Close()
	}
	return out, nil
}

// SharedCosts lists the shared costs m's band is in; open: only its own
// open proposals.
func (s *Store) SharedCosts(ctx context.Context, m Member, open bool) ([]SharedCost, error) {
	if open {
		return s.sharedCosts(ctx, m, `me.status = 'voorstel'`)
	}
	return s.sharedCosts(ctx, m, `1`)
}

// SharedCost loads one shared cost m's band is in.
func (s *Store) SharedCost(ctx context.Context, m Member, id int64) (SharedCost, error) {
	cs, err := s.sharedCosts(ctx, m, `c.id = ?`, id)
	if err != nil {
		return SharedCost{}, err
	}
	if len(cs) == 0 {
		return SharedCost{}, ErrNotFound
	}
	return cs[0], nil
}

// SharedCostBands: the bands in a shared cost (to tell them it changed).
func (s *Store) SharedCostBands(ctx context.Context, id int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id FROM shared_cost_bands WHERE cost_id = ?`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []int64{}
	for rows.Next() {
		var b int64
		if err := rows.Scan(&b); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// ErrDecided: the proposal was already accepted or declined.
var ErrDecided = errors.New("already decided")

// AcceptSharedCost turns m's band's share into a cost entry in its pot:
// paid by holder (0 = the pot), borne by shares (equal). The origin band's
// own share keeps the event, so it comes off that gig's gage first.
func (s *Store) AcceptSharedCost(ctx context.Context, m Member, id, holder int64, shares []PotShare) (SharedCost, PotEntry, error) {
	c, err := s.SharedCost(ctx, m, id)
	if err != nil {
		return c, PotEntry{}, err
	}
	var mine SharedBand
	for _, b := range c.Bands {
		if b.Mine {
			mine = b
		}
	}
	if mine.Status == "geaccepteerd" && mine.DecidedBy == m.DisplayName {
		// A retry of an accept that landed (the answer was lost on the way): the same
		// result, never a second entry.
		var eid int64
		s.DB.QueryRowContext(ctx, `SELECT id FROM pot_entries WHERE workspace_id = ? AND shared_cost_id = ? ORDER BY id LIMIT 1`, m.Workspace.ID, id).Scan(&eid)
		if eid == 0 {
			return c, PotEntry{}, nil
		}
		entry, err := s.PotEntry(ctx, m.Workspace.ID, eid)
		return c, entry, err
	}
	if mine.Status != "voorstel" {
		return c, PotEntry{}, ErrDecided
	}
	// The entry and the status flip are one transaction (ROB-3).
	flip := func(tx *sql.Tx, _ int64) error {
		res, err := tx.ExecContext(ctx, `UPDATE shared_cost_bands SET status = 'geaccepteerd', decided_by = ?, decided_at = ? WHERE cost_id = ? AND workspace_id = ? AND status = 'voorstel'`,
			m.DisplayName, now(), id, m.Workspace.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrDecided
		}
		return nil
	}
	var entry PotEntry
	if mine.Amount > 0 {
		cat, desc, kind := "gedeeld", c.Description, pot.Cost
		if c.Room != 0 {
			cat = "oefenruimte"
		}
		event := c.Event
		if c.Bill != 0 {
			// A shared evening's share lands on the band's own gig of that night.
			event = 0
			s.DB.QueryRowContext(ctx, `SELECT CASE WHEN host_ws = ?1 THEN host_event ELSE coalesce(guest_event, 0) END FROM double_bills WHERE id = ?2`, m.Workspace.ID, c.Bill).Scan(&event)
			desc += " (samen met " + c.With + ")"
			if c.Revenue {
				kind, cat = pot.Income, "gage"
			}
		} else if c.Origin != m.Workspace.ID {
			desc += " (gedeeld met " + c.OriginName + ")"
		}
		e := PotEntry{Kind: kind, Category: cat, Day: c.Day, Event: event, Description: desc, Amount: mine.Amount, Holder: holder, Split: "equal", Shares: shares}
		if entry, err = s.createPotEntryThen(ctx, m, e, c.ID, flip); err != nil {
			return c, PotEntry{}, err
		}
	} else if err := s.tx(ctx, func(tx *sql.Tx) error { return flip(tx, 0) }); err != nil {
		return c, PotEntry{}, err
	}
	c, err = s.SharedCost(ctx, m, id)
	return c, entry, err
}

// DeclineSharedCost: m's band does not take its share.
func (s *Store) DeclineSharedCost(ctx context.Context, m Member, id int64) (SharedCost, error) {
	res, err := s.DB.ExecContext(ctx, `UPDATE shared_cost_bands SET status = 'afgewezen', decided_by = ?, decided_at = ? WHERE cost_id = ? AND workspace_id = ? AND status = 'voorstel'`,
		m.DisplayName, now(), id, m.Workspace.ID)
	if err != nil {
		return SharedCost{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err := s.SharedCost(ctx, m, id); err != nil {
			return SharedCost{}, err
		}
		return SharedCost{}, ErrDecided
	}
	return s.SharedCost(ctx, m, id)
}

// DeleteSharedCost: the origin band withdraws its proposal while no other
// band has accepted it. Its own accepted entry stays as a plain cost.
func (s *Store) DeleteSharedCost(ctx context.Context, m Member, id int64) error {
	c, err := s.SharedCost(ctx, m, id)
	if err != nil {
		return err
	}
	if c.Origin != m.Workspace.ID {
		return ErrForbidden
	}
	for _, b := range c.Bands {
		if !b.Mine && b.Status == "geaccepteerd" {
			return ErrDecided
		}
	}
	_, err = s.DB.ExecContext(ctx, `DELETE FROM shared_costs WHERE id = ?`, id)
	return err
}
