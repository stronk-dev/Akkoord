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

	"github.com/stronk-dev/akkoord/internal/pot"
)

// The mediated evening (first slice). An organiser asks for an evening
// through the public form /avond and keeps a private request code (no
// account, no e-mail; the mediator checks the person by phone). A mediator
// (an account role an admin grants, separate from admin) sees only bands
// that switched on Boekbaar, fit the request and are free on that day part,
// asks some of them, and composes a proposal from those that answered
// Interesse. One agreement card per evening holds a line per party; each
// party confirms only its own line, and a change to a line clears only
// that confirmation. When every line is confirmed the card is rond: each
// picked band's gig becomes bevestigd and a gage proposal waits in its pot.
//
// Access rules:
//   - the organiser sees its own request, the proposed bands' names and
//     public pages, and the card; never members, setlists, other asked bands
//     or anyone's planner;
//   - a band sees the request without the organiser's name, phone or total
//     budget: only its own fee range; on the card all lines are open;
//   - the mediator sees the request with the phone, and of bands only that
//     they fit and are free, never why a band is busy.
//
// No money moves anywhere: amounts are an agreed record, the payment status
// is a text slot, and the mediation line shows €0 while nothing is charged.

// Limits.
const (
	EveningAskMax      = 8 // bands asked per request
	EveningBandWeek    = 3 // requests per band per 7 days, across mediators
	EveningAskDays     = 5 // days a band has to answer
	eveningOpenMax     = 200
	eveningPerDay      = 30
	eveningTTL         = 30 * 86400 // after the evening, the code stops working
	eveningNoteMax     = 200
	eveningWishesLines = 10
)

// EveningKeepDays: how long an evening request keeps the organiser's
// details once it is over. Days after the evening date; for a request that
// never got a date, after its expiry or its last activity, whichever is
// later. Then PurgeEveningRequests erases them as the organiser's own
// delete does. One place, so the band leader can change the term.
const EveningKeepDays = 90

// EveningKinds: the kinds of evening, in form order, with their labels.
var EveningKinds = [][2]string{
	{"cafe", "Café-avond"}, {"feest", "Feest"}, {"buurtfeest", "Buurtfeest"}, {"studentenfeest", "Studentenfeest"},
	{"bruiloft", "Bruiloft of bedrijfsfeest"}, {"anders", "Anders"},
}

// EveningPresent: what an organiser may already have.
var EveningPresent = [][2]string{
	{"pa", "Geluid (PA)"}, {"technicus", "Iemand voor het geluid"}, {"podium", "Podium"},
	{"licht", "Licht"}, {"stroom", "Stroom voor een band"}, {"backline", "Backline"},
}

func label(list [][2]string, key string) string {
	for _, x := range list {
		if x[0] == key {
			return x[1]
		}
	}
	return key
}

// EveningKindLabel names a kind of evening.
func EveningKindLabel(k string) string { return label(EveningKinds, k) }

// ValidEveningKind reports whether k is a kind of evening.
func ValidEveningKind(k string) bool {
	return slices.ContainsFunc(EveningKinds, func(x [2]string) bool { return x[0] == k })
}

// ValidPresent reports whether p is one of the things an organiser may have.
func ValidPresent(p string) bool {
	return slices.ContainsFunc(EveningPresent, func(x [2]string) bool { return x[0] == p })
}

var (
	ErrAskLimit     = errors.New("too many bands asked for this request")
	ErrBandWeek     = errors.New("band asked too often this week")
	ErrNotCalled    = errors.New("request not checked by phone yet")
	ErrNotCandidate = errors.New("band does not fit or is not free")
	ErrEveningState = errors.New("not possible in this state")
)

// ---------- the Bemiddelaar role ----------

// IsMediator reports whether acct holds the Bemiddelaar role.
func (s *Store) IsMediator(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT mediator_at IS NOT NULL FROM accounts WHERE id = ?`, acct).Scan(&ok)
	return ok
}

// SetMediator grants or takes the Bemiddelaar role (audit log).
func (s *Store) SetMediator(ctx context.Context, a Actor, acct int64, on bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var at any
		if on {
			at = s.clock()
		}
		res, err := tx.ExecContext(ctx, `UPDATE accounts SET mediator_at = CASE WHEN ?1 IS NULL THEN NULL ELSE coalesce(mediator_at, ?1) END WHERE id = ?2`, at, acct)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		action := "mediator_revoke"
		if on {
			action = "mediator_grant"
		}
		return s.logTx(ctx, tx, a, action, fmt.Sprintf("account %d", acct), "")
	})
}

// HasMediator: someone can take an organiser's request, an account with the
// Bemiddelaar role that is not deleted (E59). Without one,
// /avond leads to the bands and musicians themselves and takes no request.
func (s *Store) HasMediator(ctx context.Context) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE mediator_at IS NOT NULL AND deleted_at IS NULL)`).Scan(&ok)
	return ok
}

// Mediators lists the accounts with the role.
func (s *Store) Mediators(ctx context.Context) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM accounts WHERE mediator_at IS NOT NULL ORDER BY id`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		out = append(out, id)
	}
	return out
}

// ---------- Boekbaar ----------

// Boekbaar is a band's setting for mediated evenings. Amounts in cents.
type Boekbaar struct {
	UseProfile   bool     `json:"use_profile,omitempty"`
	On           bool     `json:"on"`
	Kinds        []string `json:"kinds"`
	Region       string   `json:"region"`
	Wider        bool     `json:"wider"`
	ForFun       bool     `json:"for_fun"`
	MinFee       int64    `json:"min_fee"` // per musician; 0: negotiable
	OwnPA        int      `json:"own_pa"`  // own sound up to about N guests; 0: none
	SetLength    string   `json:"set_length"`
	Contact      int64    `json:"contact"`
	ContactPhone string   `json:"contact_phone"`
	Updated      int64    `json:"updated_at"`
}

// BoekbaarOf reads a band's setting (off when never set).
func (s *Store) BoekbaarOf(ctx context.Context, ws int64) Boekbaar {
	b := Boekbaar{Kinds: []string{}}
	var kinds string
	var contact sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT active, kinds, CASE WHEN use_profile THEN coalesce((SELECT region FROM band_pages WHERE workspace_id=boekbaar.workspace_id),'') ELSE region END, wider, for_fun, min_fee, own_pa, set_length, contact_member, contact_phone, updated_at, use_profile FROM boekbaar WHERE workspace_id = ?`, ws).
		Scan(&b.On, &kinds, &b.Region, &b.Wider, &b.ForFun, &b.MinFee, &b.OwnPA, &b.SetLength, &contact, &b.ContactPhone, &b.Updated, &b.UseProfile)
	if err != nil {
		// Default region: the band page's.
		s.DB.QueryRowContext(ctx, `SELECT region FROM band_pages WHERE workspace_id = ?`, ws).Scan(&b.Region)
		return b
	}
	json.Unmarshal([]byte(kinds), &b.Kinds)
	if b.Kinds == nil {
		b.Kinds = []string{}
	}
	b.Contact = contact.Int64
	return b
}

