package store

import (
	"context"
	"database/sql"
	"errors"
	"math/rand/v2"
	"slices"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/instruments"
)

// Invaller zoeken, the invallerlijst and the jam-oproep (DESIGN §10.11,
// docs/SOCIAL.md §8.3 and §8.7, Decision 1).
//
//   - The invallerlijst: a person switches on "Beschikbaar als invaller" per
//     instrument (Ik → Muzikantkaart), off by default, optionally "Ook
//     last-minute". Their region is the Muzikantkaart's.
//   - Invaller zoeken: a lid or invaller asks for one instrument on a
//     bevestigd gig or rehearsal of the band, today or later. Asked are only
//     people on the list for that instrument and region who are free on
//     that day part in every band of theirs (FreeOn: the planner's own
//     cross-band logic), never bandmates, never anyone with a block either
//     way, never anyone frozen. Busy people are simply not
//     asked: the band never sees "bezet", which band, or how many were asked.
//   - Within InvalLastMinuteHours of the start it is the Invallerlijn: only
//     people with last_minute are asked.
//   - The person answers Kan or Kan niet; silence is no. The band sees only
//     the people who tapped Kan ("Naam · instrument", "Speelde al met je").
//     Picking one opens contact through openPair (a 1-on-1 by default),
//     tells the others "Er is al iemand gevonden" and closes the request.
//   - The jam-oproep: the host of an open jam asks the same list for one
//     instrument in the jam's region, free that night. Kan is a sign-up as
//     meespelen (the waitlist when full).
//   - Nothing about availability outlives the request: when it closes, every
//     ask but the picked one is deleted; after the day, all of them. No
//     pattern is ever derived.

const (
	InvalDatesPerWeek      = 3  // distinct dates a band may ask about in 7 days (Decision 1)
	InvalAskMax            = 8  // people asked per request (per instrument)
	InvalLastMinuteHours   = 48 // within this many hours of the start: the Invallerlijn
	InvalLastMinutePerWeek = 1  // Invallerlijn requests per band in 7 days (06 §3)
	InvalNoteMax           = 200
	invalKeepDays          = 60 // request rows (no people in them) are kept this long: the limits, and the demand moment cards look for (moments.go)
)

// Errors of the invaller flow.
var (
	ErrInvalDates      = errors.New("too many dates this week")
	ErrInvalLastMinute = errors.New("the invallerlijn was used this week")
	ErrInvalOpen       = errors.New("already asking for this instrument")
	ErrInvalEvent      = errors.New("not an event to ask for")
)

// partStart: the clock time a day part starts when an event has none.
var partStart = map[string]string{"middag": "14:00", "avond": "20:00"}

// EventStart: when an event starts (local time): its start, or its day
// part's usual start.
func EventStart(day, part, start string) time.Time {
	if start == "" {
		start = partStart[part]
	}
	t, err := time.ParseInLocation("2006-01-02 15:04", day+" "+start, time.Local)
	if err != nil {
		t, _ = time.ParseInLocation("2006-01-02", day, time.Local)
	}
	return t
}

// LastMinute: an event starting within InvalLastMinuteHours of now.
func LastMinute(day, part, start string, now time.Time) bool {
	return EventStart(day, part, start).Sub(now) < InvalLastMinuteHours*time.Hour
}

// InvalMatch: the list instruments a part or a jam's instrument asks for
// (internal/instruments WordsFor: "bas" asks for basgitaar, the 5- and
// 6-snarige bas and contrabas; "blazers" for every wind instrument).
func InvalMatch(inst string) []string {
	return instruments.WordsFor(inst)
}

// ---------- the opt-in ----------

// InvalOptIn is a person's place on the invallerlijst.
type InvalOptIn struct {
	Instruments []string `json:"instruments"` // empty: off
	LastMinute  bool     `json:"last_minute"`
	Member      int64    `json:"member"` // the profile people see ("Naam · instrument") and talk to
	Region      string   `json:"region"` // the Muzikantkaart's
}

// InvalOptInOf returns acct's opt-in (off when none).
func (s *Store) InvalOptInOf(ctx context.Context, acct int64) InvalOptIn {
	o := InvalOptIn{Instruments: []string{}}
	var member sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT member_id, last_minute FROM invaller_optin WHERE account_id = ?`, acct).Scan(&member, &o.LastMinute)
	if h, ok := s.invalHat(ctx, acct, member.Int64); ok {
		o.Member = h.ID
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT instrument FROM invaller_instruments WHERE account_id = ? ORDER BY instrument`, acct)
	if err == nil {
		for rows.Next() {
			var x string
			rows.Scan(&x)
			o.Instruments = append(o.Instruments, x)
		}
		rows.Close()
	}
	s.DB.QueryRowContext(ctx, `SELECT region FROM musician_cards WHERE account_id = ?`, acct).Scan(&o.Region)
	return o
}

