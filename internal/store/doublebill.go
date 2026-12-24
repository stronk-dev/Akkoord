package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

// One evening, two bands (E80, DESIGN §10.14b; band leader's decisions of
// 22 Dec 2026). After "Wij willen wel" the host band makes one evening of a
// double bill: an agreement card without a mediator (table double_bills)
// that links the host's gig to the guest band's own gig.
//
//   - Each band confirms only its own line (set length, what it brings, the
//     contact, the stream of its own set). A change to a band's line clears
//     only that band's confirmation; a change to the shared times or a cost
//     before the evening clears both. Saving on a stale card is ErrStale.
//   - The guest gets its own event at once, as a voorstel labelled "Samen
//     met <host>"; confirming makes it an optie, a card both bands confirmed
//     (rond) makes it bevestigd. The event stays the band's own.
//   - Rond is never typed: it is derived from both confirmations.
//   - The host's gig moved in its planner: the card takes the new date,
//     clears both confirmations, and the guest's gig moves only when the
//     guest confirms the new date.
//   - The guest calls off: its gig is struck, the host keeps its night and
//     chooses (a new call, play alone, call it all off). The host calls off
//     the whole night: it lapses for both (the guest cannot take it over).
//   - Members of both bands are not "kan niet" for these two gigs.
//   - The public listing is one item, "Host + Guest" in playing order; the
//     guest is named only once it confirmed and allows public gigs itself
//     (band page on, plan allows public pages), else "Host + gast".
//   - Streaming is per set: each band's line says who may watch its own set
//     (nee, leden en aanhang van beide bands, openbaar); the stream pauses
//     by itself during a set without consent.

// BillTimes: the running order both bands agree on.
type BillTimes struct {
	LoadIn     string `json:"load_in"`
	Soundcheck string `json:"soundcheck"`
	Doors      string `json:"doors"`
	Start      string `json:"start"` // the first set
	End        string `json:"end"`
	Changeover int    `json:"changeover"` // minutes between the sets
	First      string `json:"first"`      // host | guest: who plays first
}

// BillLine: one band's own line.
type BillLine struct {
	SetMin  int      `json:"set_min"`
	Brings  []string `json:"brings"`
	Contact string   `json:"contact"`
	Live    string   `json:"live"`   // nee | leden | openbaar
	Replay  string   `json:"replay"` // none | 30d | always (openbaar only)
}

// BillSide is one band on the card.
type BillSide struct {
	Band        int64    `json:"band"`
	Name        string   `json:"name"`
	Slug        string   `json:"slug,omitempty"`  // its public page, when on
	Event       int64    `json:"event,omitempty"` // only the viewer's own band's event
	Line        BillLine `json:"line"`
	SetStart    string   `json:"set_start"`
	SetEnd      string   `json:"set_end"`
	Confirmed   int64    `json:"confirmed_at,omitempty"`
	ConfirmedBy string   `json:"confirmed_by,omitempty"`
	Changed     string   `json:"changed,omitempty"`
	Cancelled   int64    `json:"cancelled_at,omitempty"`
	// Avail: the other band's Kom je? in one word (compleet | open), never
	// who; a band reads its own answers in its own planner.
	Avail string `json:"avail,omitempty"`
}

// BillTransfer: who settles with whom after a band accepted its share of a
// cost (or revenue) the other band paid (or received) for both.
type BillTransfer struct {
	Cost   int64  `json:"cost"`
	From   string `json:"from"`
	To     string `json:"to"`
	Amount int64  `json:"amount"`
	Paid   bool   `json:"paid"`
}

// BillCard is the shared evening as a member of one of the two bands sees it.
type BillCard struct {
	ID      int64     `json:"id"`
	Rev     int64     `json:"rev"`
	Role    string    `json:"role"`              // host | guest: the viewer's band
	State   string    `json:"state"`             // wacht | rond | gespeeld | afgezegd | afgelast
	Waiting string    `json:"waiting,omitempty"` // host | guest | both
	Day     string    `json:"day"`
	Part    string    `json:"part"`
	Place   string    `json:"place"`
	Moved   string    `json:"moved,omitempty"` // the date the guest last confirmed, when the host moved the gig
	Times   BillTimes `json:"times"`
	Host    BillSide  `json:"host"`
	Guest   BillSide  `json:"guest"`
	Listing string    `json:"listing"` // the public listing's names
	Named   bool      `json:"named"`   // the guest's name is in the public listing
	// Both: members who play in both bands; AlsoAt: the viewer plays in the
	// other band too, at that set start.
	Both     int    `json:"both,omitempty"`
	AlsoAt   string `json:"also_at,omitempty"`
	Reason   string `json:"reason,omitempty"` // the guest's reason for calling off
	Choice   string `json:"choice,omitempty"` // the host's choice after the guest called off
	Post     int64  `json:"post,omitempty"`   // the call it came from (host only)
	Venue    bool   `json:"venue"`            // a venue link exists
	Playing  string `json:"now_playing"`      // host | guest | none | "" (by the clock)
	Revenue  bool   `json:"revenue_open"`     // revenue may be entered (from the evening on)
	NoIncome bool   `json:"no_income,omitempty"`
	CanEdit  bool   `json:"can_edit"`
	// Costs and Transfers: the evening's shared costs and revenue, whole for
	// both bands (they are theirs together); what each band does with its
	// share stays in its own Geld.
	Costs     []SharedCost   `json:"costs"`
	Transfers []BillTransfer `json:"transfers"`

	hostEvent, guestEvent, post int64
	confirmedDay                string
	hostState, guestState       string
}

// BillRef: the planner's mark on a gig that belongs to a shared evening.
type BillRef struct {
	ID    int64  `json:"id"`
	Role  string `json:"role"`  // host | guest
	With  string `json:"with"`  // the other band's name
	State string `json:"state"` // the card's state
	// Other: the other band's set (start–end), for the draaiboek's timeline.
	Other string `json:"other,omitempty"`
	First bool   `json:"first,omitempty"` // this band plays first
	// Listed: how the public listing names the other band ("gast" for a
	// guest that did not allow its name).
	Listed string `json:"-"`
}

const billCols = `s.id, s.rev, s.host_ws, hw.name, CASE WHEN hp.public_on = 1 THEN coalesce(hp.public_slug, '') ELSE '' END,
 s.guest_ws, gw.name, CASE WHEN gp.public_on = 1 THEN coalesce(gp.public_slug, '') ELSE '' END,
 s.host_event, coalesce(s.guest_event, 0), coalesce(s.post_id, 0), s.day, he.day, he.part, he.place, he.state, coalesce(ge.state, ''),
 s.times, s.host_line, s.guest_line, coalesce(s.host_ok, 0), s.host_ok_by, coalesce(s.guest_ok, 0), s.guest_ok_by,
 s.host_changed, s.guest_changed, coalesce(s.guest_cancelled_at, 0), s.cancel_reason, s.host_choice, coalesce(s.cancelled_at, 0),
 s.now_playing, s.venue_hash IS NOT NULL,
 coalesce(gp.public_on, 0) = 1 AND coalesce(gpl.may_public, 1) = 1`

const billFrom = ` FROM double_bills s JOIN workspaces hw ON hw.id = s.host_ws JOIN workspaces gw ON gw.id = s.guest_ws
 JOIN events he ON he.id = s.host_event LEFT JOIN events ge ON ge.id = s.guest_event
 LEFT JOIN band_pages hp ON hp.workspace_id = s.host_ws LEFT JOIN band_pages gp ON gp.workspace_id = s.guest_ws
 LEFT JOIN plans gpl ON gpl.key = gw.plan `

// billOpen: the card still holds (neither the night nor the guest's line was called off).
const billOpen = ` s.cancelled_at IS NULL AND s.guest_cancelled_at IS NULL `

