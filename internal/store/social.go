package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Social events and open jams (docs/DESIGN.md §7.0.2).
// A planner event gets a scene side: who may see it beyond the
// band, an event page with RSVPs, and for an open jam signups per
// instrument, a voted song pool and suggested line-ups. The rules that decide
// who sees what are pure functions below (social_test.go).

// Visibilities and scene kinds.
const (
	VisBand    = "band"
	VisAanhang = "aanhang"
	VisHub     = "hub"

	CatPlay   = "meespelen"
	CatPublic = "publiek"

	MaxJamVotes = 3
)

var (
	// ErrHubState: only a confirmed event can go beyond aanhang.
	ErrHubState = errors.New("only a confirmed event can be shown to the hub")
	// ErrCategory: meespelen needs a lid/invaller profile, and a jam or open rehearsal.
	ErrCategory = errors.New("category not allowed")
	// ErrRemoved: the host took this person off the event.
	ErrRemoved = errors.New("removed by the host")
	// ErrRules: the house rules must be ticked first.
	ErrRules = errors.New("house rules not accepted")
)

// ValidVisibility, ValidHubKind: the values the scene side accepts.
func ValidVisibility(v string) bool { return v == VisBand || v == VisAanhang || v == VisHub }
func ValidHubKind(k string) bool    { return k == "gig" || k == "jam" || k == "open" }

// EffectiveVisibility: hub only while the event is bevestigd; otherwise it
// falls back to aanhang (a voorstel, optie or cancelled event never leaves
// the band and its aanhang, BANDS §13).
func EffectiveVisibility(vis, state string) string {
	if vis == VisHub && state != "bevestigd" {
		return VisAanhang
	}
	return vis
}

// SceneVisible: may someone see an event's scene page? hostTier is their
// tier in the host band ("" = not in it); rsvp: they have an answer on it
// that the host did not remove (they keep seeing what they signed up for,
// also when it is cancelled).
func SceneVisible(vis, state, hostTier string, rsvp bool) bool {
	if Full(hostTier) || rsvp {
		return true
	}
	switch EffectiveVisibility(vis, state) {
	case VisHub:
		return hostTier != TierWacht
	case VisAanhang:
		// Aanhang see only confirmed events of the band (DESIGN §8.1 tiers),
		// never an optie or a voorstel.
		return hostTier == TierAanhang && state == "bevestigd"
	}
	return false
}

// CheckCategory: may a profile of this tier answer in this category on an
// event of this scene kind? Publiek: anyone (aanhang included). Meespelen:
// a lid or invaller profile, at a jam or an open rehearsal.
func CheckCategory(kind, category, profileTier string) error {
	switch category {
	case CatPublic:
		return nil
	case CatPlay:
		if (kind == "jam" || kind == "open") && Full(profileTier) {
			return nil
		}
	}
	return ErrCategory
}

// ShowAddress: the exact address goes to the host band and to accepted
// participants (status going); everyone else sees the region.
func ShowAddress(host bool, status string) bool { return host || status == "going" }

// JamWindow: the jam night, from the day's start until 06:00 the next
// morning (local time). Shared lyrics of the host's eigen werk show only then.
func JamWindow(day string, now time.Time) bool {
	d, err := time.ParseInLocation("2006-01-02", day, time.Local)
	if err != nil {
		return false
	}
	return !now.Before(d) && now.Before(d.Add(30*time.Hour))
}

// SceneEvent is a planner event with its scene side.
type SceneEvent struct {
	Venue       string       `json:"venue,omitempty"`
	City        string       `json:"city,omitempty"`
	Level       string       `json:"level"`
	Series      *MonthlyRule `json:"series,omitempty"`
	Rev         int64        `json:"rev"`
	SceneRev    int64        `json:"scene_rev"`
	ID          int64        `json:"id"`
	Band        int64        `json:"band"`
	BandName    string       `json:"band_name"`
	Day         string       `json:"day"`
	Part        string       `json:"part"`
	Start       string       `json:"start"`
	PlanKind    string       `json:"plan_kind"` // repetitie | optreden
	State       string       `json:"state"`
	Visibility  string       `json:"visibility"` // as set
	Effective   string       `json:"effective"`  // as it works now (hub only while bevestigd)
	Kind        string       `json:"kind"`       // gig | jam | open
	Region      string       `json:"region"`
	RegionName  string       `json:"region_name,omitempty"` // filled by the server (regions.go)
	Address     string       `json:"address,omitempty"`
	Blurb       string       `json:"blurb"`
	Approval    bool         `json:"approval"`
	GuestCap    int          `json:"guest_cap"`
	PlayCap     int          `json:"play_cap"`
	Rules       string       `json:"rules"`
	ShareLyrics bool         `json:"share_lyrics"`
	VotesLocked bool         `json:"votes_locked"`
	Public      bool         `json:"public"` // Openbaar: on the public agenda (stored; listed only while hub, see PublicEvents)
	SharedAt    int64        `json:"-"`      // social_events.created_at (the digest)
	HostAccount int64        `json:"-"`      // the account behind the member who planned it (mayReach)
}

const sceneCols = `e.id, coalesce(e.workspace_id,0), coalesce(w.name,e.host_name), e.day, e.part, coalesce(e.start, ''), e.kind, e.state,
	coalesce(se.visibility, 'band'), coalesce(se.hub_kind, CASE e.kind WHEN 'optreden' THEN 'gig' ELSE 'open' END),
	coalesce(se.region, ''), coalesce(se.address, ''), coalesce(se.blurb, ''), coalesce(se.approval, 0), coalesce(se.guest_cap, 0),
	coalesce(se.play_cap, 0), coalesce(se.rules, ''), coalesce(se.share_lyrics, 0), coalesce(se.votes_locked, 0), coalesce(se.created_at, 0),
	coalesce(e.owner_account,cm.account_id, 0), coalesce(se.public, 0), e.rev, coalesce(se.updated_at, 0), coalesce(es.anchor_day, ''), coalesce(se.level,'all'),e.venue,e.city`
const sceneFrom = ` FROM events e LEFT JOIN workspaces w ON w.id = e.workspace_id LEFT JOIN social_events se ON se.event_id = e.id
	LEFT JOIN members cm ON cm.id = e.created_by LEFT JOIN event_series es ON es.id=e.series_id AND (es.workspace_id=e.workspace_id OR es.owner_account=e.owner_account) AND es.cadence='monthly_weekday'`

func scanScene(sc interface{ Scan(...any) error }) (SceneEvent, error) {
	var e SceneEvent
	var anchor string
	err := sc.Scan(&e.ID, &e.Band, &e.BandName, &e.Day, &e.Part, &e.Start, &e.PlanKind, &e.State, &e.Visibility, &e.Kind,
		&e.Region, &e.Address, &e.Blurb, &e.Approval, &e.GuestCap, &e.PlayCap, &e.Rules, &e.ShareLyrics, &e.VotesLocked, &e.SharedAt, &e.HostAccount, &e.Public, &e.Rev, &e.SceneRev, &anchor, &e.Level, &e.Venue, &e.City)
	e.Series = monthlyRule(anchor)
	e.Effective = EffectiveVisibility(e.Visibility, e.State)
	return e, err
}