// SaveInvalOptIn stores acct's opt-in (validated by the caller: list
// instruments, a list region). The region is the Muzikantkaart's: it is
// stored there (a card row is made, off, when there is none).
func (s *Store) SaveInvalOptIn(ctx context.Context, acct int64, in InvalOptIn) (InvalOptIn, error) {
	hat, _ := s.invalHat(ctx, acct, in.Member)
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `INSERT INTO invaller_optin(account_id, member_id, last_minute, updated_at) VALUES (?,?,?,?)
			ON CONFLICT(account_id) DO UPDATE SET member_id = excluded.member_id, last_minute = excluded.last_minute, updated_at = excluded.updated_at`,
			acct, nullable(hat.ID), in.LastMinute, nowMS()); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM invaller_instruments WHERE account_id = ?`, acct); err != nil {
			return err
		}
		for _, x := range in.Instruments {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO invaller_instruments(account_id, instrument) VALUES (?, ?)`, acct, x); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO musician_cards(account_id, region, updated_at) VALUES (?, ?, ?)
			ON CONFLICT(account_id) DO UPDATE SET region = excluded.region, updated_at = excluded.updated_at`, acct, in.Region, nowMS())
		return err
	})
	if err != nil {
		return InvalOptIn{}, err
	}
	return s.InvalOptInOf(ctx, acct), nil
}

// invalHat: the member acct is asked and talks as: the chosen one while it
// is an active lid or invaller profile, else their first such profile; with
// none, their home membership (aanhang or oud-lid: the person without a band).
func (s *Store) invalHat(ctx context.Context, acct, want int64) (Member, bool) {
	ms, _ := s.AccountMembers(ctx, acct)
	var first Member
	for _, m := range ms {
		if !Full(m.Tier) {
			continue
		}
		m.Account = acct
		if m.ID == want {
			return m, true
		}
		if first.ID == 0 {
			first = m
		}
	}
	if first.ID == 0 {
		return s.homeHat(ctx, acct) // no band of their own: as themselves (store/home.go)
	}
	return first, true
}

// ---------- who is free ----------

// FreeOn: nothing in any of acct's bands claims day/part. The planner's own
// cross-band rule decides (planner.go autoAnswer: an optie or bevestigd
// event in a band where they are lid or invaller); a hand answer "kan niet"
// in any band counts too, and so does being picked as invaller elsewhere.
// Only ever used to decide whom to ask: never shown, never stored.
func (s *Store) FreeOn(ctx context.Context, acct int64, day, part string) bool {
	return s.cells().freeOn(ctx, acct, day, part)
}

func (s localCells) freeOn(ctx context.Context, acct int64, day, part string) bool {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.kind, e.state FROM members m JOIN events e ON e.workspace_id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND e.day = ? AND e.part = ? AND `+askedOf("m"), acct, day, part)
	if err != nil {
		return false
	}
	busy := false
	for rows.Next() {
		var kind, state string
		rows.Scan(&kind, &state)
		busy = busy || autoAnswer(kind, state) != ""
	}
	rows.Close()
	if busy {
		return false
	}
	// A personal afwezig (M27) always counts for invalwerk.
	if s.awayOn(ctx, acct, day) {
		return false
	}
	var other bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN availability v ON v.member_id = m.id
			WHERE m.account_id = ?1 AND m.removed_at IS NULL AND v.day = ?2 AND v.part = ?3 AND v.answer = 'niet')
		OR EXISTS(SELECT 1 FROM events e WHERE e.owner_account=?1 AND e.day=?2 AND e.part=?3 AND e.state='bevestigd')
		OR EXISTS(SELECT 1 FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id
			WHERE k.account_id = ?1 AND k.picked = 1 AND q.kind = 'invaller' AND q.day = ?2 AND q.part = ?3)`, acct, day, part).Scan(&other)
	return !other
}

// invalTargets: whom a request asks. Opted in for one of insts, card
// region region (and last_minute when lastMinute), musicians
// and not frozen, not in band ws, no person block with anyone in ws and no
// band block, free on day/part, with a home (a jam: a lid or invaller
// profile); minus skip. Shuffled (no ranking, no distance), at most InvalAskMax.
func (s *Store) invalTargets(ctx context.Context, ws int64, insts []string, region, day, part string, lastMinute, jam bool, skip map[int64]bool, first int64) []int64 {
	if region == "" || len(insts) == 0 {
		return nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?,", len(insts)), ",")
	args := []any{region, lastMinute}
	for _, x := range insts {
		args = append(args, x)
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT i.account_id FROM invaller_instruments i
		JOIN invaller_optin o ON o.account_id = i.account_id
		JOIN musician_cards c ON c.account_id = i.account_id
		JOIN accounts a ON a.id = i.account_id AND a.deleted_at IS NULL
		WHERE c.region = ? AND (? = 0 OR o.last_minute = 1) AND i.instrument IN (`+ph+`)`, args...)
	if err != nil {
		return nil
	}
	var cands []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		cands = append(cands, a)
	}
	rows.Close()
	band := s.BandAccounts(ctx, ws)
	var out []int64
	for _, a := range cands {
		if skip[a] || s.memberOf(ctx, a, ws) || s.InMemoriam(ctx, a) || s.FrozenUntil(ctx, a) != 0 {
			continue
		}
		if hat, ok := s.invalHat(ctx, a, 0); !ok || jam && !Full(hat.Tier) && !s.Musician(ctx, a) {
			continue // a jam requires a musician, including an independent card holder
		}
		blocked := s.bandBlockedAny(ctx, a, ws)
		for _, b := range band {
			blocked = blocked || s.blockedEither(ctx, a, b)
		}
		if blocked || !s.FreeOn(ctx, a, day, part) {
			continue
		}
		out = append(out, a)
	}
	rand.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	// Vrij voor invalwerk (invallerfree.go): who marked the day free goes
	// first, still in random order among themselves. Nobody learns the order.
	marked := map[int64]bool{}
	for _, a := range out {
		marked[a] = s.markedFree(ctx, a, day)
	}
	slices.SortStableFunc(out, func(a, b int64) int {
		switch {
		case marked[a] == marked[b]:
			return 0
		case marked[a]:
			return -1
		}
		return 1
	})
	// Asked from their page (Vragen om in te vallen): that person goes first,
	// when the same rules let them be asked at all. Nobody learns whether.
	if i := slices.Index(out, first); first != 0 && i > 0 {
		out[0], out[i] = out[i], out[0]
	}
	if len(out) > InvalAskMax {
		out = out[:InvalAskMax]
	}
	return out
}