func scanBill(row interface{ Scan(...any) error }) (BillCard, bool, error) {
	var c BillCard
	var times, hl, gl string
	var named bool
	err := row.Scan(&c.ID, &c.Rev, &c.Host.Band, &c.Host.Name, &c.Host.Slug, &c.Guest.Band, &c.Guest.Name, &c.Guest.Slug,
		&c.hostEvent, &c.guestEvent, &c.post, &c.confirmedDay, &c.Day, &c.Part, &c.Place, &c.hostState, &c.guestState,
		&times, &hl, &gl, &c.Host.Confirmed, &c.Host.ConfirmedBy, &c.Guest.Confirmed, &c.Guest.ConfirmedBy,
		&c.Host.Changed, &c.Guest.Changed, &c.Guest.Cancelled, &c.Reason, &c.Choice, &c.Host.Cancelled,
		&c.Playing, &c.Venue, &named)
	if err != nil {
		return c, false, err
	}
	json.Unmarshal([]byte(times), &c.Times)
	json.Unmarshal([]byte(hl), &c.Host.Line)
	json.Unmarshal([]byte(gl), &c.Guest.Line)
	c.Host.Line.norm()
	c.Guest.Line.norm()
	c.derive(time.Now())
	return c, named, nil
}

func (l *BillLine) norm() {
	if l.Brings == nil {
		l.Brings = []string{}
	}
	if l.Live == "" {
		l.Live = "nee"
	}
	if l.Replay == "" {
		l.Replay = "none"
	}
}

// clockMin reads HH:MM as minutes after midnight (-1: empty or invalid).
func clockMin(s string) int {
	h, m, ok := strings.Cut(s, ":")
	if !ok || len(m) != 2 {
		return -1
	}
	hh, err1 := strconv.Atoi(h)
	mm, err2 := strconv.Atoi(m)
	if err1 != nil || err2 != nil || hh < 0 || hh > 23 || mm < 0 || mm > 59 {
		return -1
	}
	return hh*60 + mm
}

func clockStr(min int) string {
	min = ((min % 1440) + 1440) % 1440
	return fmt.Sprintf("%02d:%02d", min/60, min%60)
}

// SetTimes: each band's set from the running order (also past midnight).
func (t BillTimes) SetTimes(host, guest int) (hs, he, gs, ge string) {
	start := clockMin(t.Start)
	if start < 0 {
		return
	}
	firstLen, secondLen := guest, host
	if t.First == "host" {
		firstLen, secondLen = host, guest
	}
	a1, a2 := start, start+firstLen
	b1 := a2 + max(t.Changeover, 0)
	b2 := b1 + secondLen
	if t.First == "host" {
		return clockStr(a1), clockStr(a2), clockStr(b1), clockStr(b2)
	}
	return clockStr(b1), clockStr(b2), clockStr(a1), clockStr(a2)
}

func (c *BillCard) derive(now time.Time) {
	c.Host.SetStart, c.Host.SetEnd, c.Guest.SetStart, c.Guest.SetEnd = c.Times.SetTimes(c.Host.Line.SetMin, c.Guest.Line.SetMin)
	if c.confirmedDay != "" && c.confirmedDay != c.Day {
		c.Moved = c.confirmedDay
	}
	today := now.Format(time.DateOnly)
	c.Waiting = ""
	switch {
	case c.Host.Cancelled != 0 || c.hostState == "geschrapt":
		c.State = "afgelast"
	case c.Guest.Cancelled != 0:
		c.State = "afgezegd"
	case c.Host.Confirmed != 0 && c.Guest.Confirmed != 0 && c.Moved == "":
		c.State = "rond"
		if c.Day < today {
			c.State = "gespeeld"
		}
	default:
		c.State = "wacht"
		guestOK := c.Guest.Confirmed != 0 && c.Moved == ""
		switch {
		case c.Host.Confirmed == 0 && !guestOK:
			c.Waiting = "both"
		case c.Host.Confirmed == 0:
			c.Waiting = "host"
		default:
			c.Waiting = "guest"
		}
	}
	c.Revenue = c.Day <= today
}

// BillGuestWord is how the listing names a guest band that did not allow its name.
const BillGuestWord = "gast"

// billListing: the public names, the host first ("De Wolven + gast", band
// leader's decision of 22 Dec 2026). The guest is named only once it
// confirmed and allows public gigs itself.
func billListing(c BillCard, named bool) (string, bool) {
	if c.Guest.Cancelled != 0 {
		return c.Host.Name, false
	}
	guest := BillGuestWord
	ok := named && c.Guest.Confirmed != 0
	if ok {
		guest = c.Guest.Name
	}
	return c.Host.Name + " + " + guest, ok
}

func (s *Store) billRow(ctx context.Context, q queryer, where string, args ...any) (BillCard, bool, error) {
	c, named, err := scanBill(q.QueryRowContext(ctx, `SELECT `+billCols+billFrom+` WHERE `+where+` ORDER BY s.id DESC LIMIT 1`, args...))
	if errors.Is(err, sql.ErrNoRows) {
		return c, false, ErrNotFound
	}
	return c, named, err
}

// billFor: the card of id as m's band sees it (ErrNotFound when it has no line).
func (s *Store) billFor(ctx context.Context, q queryer, m Member, id int64) (BillCard, error) {
	c, named, err := s.billRow(ctx, q, `s.id = ?`, id)
	if err != nil {
		return c, err
	}
	ws := m.Workspace.ID
	switch ws {
	case c.Host.Band:
		c.Role = "host"
		c.Host.Event = c.hostEvent
		c.Post = c.post
	case c.Guest.Band:
		c.Role = "guest"
		c.Guest.Event = c.guestEvent
		c.Choice = ""
	default:
		return BillCard{}, ErrNotFound
	}
	if !Full(m.Tier) {
		return BillCard{}, ErrNotFound
	}
	c.Listing, c.Named = billListing(c, named)
	c.CanEdit = m.Tier == TierLid && s.ProbationUntil(ctx, m.Account) == 0 && c.State != "afgelast" && !(c.Role == "guest" && c.State == "afgezegd")
	// The other band's Kom je? as one word; never who.
	other, otherEvent, side := c.Guest.Band, c.guestEvent, &c.Guest
	if c.Role == "guest" {
		other, otherEvent, side = c.Host.Band, c.hostEvent, &c.Host
	}
	if otherEvent != 0 {
		var yes, total int
		// Whoever that date asks (askedRule): never a coach, an invaller only for their own dates.
		q.QueryRowContext(ctx, `SELECT count(av.member_id), count(m.id) FROM events e
			JOIN members m ON m.workspace_id = e.workspace_id AND m.removed_at IS NULL AND `+askedOf("m")+`
			LEFT JOIN availability av ON av.member_id = m.id AND av.workspace_id = m.workspace_id AND av.day = ? AND av.part = ? AND av.answer = 'kan'
			WHERE e.workspace_id = ? AND e.id = ?`, c.Day, c.Part, other, otherEvent).Scan(&yes, &total)
		side.Avail = "open"
		if total > 0 && yes >= total {
			side.Avail = "compleet"
		}
	}
	q.QueryRowContext(ctx, `SELECT count(DISTINCT a.account_id) FROM members a JOIN members b ON b.account_id = a.account_id
		AND b.workspace_id = ? AND b.removed_at IS NULL AND b.tier IN ('lid', 'invaller')
		WHERE a.workspace_id = ? AND a.removed_at IS NULL AND a.tier IN ('lid', 'invaller') AND a.account_id IS NOT NULL`, c.Guest.Band, c.Host.Band).Scan(&c.Both)
	if m.Account != 0 {
		var also bool
		q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))`, m.Account, other).Scan(&also)
		if also {
			c.AlsoAt = side.SetStart
			if c.AlsoAt == "" {
				c.AlsoAt = "–"
			}
		}
	}
	if c.Costs, err = s.sharedCostsQ(ctx, q, m, `c.bill_id = ?`, c.ID); err != nil {
		return c, err
	}
	c.Transfers = []BillTransfer{}
	hasIncome := false
	for _, cost := range c.Costs {
		hasIncome = hasIncome || cost.Revenue
		if cost.Advanced == 0 {
			continue
		}
		var by string
		for _, b := range cost.Bands {
			if b.Band == cost.Advanced {
				by = b.Name
			}
		}
		for _, b := range cost.Bands {
			if b.Band == cost.Advanced || b.Status != "geaccepteerd" || b.Amount == 0 {
				continue
			}
			t := BillTransfer{Cost: cost.ID, From: b.Name, To: by, Amount: b.Amount, Paid: b.Paid != 0}
			if cost.Revenue {
				t.From, t.To = by, b.Name
			}
			c.Transfers = append(c.Transfers, t)
		}
	}
	c.NoIncome = c.State == "gespeeld" && !hasIncome
	return c, nil
}

// BillCard loads shared evening id for m (ErrNotFound unless m's band has a line).
func (s *Store) BillCard(ctx context.Context, m Member, id int64) (BillCard, error) {
	return s.billFor(ctx, s.DB, m, id)
}

// BillForEvent: the shared evening of m's band's gig (an open one first).
func (s *Store) BillForEvent(ctx context.Context, m Member, event int64) (BillCard, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM double_bills s WHERE (host_event = ?1 AND host_ws = ?2) OR (guest_event = ?1 AND guest_ws = ?2)
		ORDER BY `+billOpen+` DESC, id DESC LIMIT 1`, event, m.Workspace.ID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return BillCard{}, ErrNotFound
	}
	if err != nil {
		return BillCard{}, err
	}
	return s.BillCard(ctx, m, id)
}