// SceneEvent loads one event with its scene side (defaults when it has none).
func (s *Store) SceneEvent(ctx context.Context, id int64) (SceneEvent, error) {
	e, err := scanScene(s.DB.QueryRowContext(ctx, `SELECT `+sceneCols+sceneFrom+` WHERE e.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return e, ErrNotFound
	}
	return e, err
}

// AccountTiers: the account's tier per band (active memberships).
func (s *Store) AccountTiers(ctx context.Context, acct int64) (map[int64]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id, tier FROM members WHERE account_id = ? AND removed_at IS NULL`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]string{}
	for rows.Next() {
		var ws int64
		var t string
		if err := rows.Scan(&ws, &t); err != nil {
			return nil, err
		}
		// One person, two profiles in one band: the strongest counts.
		if cur, ok := out[ws]; !ok || Full(t) && !Full(cur) || t == TierLid {
			out[ws] = t
		}
	}
	return out, rows.Err()
}

// SceneSettings is what the host sets.
type SceneSettings struct {
	Venue        string         `json:"venue,omitempty"`
	City         string         `json:"city,omitempty"`
	Cancel       bool           `json:"cancel,omitempty"`
	Level        string         `json:"level"`
	MonthlyCount int            `json:"monthly_count,omitempty"`
	Visibility   string         `json:"visibility"`
	Kind         string         `json:"kind"`
	Region       string         `json:"region"`
	Address      string         `json:"address"`
	Blurb        string         `json:"blurb"`
	Approval     bool           `json:"approval"`
	GuestCap     int            `json:"guest_cap"`
	PlayCap      int            `json:"play_cap"`
	Rules        string         `json:"rules"`
	ShareLyrics  bool           `json:"share_lyrics"`
	VotesLocked  bool           `json:"votes_locked"`
	Instruments  map[string]int `json:"instruments"` // jam: places per instrument (0 = no cap); nil = keep
	Public       *bool          `json:"public"`      // Openbaar on the public agenda; nil = keep. Only with hub: anything else clears it
}

// SetScene saves an event's scene side (the host band; checked by the caller).
func (s *Store) SetScene(ctx context.Context, m Member, e SceneEvent, in SceneSettings, day, part, start string) (SceneEvent, error) {
	return s.saveScene(ctx, m, e, in, day, part, start, nil)
}

func (s *Store) saveScene(ctx context.Context, m Member, e SceneEvent, in SceneSettings, day, part, start string, announce func(*sql.Tx, int64) error) (SceneEvent, error) {
	ws, id := m.Workspace.ID, e.ID
	personal := e.Band == 0
	if personal {
		if m.Account == 0 || e.HostAccount != m.Account || e.BandName == "" || (in.Kind != "jam" && in.Kind != "open") || in.Visibility != VisHub || in.ShareLyrics || announce != nil || in.Venue == "" || in.City == "" {
			return e, ErrForbidden
		}
		ws = 0
	} else if e.Band != ws {
		return e, ErrNotFound
	}
	if !ValidVisibility(in.Visibility) || !ValidHubKind(in.Kind) {
		return e, ErrConflict
	}
	if in.Visibility == VisHub && e.State != "bevestigd" {
		return e, ErrHubState
	}
	public := e.Public
	if in.Public != nil {
		public = *in.Public
	}
	public = public && in.Visibility == VisHub
	now := nowMS()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return e, err
	}
	defer tx.Rollback()
	// One transaction for the two halves of the host form. Compare both
	// versions after acquiring the write lock, even on a text-only edit.
	if personal {
		if _, err := tx.ExecContext(ctx, `INSERT INTO scene_people(account_id,name) VALUES (?,?) ON CONFLICT(account_id) DO NOTHING`, m.Account, e.BandName); err != nil {
			return e, err
		}
		if id == 0 {
			res, err := tx.ExecContext(ctx, `INSERT INTO events(owner_account,host_name,venue,city,day,part,start,kind,state_at) VALUES (?,?,?,?,?,?,?,'repetitie',?)`, m.Account, e.BandName, in.Venue, in.City, day, part, nullable(start), now)
			if err != nil {
				return e, err
			}
			id, err = res.LastInsertId()
			if err != nil {
				return e, err
			}
			e.Rev = 1
		}
	}
	var rev, social int64
	if err := tx.QueryRowContext(ctx, `SELECT e.rev,coalesce(se.updated_at,0) FROM events e LEFT JOIN social_events se ON se.event_id=e.id WHERE e.workspace_id IS ? AND e.id=? AND (e.owner_account IS NULL OR e.owner_account=?)`, nullable(ws), id, m.Account).Scan(&rev, &social); err != nil {
		return e, err
	}
	if rev != e.Rev || social != e.SceneRev {
		return e, ErrStale
	}
	if now <= social {
		now = social + 1
	}
	if personal && e.ID != 0 {
		state := "bevestigd"
		if in.Cancel {
			state = "geschrapt"
		}
		if _, err := tx.ExecContext(ctx, `UPDATE events SET day=?1,part=?2,start=?3,state=?4,venue=?5,city=?6,state_at=CASE WHEN day!=?1 OR part!=?2 OR state!=?4 THEN ?7 ELSE state_at END,updated_at=?8,rev=rev+1 WHERE owner_account=?9 AND id=?10`, day, part, nullable(start), state, in.Venue, in.City, now, now/1000, m.Account, id); err != nil {
			return e, err
		}
	} else if !personal && (day != e.Day || part != e.Part || start != e.Start) {
		if _, err := tx.ExecContext(ctx, `UPDATE events SET day=?1,part=?2,start=?3,state_at=CASE WHEN day!=?1 OR part!=?2 THEN ?4 ELSE state_at END,updated_by=?5,updated_at=?6,rev=rev+1 WHERE workspace_id=?7 AND id=?8`, day, part, nullable(start), now, m.ID, now/1000, ws, id); err != nil {
			return e, err
		}
		if err := logChange(ctx, tx, m, day, part, "gewijzigd", e.PlanKind); err != nil {
			return e, err
		}
	}
	if in.Level == "" {
		in.Level = e.Level
		if in.Level == "" {
			in.Level = "all"
		}
	}
	// created_at: when it first went beyond the band (new in the weekly digest).
	if _, err := tx.ExecContext(ctx, `INSERT INTO social_events(event_id, workspace_id, visibility, hub_kind, region, address, blurb, approval,
		guest_cap, play_cap, rules, share_lyrics, votes_locked, public, created_at, updated_at, level) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(event_id) DO UPDATE SET visibility = excluded.visibility, hub_kind = excluded.hub_kind, region = excluded.region,
		address = excluded.address, blurb = excluded.blurb, approval = excluded.approval, guest_cap = excluded.guest_cap,
		play_cap = excluded.play_cap, rules = excluded.rules, share_lyrics = excluded.share_lyrics, votes_locked = excluded.votes_locked, public = excluded.public, level = excluded.level,
		created_at = CASE WHEN social_events.visibility = 'band' AND excluded.visibility != 'band' THEN excluded.created_at ELSE social_events.created_at END,
		updated_at = excluded.updated_at`,
		id, nullable(ws), in.Visibility, in.Kind, in.Region, in.Address, in.Blurb, in.Approval, in.GuestCap, in.PlayCap, in.Rules, in.ShareLyrics, in.VotesLocked, public, now, now, in.Level); err != nil {
		return e, err
	}
	if in.Instruments != nil {
		if _, err := tx.ExecContext(ctx, `DELETE FROM jam_instruments WHERE event_id = ?`, id); err != nil {
			return e, err
		}
		for k, n := range in.Instruments {
			if _, err := tx.ExecContext(ctx, `INSERT INTO jam_instruments(event_id, instrument, cap) VALUES (?, ?, ?)`, id, k, n); err != nil {
				return e, err
			}
		}
	}
	if !personal && (e.Day != day || in.Kind != e.Kind) {
		if err := checkGigSupport(ctx, tx, ws, id, now/1000); err != nil {
			return e, err
		}
	}
	if in.MonthlyCount != 0 {
		if in.Kind != "jam" || e.State == "geschrapt" || e.Series != nil {
			return e, ErrConflict
		}
		if err := createJamSeries(ctx, tx, m, e, id, day, part, start, in.MonthlyCount, in.Public != nil && *in.Public); err != nil {
			return e, err
		}
	}
	if announce != nil {
		if err := announce(tx, now); err != nil {
			return e, err
		}
	}
	if err := tx.Commit(); err != nil {
		return e, err
	}
	return s.SceneEvent(ctx, id)
}

// ---------- RSVPs ----------

// RSVP is one person's answer on an event, made as one of their band profiles.
type RSVP struct {
	ID         int64  `json:"id"`
	Member     int64  `json:"member"`
	Name       string `json:"name"`
	Band       string `json:"band"`
	Aanhang    bool   `json:"aanhang,omitempty"` // made as an aanhang profile (labelled as such)
	Musician   bool   `json:"-"`
	Category   string `json:"category"`
	Instrument string `json:"instrument,omitempty"`
	Status     string `json:"status"`
	ShowName   bool   `json:"show_name"`
	Note       string `json:"note,omitempty"`
	CreatedAt  int64  `json:"created_at"`
	PlayedWith bool   `json:"played_with,omitempty"` // "Speelde al met je" for the viewer (server, samen.go)
	Account    int64  `json:"-"`
}