// SetBoekbaar saves m's band's setting. The contact person must be an
// active lid or invaller of the band (ErrBadChoice).
func (s *Store) SetBoekbaar(ctx context.Context, m Member, b Boekbaar) (Boekbaar, error) {
	ws := m.Workspace.ID
	if b.Contact != 0 {
		var ok bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid','invaller'))`, b.Contact, ws).Scan(&ok)
		if !ok {
			return s.BoekbaarOf(ctx, ws), ErrBadChoice
		}
	}
	kinds := []string{}
	for _, k := range b.Kinds {
		if ValidEveningKind(k) && !slices.Contains(kinds, k) {
			kinds = append(kinds, k)
		}
	}
	kj, _ := json.Marshal(kinds)
	// Reject a region changed between reviewing and enabling a booking offer.
	res, err := s.DB.ExecContext(ctx, `INSERT INTO boekbaar(workspace_id, active, kinds, region, wider, for_fun, min_fee, own_pa, set_length, contact_member, contact_phone, updated_at,use_profile)
		SELECT ?1,?2,?3,CASE WHEN ?13 THEN '' ELSE ?4 END,?5,?6,?7,?8,?9,?10,?11,?12,?13
        WHERE NOT ?13 OR NOT ?2 OR (?4!='' AND ?4=(SELECT region FROM band_pages WHERE workspace_id=?1))
        ON CONFLICT(workspace_id) DO UPDATE SET active = excluded.active, kinds = excluded.kinds, region = excluded.region, use_profile=excluded.use_profile,
		wider = excluded.wider, for_fun = excluded.for_fun, min_fee = excluded.min_fee, own_pa = excluded.own_pa, set_length = excluded.set_length,
		contact_member = excluded.contact_member, contact_phone = excluded.contact_phone, updated_at = excluded.updated_at`,
		ws, b.On, string(kj), b.Region, b.Wider, b.ForFun, b.MinFee, b.OwnPA, b.SetLength, nullable(b.Contact), b.ContactPhone, s.clock(), b.UseProfile)
	if err != nil {
		return Boekbaar{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Boekbaar{}, ErrStale
	}
	return s.BoekbaarOf(ctx, ws), nil
}

// ---------- requests ----------

// EveningRequest is an organiser's request, as the mediator sees it.
type EveningRequest struct {
	ID          int64    `json:"id"`
	State       string   `json:"state"`
	Kind        string   `json:"kind"`
	Day         string   `json:"day"`
	Start       string   `json:"start"`
	End         string   `json:"end"`
	Recurring   bool     `json:"recurring"`
	HasPlace    bool     `json:"has_place"`
	Place       string   `json:"place"`
	Town        string   `json:"town"`
	Region      string   `json:"region"`
	Indoor      bool     `json:"indoor"`
	Guests      int      `json:"guests"`
	Present     []string `json:"present"`
	Style       string   `json:"style"`
	Bands       int      `json:"bands"`
	Budget      int64    `json:"budget"`
	ForFun      bool     `json:"for_fun"`
	Wishes      string   `json:"wishes"`
	Name        string   `json:"name"`
	Org         string   `json:"org"`
	Phone       string   `json:"phone"`
	Email       string   `json:"email,omitempty"`
	Via         string   `json:"via"`
	Client      string   `json:"-"`
	Created     int64    `json:"created"`
	Called      int64    `json:"called,omitempty"`
	CallNote    string   `json:"call_note,omitempty"`
	Mediator    string   `json:"mediator,omitempty"`
	ProposalAt  int64    `json:"proposal_at,omitempty"`
	Answer      string   `json:"answer,omitempty"`
	AnswerNote  string   `json:"answer_note,omitempty"`
	Buma        string   `json:"buma"`
	CancelTerms string   `json:"cancel_terms"`
	CardRev     int64    `json:"card_rev"`
	Rond        int64    `json:"rond_at,omitempty"`
	Cancelled   int64    `json:"cancelled_at,omitempty"`
	Replace     bool     `json:"replace_needed,omitempty"`
	Deleted     int64    `json:"deleted_at,omitempty"` // the organiser deleted it: their details are gone (U39)
	Purged      int64    `json:"purged_at,omitempty"`  // erased EveningKeepDays after the evening (U73); Deleted is set too
	Missing     []string `json:"missing"`              // Ontbreekt: what the mediator still has to find
	Asked       int      `json:"asked"`                // bands asked so far
	Interest    int      `json:"interest"`             // answered Interesse
	SameClient  int      `json:"same_client"`          // requests from the same network in 30 days
	Confirmed   int      `json:"confirmed"`            // card lines confirmed
	Lines       int      `json:"lines"`                // card lines (not cancelled)
	Part        string   `json:"part,omitempty"`       // middag | avond (derived)
}

// DayPart: the planner's day part for a start time.
func DayPart(start string) string {
	if start != "" && start < "17:00" {
		return "middag"
	}
	return "avond"
}

const reqCols = `id, state, kind, day, start, end_time, recurring, has_place, place, town, region, indoor, guests, present, style, bands, budget, for_fun, wishes,
	name, org, phone, via, client, created_at, coalesce(called_at, 0), call_note, mediator_name, coalesce(proposal_at, 0), answer, answer_note, buma, cancel_terms,
	card_rev, coalesce(rond_at, 0), coalesce(cancelled_at, 0), replace_needed, coalesce(deleted_at, 0), coalesce(purged_at, 0)`

func scanRequest(sc interface{ Scan(...any) error }) (EveningRequest, error) {
	var r EveningRequest
	var present string
	err := sc.Scan(&r.ID, &r.State, &r.Kind, &r.Day, &r.Start, &r.End, &r.Recurring, &r.HasPlace, &r.Place, &r.Town, &r.Region, &r.Indoor, &r.Guests, &present, &r.Style,
		&r.Bands, &r.Budget, &r.ForFun, &r.Wishes, &r.Name, &r.Org, &r.Phone, &r.Via, &r.Client, &r.Created, &r.Called, &r.CallNote, &r.Mediator, &r.ProposalAt,
		&r.Answer, &r.AnswerNote, &r.Buma, &r.CancelTerms, &r.CardRev, &r.Rond, &r.Cancelled, &r.Replace, &r.Deleted, &r.Purged)
	if err != nil {
		return r, err
	}
	json.Unmarshal([]byte(present), &r.Present)
	if r.Present == nil {
		r.Present = []string{}
	}
	r.Part = DayPart(r.Start)
	return r, nil
}

func (s *Store) request(ctx context.Context, q queryer, id int64) (EveningRequest, error) {
	r, err := scanRequest(q.QueryRowContext(ctx, `SELECT `+reqCols+` FROM evening_requests WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	return r, err
}

// AddEveningRequest stores a request and returns its status code (shown
// once). Server-wide limits: 30 new requests a day, 200 open.
func (s *Store) AddEveningRequest(ctx context.Context, r EveningRequest) (string, error) {
	code, _, err := s.SubmitEvening(ctx, r, "")
	return code, err
}

// SubmitEvening optionally adds an evening to an existing code. Never
// silently start a separate group when the supplied code has expired.
func (s *Store) SubmitEvening(ctx context.Context, r EveningRequest, typed string) (string, int64, error) {
	code := RequestCode()
	owner := HashToken("evening:" + code)
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if typed != "" {
			var ok bool
			code, ok = CanonRequestCode(typed)
			if !ok {
				return ErrNotFound
			}
			owner = HashToken("evening:" + code)
			if err := tx.QueryRowContext(ctx, `SELECT 1 FROM evening_requests WHERE owner_hash=? AND expires_at>?`, owner, s.clock()).Scan(new(int)); err != nil {
				return ErrNotFound
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM evening_handover WHERE owner_hash=?`, owner); err != nil {
				return err
			}
		}
		// A request nobody would read is never taken (E59): /avond then leads
		// to the bands and musicians themselves.
		var mediator bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE mediator_at IS NOT NULL AND deleted_at IS NULL)`).Scan(&mediator)
		if !mediator {
			return ErrNoMediator
		}
		var open, day int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_requests WHERE state NOT IN ('rond','afgezegd','afgewezen')`).Scan(&open)
		tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_requests WHERE created_at > ?`, s.clock()-86400).Scan(&day)
		if open >= eveningOpenMax || day >= eveningPerDay {
			return ErrQueueFull
		}
		present, _ := json.Marshal(r.Present)
		expires := s.clock() + eveningTTL
		if t, err := time.ParseInLocation(time.DateOnly, r.Day, time.Local); err == nil {
			expires = t.Unix() + eveningTTL
		}
		_, unique := NewToken()
		res, err := tx.ExecContext(ctx, `INSERT INTO evening_requests(status_hash, owner_hash, kind, day, start, end_time, recurring, has_place, place, town, region, indoor, guests, present,
			style, bands, budget, for_fun, wishes, name, org, phone, via, client, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			unique, owner, r.Kind, r.Day, r.Start, r.End, r.Recurring, r.HasPlace, r.Place, r.Town, r.Region, r.Indoor, r.Guests, string(present),
			r.Style, r.Bands, r.Budget, r.ForFun, r.Wishes, r.Name, r.Org, r.Phone, r.Via, r.Client, s.clock(), expires)
		if err == nil {
			id, err = res.LastInsertId()
		}
		return err
	})
	return code, id, err
}

// EveningIDByCode returns the newest live request for this code.
func (s *Store) EveningIDByCode(ctx context.Context, typed string) (int64, error) {
	requests, err := s.OrganiserRequests(ctx, typed)
	if err != nil {
		return 0, err
	}
	return requests[0].ID, nil
}

func missing(r EveningRequest, picked int) []string {
	out := []string{}
	if picked < r.Bands {
		if r.Bands > 1 {
			out = append(out, fmt.Sprintf("Band ×%d", r.Bands-picked))
		} else {
			out = append(out, "Band")
		}
	}
	if !r.HasPlace {
		out = append(out, "Plek")
	}
	for _, x := range [][2]string{{"pa", "Geluid"}, {"technicus", "Techniek"}, {"podium", "Podium"}} {
		if !slices.Contains(r.Present, x[0]) {
			out = append(out, x[1])
		}
	}
	return out
}

// EveningQueue: the mediator's list. Nieuw first, then by date; closed ones last.
func (s *Store) EveningQueue(ctx context.Context) ([]EveningRequest, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+reqCols+` FROM evening_requests WHERE mode = ''
		ORDER BY state IN ('rond','afgezegd','afgewezen'), state <> 'nieuw', day, id LIMIT 300`)
	if err != nil {
		return nil, err
	}
	out := []EveningRequest{}
	for rows.Next() {
		r, err := scanRequest(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		s.fillCounts(ctx, &out[i])
	}
	return out, nil
}

func (s *Store) fillCounts(ctx context.Context, r *EveningRequest) {
	var picked int
	s.DB.QueryRowContext(ctx, `SELECT count(*), count(*) FILTER (WHERE answer = 'interesse'), count(*) FILTER (WHERE role = 'gekozen') FROM evening_asks WHERE request_id = ?`, r.ID).
		Scan(&r.Asked, &r.Interest, &picked)
	s.DB.QueryRowContext(ctx, `SELECT count(*) FILTER (WHERE cancelled_at IS NULL), count(*) FILTER (WHERE cancelled_at IS NULL AND confirmed_at IS NOT NULL) FROM evening_lines WHERE request_id = ?`, r.ID).
		Scan(&r.Lines, &r.Confirmed)
	if r.Client != "" {
		s.DB.QueryRowContext(ctx, `SELECT count(*) FROM evening_requests WHERE client = ? AND created_at > ?`, r.Client, s.clock()-30*86400).Scan(&r.SameClient)
	}
	r.Missing = missing(*r, picked)
}

// MarkCalled: the mediator spoke to the organiser by phone. Only then can
// bands be asked. The mediator takes the request ("In behandeling").
func (s *Store) MarkCalled(ctx context.Context, a Actor, id int64, note string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE evening_requests SET state = CASE WHEN state = 'nieuw' THEN 'gebeld' ELSE state END, called_at = coalesce(called_at, ?),
		call_note = ?, mediator_account = ?, mediator_name = ? WHERE id = ? AND state NOT IN ('afgezegd','afgewezen')`, s.clock(), note, nullable(a.Account), a.Name, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// EveningDecision: the mediator's reason for declining (the organiser sees it).
func (s *Store) EveningDecision(ctx context.Context, id int64) string {
	var n string
	s.DB.QueryRowContext(ctx, `SELECT decision_note FROM evening_requests WHERE id = ? AND state = 'afgewezen'`, id).Scan(&n)
	return n
}

// RejectEvening: the mediator declines a request with a reason the organiser sees.
func (s *Store) RejectEvening(ctx context.Context, a Actor, id int64, note string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE evening_requests SET state = 'afgewezen', decision_note = ?, mediator_name = CASE WHEN mediator_name = '' THEN ? ELSE mediator_name END
		WHERE id = ? AND state IN ('nieuw','gebeld')`, note, a.Name, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrEveningState
	}
	return nil
}

// ---------- fitting bands ----------

// Candidate is a band that fits a request and is free: only what the
// mediator needs to choose. Nothing about why other bands are absent.
type Candidate struct {
	Band      int64    `json:"band"`
	Name      string   `json:"name"`
	Region    string   `json:"region"`
	Kinds     []string `json:"kinds"`
	ForFun    bool     `json:"for_fun"`
	MinFee    int64    `json:"min_fee"`
	OwnPA     int      `json:"own_pa"`
	SetLength string   `json:"set_length"`
	Musicians int      `json:"musicians"`
	FeeLow    int64    `json:"fee_low"`
	FeeHigh   int64    `json:"fee_high"`
	Wider     bool     `json:"wider,omitempty"` // fits only because it plays outside its region
}