// billRefs marks band ws's gigs that belong to a shared evening (planner,
// afspraak, draaiboek) and gives them the card's set end.
func (s *Store) billRefs(ctx context.Context, events []Event) {
	idx := map[int64]int{}
	ids := make([]string, 0, len(events))
	for i, e := range events {
		if e.Kind == "optreden" {
			idx[e.ID] = i
			ids = append(ids, strconv.FormatInt(e.ID, 10))
		}
	}
	if len(ids) == 0 {
		return
	}
	in := strings.Join(ids, ",")
	rows, err := s.DB.QueryContext(ctx, `SELECT `+billCols+billFrom+` WHERE s.host_event IN (`+in+`) OR s.guest_event IN (`+in+`)
		ORDER BY s.id`)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		c, named, err := scanBill(rows)
		if err != nil {
			return
		}
		ref := BillRef{ID: c.ID, State: c.State}
		_, listed := billListing(c, named)
		own := c.Host
		i, ok := idx[c.hostEvent]
		if ok {
			ref.Role, ref.With, ref.Other, ref.First = "host", c.Guest.Name, joinSet(c.Guest), c.Times.First == "host"
			ref.Listed = BillGuestWord
			if listed {
				ref.Listed = c.Guest.Name
			}
		} else if i, ok = idx[c.guestEvent]; ok && c.guestEvent != 0 {
			own = c.Guest
			ref.Role, ref.With, ref.Other, ref.First = "guest", c.Host.Name, joinSet(c.Host), c.Times.First != "host"
			ref.Listed = c.Host.Name
		} else {
			continue
		}
		r := ref
		events[i].Bill = &r
		if own.SetEnd != "" && ref.State != "afgezegd" && ref.State != "afgelast" {
			if events[i].Details == nil {
				events[i].Details = &GigDetails{}
			}
			events[i].Details.SetEnd = own.SetEnd
		}
	}
}

func joinSet(side BillSide) string {
	if side.SetStart == "" {
		return ""
	}
	return side.SetStart + "–" + side.SetEnd
}

// ---------- starting ----------

// BillStart: where a shared evening comes from. Reaction: an accepted "Wij
// willen wel" on the host's support call; Guest: a band the host shares a
// space with; Event: the host's gig (else the call's gig; else Day makes
// one, as a voorstel in the host's planner).
type BillStart struct {
	Event    int64  `json:"event"`
	Reaction int64  `json:"reaction"`
	Guest    int64  `json:"guest"`
	Day      string `json:"day"`
	Part     string `json:"part"`
	Start    string `json:"start"`
	Place    string `json:"place"`
}

// BillOption: a band the host may make an evening with, and from where.
type BillOption struct {
	Band     int64  `json:"band"`
	Name     string `json:"name"`
	Reaction int64  `json:"reaction,omitempty"`
	Event    int64  `json:"event,omitempty"` // the gig of the call it reacted to
	Day      string `json:"day,omitempty"`
}