// RSVPs lists an event's answers in queue order.
func (s *Store) RSVPs(ctx context.Context, ev int64) ([]RSVP, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, coalesce(r.member_id,-sp.id), coalesce(m.display_name,sp.name), coalesce(w.name,''), coalesce(m.tier,CASE WHEN EXISTS (SELECT 1 FROM musician_cards mc WHERE mc.account_id=r.account_id AND mc.shown=1) THEN 'thuis' ELSE 'aanhang' END), r.category, r.instrument, r.status, r.show_name,
		r.note, r.created_at, r.account_id FROM event_rsvps r LEFT JOIN members m ON m.id = r.member_id LEFT JOIN workspaces w ON w.id = m.workspace_id LEFT JOIN scene_people sp ON sp.account_id=r.account_id
		WHERE r.event_id = ? ORDER BY r.created_at, r.id`, ev)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RSVP{}
	for rows.Next() {
		var r RSVP
		var tier string
		if err := rows.Scan(&r.ID, &r.Member, &r.Name, &r.Band, &tier, &r.Category, &r.Instrument, &r.Status, &r.ShowName, &r.Note, &r.CreatedAt, &r.Account); err != nil {
			return nil, err
		}
		r.Aanhang = tier == TierAanhang
		r.Musician = Full(tier) || tier == TierHome
		out = append(out, r)
	}
	return out, rows.Err()
}

// MyRSVP: the account's answer on an event (ok=false: none).
func (s *Store) MyRSVP(ctx context.Context, ev, acct int64) (RSVP, bool) {
	rs, err := s.RSVPs(ctx, ev)
	if err != nil {
		return RSVP{}, false
	}
	for _, r := range rs {
		if r.Account == acct {
			return r, true
		}
	}
	return RSVP{}, false
}

// DeclinedRSVP: acct said they are not coming to event ev (CancelRSVP)
// and has not answered Ja since.
func (s *Store) DeclinedRSVP(ctx context.Context, ev, acct int64) bool {
	var no bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM event_rsvp_declines WHERE event_id = ? AND account_id = ?)`, ev, acct).Scan(&no)
	return no
}

// RSVPIn is an answer as asked.
type RSVPIn struct {
	Category   string `json:"category"`
	Instrument string `json:"instrument"`
	ShowName   bool   `json:"show_name"`
	Note       string `json:"note"`
	Rules      bool   `json:"rules"` // the house rules are ticked
}

// Moved: an answer that changed status by someone else's action (a place
// opened, the host approved or removed). For immediate notices.
type Moved struct {
	Account int64
	Status  string
}

func (s *Store) bucketCap(ctx context.Context, e SceneEvent, cat, inst string) int {
	switch {
	case cat == CatPublic:
		return e.GuestCap
	case e.Kind == "jam":
		var n int
		s.DB.QueryRowContext(ctx, `SELECT cap FROM jam_instruments WHERE event_id = ? AND instrument = ?`, e.ID, inst).Scan(&n)
		return n
	default:
		return e.PlayCap
	}
}

func (s *Store) bucketGoing(ctx context.Context, ev int64, cat, inst string) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM event_rsvps WHERE event_id = ? AND category = ? AND instrument = ? AND status = 'going'`, ev, cat, inst).Scan(&n)
	return n
}

func (s *Store) room(ctx context.Context, e SceneEvent, cat, inst string) bool {
	c := s.bucketCap(ctx, e, cat, inst)
	return c <= 0 || s.bucketGoing(ctx, e.ID, cat, inst) < c
}

// JamInstrument: a jam's places for one instrument.
type JamInstrument struct {
	Instrument string `json:"instrument"`
	Cap        int    `json:"cap"`
	Going      int    `json:"going"`
	Waitlist   int    `json:"waitlist"`
}

// JamInstruments lists a jam's instruments with their places taken.
func (s *Store) JamInstruments(ctx context.Context, ev int64) ([]JamInstrument, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT j.instrument, j.cap,
		(SELECT count(*) FROM event_rsvps r WHERE r.event_id = j.event_id AND r.category = 'meespelen' AND r.instrument = j.instrument AND r.status = 'going'),
		(SELECT count(*) FROM event_rsvps r WHERE r.event_id = j.event_id AND r.category = 'meespelen' AND r.instrument = j.instrument AND r.status = 'waitlist')
		FROM jam_instruments j WHERE j.event_id = ?`, ev)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []JamInstrument{}
	for rows.Next() {
		var j JamInstrument
		if err := rows.Scan(&j.Instrument, &j.Cap, &j.Going, &j.Waitlist); err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	sort.SliceStable(out, func(a, b int) bool {
		ra, rb := instrumentRank(out[a].Instrument), instrumentRank(out[b].Instrument)
		return ra < rb || ra == rb && out[a].Instrument < out[b].Instrument
	})
	return out, rows.Err()
}

// SetRSVP records m's answer on e. host: m is in the host band (no approval
// needed for themselves). Returns the answer and who moved up because a
// place opened.
func (s *Store) SetRSVP(ctx context.Context, e SceneEvent, m Member, in RSVPIn, host bool) (RSVP, []Moved, error) {
	tier, err := s.MemberTier(ctx, m)
	if err != nil {
		return RSVP{}, nil, err
	}
	if tier == TierHome {
		if in.Category == CatPlay && !s.Musician(ctx, m.Account) {
			return RSVP{}, nil, ErrForbidden
		}
		name := s.PersonName(ctx, m.Account)
		if name == "" {
			return RSVP{}, nil, ErrForbidden
		}
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_people(account_id,name) VALUES (?,?) ON CONFLICT(account_id) DO NOTHING`, m.Account, name); err != nil {
			return RSVP{}, nil, err
		}
		m.ID = 0
		tier = TierInvaller // a musician answering as a person can play
	}
	if err := CheckCategory(e.Kind, in.Category, tier); err != nil {
		return RSVP{}, nil, err
	}
	inst := ""
	if in.Category == CatPlay && e.Kind == "jam" {
		inst = strings.ToLower(strings.TrimSpace(in.Instrument))
		js, err := s.JamInstruments(ctx, e.ID)
		if err != nil {
			return RSVP{}, nil, err
		}
		ok := inst != "" && len(js) == 0
		for _, j := range js {
			ok = ok || j.Instrument == inst
		}
		if !ok {
			return RSVP{}, nil, ErrCategory
		}
	}
	if in.Category == CatPlay && e.Rules != "" && !in.Rules {
		return RSVP{}, nil, ErrRules
	}
	cur, had := s.MyRSVP(ctx, e.ID, m.Account)
	if had && cur.Status == "removed" {
		return cur, nil, ErrRemoved
	}
	now := nowMS()
	if had && cur.Category == in.Category && cur.Instrument == inst {
		_, err := s.DB.ExecContext(ctx, `UPDATE event_rsvps SET member_id = ?, show_name = ?, note = ?, updated_at = ? WHERE id = ?`, nullable(m.ID), in.ShowName, in.Note, now, cur.ID)
		if err != nil {
			return cur, nil, err
		}
		r, _ := s.MyRSVP(ctx, e.ID, m.Account)
		return r, nil, nil
	}
	status := "going"
	switch {
	case e.Approval && !host:
		status = "pending"
	case !s.room(ctx, e, in.Category, inst):
		status = "waitlist"
	}
	if had {
		if _, err := s.DB.ExecContext(ctx, `DELETE FROM event_rsvps WHERE id = ?`, cur.ID); err != nil {
			return cur, nil, err
		}
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO event_rsvps(event_id, account_id, member_id, category, instrument, status, show_name, note, created_at, updated_at)
		VALUES (?,?,?,?,?,?,?,?,?,?)`, e.ID, m.Account, nullable(m.ID), in.Category, inst, status, in.ShowName, in.Note, now, now); err != nil {
		return RSVP{}, nil, err
	}
	s.DB.ExecContext(ctx, `DELETE FROM event_rsvp_declines WHERE event_id = ? AND account_id = ?`, e.ID, m.Account) // Ja after a Nee
	var moved []Moved
	if had && cur.Status == "going" {
		moved = s.promote(ctx, e, cur.Category, cur.Instrument)
	}
	r, _ := s.MyRSVP(ctx, e.ID, m.Account)
	return r, moved, nil
}

// CancelRSVP drops the account's answer (a removal by the host stays) and
// remembers that they are not coming.
func (s *Store) CancelRSVP(ctx context.Context, e SceneEvent, acct int64) ([]Moved, error) {
	cur, had := s.MyRSVP(ctx, e.ID, acct)
	if had && cur.Status == "removed" {
		return nil, ErrRemoved
	}
	// Not coming is remembered for this account (A2 BC-27), so Vandaag does
	// not ask Kom je kijken? again on another device.
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO event_rsvp_declines(event_id, account_id, at) VALUES (?,?,?)
		ON CONFLICT(event_id, account_id) DO UPDATE SET at = excluded.at`, e.ID, acct, nowMS()); err != nil {
		return nil, err
	}
	if !had {
		return nil, nil
	}
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM event_rsvps WHERE id = ?`, cur.ID); err != nil {
		return nil, err
	}
	s.DB.ExecContext(ctx, `DELETE FROM jam_votes WHERE event_id = ? AND account_id = ?`, e.ID, acct)
	if cur.Status == "going" {
		return s.promote(ctx, e, cur.Category, cur.Instrument), nil
	}
	return nil, nil
}