func musicians(ctx context.Context, q queryer, ws int64) int {
	var n int
	q.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier IN ('lid','invaller')`, ws).Scan(&n)
	return max(n, 1)
}

// feeRange: a band's share of the budget per musician, ±10 %, in whole euros.
func feeRange(r EveningRequest, n int) (int64, int64) {
	if r.ForFun || r.Budget <= 0 {
		return 0, 0
	}
	per := r.Budget / int64(max(r.Bands, 1)) / int64(max(n, 1))
	round := func(c int64) int64 { return (c + 50) / 100 * 100 }
	return round(per * 9 / 10), round(per * 11 / 10)
}

// busy: the band has an optie or bevestigd event on that day part.
func busy(ctx context.Context, q queryer, ws int64, day, part string) bool {
	var ok bool
	q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE workspace_id = ? AND day = ? AND part = ? AND state IN ('optie','bevestigd'))`, ws, day, part).Scan(&ok)
	return ok
}

// fits: a Boekbaar band's setting against a request (not free/busy).
func fits(b Boekbaar, r EveningRequest, n int) (ok, wider bool) {
	if !b.On || !slices.Contains(b.Kinds, r.Kind) {
		return false, false
	}
	if b.Region != r.Region {
		if !b.Wider {
			return false, false
		}
		wider = true
	}
	if r.ForFun || r.Budget <= 0 {
		return b.ForFun, wider
	}
	share := r.Budget / int64(max(r.Bands, 1))
	return b.MinFee*int64(n) <= share, wider
}