// ---------- limits ----------

// InvalLimits: what band ws has used in the last 7 days: the distinct
// dates asked about, and whether the Invallerlijn was used.
type InvalLimits struct {
	Dates      []string `json:"dates"`       // distinct dates asked about (both kinds)
	DatesMax   int      `json:"dates_max"`   // InvalDatesPerWeek
	LastMinute bool     `json:"last_minute"` // the Invallerlijn was used this week
}

func (s *Store) InvalLimitsOf(ctx context.Context, ws int64) InvalLimits {
	since := s.nowTime().Add(-7 * 24 * time.Hour).UnixMilli()
	l := InvalLimits{Dates: []string{}, DatesMax: InvalDatesPerWeek}
	if ds, err := column(ctx, s.DB, `SELECT DISTINCT day FROM invaller_requests WHERE workspace_id = ? AND created_at > ? ORDER BY day`, ws, since); err == nil {
		l.Dates = ds
	}
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_requests WHERE workspace_id = ? AND created_at > ? AND last_minute = 1 AND kind = 'invaller')`, ws, since).Scan(&l.LastMinute)
	return l
}

// checkDate: may band ws ask about day (ErrInvalDates past the weekly cap;
// a date already asked about this week is free).
func (l InvalLimits) checkDate(day string) error {
	if slices.Contains(l.Dates, day) || len(l.Dates) < l.DatesMax {
		return nil
	}
	return ErrInvalDates
}

// ---------- asking ----------

// InvalAnswer is someone who can, as the band sees them.
type InvalAnswer struct {
	ID         int64  `json:"id"` // the ask
	Name       string `json:"name"`
	Instrument string `json:"instrument"`
	PlayedWith bool   `json:"played_with,omitempty"` // "Speelde al met je" (server, samen.go)
	// Knows: the repertoire fraction ("kent 9 van de 14") against the
	// event's setlist or the band's active songs (repertoire.go): only when
	// the band opted in and past the thresholds; never titles or a band.
	Knows    *Knows `json:"knows,omitempty"`
	Picked   bool   `json:"picked,omitempty"`
	PickedBy string `json:"picked_by,omitempty"`
	Conv     int64  `json:"conv,omitempty"`  // the picker's 1-on-1 with them
	Space    int64  `json:"space,omitempty"` // or the space between the bands
	Acct     int64  `json:"-"`
}

// Knows is a repertoire fraction (repertoire.go): Known of the asking
// band's Of songs.
type Knows struct {
	Known int `json:"known"`
	Of    int `json:"of"`
}

// InvalRequest is a request as the asking band sees it.
type InvalRequest struct {
	BoardPost  int64         `json:"board_post,omitempty"`
	Fee        int64         `json:"fee,omitempty"` // cents per chosen player, lids only
	ID         int64         `json:"id"`
	Event      int64         `json:"event"`
	Kind       string        `json:"kind"` // invaller | jam
	Instrument string        `json:"instrument"`
	Region     string        `json:"region"`
	RegionName string        `json:"region_name,omitempty"` // filled by the server
	Day        string        `json:"day"`
	Part       string        `json:"part"`
	LastMinute bool          `json:"last_minute"`
	Note       string        `json:"note,omitempty"`
	AskedBy    string        `json:"asked_by"`
	State      string        `json:"state"`
	CreatedAt  int64         `json:"created_at"`
	Answers    []InvalAnswer `json:"answers"`
}

// InvalAsk is what a band asks for.
type InvalAsk struct {
	Fee         int64 // optional fixed fee per player, in cents
	Instruments []string
	Region      string
	Note        string
	First       int64 // the account asked first (from their Muzikantkaart), when the rules allow
}

// AskInvallers: m's band asks for each instrument on planner event id (a
// bevestigd gig or rehearsal, today or later). One request per instrument;
// they share one date of the weekly cap. ErrInvalEvent, ErrInvalOpen (an
// open request for that instrument), ErrInvalDates, ErrInvalLastMinute.
func (s *Store) AskInvallers(ctx context.Context, m Member, id int64, in InvalAsk) ([]InvalRequest, error) {
	s.sweepInval(ctx)
	ev, err := s.Event(ctx, m.Workspace.ID, id)
	if err != nil {
		return nil, err
	}
	now := s.nowTime()
	if in.Fee < 0 || in.Fee > 10_000_000 || (in.Fee != 0 && ev.Kind != "optreden") {
		return nil, ErrInvalEvent
	}
	if ev.State != "bevestigd" || ev.Day < now.Format(time.DateOnly) || ev.Kind != "optreden" && ev.Kind != "repetitie" && ev.Kind != "studio" || EventStart(ev.Day, ev.Part, ev.Start).Before(now) {
		return nil, ErrInvalEvent
	}
	lm := LastMinute(ev.Day, ev.Part, ev.Start, now)
	lim := s.InvalLimitsOf(ctx, m.Workspace.ID)
	if err := lim.checkDate(ev.Day); err != nil {
		return nil, err
	}
	if lm && lim.LastMinute {
		return nil, ErrInvalLastMinute
	}
	for _, x := range in.Instruments {
		var open bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_requests WHERE event_id = ? AND kind = 'invaller' AND instrument = ? AND state = 'open')`, id, x).Scan(&open)
		if open {
			return nil, ErrInvalOpen
		}
	}
	var ids []int64
	for _, x := range in.Instruments {
		rid, err := s.newRequest(ctx, m, ev.ID, "invaller", x, in.Region, ev.Day, ev.Part, lm, in.Note, in.Fee)
		if err != nil {
			return nil, err
		}
		ids = append(ids, rid)
		what := "ask"
		if lm {
			what = "lastminute"
		}
		for _, a := range s.invalTargets(ctx, m.Workspace.ID, []string{x}, in.Region, ev.Day, ev.Part, lm, false, nil, in.First) {
			if _, err := s.DB.ExecContext(ctx, `INSERT INTO invaller_asks(request_id, account_id) VALUES (?, ?)`, rid, a); err == nil {
				s.invalNotice(ctx, a, rid, ev.ID, what+":"+x, m.Workspace.Name, ev.Day)
			}
		}
	}
	all, err := s.InvalRequests(ctx, m, id)
	if err != nil {
		return nil, err
	}
	out := []InvalRequest{}
	for _, r := range all {
		if slices.Contains(ids, r.ID) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) newRequest(ctx context.Context, m Member, ev int64, kind, inst, region, day, part string, lm bool, note string, fee int64) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO invaller_requests(workspace_id, event_id, kind, instrument, region, day, part, last_minute, note, asked_by, created_at, fee)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, m.Workspace.ID, ev, kind, inst, region, day, part, lm, note, m.ID, s.nowTime().UnixMilli(), fee)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// InvalRequests: band v's open and found requests for planner event id,