// promote: while there is room, the oldest on the waitlist of this bucket goes.
func (s *Store) promote(ctx context.Context, e SceneEvent, cat, inst string) []Moved {
	var out []Moved
	for s.room(ctx, e, cat, inst) {
		var id, acct int64
		err := s.DB.QueryRowContext(ctx, `SELECT id, account_id FROM event_rsvps WHERE event_id = ? AND category = ? AND instrument = ? AND status = 'waitlist'
			ORDER BY created_at, id LIMIT 1`, e.ID, cat, inst).Scan(&id, &acct)
		if err != nil {
			break
		}
		s.DB.ExecContext(ctx, `UPDATE event_rsvps SET status = 'going', updated_at = ? WHERE id = ?`, nowMS(), id)
		out = append(out, Moved{Account: acct, Status: "going"})
	}
	return out
}

// DecideRSVP: the host approves a pending answer (going when there is room,
// else waitlist) or removes someone (they cannot sign up again).
func (s *Store) DecideRSVP(ctx context.Context, e SceneEvent, id int64, approve bool) ([]Moved, error) {
	var cur RSVP
	err := s.DB.QueryRowContext(ctx, `SELECT account_id, category, instrument, status FROM event_rsvps WHERE id = ? AND event_id = ?`, id, e.ID).
		Scan(&cur.Account, &cur.Category, &cur.Instrument, &cur.Status)
	if err != nil {
		return nil, ErrNotFound
	}
	if approve {
		if cur.Status != "pending" {
			return nil, nil
		}
		st := "going"
		if !s.room(ctx, e, cur.Category, cur.Instrument) {
			st = "waitlist"
		}
		_, err := s.DB.ExecContext(ctx, `UPDATE event_rsvps SET status = ?, created_at = ?, updated_at = ? WHERE id = ?`, st, nowMS(), nowMS(), id)
		return []Moved{{Account: cur.Account, Status: st}}, err
	}
	if cur.Status == "removed" {
		return nil, nil
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE event_rsvps SET status = 'removed', updated_at = ? WHERE id = ?`, nowMS(), id); err != nil {
		return nil, err
	}
	s.DB.ExecContext(ctx, `DELETE FROM jam_votes WHERE event_id = ? AND account_id = ?`, e.ID, cur.Account)
	moved := []Moved{{Account: cur.Account, Status: "removed"}}
	if cur.Status == "going" {
		moved = append(moved, s.promote(ctx, e, cur.Category, cur.Instrument)...)
	}
	return moved, nil
}

// RSVPAccounts: everyone with an answer the host did not remove (event notices).
func (s *Store) RSVPAccounts(ctx context.Context, ev int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM event_rsvps WHERE event_id = ? AND status != 'removed'`, ev)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out = append(out, a)
	}
	return out
}

// ---------- the open jam: pool, votes, line-up, takes ----------

// PoolItem is a song in (or suggested for) a jam's pool.
type PoolItem struct {
	ID          int64  `json:"id"`
	Title       string `json:"title"`
	Key         string `json:"key,omitempty"`
	Band        string `json:"band,omitempty"` // the band whose song it is ("" = just a title)
	FromHost    bool   `json:"from_host"`
	HasSong     bool   `json:"has_song"` // chords and scat to open
	Added       bool   `json:"added"`
	Original    bool   `json:"original"` // the song is marked eigen werk (songs.work), not a per-jam tick
	SuggestedBy string `json:"suggested_by,omitempty"`
	Votes       int    `json:"votes"`
	Mine        bool   `json:"mine"` // I voted for it
	By          int64  `json:"-"`    // the member who suggested it
	song        int64
	ws          int64
	seed        string
}