// Candidates lists the bands a mediator may ask for request id: Boekbaar,
// fitting, free on that day part, not asked yet.
func (s *Store) Candidates(ctx context.Context, id int64) ([]Candidate, error) {
	r, err := s.request(ctx, s.DB, id)
	if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT b.workspace_id, w.name FROM boekbaar b JOIN workspaces w ON w.id = b.workspace_id
		WHERE b.active = 1 AND NOT EXISTS(SELECT 1 FROM evening_asks a WHERE a.request_id = ? AND a.workspace_id = b.workspace_id) ORDER BY w.name COLLATE NOCASE, w.id`, id)
	if err != nil {
		return nil, err
	}
	type band struct {
		id   int64
		name string
	}
	var bands []band
	for rows.Next() {
		var b band
		if err := rows.Scan(&b.id, &b.name); err != nil {
			rows.Close()
			return nil, err
		}
		bands = append(bands, b)
	}
	rows.Close()
	out := []Candidate{}
	for _, x := range bands {
		c, ok := s.candidate(ctx, s.DB, r, x.id)
		if ok {
			c.Name = x.name
			out = append(out, c)
		}
	}
	return out, nil
}

func (s *Store) candidate(ctx context.Context, q queryer, r EveningRequest, ws int64) (Candidate, bool) {
	b := s.BoekbaarOf(ctx, ws)
	n := musicians(ctx, q, ws)
	ok, wider := fits(b, r, n)
	if !ok || busy(ctx, q, ws, r.Day, r.Part) {
		return Candidate{}, false
	}
	lo, hi := feeRange(r, n)
	if b.MinFee > 0 && lo < b.MinFee {
		lo = b.MinFee
	}
	if hi < lo {
		hi = lo
	}
	return Candidate{Band: ws, Region: b.Region, Kinds: b.Kinds, ForFun: b.ForFun, MinFee: b.MinFee, OwnPA: b.OwnPA, SetLength: b.SetLength,
		Musicians: n, FeeLow: lo, FeeHigh: hi, Wider: wider}, true
}

// Ask is one band asked for a request, as the mediator sees it. A band
// that did not answer by the deadline, or said Niet nu, is not listed.
type Ask struct {
	Availability *BandAvailability `json:"availability,omitempty"`
	Band         int64             `json:"band"`
	Name         string            `json:"name"`
	Slug         string            `json:"public_slug,omitempty"` // its public page, when on
	Asked        int64             `json:"asked_at"`
	Deadline     int64             `json:"deadline"`
	Answer       string            `json:"answer"` // "" (waiting) | interesse
	Note         string            `json:"note,omitempty"`
	Role         string            `json:"role,omitempty"` // gekozen | reserve
	FeeLow       int64             `json:"fee_low"`
	FeeHigh      int64             `json:"fee_high"`
	Again        bool              `json:"again,omitempty"` // asked again from the reservelijst
	// The band's Boekbaar contact person and phone, for the mediator only
	// (the band's own view is BandAsk), so a confirmation is one call away.
	ContactName  string `json:"contact_name,omitempty"`
	ContactPhone string `json:"contact_phone,omitempty"`
	Event        int64  `json:"-"`
	Member       int64  `json:"-"`
}

func (s *Store) asks(ctx context.Context, q queryer, id int64, all bool) ([]Ask, error) {
	where := `AND (a.answer = 'interesse' OR (a.answer = '' AND a.deadline > ?2))`
	if all {
		where = `AND ?2 = ?2`
	}
	rows, err := q.QueryContext(ctx, `SELECT a.workspace_id, w.name, CASE WHEN bp.public_on = 1 THEN coalesce(bp.public_slug, '') ELSE '' END, a.asked_at, a.deadline, a.answer, a.answer_note,
		a.role, a.fee_low, a.fee_high, a.again, coalesce(a.event_id, 0), coalesce(a.member_id, 0), coalesce(cm.display_name, ''), coalesce(bk.contact_phone, '')
		FROM evening_asks a JOIN workspaces w ON w.id = a.workspace_id LEFT JOIN band_pages bp ON bp.workspace_id = a.workspace_id
		LEFT JOIN boekbaar bk ON bk.workspace_id = a.workspace_id
		LEFT JOIN members cm ON cm.id = bk.contact_member AND cm.workspace_id = a.workspace_id AND cm.removed_at IS NULL
		WHERE a.request_id = ?1 `+where+` ORDER BY a.role = '', a.answer = '', a.asked_at, a.workspace_id`, id, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Ask{}
	for rows.Next() {
		var a Ask
		if err := rows.Scan(&a.Band, &a.Name, &a.Slug, &a.Asked, &a.Deadline, &a.Answer, &a.Note, &a.Role, &a.FeeLow, &a.FeeHigh, &a.Again, &a.Event, &a.Member, &a.ContactName, &a.ContactPhone); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// MediatorView is one request with its bands and card.
type MediatorView struct {
	Request       EveningRequest `json:"request"`
	Candidates    []Candidate    `json:"candidates"`
	Asks          []Ask          `json:"asks"`
	EveningCard   *EveningCard   `json:"card,omitempty"`
	AskMax        int            `json:"ask_max"`
	CallOrganiser bool           `json:"call_organiser,omitempty"`
}

// BandAvailability exposes only explicit yes answers and the size of the
// current playing line-up. No individual answers leave the planner.
type BandAvailability struct {
	Yes   int `json:"yes"`
	Total int `json:"total"`
}

func (s *Store) interestCounts(ctx context.Context, r EveningRequest, asks []Ask) error {
	rows, err := s.DB.QueryContext(ctx, `SELECT a.workspace_id,count(av.member_id),count(m.id)
      FROM evening_asks a LEFT JOIN members m ON m.workspace_id=a.workspace_id
        AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')
      LEFT JOIN availability av ON av.member_id=m.id AND av.workspace_id=m.workspace_id
        AND av.day=? AND av.part=? AND av.answer='kan'
      WHERE a.request_id=? AND a.answer='interesse' GROUP BY a.workspace_id`, r.Day, r.Part, r.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var ws int64
		var n BandAvailability
		if err := rows.Scan(&ws, &n.Yes, &n.Total); err != nil {
			return err
		}
		for i := range asks {
			if asks[i].Band == ws && asks[i].Answer == "interesse" {
				asks[i].Availability = &n
			}
		}
	}
	return rows.Err()
}

// Evening is the mediator's view of request id.
func (s *Store) Evening(ctx context.Context, id int64) (MediatorView, error) {
	r, err := s.request(ctx, s.DB, id)
	if err != nil {
		return MediatorView{}, err
	}
	s.fillCounts(ctx, &r)
	address, state := s.OrganiserContact(ctx, id)
	r.Email = address
	v := MediatorView{Request: r, CallOrganiser: state != "verified", Candidates: []Candidate{}, AskMax: EveningAskMax}
	if r.State != "afgezegd" && r.State != "afgewezen" {
		if v.Candidates, err = s.Candidates(ctx, id); err != nil {
			return v, err
		}
	}
	if v.Asks, err = s.asks(ctx, s.DB, id, false); err != nil {
		return v, err
	}
	if len(v.Asks) > 0 && r.State != "afgezegd" && r.State != "afgewezen" && r.Deleted == 0 && r.Purged == 0 {
		if err = s.interestCounts(ctx, r, v.Asks); err != nil {
			return v, err
		}
	}
	if r.ProposalAt != 0 {
		c, err := s.EveningCard(ctx, id)
		if err != nil {
			return v, err
		}
		v.EveningCard = &c
	}
	return v, nil
}

// AskBands sends the calm request to bands. Each must be a candidate now.
// Limits: EveningAskMax per request (ErrAskLimit), EveningBandWeek per band
// per 7 days (ErrBandWeek). The request must have been checked by phone.
func (s *Store) AskBands(ctx context.Context, a Actor, id int64, bands []int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.State == "nieuw" {
			return ErrNotCalled
		}
		if r.State != "gebeld" && r.State != "voorstel" && r.State != "afspraken" {
			return ErrEveningState
		}
		var n int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_asks WHERE request_id = ?`, id).Scan(&n)
		if n+len(bands) > EveningAskMax {
			return ErrAskLimit
		}
		now := s.clock()
		deadline := now + EveningAskDays*86400
		if t, err := time.ParseInLocation(time.DateOnly, r.Day, time.Local); err == nil && t.Unix() < deadline {
			deadline = max(t.Unix(), now+3600)
		}
		for _, ws := range bands {
			var week int
			tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_asks WHERE workspace_id = ? AND asked_at > ?`, ws, now-7*86400).Scan(&week)
			if week >= EveningBandWeek {
				return ErrBandWeek
			}
			c, ok := s.candidate(ctx, tx, r, ws)
			if !ok {
				return ErrNotCandidate
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO evening_asks(request_id, workspace_id, asked_at, asked_by, deadline, fee_low, fee_high) VALUES (?,?,?,?,?,?,?)`,
				id, ws, now, a.Name, deadline, c.FeeLow, c.FeeHigh); err != nil {
				if strings.Contains(err.Error(), "UNIQUE") {
					return ErrNotCandidate
				}
				return err
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET mediator_account = coalesce(mediator_account, ?), mediator_name = CASE WHEN mediator_name = '' THEN ? ELSE mediator_name END WHERE id = ?`,
			nullable(a.Account), a.Name, id)
		return err
	})
}

// ---------- the band's side ----------

// BandAsk is a request as an asked band sees it: no organiser name, phone
// or total budget; its own fee range only.
type BandAsk struct {
	Request     int64    `json:"request"`
	Kind        string   `json:"kind"`
	Day         string   `json:"day"`
	Start       string   `json:"start"`
	End         string   `json:"end"`
	Town        string   `json:"town"`
	Place       string   `json:"place,omitempty"` // the place name, only once picked
	Indoor      bool     `json:"indoor"`
	Guests      int      `json:"guests"`
	Present     []string `json:"present"`
	ForFun      bool     `json:"for_fun"`
	FeeLow      int64    `json:"fee_low"`
	FeeHigh     int64    `json:"fee_high"`
	Deadline    int64    `json:"deadline"`
	Answer      string   `json:"answer"`
	Note        string   `json:"note,omitempty"`
	Role        string   `json:"role,omitempty"`
	Again       bool     `json:"again,omitempty"`
	Event       int64    `json:"event,omitempty"`
	State       string   `json:"state"` // open | wacht | gekozen | reserve | gesloten | verwijderd (by the organiser) | verlopen (details erased after the term)
	EveningCard bool     `json:"card"`  // a card to open
	Wishes      []string `json:"wishes,omitempty"`
	FeeState    string   `json:"fee_state,omitempty"`
	Programme   string   `json:"programme,omitempty"` // a committee's programme: its name
	// Confirm: chosen, and the band's own line on the card still waits for
	// its confirmation (Vandaag: Bevestig jullie regel).
	Confirm bool `json:"confirm,omitempty"`
}

// BandAsks lists m's band's mediation requests: open ones (not past the
// deadline), and those it answered Interesse to.
func (s *Store) BandAsks(ctx context.Context, m Member) ([]BandAsk, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.kind, r.day, r.start, r.end_time, r.town, r.place, r.indoor, r.guests, r.present, r.for_fun, a.fee_low, a.fee_high,
		a.deadline, a.answer, a.answer_note, a.role, a.again, coalesce(a.event_id, 0), r.state, r.proposal_at IS NOT NULL, r.wishes, a.fee_state, r.deleted_at IS NOT NULL, r.purged_at IS NOT NULL,
		r.mode, r.title,
		r.cancelled_at IS NULL AND EXISTS (SELECT 1 FROM evening_lines l WHERE l.request_id = r.id AND l.workspace_id = a.workspace_id AND l.party = 'band'
			AND l.cancelled_at IS NULL AND l.confirmed_at IS NULL)
		FROM evening_asks a JOIN evening_requests r ON r.id = a.request_id
		WHERE a.workspace_id = ?1 AND ((a.answer = '' AND a.deadline > ?2 AND r.deleted_at IS NULL) OR a.answer = 'interesse') AND r.state <> 'afgewezen'
		ORDER BY r.day, r.id`, m.Workspace.ID, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BandAsk{}
	for rows.Next() {
		var a BandAsk
		var present, state, wishes string
		var proposed, deleted, purged, waiting bool
		var mode, title string
		if err := rows.Scan(&a.Request, &a.Kind, &a.Day, &a.Start, &a.End, &a.Town, &a.Place, &a.Indoor, &a.Guests, &present, &a.ForFun, &a.FeeLow, &a.FeeHigh,
			&a.Deadline, &a.Answer, &a.Note, &a.Role, &a.Again, &a.Event, &state, &proposed, &wishes, &a.FeeState, &deleted, &purged, &mode, &title, &waiting); err != nil {
			return nil, err
		}
		if mode == "programma" {
			a.Programme = title
			if a.Programme == "" {
				a.Programme = strings.TrimSpace(EveningKindLabel(a.Kind) + " " + a.Town)
			}
		}
		json.Unmarshal([]byte(present), &a.Present)
		if a.Present == nil {
			a.Present = []string{}
		}
		switch {
		case purged: // the evening is long over: the card with the gig and fee stays
			a.State, a.Again = "verlopen", false
		case deleted:
			a.State, a.EveningCard, a.Again = "verwijderd", false, false
		case state == "afgezegd":
			a.State = "gesloten"
		case a.Role == "gekozen":
			a.State, a.EveningCard = "gekozen", proposed
		case a.Role == "reserve":
			a.State = "reserve"
		case a.Answer == "interesse":
			a.State = "wacht"
		default:
			a.State = "open"
		}
		a.Confirm = a.State == "gekozen" && a.EveningCard && waiting && a.Event != 0 && a.Day >= s.today()
		if a.Role != "gekozen" {
			a.Place = ""
		} else if w := strings.TrimSpace(wishes); w != "" {
			a.Wishes = strings.Split(w, "\n")
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// AnswerAsk: Interesse (with an optional note) puts the date in the band's
// planner as a voorstel at once; Niet nu closes it for the band. Answering
// again from the reservelijst brings the struck voorstel back.
func (s *Store) AnswerAsk(ctx context.Context, m Member, id int64, answer, note string) error {
	if answer != "interesse" && answer != "nietnu" {
		return ErrBadChoice
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var deadline, event int64
		var cur, role string
		var again bool
		err := tx.QueryRowContext(ctx, `SELECT deadline, answer, role, again, coalesce(event_id, 0) FROM evening_asks WHERE request_id = ? AND workspace_id = ?`, id, m.Workspace.ID).
			Scan(&deadline, &cur, &role, &again, &event)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		open := cur == "" && deadline > s.clock()
		reask := again && role == "reserve" && deadline > s.clock()
		if (!open && !reask) || r.State == "afgezegd" || r.State == "afgewezen" || r.State == "rond" && !reask {
			return ErrEveningState
		}
		if answer == "nietnu" {
			_, err := tx.ExecContext(ctx, `UPDATE evening_asks SET answer = 'nietnu', role = '', again = 0, answered_at = ?, answered_by = ? WHERE request_id = ? AND workspace_id = ?`,
				s.clock(), m.DisplayName, id, m.Workspace.ID)
			return err
		}
		if event != 0 {
			if err := moveEvent(ctx, tx, m, event, "voorstel"); err != nil {
				return err
			}
		} else {
			e := Event{Day: r.Day, Part: r.Part, Kind: "optreden", Start: r.Start, Place: r.Town, Note: "Bemiddeling: " + EveningKindLabel(r.Kind), State: "voorstel"}
			if event, err = insertEvent(ctx, tx, m, e); err != nil {
				return err
			}
		}
		role = ""
		if reask {
			role = "reserve"
		}
		_, err = tx.ExecContext(ctx, `UPDATE evening_asks SET answer = 'interesse', answer_note = CASE WHEN ?1 = '' AND again = 1 THEN answer_note ELSE ?1 END, again = 0, answered_at = ?2, answered_by = ?3,
			member_id = ?4, event_id = ?5, role = ?6 WHERE request_id = ?7 AND workspace_id = ?8`, note, s.clock(), m.DisplayName, m.ID, event, role, id, m.Workspace.ID)
		return err
	})
}

// moveEvent changes a band event's state for the mediation (no rev check:
// the band's own edits keep their rev; a move that is not allowed from the
// current state is skipped, e.g. a gig the band struck itself).
func moveEvent(ctx context.Context, tx *sql.Tx, m Member, id int64, to string) error {
	var day, part, kind, state string
	err := tx.QueryRowContext(ctx, `SELECT day, part, kind, state FROM events WHERE id = ? AND workspace_id = ?`, id, m.Workspace.ID).Scan(&day, &part, &kind, &state)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if state == to || !CanMove(state, to) {
		return nil
	}
	if _, err := tx.ExecContext(ctx, `UPDATE events SET state = ?, state_at = ?, state_by = NULL, rev = rev + 1, updated_at = ? WHERE id = ?`, to, nowMS(), now(), id); err != nil {
		return err
	}
	what := map[string]string{"voorstel": "voorgesteld", "optie": "optie", "bevestigd": "bevestigd", "geschrapt": "geschrapt"}[to]
	if m.ID == 0 {
		return nil
	}
	return logChange(ctx, tx, m, day, part, what, kind)
}

// askMember: the band member who acts for the band in a mediation change
// (who answered Interesse; else the Boekbaar contact; else any lid).
func askMember(ctx context.Context, q queryer, id, ws int64) Member {
	m := Member{Workspace: Workspace{ID: ws}}
	q.QueryRowContext(ctx, `SELECT coalesce(
		(SELECT m.id FROM evening_asks a JOIN members m ON m.id = a.member_id AND m.removed_at IS NULL WHERE a.request_id = ? AND a.workspace_id = ?),
		(SELECT m.id FROM boekbaar b JOIN members m ON m.id = b.contact_member AND m.removed_at IS NULL WHERE b.workspace_id = ?),
		(SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid' ORDER BY id LIMIT 1), 0)`, id, ws, ws, ws).Scan(&m.ID)
	return m
}

// applyGigLine mirrors only the band's slot and venue, in the same
// transaction as its card. A manually edited start, venue, or set cue stays
// independent. The set end itself is read from the line (planner.go).
func applyGigLine(ctx context.Context, tx *sql.Tx, id, ws int64, prior, next string, first bool) (Event, error) {
	var e Event
	var place, town, start, cue string
	err := tx.QueryRowContext(ctx, `SELECT e.id,e.kind,e.state,e.day,e.part,coalesce(e.start,''),e.place,coalesce(json_extract(e.details,'$.set_start'),''),
 r.start,r.place,r.town FROM evening_asks a JOIN evening_requests r ON r.id=a.request_id
 JOIN events e ON e.id=a.event_id AND e.workspace_id=a.workspace_id
 WHERE a.request_id=? AND a.workspace_id=? AND a.role='gekozen' AND e.kind='optreden' AND e.day=r.day AND e.state!='geschrapt' AND r.deleted_at IS NULL`, id, ws).
		Scan(&e.ID, &e.Kind, &e.State, &e.Day, &e.Part, &e.Start, &e.Place, &cue, &start, &place, &town)
	if errors.Is(err, sql.ErrNoRows) {
		return Event{}, nil
	}
	if err != nil {
		return Event{}, err
	}
	if prior == "" {
		prior = start
	}
	if next == "" {
		next = start
	}
	start = e.Start
	if start == prior {
		start = next
	}
	if !first || place == "" || e.Place != town {
		place = e.Place
	}
	if cue != "" && cue != prior {
		next = cue
	}
	_, err = tx.ExecContext(ctx, `UPDATE events SET start=?,place=?,details=json_set(details,'$.set_start',?),rev=rev+1,updated_at=? WHERE id=? AND workspace_id=?`, nullable(start), place, next, now(), e.ID, ws)
	if err != nil {
		return Event{}, err
	}
	if !first {
		m := askMember(ctx, tx, id, ws)
		if m.ID != 0 {
			err = logChange(ctx, tx, m, e.Day, e.Part, "gewijzigd", e.Kind)
		}
	}
	return e, err
}

// ---------- the proposal ----------

// ProposalBand is a picked band with its line.
type ProposalBand struct {
	Band     int64  `json:"band"`
	SetStart string `json:"set_start"`
	SetEnd   string `json:"set_end"`
	Fee      int64  `json:"fee"`
	FeeNote  string `json:"fee_note"`
	Included string `json:"included"`
}

// ProductionLine is a line the mediator arranges (free text and an amount).
type ProductionLine struct {
	Label    string `json:"label"`
	Fee      int64  `json:"fee"`
	Included string `json:"included"`
}

// Proposal is what the mediator sends.
type Proposal struct {
	Bands      []ProposalBand   `json:"bands"`
	Production []ProductionLine `json:"production"`
	Note       string           `json:"note"`
}

// SendProposal composes the evening from bands that answered Interesse:
// their gigs become an optie; the other Interesse bands stay on the
// reservelijst and their voorstel is struck. The card starts with a line
// per band, per production line, the organiser and the mediation (€0).
func (s *Store) SendProposal(ctx context.Context, a Actor, id int64, p Proposal) (EveningCard, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.ProposalAt != 0 || (r.State != "gebeld") || len(p.Bands) == 0 {
			return ErrEveningState
		}
		asks, err := s.asks(ctx, tx, id, true)
		if err != nil {
			return err
		}
		picked := map[int64]ProposalBand{}
		for _, b := range p.Bands {
			ok := slices.ContainsFunc(asks, func(x Ask) bool { return x.Band == b.Band && x.Answer == "interesse" })
			if _, exists := picked[b.Band]; !ok || exists {
				return ErrNotCandidate
			}
			picked[b.Band] = b
		}
		pos := 0
		line := func(party string, ws int64, label, start, end string, fee int64, note, included string, confirmed bool) error {
			pos++
			var at any
			by := ""
			if confirmed {
				at, by = s.clock(), "Bemiddeling"
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO evening_lines(request_id, position, party, workspace_id, label, set_start, set_end, fee, fee_note, included, confirmed_at, confirmed_by)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, id, pos, party, nullable(ws), label, start, end, fee, note, included, at, by)
			return err
		}
		for _, b := range p.Bands {
			var name string
			tx.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, b.Band).Scan(&name)
			if err := line("band", b.Band, name, b.SetStart, b.SetEnd, b.Fee, b.FeeNote, b.Included, false); err != nil {
				return err
			}
		}
		for _, x := range p.Production {
			if strings.TrimSpace(x.Label) == "" {
				continue
			}
			if err := line("productie", 0, x.Label, "", "", x.Fee, "", x.Included, false); err != nil {
				return err
			}
		}
		provides := []string{}
		if r.HasPlace {
			provides = append(provides, "plek")
		}
		for _, x := range r.Present {
			provides = append(provides, strings.ToLower(label(EveningPresent, x)))
		}
		if err := line("organisator", 0, "Organisator", "", "", 0, "", strings.Join(provides, ", "), false); err != nil {
			return err
		}
		if err := line("bemiddeling", 0, "Bemiddeling", "", "", 0, "Nu gratis", "", true); err != nil {
			return err
		}
		for _, x := range asks {
			m := askMember(ctx, tx, id, x.Band)
			b, chosen := picked[x.Band]
			switch {
			case chosen:
				if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET role = 'gekozen' WHERE request_id = ? AND workspace_id = ?`, id, x.Band); err != nil {
					return err
				}
				if err := moveEvent(ctx, tx, m, x.Event, "optie"); err != nil {
					return err
				}
				if _, err := applyGigLine(ctx, tx, id, x.Band, "", b.SetStart, true); err != nil {
					return err
				}
			case x.Answer == "interesse":
				if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET role = 'reserve' WHERE request_id = ? AND workspace_id = ?`, id, x.Band); err != nil {
					return err
				}
				if err := moveEvent(ctx, tx, m, x.Event, "geschrapt"); err != nil {
					return err
				}
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET state = 'voorstel', proposal_at = ?, proposal_note = ?, card_rev = 1,
			mediator_account = coalesce(mediator_account, ?), mediator_name = CASE WHEN mediator_name = '' THEN ? ELSE mediator_name END WHERE id = ?`,
			s.clock(), p.Note, nullable(a.Account), a.Name, id)
		return err
	})
	if err != nil {
		return EveningCard{}, err
	}
	return s.EveningCard(ctx, id)
}

// ---------- the agreement card ----------

// CardLine is one party's line on the card.
type CardLine struct {
	ID           int64  `json:"id"`
	Party        string `json:"party"` // band | organisator | productie | bemiddeling
	Band         int64  `json:"band,omitempty"`
	Label        string `json:"label"`
	SetStart     string `json:"set_start"`
	SetEnd       string `json:"set_end"`
	Fee          int64  `json:"fee"`
	FeeNote      string `json:"fee_note"`
	VAT          string `json:"vat"`
	Included     string `json:"included"`
	FeeForm      string `json:"fee_form"`
	PayStatus    string `json:"pay_status"`
	Confirmed    int64  `json:"confirmed_at,omitempty"`
	ConfirmedBy  string `json:"confirmed_by,omitempty"`
	Changed      string `json:"changed,omitempty"`
	Cancelled    int64  `json:"cancelled_at,omitempty"`
	CancelReason string `json:"cancel_reason,omitempty"` // the mediator's only
	PublicSlug   string `json:"public_slug,omitempty"`
	// Due: what the cancellation terms say this line is owed (text), only
	// after the organiser cancelled; EveningCard.CancelCost lists them.
	Due string `json:"due,omitempty"`
	// FeeHidden: the money on this line is not the viewer's (ForBand).
	FeeHidden bool `json:"fee_hidden,omitempty"`
	// On a committee's programme (programme.go): what the band brings, its
	// stage plot on the draaiboek, and its aanspreekpunt for the committee.
	Brings  []string `json:"brings,omitempty"`
	Plot    bool     `json:"plot,omitempty"`
	Contact string   `json:"contact,omitempty"`
}

// EveningCard is the agreement card of an evening.
type EveningCard struct {
	BandName    string     `json:"band_name,omitempty"`
	wishes      string     // ForBand exposes the request only to an active line
	Wishes      string     `json:"wishes,omitempty"`
	Request     int64      `json:"request"`
	Kind        string     `json:"kind"`
	Day         string     `json:"day"`
	Start       string     `json:"start"`
	End         string     `json:"end"`
	Town        string     `json:"town"`
	Place       string     `json:"place"`
	State       string     `json:"state"`
	Rev         int64      `json:"rev"`
	Changed     int64      `json:"changed_at,omitempty"` // when the card last changed (unix)
	Answer      string     `json:"answer"`
	Buma        string     `json:"buma"`
	CancelTerms string     `json:"cancel_terms"`
	Mediator    string     `json:"mediator"`
	Lines       []CardLine `json:"lines"`
	Waiting     int        `json:"waiting"`
	Total       int64      `json:"total"`
	Rond        int64      `json:"rond_at,omitempty"`
	Cancelled   int64      `json:"cancelled_at,omitempty"`
	Replace     bool       `json:"replace_needed,omitempty"`
	// CancelCost: per line, what the cancellation terms say is due (text;
	// settling is outside Akkoord). Only after the organiser cancelled.
	CancelCost []string `json:"cancel_cost,omitempty"`
	// OwnOnly: a band's view (ForBand): Total and CancelCost are its own.
	OwnOnly bool `json:"own_only,omitempty"`
	// Programme: a committee's programme (programme.go), not a mediated evening.
	Programme bool `json:"programme,omitempty"`
}

// EveningCard loads the card of request id (ErrNotFound before a proposal).
func (s *Store) EveningCard(ctx context.Context, id int64) (EveningCard, error) {
	return s.eveningCard(ctx, s.DB, id)
}

func (s *Store) eveningCard(ctx context.Context, q queryer, id int64) (EveningCard, error) {
	r, err := s.request(ctx, q, id)
	if err != nil {
		return EveningCard{}, err
	}
	if r.ProposalAt == 0 {
		return EveningCard{}, ErrNotFound
	}
	c := EveningCard{Request: id, Kind: r.Kind, wishes: r.Wishes, Day: r.Day, Start: r.Start, End: r.End, Town: r.Town, Place: r.Place, State: r.State, Rev: r.CardRev, Answer: r.Answer,
		Buma: r.Buma, CancelTerms: r.CancelTerms, Mediator: r.Mediator, Rond: r.Rond, Cancelled: r.Cancelled, Replace: r.Replace, Lines: []CardLine{}}
	q.QueryRowContext(ctx, `SELECT card_changed_at, mode = 'programma' FROM evening_requests WHERE id = ?`, id).Scan(&c.Changed, &c.Programme)
	rows, err := q.QueryContext(ctx, `SELECT l.id, l.party, coalesce(l.workspace_id, 0), l.label, l.set_start, l.set_end, l.fee, l.fee_note, l.vat, l.included, l.fee_form, l.pay_status,
		coalesce(l.confirmed_at, 0), l.confirmed_by, l.changed, coalesce(l.cancelled_at, 0), l.cancel_reason, CASE WHEN bp.public_on = 1 THEN coalesce(bp.public_slug, '') ELSE '' END,
		l.brings, l.plot, l.contact
		FROM evening_lines l LEFT JOIN band_pages bp ON bp.workspace_id = l.workspace_id WHERE l.request_id = ? ORDER BY l.position, l.id`, id)
	if err != nil {
		return EveningCard{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var l CardLine
		var brings string
		if err := rows.Scan(&l.ID, &l.Party, &l.Band, &l.Label, &l.SetStart, &l.SetEnd, &l.Fee, &l.FeeNote, &l.VAT, &l.Included, &l.FeeForm, &l.PayStatus,
			&l.Confirmed, &l.ConfirmedBy, &l.Changed, &l.Cancelled, &l.CancelReason, &l.PublicSlug, &brings, &l.Plot, &l.Contact); err != nil {
			return EveningCard{}, err
		}
		json.Unmarshal([]byte(brings), &l.Brings)
		if l.Cancelled == 0 {
			c.Total += l.Fee
			if l.Confirmed == 0 {
				c.Waiting++
			}
		}
		c.Lines = append(c.Lines, l)
	}
	if err := rows.Err(); err != nil {
		return EveningCard{}, err
	}
	if r.Cancelled != 0 && r.CancelTerms == "standaard" {
		days := daysBefore(r.Day, r.Cancelled)
		pct := 0
		switch {
		case days < 7:
			pct = 100
		case days < 30:
			pct = 50
		}
		for i, l := range c.Lines {
			if l.Party == "band" || l.Party == "productie" {
				c.Lines[i].Due = fmt.Sprintf("%s: volgens de afspraak %d%% van €%s = €%s", l.Label, pct, euros(l.Fee), euros(l.Fee*int64(pct)/100))
				c.CancelCost = append(c.CancelCost, c.Lines[i].Due)
			}
		}
	}
	return c, nil
}

func daysBefore(day string, at int64) int {
	t, err := time.ParseInLocation(time.DateOnly, day, time.Local)
	if err != nil {
		return 0
	}
	return int(t.Sub(time.Unix(at, 0)).Hours() / 24)
}

// moneyDiff: the parts of a line's "changed" text that are about money
// (UpdateLine writes them), dropped from a line that is not the viewer's.
var moneyDiff = []string{"Gage ", "Gage-afspraak ", "Btw ", "Gageverklaring "}

// ForBand is the card as members of band ws see it (band leader's
// decision, 20 Dec 2026; DESIGN §10.14): every line with its party, times,
// what is included and its confirmation, but money only on the band's own
// line. Another line's fee, fee agreement, VAT, fee statement, payment
// status and cancellation cost are blanked here, on the server, and its
// change note keeps only what is not money. Total is the band's own sum.
// The organiser and the mediator get the whole card.
func (c EveningCard) ForBand(ws int64) EveningCard {
	out := c
	out.Wishes = ""
	out.Lines = make([]CardLine, 0, len(c.Lines))
	out.Total, out.CancelCost, out.OwnOnly = 0, nil, true
	for _, l := range c.Lines {
		l.CancelReason = "" // the mediator's
		if l.Party == "band" && l.Band == ws {
			if l.Cancelled == 0 {
				out.Total += l.Fee
				out.Wishes = c.wishes
			}
			if l.Due != "" {
				out.CancelCost = append(out.CancelCost, l.Due)
			}
		} else {
			l.Fee, l.FeeNote, l.VAT, l.FeeForm, l.PayStatus, l.Due, l.FeeHidden, l.Contact = 0, "", "", "", "", "", true, ""
			if l.Changed != "" {
				var keep []string
				for _, part := range strings.Split(l.Changed, "; ") {
					if !slices.ContainsFunc(moneyDiff, func(p string) bool { return strings.HasPrefix(part, p) }) {
						keep = append(keep, part)
					}
				}
				l.Changed = strings.Join(keep, "; ")
			}
		}
		out.Lines = append(out.Lines, l)
	}
	return out
}

// CardBand reports whether ws has a line on request id's card (its members
// may then read the card, money only on their own line: ForBand).
func (s *Store) CardBand(ctx context.Context, id, ws int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM evening_lines WHERE request_id = ? AND workspace_id = ? AND party = 'band')`, id, ws).Scan(&ok)
	return ok
}

// LineEdit is what the mediator may change on a line.
type LineEdit struct {
	Label     *string `json:"label"`
	SetStart  *string `json:"set_start"`
	SetEnd    *string `json:"set_end"`
	Fee       *int64  `json:"fee"`
	FeeNote   *string `json:"fee_note"`
	VAT       *string `json:"vat"`
	Included  *string `json:"included"`
	FeeForm   *string `json:"fee_form"`
	PayStatus *string `json:"pay_status"`
}

// UpdateLine: the mediator changes a line on the current card revision
// (ErrStale with the current card otherwise). Any change but the payment
// status clears that line's confirmation and records old → new; the other
// lines stay confirmed. A rond card goes back to afspraken.
func (s *Store) UpdateLine(ctx context.Context, id, lineID, baseRev int64, e LineEdit) (EveningCard, []int64, error) {
	var stale bool
	var gig Event
	var ws int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		c, err := s.eveningCard(ctx, tx, id)
		if err != nil {
			return err
		}
		if c.Rev != baseRev {
			stale = true
			return ErrStale
		}
		if c.Cancelled != 0 {
			return ErrEveningState
		}
		i := slices.IndexFunc(c.Lines, func(l CardLine) bool { return l.ID == lineID })
		if i < 0 {
			return ErrNotFound
		}
		old, nw := c.Lines[i], c.Lines[i]
		if old.Party == "bemiddeling" && e.Fee != nil && *e.Fee != 0 {
			return ErrBadChoice // nothing is charged
		}
		set := func(p *string, v *string) {
			if v != nil {
				*p = strings.TrimSpace(*v)
			}
		}
		set(&nw.Label, e.Label)
		set(&nw.SetStart, e.SetStart)
		set(&nw.SetEnd, e.SetEnd)
		set(&nw.FeeNote, e.FeeNote)
		set(&nw.VAT, e.VAT)
		set(&nw.Included, e.Included)
		set(&nw.FeeForm, e.FeeForm)
		set(&nw.PayStatus, e.PayStatus)
		if e.Fee != nil {
			if *e.Fee < 0 {
				return ErrBadChoice
			}
			nw.Fee = *e.Fee
		}
		var diffs []string
		diff := func(name, a, b string) {
			if a != b {
				diffs = append(diffs, fmt.Sprintf("%s %s → %s", name, orDash(a), orDash(b)))
			}
		}
		diff("Naam", old.Label, nw.Label)
		diff("Begin", old.SetStart, nw.SetStart)
		diff("Eind", old.SetEnd, nw.SetEnd)
		if old.Fee != nw.Fee {
			diffs = append(diffs, fmt.Sprintf("Gage €%s → €%s", euros(old.Fee), euros(nw.Fee)))
		}
		diff("Gage-afspraak", old.FeeNote, nw.FeeNote)
		diff("Btw", old.VAT, nw.VAT)
		diff("Inbegrepen", old.Included, nw.Included)
		diff("Gageverklaring", old.FeeForm, nw.FeeForm)
		reset := len(diffs) > 0
		changed := old.Changed
		if reset {
			changed = strings.Join(diffs, "; ")
		}
		confirmedAt := any(nil)
		confirmedBy := ""
		if !reset && old.Confirmed != 0 {
			confirmedAt, confirmedBy = old.Confirmed, old.ConfirmedBy
		}
		if old.Party == "bemiddeling" {
			confirmedAt, confirmedBy = s.clock(), "Bemiddeling"
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_lines SET label = ?, set_start = ?, set_end = ?, fee = ?, fee_note = ?, vat = ?, included = ?, fee_form = ?, pay_status = ?,
			confirmed_at = ?, confirmed_by = ?, changed = ? WHERE id = ?`, nw.Label, nw.SetStart, nw.SetEnd, nw.Fee, nw.FeeNote, nw.VAT, nw.Included, nw.FeeForm, nw.PayStatus,
			confirmedAt, confirmedBy, changed, lineID); err != nil {
			return err
		}
		if reset && old.Party == "band" && old.Cancelled == 0 {
			ws = old.Band
			gig, err = applyGigLine(ctx, tx, id, ws, old.SetStart, nw.SetStart, false)
			if err != nil {
				return err
			}
		}
		return s.afterCardChange(ctx, tx, id)
	})
	c, _ := s.EveningCard(ctx, id)
	if stale {
		return c, nil, ErrStale
	}
	var notified []int64
	if err == nil && gig.ID != 0 {
		// The mediator is outside the band. Tell everyone without
		// attributing the change to whoever answered the original ask.
		notified = s.NotifyEventChange(ctx, Member{Workspace: Workspace{ID: ws}}, gig, "changed", nil)
	}
	return c, notified, err
}

func orDash(s string) string {
	if s == "" {
		return "–"
	}
	return s
}

// CardParty is who confirms a line: a band (lid of ws), the organiser (by
// code) or the mediator (production lines).
type CardParty struct {
	Band      Member
	Organiser bool
	Mediator  string
}

// ConfirmLine: a party confirms its own line on the current revision.
func (s *Store) ConfirmLine(ctx context.Context, by CardParty, id, lineID, baseRev int64) (EveningCard, error) {
	var stale bool
	err := s.tx(ctx, func(tx *sql.Tx) error {
		c, err := s.eveningCard(ctx, tx, id)
		if err != nil {
			return err
		}
		if c.Rev != baseRev {
			stale = true
			return ErrStale
		}
		if c.Cancelled != 0 {
			return ErrEveningState
		}
		i := slices.IndexFunc(c.Lines, func(l CardLine) bool { return l.ID == lineID })
		if i < 0 || c.Lines[i].Cancelled != 0 {
			return ErrNotFound
		}
		l := c.Lines[i]
		name := ""
		switch {
		case l.Party == "band" && by.Band.ID != 0 && by.Band.Workspace.ID == l.Band:
			name = by.Band.DisplayName
		case l.Party == "organisator" && by.Organiser:
			name = "Organisator"
		case l.Party == "productie" && by.Mediator != "":
			name = by.Mediator
		default:
			return ErrForbidden
		}
		if l.Confirmed != 0 {
			return nil
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_lines SET confirmed_at = ?, confirmed_by = ?, changed = '' WHERE id = ?`, s.clock(), name, lineID); err != nil {
			return err
		}
		if c.Programme && l.Party == "band" {
			// On a programme the band's yes made a voorstel; its confirmation
			// makes the gig an optie (K58's proposal step).
			var event int64
			tx.QueryRowContext(ctx, `SELECT coalesce(event_id, 0) FROM evening_asks WHERE request_id = ? AND workspace_id = ?`, id, l.Band).Scan(&event)
			if err := moveEvent(ctx, tx, by.Band, event, "optie"); err != nil {
				return err
			}
		}
		return s.afterCardChange(ctx, tx, id)
	})
	c, _ := s.EveningCard(ctx, id)
	if stale {
		return c, ErrStale
	}
	return c, err
}