// each with only the people who tapped Kan (never someone blocked
// either way with v).
func (s *Store) InvalRequests(ctx context.Context, v Member, id int64) ([]InvalRequest, error) {
	s.sweepInval(ctx)
	rows, err := s.DB.QueryContext(ctx, `SELECT q.id, coalesce(q.event_id, 0), q.kind, q.instrument, q.region, q.day, q.part, q.last_minute, q.note,
		coalesce(m.display_name, ''), q.state, q.created_at, q.fee, coalesce(q.board_post,0)
		FROM invaller_requests q LEFT JOIN members m ON m.id = q.asked_by
		WHERE q.workspace_id = ? AND q.event_id = ? AND q.state IN ('open', 'found') ORDER BY q.id`, v.Workspace.ID, id)
	if err != nil {
		return nil, err
	}
	out := []InvalRequest{}
	for rows.Next() {
		var r InvalRequest
		if err := rows.Scan(&r.ID, &r.Event, &r.Kind, &r.Instrument, &r.Region, &r.Day, &r.Part, &r.LastMinute, &r.Note, &r.AskedBy, &r.State, &r.CreatedAt, &r.Fee, &r.BoardPost); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, r)
	}
	rows.Close()
	for i := range out {
		if v.Tier != TierLid {
			out[i].Fee = 0
		}
		out[i].Answers = s.invalAnswers(ctx, v, out[i])
	}
	return out, nil
}

func (s *Store) invalAnswers(ctx context.Context, v Member, r InvalRequest) []InvalAnswer {
	out := []InvalAnswer{}
	rows, err := s.DB.QueryContext(ctx, `SELECT k.id, k.account_id, k.picked, coalesce(p.display_name, ''), coalesce(k.conv_id, 0), coalesce(k.space_id, 0), coalesce(k.picked_by, 0)
		FROM invaller_asks k LEFT JOIN members p ON p.id = k.picked_by
		WHERE k.request_id = ? AND k.answer = 'kan' ORDER BY k.answered_at, k.id`, r.ID)
	if err != nil {
		return out
	}
	type row struct {
		a        InvalAnswer
		pickedBy int64
	}
	var all []row
	for rows.Next() {
		var x row
		rows.Scan(&x.a.ID, &x.a.Acct, &x.a.Picked, &x.a.PickedBy, &x.a.Conv, &x.a.Space, &x.pickedBy)
		all = append(all, x)
	}
	rows.Close()
	var rep *RepAsk
	if r.Kind == "invaller" && len(all) > 0 {
		rep = s.RepertoireEvent(ctx, v, r.Event)
	}
	for _, x := range all {
		a := x.a
		if s.blockedEither(ctx, v.Account, a.Acct) {
			continue
		}
		hat, ok := s.invalHat(ctx, a.Acct, s.optinMember(ctx, a.Acct))
		if !ok {
			continue
		}
		a.Name, a.Instrument = hat.DisplayName, r.Instrument
		a.Knows = rep.Knows(ctx, a.Acct)
		if x.pickedBy != v.ID { // only the picker opens the 1-on-1; a space is the band's
			a.Conv = 0
		}
		out = append(out, a)
	}
	return out
}