// BillOptions: the bands m's band may start a shared evening with: those
// whose "Wij willen wel" it accepted on a support call (with that call's
// gig), then the bands it shares a space with. event > 0 narrows the
// reactions to that gig's call.
func (s *Store) BillOptions(ctx context.Context, m Member, event int64) ([]BillOption, error) {
	ws := m.Workspace.ID
	out := []BillOption{}
	seen := map[int64]bool{}
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, r.id, coalesce(e.id, 0), coalesce(e.day, '')
		FROM prikbord_reactions r JOIN prikbord_posts p ON p.id = r.post_id
		JOIN members rm ON rm.id = r.member_id JOIN workspaces w ON w.id = rm.workspace_id
		LEFT JOIN events e ON e.workspace_id = p.workspace_id AND e.kind = 'optreden' AND e.state != 'geschrapt'
		  AND json_extract(e.details, '$.announcement.support') = p.id
		WHERE p.workspace_id = ?1 AND p.kind = 'support' AND r.state = 'accepted' AND w.id != ?1
		  AND (?2 = 0 OR e.id = ?2)
		  AND NOT EXISTS (SELECT 1 FROM band_blocks b WHERE (b.workspace_id = ?1 AND b.blocked_ws = w.id) OR (b.workspace_id = w.id AND b.blocked_ws = ?1))
		ORDER BY r.decided_at DESC, r.id DESC LIMIT 50`, ws, event)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var o BillOption
		if err := rows.Scan(&o.Band, &o.Name, &o.Reaction, &o.Event, &o.Day); err != nil {
			rows.Close()
			return nil, err
		}
		if !seen[o.Band] {
			seen[o.Band] = true
			out = append(out, o)
		}
	}
	rows.Close()
	cands, err := s.CostCandidates(ctx, m, 0)
	if err != nil {
		return nil, err
	}
	for _, b := range cands {
		if !seen[b.ID] {
			seen[b.ID] = true
			out = append(out, BillOption{Band: b.ID, Name: b.Name})
		}
	}
	return out, nil
}

// billMember: a lid of band ws who acts for it in a state move.
func billMember(ctx context.Context, q queryer, ws int64) Member {
	m := Member{Workspace: Workspace{ID: ws}}
	q.QueryRowContext(ctx, `SELECT coalesce((SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY id LIMIT 1), 0)`, ws).Scan(&m.ID)
	return m
}

// StartBill: a lid of the host band (after probation) makes one evening with
// a guest band. The host's own line is confirmed by the starter; the guest
// gets its gig as a voorstel and a notice.
func (s *Store) StartBill(ctx context.Context, m Member, in BillStart) (BillCard, []int64, error) {
	if m.Tier != TierLid || s.ProbationUntil(ctx, m.Account) != 0 {
		return BillCard{}, nil, ErrForbidden
	}
	ws := m.Workspace.ID
	var guest, post int64
	opts, err := s.BillOptions(ctx, m, 0)
	if err != nil {
		return BillCard{}, nil, err
	}
	for _, o := range opts {
		if in.Reaction != 0 && o.Reaction == in.Reaction || in.Reaction == 0 && in.Guest != 0 && o.Band == in.Guest {
			guest = o.Band
			if o.Reaction != 0 && in.Event == 0 {
				in.Event = o.Event
			}
		}
	}
	if guest == 0 {
		return BillCard{}, nil, ErrNotFound
	}
	if in.Reaction != 0 {
		s.DB.QueryRowContext(ctx, `SELECT r.post_id FROM prikbord_reactions r JOIN prikbord_posts p ON p.id = r.post_id WHERE r.id = ? AND p.workspace_id = ?`, in.Reaction, ws).Scan(&post)
	}
	var created BillCard
	var told []int64
	err = s.tx(ctx, func(tx *sql.Tx) error {
		event := in.Event
		if event == 0 {
			if _, err := time.Parse(time.DateOnly, in.Day); err != nil {
				return ErrBadChoice
			}
			part := in.Part
			if part != "middag" {
				part = "avond"
			}
			if in.Start != "" && clockMin(in.Start) < 0 {
				return ErrBadChoice
			}
			id, err := insertEvent(ctx, tx, m, Event{Day: in.Day, Part: part, Kind: "optreden", Start: in.Start, Place: strings.TrimSpace(in.Place), State: "voorstel"})
			if err != nil {
				return err
			}
			event = id
		}
		var day, part, start, place, state, details string
		err := tx.QueryRowContext(ctx, `SELECT day, part, coalesce(start, ''), place, state, details FROM events WHERE id = ? AND workspace_id = ? AND kind = 'optreden'`, event, ws).
			Scan(&day, &part, &start, &place, &state, &details)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if state == "geschrapt" || day < time.Now().Format(time.DateOnly) {
			return ErrEveningState
		}
		if post == 0 {
			tx.QueryRowContext(ctx, `SELECT coalesce(json_extract(details, '$.announcement.support'), 0) FROM events WHERE id = ?`, event).Scan(&post)
			if post != 0 {
				var ok bool
				tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM prikbord_posts WHERE id = ? AND workspace_id = ?)`, post, ws).Scan(&ok)
				if !ok {
					post = 0
				}
			}
		}
		d := parseDetails(details)
		if d == nil {
			d = &GigDetails{}
		}
		times := BillTimes{LoadIn: d.LoadIn, Soundcheck: d.Soundcheck, Doors: d.Doors, Start: start, End: d.Curfew, Changeover: 15, First: "guest"}
		if d.SetStart != "" {
			times.Start = d.SetStart
		}
		host := BillLine{SetMin: 60, Brings: []string{}, Live: "nee", Replay: "none"}
		guestLine := BillLine{SetMin: 45, Brings: []string{}, Live: "nee", Replay: "none"}
		tj, _ := json.Marshal(times)
		hj, _ := json.Marshal(host)
		gj, _ := json.Marshal(guestLine)
		at := now()
		res, err := tx.ExecContext(ctx, `INSERT INTO double_bills(host_ws, host_event, guest_ws, post_id, day, times, host_line, guest_line, host_ok, host_ok_by, created_by, created_at, changed_at)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, ws, event, guest, nullable(post), day, string(tj), string(hj), string(gj), at, m.DisplayName, m.ID, at, at)
		if err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return ErrConflict
			}
			return err
		}
		id, _ := res.LastInsertId()
		hs, _, gs, _ := times.SetTimes(host.SetMin, guestLine.SetMin)
		gev, err := insertBillEvent(ctx, tx, guest, day, part, gs, place, "voorstel",
			GigDetails{LoadIn: times.LoadIn, Soundcheck: times.Soundcheck, Doors: times.Doors, SetStart: gs, Curfew: times.End})
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET guest_event = ? WHERE id = ?`, gev, id); err != nil {
			return err
		}
		// The host's own set start follows the card where the band left it as it was.
		if hs != "" {
			if _, err := tx.ExecContext(ctx, `UPDATE events SET details = json_set(details, '$.set_start', ?1), rev = rev + 1, updated_at = ?2
				WHERE id = ?3 AND coalesce(json_extract(details, '$.set_start'), '') IN ('', ?4)`, hs, at, event, times.Start); err != nil {
				return err
			}
		}
		if created, err = s.billFor(ctx, tx, m, id); err != nil {
			return err
		}
		told = billNotify(ctx, tx, guest, m.ID, gev, day, "samen")
		return nil
	})
	for _, id := range told {
		s.noticed(0, id, 0)
	}
	return created, told, err
}