// afterCardChange bumps the card revision and moves the evening: rond when
// the organiser said Zo is het goed and every line is confirmed (the
// picked bands' gigs become bevestigd, their gage proposals go to the pot),
// back to afspraken when a line opened again.
func (s *Store) afterCardChange(ctx context.Context, tx *sql.Tx, id int64) error {
	if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET card_rev = card_rev + 1 WHERE id = ?`, id); err != nil {
		return err
	}
	c, err := s.eveningCard(ctx, tx, id)
	if err != nil {
		return err
	}
	if c.Cancelled != 0 {
		return nil
	}
	bands := 0
	for _, l := range c.Lines {
		if l.Party == "band" && l.Cancelled == 0 {
			bands++
		}
	}
	rond := c.Waiting == 0 && c.Answer == "goed" && !c.Replace && bands > 0
	switch {
	case rond && c.State != "rond":
		if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET state = 'rond', rond_at = ?, replace_needed = 0 WHERE id = ?`, s.clock(), id); err != nil {
			return err
		}
		for _, l := range c.Lines {
			if l.Party != "band" || l.Cancelled != 0 || l.Band == 0 {
				continue
			}
			var event int64
			tx.QueryRowContext(ctx, `SELECT coalesce(event_id, 0) FROM evening_asks WHERE request_id = ? AND workspace_id = ?`, id, l.Band).Scan(&event)
			if err := moveEvent(ctx, tx, askMember(ctx, tx, id, l.Band), event, "bevestigd"); err != nil {
				return err
			}
			if l.Fee > 0 {
				if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET fee_state = 'voorstel', fee_amount = ? WHERE request_id = ? AND workspace_id = ? AND fee_state IN ('', 'voorstel')`,
					l.Fee, id, l.Band); err != nil {
					return err
				}
			}
		}
	case !rond && c.State == "rond":
		// The gigs stay bevestigd (band leader's decision): only the changed
		// line asks for a new confirmation. rond_at stays, so the card can
		// say it was rond.
		if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET state = 'afspraken' WHERE id = ?`, id); err != nil {
			return err
		}
	}
	return nil
}