func (s *Store) optinMember(ctx context.Context, acct int64) int64 {
	var m sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT member_id FROM invaller_optin WHERE account_id = ?`, acct).Scan(&m)
	return m.Int64
}

// PickInval: v picks ask (someone who tapped Kan) on request id of v's
// band. openPair opens what v chose (a 1-on-1 between v and them by
// default) with text as its first message; the request closes, the others
// asked get "Er is al iemand gevonden" and their asks are deleted.
func (s *Store) PickInval(ctx context.Context, v Member, id, ask int64, text, mode string) (Pair, error) {
	var kind, state, day, inst string
	if err := s.DB.QueryRowContext(ctx, `SELECT kind, state, day, instrument FROM invaller_requests WHERE id = ? AND workspace_id = ?`, id, v.Workspace.ID).Scan(&kind, &state, &day, &inst); err != nil || kind != "invaller" {
		return Pair{}, ErrNotFound
	}
	if state != "open" {
		return Pair{}, ErrConflict
	}
	var acct int64
	var answer string
	if err := s.DB.QueryRowContext(ctx, `SELECT account_id, answer FROM invaller_asks WHERE id = ? AND request_id = ?`, ask, id).Scan(&acct, &answer); err != nil || answer != "kan" {
		return Pair{}, ErrNotFound
	}
	if s.blockedEither(ctx, v.Account, acct) {
		return Pair{}, ErrNotFound
	}
	hat, ok := s.invalHat(ctx, acct, s.optinMember(ctx, acct))
	if !ok {
		return Pair{}, ErrNotFound
	}
	p, err := s.openPairPeople(ctx, v.ID, v.Account, hat.ID, acct, text, mode) // hat.ID 0: the person without a band
	if err != nil {
		return Pair{}, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE invaller_requests SET state = 'found', closed_at = ? WHERE id = ? AND state = 'open'`, nowMS(), id)
	if err != nil {
		return Pair{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return p, ErrConflict
	}
	s.DB.ExecContext(ctx, `UPDATE invaller_asks SET picked = 1, picked_by = ?, conv_id = ?, space_id = ? WHERE id = ?`, v.ID, nullable(p.directConv()), nullable(p.Space), ask)
	s.invalNotice(ctx, acct, id, 0, "picked:"+inst, v.Workspace.Name, day)
	s.endAsks(ctx, id, "found", inst, v.Workspace.Name, day)
	return p, nil
}

// PostInval publishes an explicit Gezocht for this date. Never copy a
// private message, fee, venue, set, candidate or availability to the board.
// As with the pool, no count of recipients or negative replies is needed.
func (s *Store) PostInval(ctx context.Context, m Member, request int64) (int64, error) {
	// A reply may have arrived after the organiser opened the date. Check
	// exactly what they can see, so a hidden reply never changes the outcome.
	var event int64
	err := s.DB.QueryRowContext(ctx, `SELECT event_id FROM invaller_requests
		WHERE id=? AND workspace_id=? AND kind='invaller' AND state='open' AND board_post IS NULL`, request, m.Workspace.ID).Scan(&event)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	if len(s.invalAnswers(ctx, m, InvalRequest{ID: request, Event: event, Kind: "invaller"})) > 0 {
		return 0, ErrInvalEvent
	}
	var id int64
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var day, part, start, inst, region string
		err := tx.QueryRowContext(ctx, `SELECT e.day,e.part,coalesce(e.start,''),q.instrument,q.region
            FROM invaller_requests q JOIN events e ON e.id=q.event_id AND e.workspace_id=q.workspace_id
            WHERE q.id=? AND q.workspace_id=? AND q.kind='invaller' AND q.state='open' AND q.board_post IS NULL
              AND e.state='bevestigd' AND e.day=q.day AND e.part=q.part`, request, m.Workspace.ID).Scan(&day, &part, &start, &inst, &region)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		when := EventStart(day, part, start)
		now := s.clock()
		if when.Unix() <= now {
			return ErrInvalEvent
		}
		in := PostIn{Kind: "gezocht", AsBand: true, Commitments: []string{"invaller"}, Instruments: []string{inst}, Region: region, Genres: []string{},
			Text: "Invaller gezocht voor " + when.Format("02-01-2006") + " (" + part + ")."}
		id, err = insertPost(ctx, tx, m, in, now, min(when.Unix(), now+PostDays*86400))
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE invaller_requests SET board_post=? WHERE id=?`, id, request)
		return err
	})
	if err != nil {
		return 0, err
	}
	if p, err := s.postByID(ctx, id); err == nil {
		s.matchSearches(ctx, p)
	}
	return id, nil
}

// CloseInval: v's band no longer needs anyone for request id. Everyone
// asked who did not say no hears it; the asks are deleted.
func (s *Store) CloseInval(ctx context.Context, v Member, id int64) error {
	var day, inst string
	if err := s.DB.QueryRowContext(ctx, `SELECT day, instrument FROM invaller_requests WHERE id = ? AND workspace_id = ? AND state = 'open'`, id, v.Workspace.ID).Scan(&day, &inst); err != nil {
		return ErrNotFound
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE invaller_requests SET state = 'closed', closed_at = ? WHERE id = ?`, nowMS(), id); err != nil {
		return err
	}
	s.endAsks(ctx, id, "closed", inst, v.Workspace.Name, day)
	return nil
}