// insertBillEvent: the guest band's own gig of the evening. Nobody of the
// guest band planned it, so it has no creator; the notice tells the band.
func insertBillEvent(ctx context.Context, tx *sql.Tx, ws int64, day, part, start, place, state string, d GigDetails) (int64, error) {
	t := now()
	res, err := tx.ExecContext(ctx, `INSERT INTO events(workspace_id, day, part, kind, start, place, note, created_at, updated_at, state, state_at, details)
		VALUES (?,?,?,'optreden',?,?,'',?,?,?,?,?)`, ws, day, part, nullable(start), place, t, t, state, nowMS(), detailsJSON(&d))
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// billNotify: every lid and invaller of band ws gets an event notice (what
// "<what>:optreden"), by the other band's acting member (the bell names
// that band).
func billNotify(ctx context.Context, tx *sql.Tx, ws, by, event int64, day, what string) []int64 {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller')`, ws)
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var v int64
		rows.Scan(&v)
		ids = append(ids, v)
	}
	rows.Close()
	var out []int64
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, event_id, day, what, created_at) VALUES (?, 'event', ?, ?, ?, ?, ?)`,
			id, nullable(by), nullable(event), day, what+":optreden", nowMS()); err == nil {
			out = append(out, id)
		}
	}
	return out
}

// ---------- changing ----------

// BillEdit is one change to the card.
type BillEdit struct {
	Action  string     `json:"action"` // line | times | confirm | cancel | choice | playing | paid | venue | venue-off
	Rev     int64      `json:"rev"`
	Line    *BillLine  `json:"line,omitempty"`
	Times   *BillTimes `json:"times,omitempty"`
	Reason  string     `json:"reason,omitempty"`
	Choice  string     `json:"choice,omitempty"`  // oproep | alleen | afzeggen
	Playing string     `json:"playing,omitempty"` // host | guest | none | "" (by the clock)
	Cost    int64      `json:"cost,omitempty"`    // paid: the cost whose transfer was paid
}

// BillResult: the card after a change, who to ping, and a venue link made now.
type BillResult struct {
	Card     BillCard
	Told     []int64
	Bands    []int64
	VenueKey string
}

// BillBrings: what a band can bring (chips on its line).
var BillBrings = []string{"drumstel", "basversterker", "gitaarversterker", "pa", "toetsen", "monitors", "licht"}

func validLine(l *BillLine) error {
	l.Contact = strings.TrimSpace(l.Contact)
	if l.SetMin < 0 || l.SetMin > 600 || len([]rune(l.Contact)) > 80 || len(l.Brings) > len(BillBrings) {
		return ErrBadChoice
	}
	if l.Brings == nil {
		l.Brings = []string{}
	}
	for _, b := range l.Brings {
		if !slices.Contains(BillBrings, b) {
			return ErrBadChoice
		}
	}
	slices.Sort(l.Brings)
	l.Brings = slices.Compact(l.Brings)
	if !slices.Contains([]string{"nee", "leden", "openbaar"}, l.Live) || !slices.Contains([]string{"none", "30d", "always"}, l.Replay) {
		return ErrBadChoice
	}
	if l.Live != "openbaar" {
		l.Replay = "none"
	}
	return nil
}

func validTimes(t *BillTimes) error {
	for _, v := range []string{t.LoadIn, t.Soundcheck, t.Doors, t.Start, t.End} {
		if v != "" && clockMin(v) < 0 {
			return ErrBadChoice
		}
	}
	if t.Changeover < 0 || t.Changeover > 240 || t.First != "host" && t.First != "guest" {
		return ErrBadChoice
	}
	return nil
}

// The change notes are structured keys the app words in the reader's
// language: "<field>=<old>><new>", joined with "; ".
func lineDiff(a, b BillLine) string {
	var out []string
	if a.SetMin != b.SetMin {
		out = append(out, fmt.Sprintf("set=%d>%d", a.SetMin, b.SetMin))
	}
	if strings.Join(a.Brings, ",") != strings.Join(b.Brings, ",") {
		out = append(out, "brings="+strings.Join(a.Brings, ",")+">"+strings.Join(b.Brings, ","))
	}
	if a.Contact != b.Contact {
		out = append(out, "contact="+strings.ReplaceAll(a.Contact, ";", ",")+">"+strings.ReplaceAll(b.Contact, ";", ","))
	}
	if a.Live != b.Live || a.Replay != b.Replay {
		out = append(out, "live="+a.Live+">"+b.Live)
	}
	return strings.Join(out, "; ")
}

func timesDiff(a, b BillTimes) string {
	var out []string
	for _, x := range [][3]string{{"load_in", a.LoadIn, b.LoadIn}, {"soundcheck", a.Soundcheck, b.Soundcheck}, {"doors", a.Doors, b.Doors},
		{"start", a.Start, b.Start}, {"end", a.End, b.End}} {
		if x[1] != x[2] {
			out = append(out, x[0]+"="+x[1]+">"+x[2])
		}
	}
	if a.Changeover != b.Changeover {
		out = append(out, fmt.Sprintf("changeover=%d>%d", a.Changeover, b.Changeover))
	}
	if a.First != b.First {
		out = append(out, "first="+a.First+">"+b.First)
	}
	return strings.Join(out, "; ")
}

func joinChange(old, add string) string {
	switch {
	case old == "":
		return add
	case add == "":
		return old
	}
	return old + "; " + add
}

// EditBill applies one change by member m of one of the two bands.
func (s *Store) EditBill(ctx context.Context, m Member, id int64, e BillEdit) (BillResult, error) {
	var out BillResult
	err := s.tx(ctx, func(tx *sql.Tx) error {
		c, err := s.billFor(ctx, tx, m, id)
		if err != nil {
			return err
		}
		out.Bands = []int64{c.Host.Band, c.Guest.Band}
		host := c.Role == "host"
		lid := m.Tier == TierLid && s.ProbationUntil(ctx, m.Account) == 0
		switch {
		case e.Action == "choice":
			if !host || !lid {
				return ErrForbidden
			}
		case e.Action == "paid":
			if !lid {
				return ErrForbidden
			}
		case !c.CanEdit:
			if lid && (c.State == "afgelast" || c.State == "afgezegd") {
				return ErrEveningState
			}
			return ErrForbidden
		}
		if e.Action != "paid" && e.Action != "playing" && e.Rev != c.Rev {
			return ErrStale
		}
		at := now()
		bump := func(set string, args ...any) error {
			_, err := tx.ExecContext(ctx, `UPDATE double_bills SET `+set+`, rev = rev + 1, changed_at = ? WHERE id = ?`, append(args, at, id)...)
			return err
		}
		other, otherEvent := c.Guest.Band, c.guestEvent
		if !host {
			other, otherEvent = c.Host.Band, c.hostEvent
		}
		switch e.Action {
		case "line":
			if e.Line == nil {
				return ErrBadChoice
			}
			l := *e.Line
			if err := validLine(&l); err != nil {
				return err
			}
			cur, col, prev := c.Guest.Line, "guest", c.Guest.Changed
			if host {
				cur, col, prev = c.Host.Line, "host", c.Host.Changed
			}
			diff := lineDiff(cur, l)
			if diff == "" {
				break
			}
			lj, _ := json.Marshal(l)
			if err := bump(col+"_line = ?, "+col+"_ok = NULL, "+col+"_ok_by = '', "+col+"_changed = ?, rond_at = NULL", string(lj), joinChange(prev, diff)); err != nil {
				return err
			}
			if err := s.billApply(ctx, tx, id, c); err != nil {
				return err
			}
			out.Told = billNotify(ctx, tx, other, m.ID, otherEvent, c.Day, "samenregel")
		case "times":
			if e.Times == nil {
				return ErrBadChoice
			}
			t := *e.Times
			if err := validTimes(&t); err != nil {
				return err
			}
			diff := timesDiff(c.Times, t)
			if diff == "" {
				break
			}
			tj, _ := json.Marshal(t)
			if err := bump(`times = ?, host_ok = NULL, host_ok_by = '', guest_ok = NULL, guest_ok_by = '', rond_at = NULL, host_changed = ?, guest_changed = ?`,
				string(tj), joinChange(c.Host.Changed, diff), joinChange(c.Guest.Changed, diff)); err != nil {
				return err
			}
			if err := s.billApply(ctx, tx, id, c); err != nil {
				return err
			}
			out.Told = billNotify(ctx, tx, other, m.ID, otherEvent, c.Day, "samentijd")
		case "confirm":
			if host {
				if c.Host.Confirmed != 0 {
					break
				}
				if err := bump(`host_ok = ?, host_ok_by = ?, host_changed = ''`, at, m.DisplayName); err != nil {
					return err
				}
			} else {
				if c.Guest.Confirmed != 0 && c.Moved == "" {
					break
				}
				gev := c.guestEvent
				if gev == 0 {
					if gev, err = insertBillEvent(ctx, tx, c.Guest.Band, c.Day, c.Part, c.Guest.SetStart, c.Place, "voorstel",
						GigDetails{LoadIn: c.Times.LoadIn, Soundcheck: c.Times.Soundcheck, Doors: c.Times.Doors, SetStart: c.Guest.SetStart, Curfew: c.Times.End}); err != nil {
						return err
					}
				} else if c.Moved != "" {
					// The guest saw the new date: only now does its gig move.
					if _, err := tx.ExecContext(ctx, `UPDATE events SET day = ?, part = ?, state_at = ?, rev = rev + 1, updated_at = ? WHERE id = ?`, c.Day, c.Part, nowMS(), at, gev); err != nil {
						return err
					}
				}
				if err := bump(`guest_ok = ?, guest_ok_by = ?, guest_changed = '', guest_event = ?, day = ?`, at, m.DisplayName, gev, c.Day); err != nil {
					return err
				}
				if err := moveEvent(ctx, tx, m, gev, "optie"); err != nil {
					return err
				}
			}
			after, _, err := s.billRow(ctx, tx, `s.id = ?`, id)
			if err != nil {
				return err
			}
			what := "samenja"
			if after.State == "rond" || after.State == "gespeeld" {
				what = "samenrond"
				if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET rond_at = coalesce(rond_at, ?) WHERE id = ?`, at, id); err != nil {
					return err
				}
				hm := billMember(ctx, tx, c.Host.Band)
				if err := moveEvent(ctx, tx, hm, after.hostEvent, "optie"); err != nil {
					return err
				}
				if err := moveEvent(ctx, tx, hm, after.hostEvent, "bevestigd"); err != nil {
					return err
				}
				gm := billMember(ctx, tx, c.Guest.Band)
				if err := moveEvent(ctx, tx, gm, after.guestEvent, "optie"); err != nil {
					return err
				}
				if err := moveEvent(ctx, tx, gm, after.guestEvent, "bevestigd"); err != nil {
					return err
				}
				if c.post != 0 {
					if _, err := tx.ExecContext(ctx, `UPDATE prikbord_posts SET closed_at = ?, outcome = 'gevonden' WHERE id = ? AND closed_at IS NULL`, at, c.post); err != nil {
						return err
					}
				}
			}
			out.Told = billNotify(ctx, tx, other, m.ID, after.eventOf(other), c.Day, what)
		case "cancel":
			reason := strings.TrimSpace(e.Reason)
			if len([]rune(reason)) > 200 {
				return ErrBadChoice
			}
			if host {
				if err := bump(`cancelled_at = ?, rond_at = NULL`, at); err != nil {
					return err
				}
				if err := billStrike(ctx, tx, c.hostEvent, at); err != nil {
					return err
				}
				if err := billStrike(ctx, tx, c.guestEvent, at); err != nil {
					return err
				}
				out.Told = billNotify(ctx, tx, c.Guest.Band, m.ID, c.guestEvent, c.Day, "samenaf")
			} else {
				if err := bump(`guest_cancelled_at = ?, cancel_reason = ?, guest_ok = NULL, rond_at = NULL`, at, reason); err != nil {
					return err
				}
				if err := billStrike(ctx, tx, c.guestEvent, at); err != nil {
					return err
				}
				out.Told = billNotify(ctx, tx, c.Host.Band, m.ID, c.hostEvent, c.Day, "samenweg")
			}
		case "choice":
			if c.State != "afgezegd" || c.Choice != "" {
				return ErrEveningState
			}
			switch e.Choice {
			case "oproep":
				if c.post == 0 {
					return ErrEveningState
				}
				day, err := time.ParseInLocation(time.DateOnly, c.Day, time.Local)
				if err != nil {
					return err
				}
				expiry := min(at+PostDays*86400, day.AddDate(0, 0, 1).Unix())
				if _, err := tx.ExecContext(ctx, `UPDATE prikbord_posts SET closed_at = NULL, outcome = '', expires_at = ? WHERE id = ?`, expiry, c.post); err != nil {
					return err
				}
				if _, err := tx.ExecContext(ctx, `UPDATE events SET details = json_set(details, '$.announcement.support', ?, '$.announcement.support_day', day)
					WHERE id = ? AND json_type(details, '$.announcement') = 'object'`, c.post, c.hostEvent); err != nil {
					return err
				}
				// The band that called off leaves the call; the other bands that
				// reacted stay as the reserve list and are asked "Nog steeds vrij?".
				if _, err := tx.ExecContext(ctx, `UPDATE prikbord_reactions SET state = 'withdrawn' WHERE post_id = ? AND member_id IN (SELECT id FROM members WHERE workspace_id = ?)`, c.post, c.Guest.Band); err != nil {
					return err
				}
			case "alleen":
			case "afzeggen":
				if err := billStrike(ctx, tx, c.hostEvent, at); err != nil {
					return err
				}
				if err := bump(`cancelled_at = ?`, at); err != nil {
					return err
				}
			default:
				return ErrBadChoice
			}
			if err := bump(`host_choice = ?`, e.Choice); err != nil {
				return err
			}
		case "playing":
			if !slices.Contains([]string{"", "host", "guest", "none"}, e.Playing) {
				return ErrBadChoice
			}
			if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET now_playing = ? WHERE id = ?`, e.Playing, id); err != nil {
				return err
			}
		case "paid":
			// Either band of the transfer marks it paid; Akkoord moves no money.
			res, err := tx.ExecContext(ctx, `UPDATE shared_cost_bands SET paid_at = CASE WHEN paid_at IS NULL THEN ?1 ELSE NULL END
				WHERE cost_id = ?2 AND status = 'geaccepteerd'
				  AND workspace_id != (SELECT advanced_ws FROM shared_costs WHERE id = ?2)
				  AND EXISTS (SELECT 1 FROM shared_costs c WHERE c.id = ?2 AND c.bill_id = ?3 AND c.advanced_ws IS NOT NULL)`,
				at, e.Cost, id)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return ErrNotFound
			}
		case "venue":
			key, hash := NewToken()
			if err := bump(`venue_hash = ?`, hash); err != nil {
				return err
			}
			out.VenueKey = key
		case "venue-off":
			if err := bump(`venue_hash = NULL`); err != nil {
				return err
			}
		default:
			return ErrBadChoice
		}
		out.Card, err = s.billFor(ctx, tx, m, id)
		return err
	})
	for _, id := range out.Told {
		s.noticed(0, id, 0)
	}
	return out, err
}

func (c BillCard) eventOf(ws int64) int64 {
	if ws == c.Host.Band {
		return c.hostEvent
	}
	return c.guestEvent
}

func billStrike(ctx context.Context, tx *sql.Tx, event, at int64) error {
	if event == 0 {
		return nil
	}
	_, err := tx.ExecContext(ctx, `UPDATE events SET state = 'geschrapt', state_at = ?, rev = rev + 1, updated_at = ? WHERE id = ? AND state != 'geschrapt'`, nowMS(), at, event)
	return err
}

// billApply writes the card's times into both bands' draaiboek where the
// band did not change the field itself (it still holds the card's previous
// value, or nothing).
func (s *Store) billApply(ctx context.Context, tx *sql.Tx, id int64, before BillCard) error {
	after, _, err := s.billRow(ctx, tx, `s.id = ?`, id)
	if err != nil {
		return err
	}
	for _, side := range []struct {
		event      int64
		prev, next BillSide
	}{{after.hostEvent, before.Host, after.Host}, {after.guestEvent, before.Guest, after.Guest}} {
		if side.event == 0 {
			continue
		}
		for _, f := range [][3]string{
			{"load_in", before.Times.LoadIn, after.Times.LoadIn},
			{"soundcheck", before.Times.Soundcheck, after.Times.Soundcheck},
			{"doors", before.Times.Doors, after.Times.Doors},
			{"set_start", side.prev.SetStart, side.next.SetStart},
			{"curfew", before.Times.End, after.Times.End},
		} {
			if f[1] == f[2] {
				continue
			}
			path := "$." + f[0]
			if _, err := tx.ExecContext(ctx, `UPDATE events SET details = CASE WHEN ?1 = '' THEN json_remove(details, ?2) ELSE json_set(details, ?2, ?1) END,
				start = CASE WHEN ?2 = '$.set_start' AND coalesce(start, '') IN ('', ?3) THEN nullif(?1, '') ELSE start END,
				rev = rev + 1, updated_at = ?4
				WHERE id = ?5 AND coalesce(json_extract(details, ?2), '') IN ('', ?3)`, f[2], path, f[1], now(), side.event); err != nil {
				return err
			}
		}
	}
	return nil
}

// billAfterEventChange: the planner changed a band's own gig. The host's
// gig struck: the night lapses for both. The host's gig moved: both lines
// confirm again and the guest hears it (its gig moves only when it
// confirms). The guest struck its own gig: it called off its line.
func (s *Store) billAfterEventChange(ctx context.Context, m Member, event int64) []int64 {
	var told []int64
	s.tx(ctx, func(tx *sql.Tx) error {
		c, _, err := s.billRow(ctx, tx, `(s.host_event = ?1 OR s.guest_event = ?1) AND`+billOpen, event)
		if err != nil {
			return err
		}
		at := now()
		if event == c.hostEvent {
			switch {
			case c.hostState == "geschrapt":
				if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET cancelled_at = ?, rond_at = NULL, rev = rev + 1, changed_at = ? WHERE id = ?`, at, at, c.ID); err != nil {
					return err
				}
				if err := billStrike(ctx, tx, c.guestEvent, at); err != nil {
					return err
				}
				told = billNotify(ctx, tx, c.Guest.Band, m.ID, c.guestEvent, c.Day, "samenaf")
			case c.Moved != "":
				diff := "day=" + c.confirmedDay + ">" + c.Day
				if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET host_ok = NULL, host_ok_by = '', guest_ok = NULL, guest_ok_by = '', rond_at = NULL,
					host_changed = ?, guest_changed = ?, rev = rev + 1, changed_at = ? WHERE id = ? AND host_changed NOT LIKE '%' || ? || '%'`,
					joinChange(c.Host.Changed, diff), joinChange(c.Guest.Changed, diff), at, c.ID, diff); err != nil {
					return err
				}
				told = billNotify(ctx, tx, c.Guest.Band, m.ID, c.guestEvent, c.Day, "samendag")
			}
			return nil
		}
		if c.guestState == "geschrapt" {
			if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET guest_cancelled_at = ?, guest_ok = NULL, rond_at = NULL, rev = rev + 1, changed_at = ? WHERE id = ?`, at, at, c.ID); err != nil {
				return err
			}
			told = billNotify(ctx, tx, c.Host.Band, m.ID, c.hostEvent, c.Day, "samenweg")
		}
		return nil
	})
	for _, id := range told {
		s.noticed(0, id, 0)
	}
	return told
}