// OrganiserAnswer: Zo is het goed, Ik wil iets anders (a note for the
// mediator) or Toch niet (the evening is cancelled).
func (s *Store) OrganiserAnswer(ctx context.Context, id int64, answer, note string) error {
	if answer == "niet" {
		return s.CancelEvening(ctx, id, "organisator")
	}
	if answer != "goed" && answer != "anders" {
		return ErrBadChoice
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.ProposalAt == 0 || r.Cancelled != 0 {
			return ErrEveningState
		}
		state := r.State
		if answer == "goed" && state == "voorstel" {
			state = "afspraken"
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET answer = ?, answer_note = ?, answer_at = ?, state = ? WHERE id = ?`, answer, note, s.clock(), state, id); err != nil {
			return err
		}
		return s.afterCardChange(ctx, tx, id)
	})
}

// CancelEvening: the organiser (or the mediator after a call) cancels.
// Every band's gig is struck; the card shows what the terms say is due.
// No amount in any pot changes.
func (s *Store) CancelEvening(ctx context.Context, id int64, by string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.Cancelled != 0 || r.State == "afgewezen" {
			return ErrEveningState
		}
		return s.cancelTx(ctx, tx, id, by)
	})
}

// cancelTx strikes every asked band's gig of request id and marks it afgezegd.
func (s *Store) cancelTx(ctx context.Context, tx *sql.Tx, id int64, by string) error {
	asks, err := s.asks(ctx, tx, id, true)
	if err != nil {
		return err
	}
	for _, a := range asks {
		if a.Event != 0 {
			if err := moveEvent(ctx, tx, askMember(ctx, tx, id, a.Band), a.Event, "geschrapt"); err != nil {
				return err
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET fee_state = '' WHERE request_id = ? AND fee_state = 'voorstel'`, id); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET state = 'afgezegd', cancelled_at = ?, decision_note = ?, card_rev = card_rev + 1 WHERE id = ?`, s.clock(), by, id)
	return err
}

// DeleteEveningRequest: the organiser deletes their own request (U39). An
// evening still ahead is cancelled first, as Toch niet does (the asked
// bands' gigs are struck); one that already took place keeps the bands'
// gigs and gage. Then everything the organiser gave that names or reaches
// them is erased (name, organisation, phone, wishes, the place name, how
// they heard of it, the coarse network, the mediator's call note and the
// organiser's own notes), and the status code stops working. The row stays,
// without those, so the bands that answered see "Verwijderd door de
// organisator". It returns the bands that were asked.
func (s *Store) DeleteEveningRequest(ctx context.Context, id int64) ([]int64, error) {
	var bands []int64
	err := s.erase(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.Deleted != 0 {
			return ErrNotFound
		}
		asks, err := s.asks(ctx, tx, id, true)
		if err != nil {
			return err
		}
		for _, a := range asks {
			bands = append(bands, a.Band)
		}
		ahead := r.Day >= time.Unix(s.clock(), 0).Format(time.DateOnly)
		if r.Cancelled == 0 && r.State != "afgewezen" && ahead {
			if err := s.cancelTx(ctx, tx, id, "verwijderd"); err != nil {
				return err
			}
		}
		if err := eraseProgrammeTx(ctx, tx, id); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET name = '', org = '', phone = '', wishes = '', place = '', via = '', client = '',
			call_note = '', answer_note = '', decision_note = CASE WHEN state = 'afgezegd' THEN 'verwijderd' ELSE '' END, deleted_at = ?, expires_at = 0,
			card_rev = card_rev + 1 WHERE id = ?`, s.clock(), id)
		return err
	})
	return bands, err
}