// endAsks tells everyone asked on request id but the picked one and those
// who said no (what: found | closed), then deletes their asks.
func (s *Store) endAsks(ctx context.Context, id int64, what, inst, band, day string) {
	accts, _ := s.accountsQ(ctx, `SELECT account_id FROM invaller_asks WHERE request_id = ? AND picked = 0 AND answer != 'niet'`, id)
	for _, a := range accts {
		s.invalNotice(ctx, a, id, 0, what+":"+inst, band, day)
	}
	s.DB.ExecContext(ctx, `DELETE FROM invaller_asks WHERE request_id = ? AND picked = 0`, id)
}

func (s *Store) accountsQ(ctx context.Context, q string, args ...any) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out = append(out, a)
	}
	return out, rows.Err()
}

// sweepInval closes requests whose event moved, was cancelled or deleted,
// or whose day passed; deletes every ask of a closed request but the
// picked one, all asks once the day passed, and request rows (which name
// nobody) after invalKeepDays.
func (s *Store) sweepInval(ctx context.Context) {
	now := s.nowTime()
	today := now.Format(time.DateOnly)
	s.DB.ExecContext(ctx, `UPDATE invaller_requests SET state = 'closed', closed_at = ?1 WHERE state = 'open' AND (day < ?2 OR NOT EXISTS(
		SELECT 1 FROM events e WHERE e.id = invaller_requests.event_id AND e.day = invaller_requests.day AND e.part = invaller_requests.part AND e.state = 'bevestigd'))`, now.UnixMilli(), today)
	s.DB.ExecContext(ctx, `DELETE FROM invaller_asks WHERE picked = 0 AND request_id IN (SELECT id FROM invaller_requests WHERE state != 'open')`)
	s.DB.ExecContext(ctx, `DELETE FROM invaller_asks WHERE request_id IN (SELECT id FROM invaller_requests WHERE day < ?)`, today)
	s.DB.ExecContext(ctx, `DELETE FROM invaller_requests WHERE created_at < ?`, now.Add(-invalKeepDays*24*time.Hour).UnixMilli())
	s.sweepFree(ctx)
	s.sweepAway(ctx)
}

// ---------- the person's side ----------

// InvalQuestion is a question as the person asked sees it ("Kan jij op 21 dec?").
type InvalQuestion struct {
	Fee        int64  `json:"fee,omitempty"`
	Songs      int    `json:"songs"`
	LoadIn     string `json:"load_in,omitempty"`
	Soundcheck string `json:"soundcheck,omitempty"`
	SetStart   string `json:"set_start,omitempty"`
	SetEnd     string `json:"set_end,omitempty"`
	Curfew     string `json:"curfew,omitempty"`
	EventState string `json:"-"`
	ID         int64  `json:"id"`   // the request
	Kind       string `json:"kind"` // invaller | jam
	Band       string `json:"band"`
	Instrument string `json:"instrument"`
	Day        string `json:"day"`
	Part       string `json:"part"`
	Start      string `json:"start,omitempty"`
	EventKind  string `json:"event_kind,omitempty"` // optreden | repetitie
	Place      string `json:"place,omitempty"`      // a gig's place (never a rehearsal's)
	Region     string `json:"region"`
	RegionName string `json:"region_name,omitempty"` // filled by the server
	Event      int64  `json:"event,omitempty"`       // a jam: its scene page
	Rules      string `json:"rules,omitempty"`       // a jam's house rules
	Note       string `json:"note,omitempty"`
	LastMinute bool   `json:"last_minute,omitempty"`
	Answer     string `json:"answer"` // "" | kan | niet
	Picked     bool   `json:"picked,omitempty"`
	Conv       int64  `json:"conv,omitempty"` // picked: the 1-on-1
	As         string `json:"as"`             // the profile they answer as
}

// InvalQuestions: acct's questions from today on (open ones, and the one
// they were picked for). Never anything about the other people asked.
func (s *Store) InvalQuestions(ctx context.Context, acct int64) ([]InvalQuestion, error) {
	s.sweepInval(ctx)
	out := []InvalQuestion{}
	rows, err := s.DB.QueryContext(ctx, `SELECT q.id, q.kind, coalesce(w.name,e.host_name,''), q.instrument, coalesce(e.day,q.day), coalesce(e.part,q.part), coalesce(e.state,''),coalesce(e.start, ''), coalesce(e.kind, ''), coalesce(e.place, ''),
		q.region, coalesce(q.event_id, 0), coalesce(se.rules, ''), q.note, q.last_minute, k.answer, k.picked, coalesce(k.conv_id, 0), coalesce(q.workspace_id,0),coalesce(q.owner_account,0), q.fee,
        coalesce((SELECT count(*) FROM setlists l, json_each(l.body_json,'$.items') i
                JOIN songs s ON s.id=json_extract(i.value,'$.song') AND s.workspace_id=e.workspace_id AND s.deleted_at IS NULL
                WHERE l.id=e.setlist_id AND l.workspace_id=e.workspace_id AND q.kind='invaller'),0),
        coalesce(json_extract(e.details,'$.load_in'),''),coalesce(json_extract(e.details,'$.soundcheck'),''),
        coalesce(json_extract(e.details,'$.set_start'),''),coalesce(json_extract(e.details,'$.curfew'),''),
        coalesce((SELECT l.set_end FROM evening_lines l JOIN evening_asks a ON a.request_id=l.request_id AND a.workspace_id=l.workspace_id
                 WHERE a.event_id=e.id AND a.role='gekozen' AND l.workspace_id=e.workspace_id AND l.party='band' AND l.cancelled_at IS NULL LIMIT 1),'')
		FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id LEFT JOIN workspaces w ON w.id = q.workspace_id
		LEFT JOIN events e ON e.id = q.event_id LEFT JOIN social_events se ON se.event_id = q.event_id
		WHERE k.account_id = ? AND (q.state = 'open' OR k.picked = 1) ORDER BY q.day, q.part = 'avond', q.id`, acct)
	if err != nil {
		return nil, err
	}
	type row struct {
		q         InvalQuestion
		ws, owner int64
	}
	var all []row
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.q.ID, &x.q.Kind, &x.q.Band, &x.q.Instrument, &x.q.Day, &x.q.Part, &x.q.EventState, &x.q.Start, &x.q.EventKind, &x.q.Place, &x.q.Region, &x.q.Event,
			&x.q.Rules, &x.q.Note, &x.q.LastMinute, &x.q.Answer, &x.q.Picked, &x.q.Conv, &x.ws, &x.owner, &x.q.Fee, &x.q.Songs, &x.q.LoadIn, &x.q.Soundcheck, &x.q.SetStart, &x.q.Curfew, &x.q.SetEnd); err != nil {
			rows.Close()
			return nil, err
		}
		all = append(all, x)
	}
	rows.Close()
	hat, _ := s.invalHat(ctx, acct, s.optinMember(ctx, acct))
	for _, x := range all {
		q := x.q
		if q.EventKind != "optreden" || q.Kind == "jam" {
			q.Fee = 0
			q.LoadIn, q.Soundcheck, q.SetStart, q.Curfew, q.SetEnd = "", "", "", "", ""
			q.Place = "" // a rehearsal room stays with the band; a jam's address goes to accepted players (scene)
		}
		if q.Kind != "jam" {
			q.Event, q.Rules = 0, ""
		}
		if x.owner != 0 && s.blockedEither(ctx, acct, x.owner) || s.bandBlockedAny(ctx, acct, x.ws) {
			continue
		}
		q.As = PairLabel(hat)
		out = append(out, q)
	}
	return out, nil
}