// ---------- costs and revenue ----------

// BillCost: a cost or revenue entered once on the card.
type BillCost struct {
	Description string `json:"description"`
	Amount      int64  `json:"amount"`       // cents; ignored for split fixed
	Split       string `json:"split"`        // band | players | fixed
	Host        int64  `json:"host_amount"`  // fixed: the host's share
	Guest       int64  `json:"guest_amount"` // fixed: the guest's share
	Advanced    string `json:"advanced"`     // host | guest | "": who paid (or received) it for both
	Revenue     bool   `json:"revenue"`
	Rev         int64  `json:"rev"`
}

// AddBillCost puts a cost or revenue of the evening on the card. Each
// band's share becomes a proposal in its own Geld. A cost before the
// evening changes the agreement (both lines confirm again); revenue only
// from the evening on.
func (s *Store) AddBillCost(ctx context.Context, m Member, id int64, in BillCost) (BillResult, error) {
	var out BillResult
	in.Description = strings.TrimSpace(in.Description)
	if in.Description == "" || len([]rune(in.Description)) > 120 {
		return out, ErrBadChoice
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		c, err := s.billFor(ctx, tx, m, id)
		if err != nil {
			return err
		}
		if !c.CanEdit {
			if c.State == "afgezegd" || c.State == "afgelast" {
				return ErrEveningState
			}
			return ErrForbidden
		}
		if in.Rev != c.Rev {
			return ErrStale
		}
		if in.Revenue && !c.Revenue {
			return ErrEveningState
		}
		out.Bands = []int64{c.Host.Band, c.Guest.Band}
		players := func(ws int64) int64 {
			var n int64
			tx.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller')`, ws).Scan(&n)
			return max(n, 1)
		}
		bands := []SharedBand{{Band: c.Host.Band, Players: players(c.Host.Band)}, {Band: c.Guest.Band, Players: players(c.Guest.Band)}}
		split := in.Split
		switch in.Split {
		case "band", "players":
			if in.Amount <= 0 || in.Amount > 10_000_000 {
				return ErrBadChoice
			}
			if err := splitBands(in.Amount, in.Split, bands); err != nil {
				return err
			}
		case "fixed":
			if in.Host < 0 || in.Guest < 0 || in.Host+in.Guest <= 0 || in.Host+in.Guest > 10_000_000 {
				return ErrBadChoice
			}
			in.Amount, split = in.Host+in.Guest, "shares"
			for i := range bands {
				bands[i].Amount = in.Guest
				if bands[i].Band == c.Host.Band {
					bands[i].Amount = in.Host
				}
			}
		default:
			return ErrBadChoice
		}
		var adv int64
		switch in.Advanced {
		case "host":
			adv = c.Host.Band
		case "guest":
			adv = c.Guest.Band
		case "":
		default:
			return ErrBadChoice
		}
		own := c.hostEvent
		if c.Role == "guest" {
			own = c.guestEvent
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO shared_costs(origin_ws, event_id, day, description, amount, split, created_by, created_at, bill_id, revenue, advanced_ws)
			VALUES (?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, nullable(own), c.Day, in.Description, in.Amount, split, m.DisplayName, nowMS(), id, in.Revenue, nullable(adv))
		if err != nil {
			return err
		}
		cost, _ := res.LastInsertId()
		for _, b := range bands {
			if _, err := tx.ExecContext(ctx, `INSERT INTO shared_cost_bands(cost_id, workspace_id, players, amount) VALUES (?,?,?,?)`, cost, b.Band, b.Players, b.Amount); err != nil {
				return err
			}
		}
		if !in.Revenue && c.Day > time.Now().Format(time.DateOnly) {
			add := "cost=" + strings.ReplaceAll(in.Description, ";", ",")
			if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET host_ok = NULL, host_ok_by = '', guest_ok = NULL, guest_ok_by = '', rond_at = NULL,
				host_changed = ?, guest_changed = ?, rev = rev + 1, changed_at = ? WHERE id = ?`, joinChange(c.Host.Changed, add), joinChange(c.Guest.Changed, add), now(), id); err != nil {
				return err
			}
		} else if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET rev = rev + 1, changed_at = ? WHERE id = ?`, now(), id); err != nil {
			return err
		}
		other := c.Guest.Band
		if c.Role == "guest" {
			other = c.Host.Band
		}
		out.Told = billNotify(ctx, tx, other, m.ID, c.eventOf(other), c.Day, "samengeld")
		out.Card, err = s.billFor(ctx, tx, m, id)
		return err
	})
	for _, id := range out.Told {
		s.noticed(0, id, 0)
	}
	return out, err
}