// Pool lists a jam's pool for acct (their votes marked), in the order added.
func (s *Store) Pool(ctx context.Context, e SceneEvent, acct int64) ([]PoolItem, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.id, p.title, coalesce(so.key, ''), coalesce(w.name, ''), coalesce(p.workspace_id, 0), coalesce(p.song_id, 0),
		p.added, coalesce(so.work = 'own', 0), coalesce(sm.display_name || ' · ' || sw.name, ''), coalesce(p.suggested_by, 0), p.seed,
		(SELECT count(*) FROM jam_votes v WHERE v.pool_id = p.id),
		EXISTS (SELECT 1 FROM jam_votes v WHERE v.pool_id = p.id AND v.account_id = ?)
		FROM jam_pool p LEFT JOIN songs so ON so.id = p.song_id LEFT JOIN workspaces w ON w.id = p.workspace_id
		LEFT JOIN members sm ON sm.id = p.suggested_by LEFT JOIN workspaces sw ON sw.id = sm.workspace_id
		WHERE p.event_id = ? ORDER BY p.id`, acct, e.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PoolItem{}
	for rows.Next() {
		var p PoolItem
		if err := rows.Scan(&p.ID, &p.Title, &p.Key, &p.Band, &p.ws, &p.song, &p.Added, &p.Original, &p.SuggestedBy, &p.By, &p.seed, &p.Votes, &p.Mine); err != nil {
			return nil, err
		}
		p.FromHost = p.ws == e.Band
		p.HasSong = p.song != 0
		out = append(out, p)
	}
	return out, rows.Err()
}

// PoolSong: what a pool item points at (for the chords + scat view).
type PoolSong struct {
	Item  PoolItem
	Band  int64
	Song  int64
	Seed  string
	Title string
}

// PoolEntry loads one pool item of a jam.
func (s *Store) PoolEntry(ctx context.Context, e SceneEvent, id int64) (PoolSong, error) {
	ps, err := s.Pool(ctx, e, 0)
	if err != nil {
		return PoolSong{}, err
	}
	for _, p := range ps {
		if p.ID == id {
			return PoolSong{Item: p, Band: p.ws, Song: p.song, Seed: p.seed, Title: p.Title}, nil
		}
	}
	return PoolSong{}, ErrNotFound
}

// AddPool puts a song into a jam's pool: a song of band ws (the host's, added
// at once; a participant's own band's, as a suggestion) or a bare title
// (song 0). Duplicates of the same song are refused.
func (s *Store) AddPool(ctx context.Context, e SceneEvent, ws, song int64, title string, by Member, added bool) (int64, error) {
	if song != 0 {
		var t string
		if err := s.DB.QueryRowContext(ctx, `SELECT title FROM songs WHERE id = ? AND workspace_id = ?`, song, ws).Scan(&t); err != nil {
			return 0, ErrNotFound
		}
		title = t
		var dup int
		s.DB.QueryRowContext(ctx, `SELECT count(*) FROM jam_pool WHERE event_id = ? AND song_id = ?`, e.ID, song).Scan(&dup)
		if dup > 0 {
			return 0, ErrConflict
		}
	}
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM jam_pool WHERE event_id = ?`, e.ID).Scan(&n)
	if n >= 80 {
		return 0, ErrLimit
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO jam_pool(event_id, workspace_id, song_id, title, suggested_by, added, seed, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		e.ID, nullable(ws), nullable(song), title, nullable(by.ID), added, randHex(16), nowMS())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// SetPool: the host takes a suggestion into the pool or (remove) drops an
// item. Whether a song is the host's own is the song's eigen werk mark.
func (s *Store) SetPool(ctx context.Context, e SceneEvent, id int64, added *bool, remove bool) error {
	if remove {
		return affected(s.DB.ExecContext(ctx, `DELETE FROM jam_pool WHERE id = ? AND event_id = ?`, id, e.ID))
	}
	if added != nil {
		if err := affected(s.DB.ExecContext(ctx, `UPDATE jam_pool SET added = ? WHERE id = ? AND event_id = ?`, *added, id, e.ID)); err != nil {
			return err
		}
	}
	return nil
}

// JamVote: acct votes (or unvotes) for a pool song; at most 3, while voting is open.
func (s *Store) JamVote(ctx context.Context, e SceneEvent, acct, pool int64, on bool) error {
	if e.VotesLocked {
		return ErrForbidden
	}
	var added bool
	if err := s.DB.QueryRowContext(ctx, `SELECT added FROM jam_pool WHERE id = ? AND event_id = ?`, pool, e.ID).Scan(&added); err != nil || !added {
		return ErrNotFound
	}
	if !on {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM jam_votes WHERE event_id = ? AND account_id = ? AND pool_id = ?`, e.ID, acct, pool)
		return err
	}
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM jam_votes WHERE event_id = ? AND account_id = ? AND pool_id != ?`, e.ID, acct, pool).Scan(&n)
	if n >= MaxJamVotes {
		return ErrLimit
	}
	_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO jam_votes(event_id, account_id, pool_id) VALUES (?, ?, ?)`, e.ID, acct, pool)
	return err
}

// Lineup: the suggested line-up of a jam: the pool songs by votes, the
// accepted players spread over them (SuggestLineup).
func (s *Store) Lineup(ctx context.Context, e SceneEvent) ([]LineupRow, error) {
	pool, err := s.Pool(ctx, e, 0)
	if err != nil {
		return nil, err
	}
	var songs []LineupSong
	for _, p := range pool {
		if p.Added {
			songs = append(songs, LineupSong{ID: p.ID, Title: p.Title, Votes: p.Votes})
		}
	}
	rs, err := s.RSVPs(ctx, e.ID)
	if err != nil {
		return nil, err
	}
	votes := map[int64][]int64{}
	rows, err := s.DB.QueryContext(ctx, `SELECT account_id, pool_id FROM jam_votes WHERE event_id = ?`, e.ID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var a, p int64
		rows.Scan(&a, &p)
		votes[a] = append(votes[a], p)
	}
	rows.Close()
	var players []LineupPlayer
	for _, r := range rs {
		if r.Category == CatPlay && r.Status == "going" {
			players = append(players, LineupPlayer{ID: r.ID, Name: r.Name + " · " + r.Band, Instrument: r.Instrument, Voted: votes[r.Account]})
		}
	}
	// Walk-ins (walkins.go) play too, after the sign-ups. Their slot's
	// player is the negative walk-in id: it never names an RSVP, so only
	// the host, who sees every slot, sees their name.
	walkins, err := s.WalkIns(ctx, e.ID)
	if err != nil {
		return nil, err
	}
	for _, w := range walkins {
		if w.Instrument != "" {
			players = append(players, LineupPlayer{ID: -w.ID, Name: w.Name, Instrument: w.Instrument})
		}
	}
	return SuggestLineup(songs, players), nil
}

// EventTake is a take of the night attached to the event.
type EventTake struct {
	Song      string  `json:"song,omitempty"`
	Publisher string  `json:"publisher,omitempty"`
	Linked    bool    `json:"linked,omitempty"`
	ID        int64   `json:"id"`
	Name      string  `json:"name"`
	Day       string  `json:"day"`
	Duration  float64 `json:"duration"`
}

// AttachTake / DetachTake: the host band's published takes of the night.
func (s *Store) AttachTake(ctx context.Context, ev, rec int64, on bool) error {
	if !on {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM event_takes WHERE event_id = ? AND recording_id = ?`, ev, rec)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO event_takes(event_id, recording_id, added_at) VALUES (?, ?, ?)`, ev, rec, nowMS())
	return err
}

// EventTakes lists the takes attached to an event (still published takes of
// the host band only: an unpublished or deleted one drops out).
func (s *Store) EventTakes(ctx context.Context, e SceneEvent) ([]EventTake, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.name, r.day, r.duration FROM event_takes t JOIN recordings r ON r.id = t.recording_id
		WHERE t.event_id = ? AND r.workspace_id = ? AND r.kind = 'session' AND r.visibility = 'band' AND r.source_rev > 0 AND r.parent_id IS NULL ORDER BY t.added_at, r.id`, e.ID, e.Band)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []EventTake{}
	for rows.Next() {
		var t EventTake
		if err := rows.Scan(&t.ID, &t.Name, &t.Day, &t.Duration); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// JamTrackWindow: a backing track a jam host shares with the night's players
// plays from the start of the jam's day until 24 hours after that day ends
// (docs/TRACKS.md, "Band-private + jam participants").
func JamTrackWindow(day string, now time.Time) bool {
	d, err := time.ParseInLocation("2006-01-02", day, time.Local)
	if err != nil {
		return false
	}
	return !now.Before(d) && now.Before(d.AddDate(0, 0, 2))
}

// JamTrack is a backing or karaoke track the host band shares with a jam's
// players, from the pool (it rides on event_takes: no migration).
type JamTrack struct {
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	Duration float64 `json:"duration"`
	Shared   bool    `json:"shared"`
}

// JamTracks lists the host band's band-visible backing and karaoke tracks of
// song: all of them (each marked shared or not) when all is set (the host
// choosing), else only those shared with the jam.
func (s *Store) JamTracks(ctx context.Context, e SceneEvent, song int64, all bool) ([]JamTrack, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.name, r.kind, r.duration,
		EXISTS (SELECT 1 FROM event_takes t WHERE t.event_id = ?1 AND t.recording_id = r.id)
		FROM recordings r WHERE r.workspace_id = ?2 AND r.song_id = ?3 AND r.kind IN ('backing', 'karaoke')
		AND r.visibility = 'band' AND r.state != 'uploading' AND r.parent_id IS NULL ORDER BY r.id`, e.ID, e.Band, song)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []JamTrack{}
	for rows.Next() {
		var t JamTrack
		if err := rows.Scan(&t.ID, &t.Name, &t.Kind, &t.Duration, &t.Shared); err != nil {
			return nil, err
		}
		if all || t.Shared {
			out = append(out, t)
		}
	}
	return out, rows.Err()
}

// ---------- follows and the hub agenda ----------

// Follows: the bands acct follows.
func (s *Store) Follows(ctx context.Context, acct int64) (map[int64]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id FROM band_follows WHERE account_id = ?`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var ws int64
		rows.Scan(&ws)
		out[ws] = true
	}
	return out, rows.Err()
}

// AgendaItem is an event in the hub agenda.
type AgendaItem struct {
	SceneEvent
	LiveNotice    bool     `json:"live_notice,omitempty"`
	LiveRecording bool     `json:"live_recording,omitempty"`
	Match         string   `json:"match,omitempty"`  // first open instrument the viewer plays
	Genres        []string `json:"genres,omitempty"` // listed band genres only

	Followed bool   `json:"followed"`
	Mine     string `json:"mine,omitempty"` // my answer's status
	Host     bool   `json:"host,omitempty"`
	Faces    []Face `json:"faces,omitempty"`
	Others   bool   `json:"others,omitempty"`
}

// Face is a visible RSVP name. No member or account identifiers leave the store.
type Face struct {
	Name string `json:"name"`
}