// AnswerInval: acct answers request id (kan | niet) while it is open. For
// the band's request a Kan tells the asker; for a jam-oproep a Kan is a
// sign-up as meespelen (the waitlist when full) and a later Kan niet takes
// it back. Returns the jam sign-up's status ("" otherwise) and who moved
// up on the jam (for notices).
func (s *Store) AnswerInval(ctx context.Context, acct, id int64, answer string) (string, []Moved, error) {
	if answer != "kan" && answer != "niet" {
		return "", nil, ErrBadChoice
	}
	s.sweepInval(ctx)
	var kind, state, inst, day, was string
	var ev, ws, askedBy sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT q.kind, q.state, q.instrument, q.day, q.event_id, q.workspace_id, q.asked_by, k.answer
		FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id WHERE k.request_id = ? AND k.account_id = ?`, id, acct).
		Scan(&kind, &state, &inst, &day, &ev, &ws, &askedBy, &was)
	if err != nil {
		return "", nil, ErrNotFound
	}
	if state != "open" {
		return "", nil, ErrConflict
	}
	status := ""
	var moved []Moved
	if kind == "jam" {
		e, err := s.SceneEvent(ctx, ev.Int64)
		if err != nil {
			return "", nil, ErrNotFound
		}
		if e.Band == 0 && s.blockedEither(ctx, acct, e.HostAccount) {
			return "", nil, ErrNotFound
		}
		hat, ok := s.invalHat(ctx, acct, s.optinMember(ctx, acct))
		if !ok {
			return "", nil, ErrNotFound
		}
		if !Full(hat.Tier) {
			hat = s.PersonOf(ctx, acct)
		}
		switch {
		case answer == "kan":
			// The host called: no approval step; the house rules were on the question.
			r, mv, err := s.SetRSVP(ctx, e, hat, RSVPIn{Category: CatPlay, Instrument: inst, Rules: true}, true)
			if err != nil {
				return "", nil, err
			}
			status, moved = r.Status, mv
		case was == "kan":
			if r, had := s.MyRSVP(ctx, e.ID, acct); had && r.Category == CatPlay && r.Instrument == inst {
				moved, _ = s.CancelRSVP(ctx, e, acct)
			}
		}
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE invaller_asks SET answer = ?, answered_at = ? WHERE request_id = ? AND account_id = ?`, answer, nowMS(), id, acct); err != nil {
		return "", nil, err
	}
	if kind == "invaller" && answer == "kan" && was != "kan" && askedBy.Valid {
		if asker := s.MemberAccount(ctx, askedBy.Int64); asker != 0 {
			if hat, ok := s.invalHat(ctx, acct, s.optinMember(ctx, acct)); ok && !s.blockedEither(ctx, asker, acct) {
				s.invalNotice(ctx, asker, id, 0, "kan:"+inst, hat.DisplayName, day, acct)
			}
		}
	}
	return status, moved, nil
}

// ---------- the jam-oproep ----------

// JamCall is a call the host made (the host's view: no people in it).
type JamCall struct {
	Instrument string `json:"instrument"`
	At         int64  `json:"at"`
}

// JamCalls: the calls made for jam ev.
func (s *Store) JamCalls(ctx context.Context, ev int64) []JamCall {
	out := []JamCall{}
	rows, err := s.DB.QueryContext(ctx, `SELECT instrument, created_at FROM invaller_requests WHERE event_id = ? AND kind = 'jam' ORDER BY id`, ev)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var c JamCall
		rows.Scan(&c.Instrument, &c.At)
		out = append(out, c)
	}
	return out
}