// ---------- the public listing, the venue and the stream ----------

// PublicBand is one band of a public listing.
type PublicBand struct {
	Name  string `json:"name"`
	Slug  string `json:"slug,omitempty"`
	Guest bool   `json:"guest,omitempty"` // a guest band not named (yet)
}

// billPublic: the bands of host event ev's shared evening, the host first
// (nil when it has none, or the guest called off its line).
func (s *Store) billPublic(ctx context.Context, q queryer, ev int64) []PublicBand {
	c, named, err := s.billRow(ctx, q, `s.host_event = ? AND`+billOpen, ev)
	if err != nil {
		return nil
	}
	_, ok := billListing(c, named)
	host := PublicBand{Name: c.Host.Name, Slug: c.Host.Slug}
	guest := PublicBand{Name: BillGuestWord, Guest: true}
	if ok {
		guest = PublicBand{Name: c.Guest.Name, Slug: c.Guest.Slug}
	}
	return []PublicBand{host, guest}
}

// BillVenue: what the venue's one link shows: the evening's running order
// and, per band, its stage plot. No members, money or notes.
type BillVenue struct {
	Card    BillCard
	Updated int64
}

// BillByVenueKey: the evening behind a venue link (ErrNotFound when it was
// revoked or the night lapsed).
func (s *Store) BillByVenueKey(ctx context.Context, key string) (BillVenue, error) {
	c, _, err := s.billRow(ctx, s.DB, `s.venue_hash = ? AND s.cancelled_at IS NULL`, HashToken(key))
	if err != nil {
		return BillVenue{}, err
	}
	c.Listing, c.Named = billListing(c, true)
	var changed int64
	s.DB.QueryRowContext(ctx, `SELECT changed_at FROM double_bills WHERE id = ?`, c.ID).Scan(&changed)
	return BillVenue{Card: c, Updated: changed}, nil
}