// PurgeEveningRequests erases the organiser's details of every request
// that is over by EveningKeepDays (U73): the same fields as the organiser's
// own delete, the same way (erase), and the code stops working. Nothing is
// cancelled and the bands' gigs, card lines and fees stay; bands that
// answered see "Verlopen; gegevens gewist". It returns the bands that were
// asked of the purged requests.
func (s *Store) PurgeEveningRequests(ctx context.Context) ([]int64, error) {
	now := s.clock()
	if err := s.PurgeOrganiserContacts(ctx); err != nil {
		return nil, err
	}
	if err := s.PurgeProgrammeNames(ctx); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.day, max(r.created_at, r.expires_at, coalesce(r.called_at, 0), coalesce(r.proposal_at, 0), coalesce(r.answer_at, 0),
		coalesce(r.rond_at, 0), coalesce(r.cancelled_at, 0),
		coalesce((SELECT max(max(a.asked_at, coalesce(a.answered_at, 0))) FROM evening_asks a WHERE a.request_id = r.id), 0),
		coalesce((SELECT max(max(coalesce(l.confirmed_at, 0), coalesce(l.cancelled_at, 0))) FROM evening_lines l WHERE l.request_id = r.id), 0))
		FROM evening_requests r WHERE r.deleted_at IS NULL`)
	if err != nil {
		return nil, err
	}
	var due []int64
	for rows.Next() {
		var id, last int64
		var day string
		if err := rows.Scan(&id, &day, &last); err != nil {
			rows.Close()
			return nil, err
		}
		end := time.Unix(last, 0).AddDate(0, 0, EveningKeepDays)
		if t, err := time.ParseInLocation(time.DateOnly, day, time.Local); err == nil {
			end = t.AddDate(0, 0, EveningKeepDays+1) // from the end of the evening's date
		}
		if end.Unix() <= now {
			due = append(due, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(due) == 0 {
		return nil, err
	}
	var bands []int64
	err = s.erase(ctx, func(tx *sql.Tx) error {
		for _, id := range due {
			asks, err := s.asks(ctx, tx, id, true)
			if err != nil {
				return err
			}
			for _, a := range asks {
				if !slices.Contains(bands, a.Band) {
					bands = append(bands, a.Band)
				}
			}
			if err := eraseProgrammeTx(ctx, tx, id); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET name = '', org = '', phone = '', wishes = '', place = '', via = '', client = '',
				call_note = '', answer_note = '', decision_note = CASE WHEN state = 'afgezegd' THEN decision_note ELSE '' END, deleted_at = ?1, purged_at = ?1,
				expires_at = 0, card_rev = card_rev + 1 WHERE id = ?2 AND deleted_at IS NULL`, now, id); err != nil {
				return err
			}
		}
		return nil
	})
	return bands, err
}

// CancelBandLine: a lid of a picked band taps Afzeggen. Its gig is struck,
// its line is crossed out, the evening needs a replacement. The reason is
// for the mediator only.
func (s *Store) CancelBandLine(ctx context.Context, m Member, id int64, reason string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.Cancelled != 0 {
			return ErrEveningState
		}
		res, err := tx.ExecContext(ctx, `UPDATE evening_lines SET cancelled_at = ?, cancel_reason = ?, confirmed_at = NULL, confirmed_by = '' WHERE request_id = ? AND workspace_id = ? AND party = 'band' AND cancelled_at IS NULL`,
			s.clock(), reason, id, m.Workspace.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		var event int64
		tx.QueryRowContext(ctx, `SELECT coalesce(event_id, 0) FROM evening_asks WHERE request_id = ? AND workspace_id = ?`, id, m.Workspace.ID).Scan(&event)
		if err := moveEvent(ctx, tx, m, event, "geschrapt"); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET role = '', answer = 'nietnu', again = 0, fee_state = CASE WHEN fee_state = 'voorstel' THEN '' ELSE fee_state END WHERE request_id = ? AND workspace_id = ?`, id, m.Workspace.ID); err != nil {
			return err
		}
		state := r.State
		if state == "rond" {
			state = "afspraken"
		}
		// On a programme the committee's row reads Kan niet and offers
		// Andere band vragen; the other lines can still make the card rond.
		if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET replace_needed = mode <> 'programma', state = ? WHERE id = ?`, state, id); err != nil {
			return err
		}
		return s.afterCardChange(ctx, tx, id)
	})
}