// sceneFaces keeps familiar players first and never reveals attendance totals.
func (s *Store) sceneFaces(ctx context.Context, ev int64, played map[int64]bool) ([]Face, bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.account_id, coalesce(m.display_name,sp.name) FROM event_rsvps r LEFT JOIN members m ON m.id = r.member_id LEFT JOIN scene_people sp ON sp.account_id=r.account_id
		WHERE r.event_id = ? AND r.status = 'going' AND r.show_name = 1 AND ((r.member_id IS NULL AND EXISTS (SELECT 1 FROM musician_cards mc WHERE mc.account_id=r.account_id AND mc.shown=1)) OR m.tier IN ('lid','invaller')) AND m.removed_at IS NULL
		ORDER BY r.created_at, r.id`, ev)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	var familiar, rest []Face
	for rows.Next() {
		var f Face
		var account int64
		if err := rows.Scan(&account, &f.Name); err != nil {
			return nil, false, err
		}
		if played[account] {
			familiar = append(familiar, f)
		} else if len(rest) < 4 {
			rest = append(rest, f)
		}
		if len(familiar) == 4 {
			break
		}
	}
	names := append(familiar, rest...)
	return names[:min(3, len(names))], len(names) > 3, rows.Err()
}

// SceneAgenda: the events acct may see on the scene from day `from` on
// (at most 200): hub events of any band, and aanhang events of their own
// bands. Followed bands first, then by date.
func (s *Store) SceneAgenda(ctx context.Context, acct int64, from string, musician bool) ([]AgendaItem, error) {
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return nil, err
	}
	follows, err := s.Follows(ctx, acct)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+sceneCols+`,
		coalesce((SELECT r.status FROM event_rsvps r WHERE r.event_id = e.id AND r.account_id = ?1), ''),
		coalesce((SELECT r.show_name FROM event_rsvps r WHERE r.event_id = e.id AND r.account_id = ?1), 0),
		EXISTS(SELECT 1 FROM event_series_follows f WHERE f.account_id=?1 AND f.series_id=e.series_id),
        EXISTS(SELECT 1 FROM live_settings l WHERE l.event_id=e.id AND l.enabled AND e.state='bevestigd'),
        coalesce((SELECT record FROM live_streams WHERE event_id=e.id AND NOT trial AND state IN ('starting','live','interrupted')),
            (SELECT record FROM live_settings WHERE event_id=e.id AND enabled AND e.state='bevestigd'),0)`+sceneFrom+`
		WHERE se.visibility IN ('aanhang', 'hub') AND e.day >= ?2 AND e.state != 'geschrapt' ORDER BY e.day, e.part = 'avond', coalesce(e.start, ''), e.id LIMIT 1000`, acct, from)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AgendaItem{}
	for rows.Next() {
		var a AgendaItem
		var e SceneEvent
		var anchor string
		var showMine, following bool
		err := rows.Scan(&e.ID, &e.Band, &e.BandName, &e.Day, &e.Part, &e.Start, &e.PlanKind, &e.State, &e.Visibility, &e.Kind,
			&e.Region, &e.Address, &e.Blurb, &e.Approval, &e.GuestCap, &e.PlayCap, &e.Rules, &e.ShareLyrics, &e.VotesLocked, &e.SharedAt, &e.HostAccount, &e.Public, &e.Rev, &e.SceneRev, &anchor, &e.Level, &e.Venue, &e.City,
			&a.Mine, &showMine, &following, &a.LiveNotice, &a.LiveRecording)
		if err != nil {
			return nil, err
		}
		e.Series = monthlyRule(anchor)
		if e.Series != nil {
			e.Series.Following = following
		}
		e.Effective = EffectiveVisibility(e.Visibility, e.State)
		t := tiers[e.Band]
		// The agenda lists what is shared beyond the band: the host band's
		// own members see it too, but not their band-only plans.
		if !SceneVisible(e.Visibility, e.State, t, a.Mine != "" && a.Mine != "removed") || e.Effective == VisBand {
			continue
		}
		if a.Mine == "removed" {
			a.Mine = ""
		}
		e.Address = ""
		a.SceneEvent, a.Followed, a.Host = e, follows[e.Band], Full(t) || e.Band == 0 && e.HostAccount == acct
		if !musician || (!a.Host && !(a.Mine == "going" && showMine)) {
			a.Faces = []Face{} // nil means fetch the names after closing rows
		}
		out = append(out, a)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	sort.SliceStable(out, func(i, j int) bool { return out[i].Followed && !out[j].Followed })
	if len(out) > 200 {
		out = out[:200]
	}
	var played map[int64]bool
	for i := range out {
		if out[i].Faces == nil {
			if played == nil {
				played = s.PlayedWith(ctx, acct)
			}
			out[i].Faces, out[i].Others, err = s.sceneFaces(ctx, out[i].ID, played)
			if err != nil {
				return nil, err
			}
		}
	}
	return out, nil
}

// SceneOpenings reads available places for a batch of already visible jam
// events. Anonymous signups reserve a place without contributing to any
// published headcount. No account data is returned by this query.
func (s *Store) SceneOpenings(ctx context.Context, items []AgendaItem) (map[int64][]string, error) {
	out := map[int64][]string{}
	args := []any{}
	for _, e := range items {
		if e.Kind == "jam" && e.State == "bevestigd" {
			args = append(args, e.ID)
		}
	}
	if len(args) == 0 {
		return out, nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT j.event_id, j.instrument FROM jam_instruments j
		WHERE j.event_id IN (?`+strings.Repeat(",?", len(args)-1)+`)
		AND (j.cap=0 OR j.cap>(SELECT count(*) FROM event_rsvps r WHERE r.event_id=j.event_id
			AND r.category='meespelen' AND r.instrument=j.instrument AND r.status='going'))
		ORDER BY j.event_id,j.instrument`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var event int64
		var instrument string
		if err := rows.Scan(&event, &instrument); err != nil {
			return nil, err
		}
		out[event] = append(out[event], instrument)
	}
	return out, rows.Err()
}

// ---------- scene notices ----------

// AddSceneNotice records a notice for a person about event e (zero for the digest).
func (s *Store) AddSceneNotice(ctx context.Context, acct int64, kind string, e SceneEvent, what string, count int) {
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, event_id, band_name, day, what, count, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		acct, kind, nullable(e.ID), e.BandName, e.Day, what, count, nowMS()); err == nil {
		s.noticed(acct, 0, 0)
	}
}

// HostAccounts: the accounts of the host band's lids and invallers (host approval notices).
func (s *Store) HostAccounts(ctx context.Context, ws int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller') AND account_id IS NOT NULL`, ws)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out = append(out, a)
	}
	return out
}

// sceneNoticeShown: a follow notice is shown while its (latest) release is
// live and not hidden: a withdrawn release is never announced (nor pushed or
// mailed, which read this list). An operator notice (opsnotices.go) only
// while the person is still an admin. A mediation notice (mediation.go)
// only while the person is still a mediator; a new request only while
// nobody has called it yet.
const sceneNoticeShown = `(n.kind <> 'aanhang' OR (n.read_at IS NULL AND EXISTS(
 SELECT 1 FROM band_follows f WHERE f.workspace_id=n.workspace_id AND f.account_id=n.account_id AND f.via='aanhang')))
 AND (n.kind <> 'crew' OR EXISTS (
 SELECT 1 FROM crew_visible_seats cs WHERE cs.id=n.crew_seat AND cs.state='active' AND cs.account_id=n.account_id
 AND (n.what IN ('ended','accepted') OR EXISTS (
   SELECT 1 FROM crew_active ah JOIN crew_jobs cj ON cj.id=ah.job_id
   JOIN events ce ON ce.id=cj.event_id AND ce.workspace_id=cs.workspace_id
   WHERE ah.id=n.crew_helper AND ah.seat_id=cs.id AND ce.kind='optreden' AND ce.state='bevestigd'
   AND unixepoch(ce.day,'+1 day','+12 hours','utc')>unixepoch()
   AND (n.what=ah.state||':'||cj.id OR (ah.state='confirmed' AND n.what='changed:'||cj.id)
      OR (ah.state<>'declined' AND n.what='moved:'||cj.id))))))
    AND (n.kind!='reply' OR n.what NOT IN ('first-post','unanswered') OR ` + firstPostVisible + `)
    AND (n.kind <> 'event' OR n.what <> 'announced' OR EXISTS (
    SELECT 1 FROM events e JOIN social_events se ON se.event_id=e.id
    WHERE e.id=n.event_id AND e.state='bevestigd' AND se.visibility='hub'))
    AND (n.kind <> 'event' OR n.what <> 'series' OR EXISTS (
        SELECT 1` + seriesCandidate + ` AND f.account_id=n.account_id AND e.id=n.event_id AND e.day=n.day AND e.day>=?))
    AND (n.stream_id IS NULL OR (n.kind='live' AND n.what='replay' AND n.workspace_id IS NOT NULL) OR (n.kind='live' AND n.what='broadcast' AND (EXISTS (
      SELECT 1 FROM live_followers v WHERE v.stream_id=n.stream_id AND v.account_id=n.account_id AND v.streamer=n.owner_account)
      OR EXISTS(SELECT 1 FROM (` + bandLiveFollowers + `) v WHERE v.stream_id=n.stream_id AND v.account_id=n.account_id AND v.workspace_id=n.workspace_id))))
    AND (n.kind <> 'live' OR n.release_id IS NULL OR EXISTS (SELECT 1 FROM releases x
     WHERE x.id=n.release_id AND x.premiere=1 AND x.release_at IS NULL AND x.state='live' AND x.mod_hidden=0
     AND NOT EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=x.id)))
    AND (n.kind <> 'release_comment' OR EXISTS (SELECT 1 FROM releases x
     WHERE x.id=n.release_id AND x.state='live' AND x.mod_hidden=0 AND x.replies!='off' AND
     (x.account_id=n.account_id OR EXISTS(SELECT 1 FROM members a WHERE a.workspace_id=x.workspace_id AND a.account_id=n.account_id AND a.tier='lid' AND a.removed_at IS NULL))))
    AND (n.kind <> 'rec' OR EXISTS (SELECT 1 FROM json_each(CASE WHEN n.kind='rec' THEN n.detail ELSE '[]' END) j JOIN release_recs r ON r.id=j.value
     WHERE EXISTS(SELECT 1 FROM band_follows f WHERE f.account_id=n.account_id AND f.workspace_id=r.workspace_id)
        OR EXISTS(SELECT 1 FROM card_follows f WHERE f.account_id=n.account_id AND f.card_account_id=r.account_id)))
    AND (n.kind <> 'release' OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(n.detail) THEN n.detail ELSE '[]' END) j
	JOIN releases x ON x.id = j.value WHERE x.release_at IS NULL AND x.state = 'live' AND x.mod_hidden = 0
	AND NOT EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind = 'release' AND h.target_id = x.id)))
	AND (n.kind <> 'plein' OR EXISTS (
      SELECT 1 FROM pleinen p WHERE p.id=CAST(n.detail AS INTEGER) AND p.state='open' AND (
        (n.what='admin' AND p.orphan_since IS NOT NULL AND EXISTS (SELECT 1 FROM accounts a WHERE a.id=n.account_id AND a.admin_at IS NOT NULL))
        OR (EXISTS (SELECT 1 FROM forum_people f WHERE f.person=n.account_id) AND (
          (n.what='offer' AND p.offered_to=n.account_id)
          OR (n.what='assigned' AND EXISTS (SELECT 1 FROM forum_moderators m WHERE m.plein_id=p.id AND m.person=n.account_id))
          OR (n.what='report' AND EXISTS (SELECT 1 FROM forum_moderators m WHERE m.plein_id=p.id AND m.person=n.account_id)
            AND EXISTS (SELECT 1 FROM reports r WHERE r.plein_id=p.id AND ` + pleinWaitingSQL + ` AND coalesce(r.target_account, 0)!=n.account_id))
        ))
      )))
    AND (n.kind <> 'server' OR EXISTS (SELECT 1 FROM accounts adm WHERE adm.id = n.account_id AND adm.admin_at IS NOT NULL))
    AND (n.kind <> 'bemiddeling' OR (EXISTS (SELECT 1 FROM accounts med WHERE med.id = n.account_id AND med.mediator_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM evening_requests er WHERE er.id = CAST(n.detail AS INTEGER) AND (n.what <> 'nieuw' OR (er.state = 'nieuw' AND er.deleted_at IS NULL)))))
    AND (n.kind <> 'problem' OR EXISTS (SELECT 1 FROM problem_reports pr WHERE pr.id = CAST(n.detail AS INTEGER) AND pr.account_id = n.account_id AND pr.reply <> ''))`