// BillLive: the per-set consent that governs a stream on a shared evening.
type BillLive struct {
	ID      int64  `json:"id"`
	Host    int64  `json:"-"`
	Guest   int64  `json:"-"`
	Playing string `json:"playing"` // host | guest | none: who plays now
	Manual  bool   `json:"manual"`  // the streamer said so (else the card's clock)
	// Allowed: the widest audience the set playing now allows: "" (none:
	// the stream pauses), aanhang (members and entourage of both bands),
	// public. Between the sets, the narrower of the two.
	Allowed string `json:"allowed"`
	Name    string `json:"name"` // the band playing now
	Sets    []struct {
		Role  string `json:"role"`
		Name  string `json:"name"`
		Start string `json:"start"`
		End   string `json:"end"`
		Live  string `json:"live"`
	} `json:"sets"`
}

// billAudience maps a line's stream choice onto the stream's audiences.
func billAudience(live string) string {
	switch live {
	case "leden":
		return "aanhang"
	case "openbaar":
		return "public"
	}
	return ""
}

// BillLiveFor: the consent that governs a stream on host event ev at time t
// (ok false when ev is no shared evening). The streamer's choice of who
// plays now wins over the card's clock.
func (s *Store) BillLiveFor(ctx context.Context, ev int64, t time.Time) (BillLive, bool) {
	c, _, err := s.billRow(ctx, s.DB, `s.host_event = ? AND`+billOpen, ev)
	if err != nil {
		return BillLive{}, false
	}
	out := BillLive{ID: c.ID, Host: c.Host.Band, Guest: c.Guest.Band, Playing: c.Playing, Manual: c.Playing != ""}
	if out.Playing == "" {
		out.Playing = billPlayingAt(c, t)
	}
	switch out.Playing {
	case "host":
		out.Allowed, out.Name = billAudience(c.Host.Line.Live), c.Host.Name
	case "guest":
		out.Allowed, out.Name = billAudience(c.Guest.Line.Live), c.Guest.Name
	default:
		a, b := billAudience(c.Host.Line.Live), billAudience(c.Guest.Line.Live)
		switch {
		case a == "" || b == "":
			out.Allowed = ""
		case a != b:
			out.Allowed = "aanhang"
		default:
			out.Allowed = a
		}
	}
	first, second := c.Guest, c.Host
	fr, sr := "guest", "host"
	if c.Times.First == "host" {
		first, second, fr, sr = c.Host, c.Guest, "host", "guest"
	}
	for _, x := range []struct {
		role string
		side BillSide
	}{{fr, first}, {sr, second}} {
		out.Sets = append(out.Sets, struct {
			Role  string `json:"role"`
			Name  string `json:"name"`
			Start string `json:"start"`
			End   string `json:"end"`
			Live  string `json:"live"`
		}{x.role, x.side.Name, x.side.SetStart, x.side.SetEnd, x.side.Line.Live})
	}
	return out, true
}

// billPlayingAt: whose set runs at t by the card's clock (none outside the sets).
func billPlayingAt(c BillCard, t time.Time) string {
	day := t.Format(time.DateOnly)
	cur := t.Hour()*60 + t.Minute()
	if day != c.Day {
		if t.Add(-12*time.Hour).Format(time.DateOnly) != c.Day {
			return "none"
		}
		cur += 1440 // after midnight
	}
	start := clockMin(c.Times.Start)
	in := func(side BillSide) bool {
		a, b := clockMin(side.SetStart), clockMin(side.SetEnd)
		if a < 0 || b < 0 || start < 0 {
			return false
		}
		if a < start {
			a += 1440
		}
		for b <= a {
			b += 1440
		}
		return cur >= a && cur < b
	}
	switch {
	case in(c.Host):
		return "host"
	case in(c.Guest):
		return "guest"
	}
	return "none"
}

// BillHostEvent: the host gig of the open shared evening that band ws's gig
// ev belongs to (ev itself for the host), for streaming and watching.
func (s *Store) BillHostEvent(ctx context.Context, ws, ev int64) (int64, bool) {
	var host int64
	err := s.DB.QueryRowContext(ctx, `SELECT host_event FROM double_bills s WHERE ((guest_event = ?1 AND guest_ws = ?2) OR (host_event = ?1 AND host_ws = ?2)) AND`+billOpen+`
		ORDER BY id DESC LIMIT 1`, ev, ws).Scan(&host)
	return host, err == nil
}

// BillGuestLid: is acct a lid of the guest band of the open shared evening
// on host event ev (and did that band confirm)? It may then stream it.
func (s *Store) BillGuestLid(ctx context.Context, acct, ev int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM double_bills s JOIN members m ON m.workspace_id = s.guest_ws
		WHERE s.host_event = ? AND`+billOpen+`AND s.guest_ok IS NOT NULL
		  AND m.account_id = ? AND m.removed_at IS NULL AND m.tier = 'lid')`, ev, acct).Scan(&ok)
	return ok
}

// BillReminders: a card not rond seven days before the evening reminds each
// band's members once (rule 7: what the band sees when nobody keeps it).
func (s *Store) BillReminders(ctx context.Context, today time.Time) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT s.id FROM double_bills s JOIN events he ON he.id = s.host_event
		WHERE`+billOpen+`AND s.reminded_at IS NULL AND (s.host_ok IS NULL OR s.guest_ok IS NULL OR s.day != he.day) AND he.day BETWEEN ? AND ?`,
		today.Format(time.DateOnly), today.AddDate(0, 0, 7).Format(time.DateOnly))
	if err != nil {
		return nil
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	var told []int64
	for _, id := range ids {
		s.tx(ctx, func(tx *sql.Tx) error {
			c, _, err := s.billRow(ctx, tx, `s.id = ?`, id)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE double_bills SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL`, now(), id); err != nil {
				return err
			}
			told = append(told, billNotify(ctx, tx, c.Host.Band, 0, c.hostEvent, c.Day, "samenherinner")...)
			if c.guestEvent != 0 {
				told = append(told, billNotify(ctx, tx, c.Guest.Band, 0, c.guestEvent, c.Day, "samenherinner")...)
			}
			return nil
		})
	}
	for _, id := range told {
		s.noticed(0, id, 0)
	}
	return told
}

// BillWaitingRow: a card waiting for a band's confirmation (Vandaag → Te beantwoorden).
type BillWaitingRow struct {
	ID    int64  `json:"id"`
	Event int64  `json:"event"`
	Day   string `json:"day"`
	Place string `json:"place"`
	With  string `json:"with"`
	Role  string `json:"role"`
	Moved bool   `json:"moved,omitempty"`
}

// BillWaiting: the open cards waiting for band ws.
func (s *Store) BillWaiting(ctx context.Context, ws int64) []BillWaitingRow {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+billCols+billFrom+` WHERE (s.host_ws = ?1 OR s.guest_ws = ?1) AND`+billOpen+`AND he.day >= ?2 ORDER BY he.day, s.id`,
		ws, time.Now().Format(time.DateOnly))
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []BillWaitingRow
	for rows.Next() {
		c, _, err := scanBill(rows)
		if err != nil || c.State != "wacht" {
			continue
		}
		if c.Host.Band == ws && (c.Waiting == "host" || c.Waiting == "both") {
			out = append(out, BillWaitingRow{ID: c.ID, Event: c.hostEvent, Day: c.Day, Place: c.Place, With: c.Guest.Name, Role: "host"})
		}
		if c.Guest.Band == ws && (c.Waiting == "guest" || c.Waiting == "both") && c.guestEvent != 0 {
			out = append(out, BillWaitingRow{ID: c.ID, Event: c.guestEvent, Day: c.Day, Place: c.Place, With: c.Host.Name, Role: "guest", Moved: c.Moved != ""})
		}
	}
	return out
}