const PersonCallsMax = 3

func (s *Store) PersonCalls(ctx context.Context, acct int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM invaller_requests WHERE owner_account=? AND created_at>?`, acct, s.nowTime().Add(-7*24*time.Hour).UnixMilli()).Scan(&n)
	return n
}

// CallJam: m (acting for the host band) calls for inst on open jam e: the
// list's people for that instrument in the jam's region, free that night,
// who have no answer on the jam yet. One call per instrument per jam
// (ErrInvalOpen); it counts towards the band's dates (ErrInvalDates).
func (s *Store) CallJam(ctx context.Context, m Member, e SceneEvent, inst, region string) error {
	s.sweepInval(ctx)
	now := s.nowTime()
	personal := e.Band == 0
	if personal {
		if m.Account == 0 || e.HostAccount != m.Account {
			return ErrForbidden
		}
		m.Workspace = Workspace{Name: e.BandName}
	}
	if e.Band != m.Workspace.ID || e.Kind != "jam" || e.Effective != VisHub || e.State != "bevestigd" || e.Day < now.Format(time.DateOnly) || region == "" {
		return ErrInvalEvent
	}
	match := InvalMatch(inst)
	if len(match) == 0 {
		return ErrBadChoice
	}
	var done bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM invaller_requests WHERE event_id = ? AND kind = 'jam' AND instrument = ?)`, e.ID, inst).Scan(&done)
	if done {
		return ErrInvalOpen
	}
	var id int64
	var err error
	if personal {
		// Check the rolling limit in the insert so concurrent tabs cannot overshoot it.
		err = s.DB.QueryRowContext(ctx, `INSERT INTO invaller_requests(owner_account,event_id,kind,instrument,region,day,part,created_at)
			SELECT ?1,?2,'jam',?3,?4,?5,?6,?7 WHERE (SELECT count(*) FROM invaller_requests WHERE owner_account=?1 AND created_at>?8)<?9
			AND NOT EXISTS(SELECT 1 FROM invaller_requests WHERE event_id=?2 AND kind='jam' AND instrument=?3)
			RETURNING id`, m.Account, e.ID, inst, region, e.Day, e.Part, now.UnixMilli(), now.Add(-7*24*time.Hour).UnixMilli(), PersonCallsMax).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrInvalDates
		}
	} else {
		if err := s.InvalLimitsOf(ctx, m.Workspace.ID).checkDate(e.Day); err != nil {
			return err
		}
		id, err = s.newRequest(ctx, m, e.ID, "jam", inst, region, e.Day, e.Part, false, "", 0)
	}
	if err != nil {
		return err
	}
	skip := map[int64]bool{m.Account: true}
	for _, a := range s.RSVPAccounts(ctx, e.ID) {
		skip[a] = true
	}
	if rs, err := s.RSVPs(ctx, e.ID); err == nil {
		for _, r := range rs {
			skip[r.Account] = true // removed ones too
		}
	}
	for _, a := range s.invalTargets(ctx, m.Workspace.ID, match, region, e.Day, e.Part, false, true, skip, 0) {
		if personal && s.blockedEither(ctx, m.Account, a) {
			continue
		}
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO invaller_asks(request_id, account_id) VALUES (?, ?)`, id, a); err == nil {
			s.invalNotice(ctx, a, id, e.ID, "jam:"+inst, m.Workspace.Name, e.Day)
		}
	}
	return nil
}

// ---------- notices ----------

// invalNotice records a bell notice (scene_notices kind inval) for acct.
// what is "ask:bas" and the like; label is the band, or for kan the person.
// about: the person a kan notice names (deleted with their account).
func (s *Store) invalNotice(ctx context.Context, acct, req, ev int64, what, label, day string, about ...int64) {
	var ab int64
	if len(about) > 0 {
		ab = about[0]
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, event_id, band_name, day, what, created_at, request_id, about_account) VALUES (?, 'inval', ?, ?, ?, ?, ?, ?, ?)`,
		acct, nullable(ev), label, day, what, nowMS(), req, nullable(ab)); err == nil {
		s.noticed(acct, 0, 0)
	}
}

// InvalEvent is a planner event a band may ask an invaller for.
type InvalEvent struct {
	ID    int64  `json:"id"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Start string `json:"start,omitempty"`
	Kind  string `json:"kind"`
	Place string `json:"place,omitempty"`
}

// InvalEvents: band ws's bevestigd gigs and rehearsals from today on that
// have not started (the ones AskInvallers accepts), soonest first, at most 12.
func (s *Store) InvalEvents(ctx context.Context, ws int64) []InvalEvent {
	now := s.nowTime()
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part, coalesce(start, ''), kind, coalesce(place, '') FROM events
		WHERE workspace_id = ? AND state = 'bevestigd' AND kind IN ('optreden', 'repetitie') AND day >= ? ORDER BY day, part = 'avond', coalesce(start, ''), id LIMIT 24`,
		ws, now.Format(time.DateOnly))
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := []InvalEvent{}
	for rows.Next() {
		var e InvalEvent
		if rows.Scan(&e.ID, &e.Day, &e.Part, &e.Start, &e.Kind, &e.Place) != nil {
			continue
		}
		if EventStart(e.Day, e.Part, e.Start).Before(now) || len(out) == 12 {
			continue
		}
		out = append(out, e)
	}
	return out
}