// sceneNotices lists a person's scene notices as notices (ids negated, so
// they never clash with band notices in one list).
func (s *Store) sceneNotices(ctx context.Context, acct int64) ([]BandNotice, error) {
	stored := map[int64]string{}
	out, err := s.listSceneNotices(ctx, acct, stored)
	if err != nil {
		return nil, err
	}
	ps := make([]*Notice, len(out))
	for i := range out {
		ps[i] = &out[i].Notice
	}
	s.settlePaths(ctx, "scene_notices", ps, stored)
	return out, nil
}

func (s *Store) listSceneNotices(ctx context.Context, acct int64, stored map[int64]string) ([]BandNotice, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT n.id, n.kind, n.created_at, n.read_at IS NOT NULL, coalesce(CASE WHEN n.kind='inval' AND n.what LIKE 'kan:%' THEN q.event_id ELSE n.event_id END, 0), n.what, n.count, n.day, CASE WHEN n.stream_id IS NOT NULL THEN coalesce(mc.name,host.name,'') ELSE n.band_name END, coalesce(n.post_id, 0),
		coalesce(n.request_id, 0), coalesce(w.name, sw.name, ''), coalesce(w.slug, sw.slug, ''),
		coalesce(n.workspace_id, 0), coalesce(mc.id, 0), coalesce(n.release_id, 0), coalesce(n.stream_id,0), n.detail,
		EXISTS (SELECT 1 FROM band_follows f WHERE f.account_id = n.account_id AND f.workspace_id = n.workspace_id)
			OR EXISTS (SELECT 1 FROM card_follows f WHERE f.account_id = n.account_id AND f.card_account_id = n.owner_account),
		n.stream_id IS NOT NULL AND EXISTS (SELECT 1 FROM members m WHERE m.workspace_id = n.workspace_id AND m.account_id = n.account_id AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')),
		coalesce(n.conversation_id, 0), coalesce(n.message_id, 0), coalesce(am.display_name, msg.author_label, ''), coalesce(msg.body, ''),
		coalesce(msg.deleted, 0) OR msg.hidden_at IS NOT NULL OR coalesce(msg.mod_hidden, 0),
        coalesce(crew_w.name,''),coalesce(crew_e.day,''),coalesce(crew_e.part,''),coalesce(crew_e.start,''), coalesce(n.path, '')
		FROM scene_notices n LEFT JOIN invaller_requests q ON q.id = n.request_id LEFT JOIN workspaces w ON w.id = q.workspace_id
		LEFT JOIN workspaces sw ON sw.id = n.workspace_id AND n.kind = 'wbw' -- Verrekenen: the band whose Pot it is
        LEFT JOIN crew_seats crew_s ON crew_s.id=n.crew_seat
        LEFT JOIN workspaces crew_w ON crew_w.id=crew_s.workspace_id
        LEFT JOIN crew_helpers crew_h ON crew_h.id=n.crew_helper
        LEFT JOIN crew_jobs crew_j ON crew_j.id=crew_h.job_id
        LEFT JOIN events crew_e ON crew_e.id=crew_j.event_id
		LEFT JOIN musician_cards mc ON mc.account_id = n.owner_account
		LEFT JOIN workspaces host ON host.id=n.workspace_id AND n.stream_id IS NOT NULL
		LEFT JOIN messages msg ON msg.id = n.message_id LEFT JOIN members am ON am.id = msg.author_id
		WHERE n.account_id = ? AND `+sceneNoticeShown+` ORDER BY n.id DESC LIMIT 60`, acct, s.clock(), s.today())
	if err != nil {
		return nil, err
	}
	out := []BandNotice{}
	own := false // a notice about the person's own conversation: checked below
	for rows.Next() {
		var n Notice
		var home, slug, detail, crewBand, crewDay, crewPart, crewStart, path string
		var release int64
		var following, ownBand, gone bool
		if err := rows.Scan(&n.ID, &n.Kind, &n.At, &n.Read, &n.Event, &n.What, &n.Count, &n.Day, &n.Band, &n.Post, &n.Request, &home, &slug,
			&n.FollowBand, &n.FollowCard, &release, &n.stream, &detail, &following, &ownBand, &n.Conv, &n.Message, &n.By, &n.Excerpt, &gone, &crewBand, &crewDay, &crewPart, &crewStart, &path); err != nil {
			rows.Close()
			return nil, err
		}
		if path != "" {
			stored[n.ID] = path
		}
		n.ID = -n.ID
		if n.Kind == "crew" {
			if strings.HasPrefix(n.What, "moved:") {
				n.Day, n.CrewPart, n.CrewStart = crewDay, crewPart, crewStart
			}
			out = append(out, BandNotice{Notice: n, Home: crewBand})
			continue
		}
		if n.Conv != 0 { // a mention, reply or opening in a Gesprek or a plein
			if gone {
				n.Excerpt = ""
			}
			if r := []rune(n.Excerpt); len(r) > 120 {
				n.Excerpt = string(r[:120]) + "…"
			}
			own = true
			out = append(out, BandNotice{Notice: n})
			continue
		}
		n.By, n.Excerpt = "", ""
		switch n.Kind {
		case "plein":
			n.What += ":" + detail
			own = true
			out = append(out, BandNotice{Notice: n})
			continue
		case "aanhang", "live", "release", "post", "rec", "release_comment": // a band or musician you follow (following.go): the release's page, and Niet meer volgen
			n.Following, n.Release, n.detail, n.OwnBand = following, release, detail, ownBand
		case "bemiddeling":
			n.detail = detail
		case "problem": // an admin answered your problem report (datarights.go): it opens in Hulp
			n.Page = "/hulp?melding=" + detail
		case "digest":
			if detail != "" {
				json.Unmarshal([]byte(detail), &n.Lines)
			}
		}
		if n.Kind == "wbw" && n.What == "expense" {
			n.Expense, n.Count = int64(n.Count), 0
		}
		b := BandNotice{}
		if n.Kind == "wbw" && n.FollowBand != 0 { // Verrekenen (settle.go): the band's Pot, not a follow
			b.Home, b.HomeSlug, n.FollowBand = home, slug, 0
		}
		if n.Kind == "inval" { // invaller.go: what is "ask:bas"; a Kan goes to the asking band's planner
			n.What, n.Instrument, _ = strings.Cut(n.What, ":")
			if n.What == "kan" {
				b.Home, b.HomeSlug = home, slug
			}
		}
		n.Kind = "scene-" + n.Kind // scene-rsvp | scene-event | scene-request | scene-digest | scene-wbw | scene-prikbord | scene-samen | scene-inval | scene-release | scene-post | scene-server | scene-vraag | scene-bemiddeling | scene-problem | scene-videoweg
		b.Notice = n
		out = append(out, b)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	visible := out[:0]
	for i := range out {
		n := &out[i].Notice
		if n.Kind == "scene-bemiddeling" { // mediation.go: the request it is about, opened in Bemiddeling
			n.Request, _ = strconv.ParseInt(n.detail, 10, 64)
			n.Page, n.detail = "/bemiddeling?aanvraag="+n.detail, ""
			visible = append(visible, out[i])
			continue
		}
		if n.Kind == "scene-problem" { // the admin's answer, for this person's bell only (push and mail say only that one came)
			if id, err := strconv.ParseInt(strings.TrimPrefix(n.Page, "/hulp?melding="), 10, 64); err == nil {
				n.Excerpt = s.ProblemReply(ctx, acct, id)
				if r := []rune(n.Excerpt); len(r) > 120 {
					n.Excerpt = string(r[:120]) + "…"
				}
			}
			visible = append(visible, out[i])
			continue
		}
		if n.Kind == "scene-vraag" { // Vraag deze muzikant (musicianquestions.go): only that one came in
			n.Page = "/ik/muzikantkaart#mkVragen"
			visible = append(visible, out[i])
			continue
		}
		if n.Kind == "scene-live" && n.stream != 0 {
			if n.What == "replay" {
				// Terugkijken klaar (livereplay.go): no follow, no unfollow.
				n.Following, n.OwnBand = false, false
				if s.ReplayVisible == nil || !s.ReplayVisible(ctx, n.stream, acct) {
					continue
				}
			} else if s.BroadcastVisible != nil && !s.BroadcastVisible(ctx, n.stream, acct) {
				continue
			}
			n.Page = "/live/" + strconv.FormatInt(n.stream, 10)
			visible = append(visible, out[i])
			continue
		}
		if n.Kind == "scene-live" && n.Release != 0 {
			// Re-evaluate the audience even for a delivered notice. The
			// original room may have ended or become private in the meantime.
			x, err := s.ReleaseByID(ctx, n.Release)
			if err != nil || x.Band != n.FollowBand {
				continue
			}
			tiers, err := s.AccountTiers(ctx, acct)
			if err != nil || !s.ReleaseShownTo(ctx, acct, tiers[x.Band], x) {
				continue
			}
			if x.Account != 0 {
				owner, err := s.CardAccount(ctx, n.FollowCard)
				if err != nil || owner != x.Account {
					continue
				}
				n.Page = "/scene/muzikanten/" + strconv.FormatInt(n.FollowCard, 10)
			} else {
				n.Page = "/scene/bands/" + strconv.FormatInt(n.FollowBand, 10)
			}
			n.Page += "/r/" + strconv.FormatInt(n.Release, 10)
			n.What = x.Title
			if !x.PremiereLive(nowMS()) {
				n.Kind = "scene-release"
			}
			visible = append(visible, out[i])
			continue
		}
		if n.Kind == "scene-release_comment" {
			if s.releaseCommentNotice(ctx, acct, n) {
				visible = append(visible, out[i])
			}
			continue
		}
		if n.Kind == "scene-rec" {
			if s.recNotice(ctx, acct, n) {
				visible = append(visible, out[i])
			}
			continue
		}
		if n.Kind == "scene-release" && n.What == "credit" && n.FollowCard == 0 && n.FollowBand == 0 {
			if s.creditNotice(ctx, acct, n) {
				visible = append(visible, out[i])
			}
			continue
		}
		if n.FollowCard != 0 {
			owner, err := s.CardAccount(ctx, n.FollowCard)
			if err != nil || !s.CardChannelVisible(ctx, acct, owner) {
				continue
			}
			n.Page = "/scene/muzikanten/" + strconv.FormatInt(n.FollowCard, 10)
			if n.Kind == "scene-release" {
				var ids []int64
				json.Unmarshal([]byte(n.detail), &ids)
				n.Count = 0
				for _, id := range ids {
					x, err := s.ReleaseByID(ctx, id)
					if err == nil && x.Account == owner && s.ReleaseShownTo(ctx, acct, "", x) {
						n.Count++
						n.Release, n.What = x.ID, x.Title
					}
				}
				if n.Count == 0 {
					continue
				}
				n.Page += "/r/" + strconv.FormatInt(n.Release, 10)
			}
		} else if n.Kind == "scene-release" { // what is still live of it: the count, the latest title and page
			if c, latest, title := s.liveReleases(ctx, acct, n.FollowBand, n.detail); c > 0 {
				n.Count, n.Release, n.What = c, latest, title
			} else {
				continue
			}
		}
		if n.FollowBand != 0 && n.Release != 0 {
			n.Page = "/scene/bands/" + strconv.FormatInt(n.FollowBand, 10) + "/r/" + strconv.FormatInt(n.Release, 10)
		}
		visible = append(visible, out[i])
	}
	out = visible
	if !own {
		return out, nil
	}
	// The audience rule, as for every notice: only a conversation the
	// person can still read (no band needed for a Gesprek).
	viewer := s.personViewer(ctx, acct)
	keep := out[:0]
	for _, b := range out {
		if b.Kind == "plein" && !s.pleinNotice(ctx, Member{Account: acct}, "", &b.Notice) {
			continue
		}
		if b.Conv != 0 {
			c, err := s.Conv(ctx, viewer, b.Conv)
			if err != nil {
				continue
			}
			b.ConvTitle = c.Title
			if c.Scope == ScopeKanaal && c.ws == 0 {
				card, err := s.Card(ctx, acct)
				if err != nil || !card.On || s.CardPostOwner(ctx, c.ID) != acct {
					continue
				}
				b.ConvTitle, b.Page = "je kanaal", "/scene/muzikanten/"+strconv.FormatInt(card.ID, 10)+"/bericht/"+strconv.FormatInt(c.ID, 10)
			}
			if c.Plein != 0 {
				b.Page = PleinPage(c.Plein)
				if c.Kind == KindTopic {
					b.Page = "/scene/onderwerp/" + strconv.FormatInt(c.ID, 10)
				}
				if b.What == "first-post" || b.What == "unanswered" {
					b.Excerpt, b.ConvTitle = "", ""
					if err := s.DB.QueryRowContext(ctx, "SELECT title FROM pleinen WHERE id=?", c.Plein).Scan(&b.PleinTitle); err != nil {
						continue
					}
				}
			}
		}
		keep = append(keep, b)
	}
	return keep, nil
}

// SceneUnread: a person's unread scene notices.
func (s *Store) SceneUnread(ctx context.Context, acct int64) int {
	var n int
	var streams string
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*), json_group_array(CASE WHEN n.what='replay' THEN -n.stream_id ELSE n.stream_id END) FILTER(WHERE n.stream_id IS NOT NULL)
    FROM scene_notices n WHERE n.account_id = ? AND n.read_at IS NULL AND `+sceneNoticeShown, acct, s.clock(), s.today()).Scan(&n, &streams); err != nil {
		return 0
	}
	if streams != "[]" && s.BroadcastVisible != nil {
		var ids []int64
		if err := json.Unmarshal([]byte(streams), &ids); err != nil {
			return 0
		}
		for _, id := range ids {
			// A negative id is a Terugkijken klaar notice (livereplay.go).
			if id < 0 && (s.ReplayVisible == nil || !s.ReplayVisible(ctx, -id, acct)) || id > 0 && !s.BroadcastVisible(ctx, id, acct) {
				n--
			}
		}
	}
	return n
}