// AskReserve: "Nog steeds vrij?" to the reservelijst bands that are still
// free that day part; returns how many were asked.
func (s *Store) AskReserve(ctx context.Context, id int64) (int, error) {
	n := 0
	err := s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.Cancelled != 0 {
			return ErrEveningState
		}
		asks, err := s.asks(ctx, tx, id, true)
		if err != nil {
			return err
		}
		deadline := s.clock() + 2*86400
		for _, a := range asks {
			if a.Role != "reserve" || busy(ctx, tx, a.Band, r.Day, r.Part) {
				continue
			}
			if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET again = 1, deadline = ? WHERE request_id = ? AND workspace_id = ?`, deadline, id, a.Band); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	return n, err
}

// AddBandLine: the mediator adds a band that answered Interesse (also from
// the reservelijst) to a sent proposal: its gig becomes an optie.
func (s *Store) AddBandLine(ctx context.Context, id int64, b ProposalBand) (EveningCard, error) {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		r, err := s.request(ctx, tx, id)
		if err != nil {
			return err
		}
		if r.ProposalAt == 0 || r.Cancelled != 0 {
			return ErrEveningState
		}
		var answer, role string
		var event int64
		err = tx.QueryRowContext(ctx, `SELECT answer, role, coalesce(event_id, 0) FROM evening_asks WHERE request_id = ? AND workspace_id = ?`, id, b.Band).Scan(&answer, &role, &event)
		if err != nil || answer != "interesse" || role == "gekozen" {
			return ErrNotCandidate
		}
		var name string
		var pos int
		tx.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, b.Band).Scan(&name)
		tx.QueryRowContext(ctx, `SELECT coalesce(min(position), 1) - 1 FROM evening_lines WHERE request_id = ? AND party <> 'band'`, id).Scan(&pos)
		if _, err := tx.ExecContext(ctx, `INSERT INTO evening_lines(request_id, position, party, workspace_id, label, set_start, set_end, fee, fee_note, included) VALUES (?,?,?,?,?,?,?,?,?,?)`,
			id, pos, "band", b.Band, name, b.SetStart, b.SetEnd, b.Fee, b.FeeNote, b.Included); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_asks SET role = 'gekozen', again = 0 WHERE request_id = ? AND workspace_id = ?`, id, b.Band); err != nil {
			return err
		}
		if err := moveEvent(ctx, tx, askMember(ctx, tx, id, b.Band), event, "optie"); err != nil {
			return err
		}
		if _, err := applyGigLine(ctx, tx, id, b.Band, "", b.SetStart, true); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET replace_needed = 0 WHERE id = ?`, id); err != nil {
			return err
		}
		return s.afterCardChange(ctx, tx, id)
	})
	if err != nil {
		return EveningCard{}, err
	}
	return s.EveningCard(ctx, id)
}

// ---------- the gage in the pot ----------

// GageProposal: a rond evening's fee waiting in a band's pot.
type GageProposal struct {
	Request int64  `json:"request"`
	Kind    string `json:"kind"`
	Day     string `json:"day"`
	Town    string `json:"town"`
	Amount  int64  `json:"amount"`
	Event   int64  `json:"event,omitempty"`
}

// GageProposals lists the open gage proposals of m's band.
func (s *Store) GageProposals(ctx context.Context, m Member) ([]GageProposal, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.kind, r.day, r.town, a.fee_amount, coalesce(a.event_id, 0) FROM evening_asks a JOIN evening_requests r ON r.id = a.request_id
		WHERE a.workspace_id = ? AND a.fee_state = 'voorstel' ORDER BY r.day`, m.Workspace.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []GageProposal{}
	for rows.Next() {
		var g GageProposal
		if err := rows.Scan(&g.Request, &g.Kind, &g.Day, &g.Town, &g.Amount, &g.Event); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// DecideGage: a lid accepts the gage (a normal Gage line in the pot, all of
// it to the pot, on the gig) or declines it (no line).
func (s *Store) DecideGage(ctx context.Context, m Member, id int64, accept bool) (PotEntry, error) {
	state := "afgewezen"
	if accept {
		state = "geaccepteerd"
	}
	var g GageProposal
	var cur, by string
	err := s.DB.QueryRowContext(ctx, `SELECT r.id, r.kind, r.day, r.town, a.fee_amount, coalesce(a.event_id, 0), a.fee_state, coalesce(a.fee_by, '') FROM evening_asks a JOIN evening_requests r ON r.id = a.request_id
		WHERE a.request_id = ? AND a.workspace_id = ? AND a.fee_state IN ('voorstel', 'geaccepteerd', 'afgewezen')`, id, m.Workspace.ID).Scan(&g.Request, &g.Kind, &g.Day, &g.Town, &g.Amount, &g.Event, &cur, &by)
	if errors.Is(err, sql.ErrNoRows) {
		return PotEntry{}, ErrDecided
	}
	if err != nil {
		return PotEntry{}, err
	}
	desc := "Gage via bemiddeling: " + EveningKindLabel(g.Kind) + ", " + g.Town
	if cur != "voorstel" {
		if cur != state || by != m.DisplayName {
			return PotEntry{}, ErrDecided
		}
		// A retry of a decision that landed (the answer was lost on the way): the same
		// result, never a second entry.
		if !accept {
			return PotEntry{}, nil
		}
		var eid int64
		s.DB.QueryRowContext(ctx, `SELECT id FROM pot_entries WHERE workspace_id = ? AND category = 'gage' AND description = ? AND day = ? AND amount = ? AND created_by = ? ORDER BY id DESC LIMIT 1`,
			m.Workspace.ID, desc, g.Day, g.Amount, m.ID).Scan(&eid)
		if eid == 0 {
			return PotEntry{}, nil
		}
		return s.PotEntry(ctx, m.Workspace.ID, eid)
	}
	// The entry and the decision are one transaction (ROB-3).
	flip := func(tx *sql.Tx, _ int64) error {
		res, err := tx.ExecContext(ctx, `UPDATE evening_asks SET fee_state = ?, fee_by = ? WHERE request_id = ? AND workspace_id = ? AND fee_state = 'voorstel'`, state, m.DisplayName, id, m.Workspace.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrDecided
		}
		return nil
	}
	if !accept {
		return PotEntry{}, s.tx(ctx, func(tx *sql.Tx) error { return flip(tx, 0) })
	}
	e := PotEntry{Kind: pot.Income, Category: "gage", Day: g.Day, Event: g.Event, Description: desc,
		Amount: g.Amount, Split: "equal", Shares: []PotShare{{Member: pot.PotKey}}}
	return s.createPotEntryThen(ctx, m, e, 0, flip)
}

// MediatedEvents: which of ws's events came from a mediated evening (the
// planner marks them Bemiddeling), with the request id.
func (s *Store) MediatedEvents(ctx context.Context, ws int64) (map[int64]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT event_id, request_id FROM evening_asks WHERE workspace_id = ? AND event_id IS NOT NULL`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]int64{}
	for rows.Next() {
		var e, r int64
		if err := rows.Scan(&e, &r); err != nil {
			return nil, err
		}
		out[e] = r
	}
	return out, rows.Err()
}

// ---------- who is told (A1 proposal 1D) ----------

// NotifyAsked puts a notice in the bell of every lid of the asked bands
// (kind bemiddeling, what "ask:{request}"): only lids may answer, an
// invaller reads the card on Vandaag. Asked again from the reservelijst,
// the same notice comes back unread. It shows while the ask is open
// (mediationAskNotice). Returns the members told.
func (s *Store) NotifyAsked(ctx context.Context, id int64, bands []int64) []int64 {
	var day string
	if err := s.DB.QueryRowContext(ctx, `SELECT day FROM evening_requests WHERE id = ?`, id).Scan(&day); err != nil {
		return nil
	}
	var told []int64
	for _, ws := range bands {
		rows, err := s.DB.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND tier = 'lid'`, ws)
		if err != nil {
			continue
		}
		var ids []int64
		for rows.Next() {
			var m int64
			rows.Scan(&m)
			ids = append(ids, m)
		}
		rows.Close()
		for _, m := range ids {
			if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, day, what, created_at) VALUES (?, 'bemiddeling', ?, ?, ?)
				ON CONFLICT(member_id, what) WHERE kind = 'bemiddeling' DO UPDATE SET read_at = NULL, created_at = excluded.created_at, day = excluded.day`,
				m, day, "ask:"+strconv.FormatInt(id, 10), nowMS()); err == nil {
				s.noticed(0, m, 0)
				told = append(told, m)
			}
		}
	}
	return told
}

// mediationAskNotice: a lid's ask notice shows while the band's ask is
// still open (not answered, not past its deadline, or asked again from the
// reservelijst) and the evening still on. It carries the request's id and
// day only: the card on Vandaag says the rest.
func (s *Store) mediationAskNotice(ctx context.Context, m Member, tier string, n *Notice) bool {
	what, rid, ok := strings.Cut(n.What, ":")
	id, err := strconv.ParseInt(rid, 10, 64)
	if !ok || what != "ask" || err != nil || tier != TierLid {
		return false
	}
	var open bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM evening_asks a JOIN evening_requests r ON r.id = a.request_id
		WHERE a.request_id = ? AND a.workspace_id = ? AND a.deadline > ? AND (a.answer = '' OR (a.again = 1 AND a.role = 'reserve'))
		AND r.deleted_at IS NULL AND r.cancelled_at IS NULL AND r.state NOT IN ('afgezegd', 'afgewezen'))`, id, m.Workspace.ID, s.clock()).Scan(&open)
	if !open {
		return false
	}
	n.What, n.Request = what, id
	return true
}

// NotifyMediators tells the mediator about request id: what "nieuw" (a new
// request, to every mediator), "afgezegd" (band cancelled its line) or
// "ingetrokken" (the organiser called the evening off). A cancellation goes
// to the mediator who took the request; nobody took it yet but it was
// called, to every mediator; never called, to nobody (its "nieuw" notice
// leaves the bell by itself). Only the band's name and the day travel;
// never the organiser, the place or a reason. Returns the accounts told.
func (s *Store) NotifyMediators(ctx context.Context, id int64, what, band string) []int64 {
	var day string
	var mediator sql.NullInt64
	var called bool
	if err := s.DB.QueryRowContext(ctx, `SELECT r.day, CASE WHEN a.mediator_at IS NOT NULL AND a.deleted_at IS NULL THEN r.mediator_account END, r.called_at IS NOT NULL
		FROM evening_requests r LEFT JOIN accounts a ON a.id = r.mediator_account WHERE r.id = ?`, id).Scan(&day, &mediator, &called); err != nil {
		return nil
	}
	var to []int64
	switch {
	case what == "nieuw" || !mediator.Valid && called:
		to = s.Mediators(ctx)
	case mediator.Valid:
		to = []int64{mediator.Int64}
	}
	var told []int64
	for _, acct := range to {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, what, band_name, day, detail, created_at) VALUES (?, 'bemiddeling', ?, ?, ?, ?, ?)`,
			acct, what, band, day, strconv.FormatInt(id, 10), nowMS()); err == nil {
			s.noticed(acct, 0, 0)
			told = append(told, acct)
		}
	}
	return told
}

// EveningAhead: request id is still on (not cancelled, declined or
// deleted) and its day has not passed. Deleting it then calls it off.
func (s *Store) EveningAhead(ctx context.Context, id int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT cancelled_at IS NULL AND deleted_at IS NULL AND state <> 'afgewezen' AND day >= ? FROM evening_requests WHERE id = ?`, s.today(), id).Scan(&ok)
	return ok
}