// MaybeDigest adds at most one bell entry a week on the first visit after
// Monday. The first visit starts the clock. The overview itself is read live.
func (s *Store) MaybeDigest(ctx context.Context, acct int64, now time.Time) (bool, error) {
	var last int64
	err := s.DB.QueryRowContext(ctx, `SELECT last_at FROM scene_digests WHERE account_id = ?`, acct).Scan(&last)
	if errors.Is(err, sql.ErrNoRows) {
		_, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO scene_digests(account_id, last_at) VALUES (?, ?)`, acct, now.UnixMilli())
		return false, err
	}
	if err != nil {
		return false, err
	}
	monday := now.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
	monday = time.Date(monday.Year(), monday.Month(), monday.Day(), 0, 0, 0, 0, now.Location())
	if last >= monday.UnixMilli() {
		return false, nil
	}
	w, err := s.Week(ctx, acct, now, last, false)
	if err != nil {
		return false, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE scene_digests SET last_at=? WHERE account_id=? AND last_at=?`, now.UnixMilli(), acct, last)
	if err != nil {
		return false, err
	}
	if changed, _ := res.RowsAffected(); changed == 0 {
		return false, nil
	}
	n, matches, lines := w.Upcoming, w.Matches, w.Lines
	if n == 0 && matches == 0 && len(lines) == 0 && w.ActivePleinen == 0 && len(w.Events) == 0 {
		return false, nil
	}
	what := ""
	if matches > 0 {
		what = strconv.Itoa(matches)
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, what, count, created_at, detail) VALUES (?, 'digest', ?, ?, ?, ?)`,
		acct, what, n, nowMS(), digestDetail(lines)); err != nil {
		return false, err
	}
	s.noticed(acct, 0, 0)
	return true, nil
}
