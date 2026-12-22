package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// Invalwerk (E92, UX §4ad): a dep's own ledger of jobs, fee and paid.
//
// Private to the account: only the account's own routes read or write it
// (GET/POST/PUT/DELETE /api/me/invalwerk); no band, lid or admin route, no
// band export and no Pot. It is in the person's own export (MyData).
//
// A job comes from a band on this server (source "band", derived) or is
// typed by the person (source "own", a band off Akkoord). Derived (rule 7):
// a gig (kind optreden, not cancelled) of a band in which the person was an
// invaller on that day (invaller_spells), on which they play: on the date's
// own line-up, a part their Kan filled while they are an invaller, an
// invaller fee recorded for them (K49), or a share of that gig's gage in
// the Pot. An invaller fee alone counts in any tier (it names a dep). The
// band's fee is their share of the gig's gage in the Pot, else the fee
// offered with the ask. A derived job is kept once seen: its day, band,
// part, place and fee follow the band while it derives; afterwards it stays
// with a mark why (Stale), unless it was still to come and untouched, then
// it goes. What the person sets wins: their own fee, note, Betaald, and
// Weghalen (hidden, so it does not come back).

// DepJob is one job in a person's Invalwerk.
type DepJob struct {
	ID      int64  `json:"id"`
	Source  string `json:"source"` // band | own
	Day     string `json:"day"`
	Band    string `json:"band"`
	Part    string `json:"part,omitempty"`
	Place   string `json:"place,omitempty"`
	BandFee *int64 `json:"band_fee,omitempty"` // the band's figure (cents), when it recorded one
	OwnFee  *int64 `json:"own_fee,omitempty"`  // the person's own amount (cents)
	Fee     *int64 `json:"fee,omitempty"`      // what counts: own, else the band's
	Paid    int64  `json:"paid_at,omitempty"`  // unix s, when the person marked it paid
	Note    string `json:"note,omitempty"`
	// Unconfirmed: the band has not confirmed the gig (voorstel, optie).
	Unconfirmed bool `json:"unconfirmed,omitempty"`
	// Stale: a kept band job that no longer derives: geschrapt (the band
	// cancelled the date), weg (no longer in the band's agenda), los (no
	// longer on the line-up). Never shown as fact.
	Stale string `json:"stale,omitempty"`
	// BandSlug: the band, for a link to its Geld, while the person is still in it.
	BandSlug string `json:"band_slug,omitempty"`
	hidden   bool
	event    int64
}

// DepJobInput is what the person types or changes. A field left out keeps
// its value; Fee null on a job from a band goes back to the band's figure,
// on the person's own job it means no fee.
type DepJobInput struct {
	Day   *string `json:"day"`
	Band  *string `json:"band"`
	Place *string `json:"place"`
	Fee   OptFee  `json:"fee"`
	Note  *string `json:"note"`
	Paid  *bool   `json:"paid"`
}

// ErrDepInput: a job the person typed is not valid (date, band, fee, note).
var ErrDepInput = errors.New("invalid dep job")

const maxDepFee = 10000000

// derivedJob is one gig found for the person.
type derivedJob struct {
	event, member   int64
	day, band, slug string
	part, place     string
	state           string
	fee             *int64
}

type spell struct{ from, to string }

func inSpell(day string, ss []spell) bool {
	for _, s := range ss {
		if day >= s.from && (s.to == "" || day <= s.to) {
			return true
		}
	}
	return false
}

// depMembership: one of the account's memberships that may hold dep jobs.
type depMembership struct {
	member, ws int64
	band, slug string
	tier       string
	current    bool // still in the band
	spells     []spell
	feeEvents  map[int64]int64
}

// deriveDepJobs finds the gigs the account played as an invaller.
func (s *Store) deriveDepJobs(ctx context.Context, acct int64) (map[int64]derivedJob, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT m.id, m.workspace_id, w.name, w.slug, m.tier, m.removed_at IS NULL FROM members m
		JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ? ORDER BY m.id`, acct)
	if err != nil {
		return nil, err
	}
	var ms []*depMembership
	for rows.Next() {
		d := &depMembership{feeEvents: map[int64]int64{}}
		if err := rows.Scan(&d.member, &d.ws, &d.band, &d.slug, &d.tier, &d.current); err != nil {
			rows.Close()
			return nil, err
		}
		ms = append(ms, d)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := map[int64]derivedJob{}
	for _, d := range ms {
		srows, err := s.DB.QueryContext(ctx, `SELECT from_day, coalesce(to_day, '') FROM invaller_spells WHERE member_id = ? ORDER BY id`, d.member)
		if err != nil {
			return nil, err
		}
		for srows.Next() {
			var sp spell
			if err := srows.Scan(&sp.from, &sp.to); err != nil {
				srows.Close()
				return nil, err
			}
			d.spells = append(d.spells, sp)
		}
		srows.Close()
		invaller := d.current && d.tier == TierInvaller
		if invaller && !slices.ContainsFunc(d.spells, func(x spell) bool { return x.to == "" }) {
			d.spells = append(d.spells, spell{}) // an invaller from before spells were recorded
		}
		frows, err := s.DB.QueryContext(ctx, `SELECT event_id, fee FROM event_invaller_fees WHERE member_id = ?`, d.member)
		if err != nil {
			return nil, err
		}
		for frows.Next() {
			var ev, fee int64
			if err := frows.Scan(&ev, &fee); err != nil {
				frows.Close()
				return nil, err
			}
			d.feeEvents[ev] = fee
		}
		frows.Close()
		if len(d.spells) == 0 && len(d.feeEvents) == 0 {
			continue
		}
		if err := s.deriveInBand(ctx, d, invaller, out); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// deriveInBand adds the gigs of one membership to out.
func (s *Store) deriveInBand(ctx context.Context, d *depMembership, invaller bool, out map[int64]derivedJob) error {
	type gig struct {
		id                      int64
		day, part, place, state string
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, day, part, place, state FROM events WHERE workspace_id = ? AND kind = 'optreden' AND state != 'geschrapt' ORDER BY day, id`, d.ws)
	if err != nil {
		return err
	}
	var gigs []gig
	for rows.Next() {
		var g gig
		if err := rows.Scan(&g.id, &g.day, &g.part, &g.place, &g.state); err != nil {
			rows.Close()
			return err
		}
		_, fee := d.feeEvents[g.id]
		if fee || inSpell(g.day, d.spells) {
			gigs = append(gigs, g)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(gigs) == 0 {
		return err
	}
	// The member's share of each gig's gage in the Pot (the ledger's own split).
	shares := map[int64]int64{}
	entries, err := s.potEntries(ctx, d.ws)
	if err != nil {
		return err
	}
	if _, err := work(entries); err != nil {
		return err
	}
	for _, e := range entries {
		if e.Kind != pot.Income || e.Event == 0 {
			continue
		}
		for _, sh := range e.Shares {
			if sh.Member == d.member {
				shares[e.Event] += sh.Amount
			}
		}
	}
	var members []Member
	if invaller {
		if members, err = s.Members(ctx, d.ws); err != nil {
			return err
		}
	}
	for _, g := range gigs {
		part, plays := "", false
		var on bool
		if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM event_lineup WHERE event_id = ? AND member_id = ?)`, g.id, d.member).Scan(&on); err != nil {
			return err
		}
		if on {
			plays = true
			s.DB.QueryRowContext(ctx, `SELECT role FROM event_lineup WHERE event_id = ? AND member_id = ? ORDER BY pos, id LIMIT 1`, g.id, d.member).Scan(&part)
		}
		if _, ok := d.feeEvents[g.id]; ok {
			plays = true
		}
		if _, ok := shares[g.id]; ok {
			plays = true
		}
		if !plays && invaller {
			states, err := s.StageLineup(ctx, d.ws, g.id, members)
			if err != nil && !errors.Is(err, ErrNotFound) {
				return err
			}
			for _, st := range states {
				if st.By == d.member {
					plays, part = true, st.Role
					break
				}
			}
		}
		if !plays {
			continue
		}
		j := derivedJob{event: g.id, member: d.member, day: g.day, band: d.band, part: part, place: g.place, state: g.state}
		if d.current {
			j.slug = d.slug
		}
		if v, ok := shares[g.id]; ok {
			j.fee = &v
		} else if v, ok := d.feeEvents[g.id]; ok {
			j.fee = &v
		}
		out[g.id] = j
	}
	return nil
}

// DepJobs returns the account's Invalwerk: the derived jobs merged into the
// kept ones (see the top of this file), soonest last within each group is
// left to the client; here by day.
func (s *Store) DepJobs(ctx context.Context, acct int64) ([]DepJob, error) {
	derived, err := s.deriveDepJobs(ctx, acct)
	if err != nil {
		return nil, err
	}
	today, at := s.today(), now()
	err = s.tx(ctx, func(tx *sql.Tx) error {
		kept := map[int64]bool{}
		rows, err := tx.QueryContext(ctx, `SELECT id, event_id, day, fee IS NOT NULL OR paid_at IS NOT NULL OR note != '' OR hidden = 1
			FROM dep_jobs WHERE account_id = ? AND source = 'band'`, acct)
		if err != nil {
			return err
		}
		type keptRow struct {
			id      int64
			event   sql.NullInt64
			day     string
			touched bool
		}
		var ks []keptRow
		for rows.Next() {
			var k keptRow
			if err := rows.Scan(&k.id, &k.event, &k.day, &k.touched); err != nil {
				rows.Close()
				return err
			}
			ks = append(ks, k)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, k := range ks {
			if k.event.Valid {
				if d, ok := derived[k.event.Int64]; ok {
					kept[k.event.Int64] = true
					if _, err := tx.ExecContext(ctx, `UPDATE dep_jobs SET member_id = ?, day = ?, band = ?, part = ?, place = ?, band_fee = ? WHERE id = ?`,
						d.member, d.day, clip(d.band, 120), clip(d.part, 60), clip(d.place, 200), centsOrNull(d.fee), k.id); err != nil {
						return err
					}
					continue
				}
			}
			// No longer derived: a job still to come that the person never touched goes.
			if k.day >= today && !k.touched {
				if _, err := tx.ExecContext(ctx, `DELETE FROM dep_jobs WHERE id = ?`, k.id); err != nil {
					return err
				}
			}
		}
		for ev, d := range derived {
			if kept[ev] {
				continue
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO dep_jobs(account_id, source, member_id, event_id, day, band, part, place, band_fee, created_at, updated_at)
				VALUES (?, 'band', ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, acct, d.member, ev, d.day, clip(d.band, 120), clip(d.part, 60), clip(d.place, 200), centsOrNull(d.fee), at, at); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	all, err := s.depRows(ctx, acct, 0)
	if err != nil {
		return nil, err
	}
	out := []DepJob{}
	for _, j := range all {
		if j.hidden {
			continue
		}
		if j.Source == "band" {
			if d, ok := derived[j.event]; ok && j.event != 0 {
				j.Unconfirmed = d.state == "voorstel" || d.state == "optie"
				j.BandSlug = d.slug
			} else {
				j.Stale = s.depStale(ctx, j.event)
			}
		}
		out = append(out, j)
	}
	return out, nil
}

// depStale says why a kept band job no longer derives.
func (s *Store) depStale(ctx context.Context, ev int64) string {
	if ev == 0 {
		return "weg"
	}
	var state string
	if err := s.DB.QueryRowContext(ctx, `SELECT state FROM events WHERE id = ?`, ev).Scan(&state); err != nil {
		return "weg"
	}
	if state == "geschrapt" {
		return "geschrapt"
	}
	return "los"
}

// depRows reads the account's kept jobs (one when id != 0).
func (s *Store) depRows(ctx context.Context, acct, id int64) ([]DepJob, error) {
	q := `SELECT id, source, coalesce(event_id, 0), day, band, part, place, band_fee, fee, coalesce(paid_at, 0), note, hidden
		FROM dep_jobs WHERE account_id = ?`
	args := []any{acct}
	if id != 0 {
		q += ` AND id = ?`
		args = append(args, id)
	}
	rows, err := s.DB.QueryContext(ctx, q+` ORDER BY day, id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DepJob
	for rows.Next() {
		var j DepJob
		var bandFee, own sql.NullInt64
		if err := rows.Scan(&j.ID, &j.Source, &j.event, &j.Day, &j.Band, &j.Part, &j.Place, &bandFee, &own, &j.Paid, &j.Note, &j.hidden); err != nil {
			return nil, err
		}
		if bandFee.Valid {
			v := bandFee.Int64
			j.BandFee = &v
		}
		if own.Valid {
			v := own.Int64
			j.OwnFee = &v
		}
		j.Fee = j.OwnFee
		if j.Fee == nil {
			j.Fee = j.BandFee
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

func validDepDay(d string) bool {
	if len(d) != 10 {
		return false
	}
	_, err := time.Parse(time.DateOnly, d)
	return err == nil
}

// centsOrNull: an amount for SQL, NULL when there is none.
func centsOrNull(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

// OptFee is a fee field that tells left out, null and a number apart.
type OptFee struct {
	Set, Null bool
	Cents     int64
}

func (o *OptFee) UnmarshalJSON(b []byte) error {
	o.Set = true
	if string(b) == "null" {
		o.Null = true
		return nil
	}
	return json.Unmarshal(b, &o.Cents)
}

// depFields: a job's typed fields after applying in (absent: kept).
type depFields struct {
	day, band, place, note string
	fee                    *int64
}

func applyDepInput(f *depFields, in DepJobInput, own bool) error {
	str := func(dst *string, v *string) {
		if v != nil {
			*dst = strings.TrimSpace(*v)
		}
	}
	if own {
		str(&f.day, in.Day)
		str(&f.band, in.Band)
		str(&f.place, in.Place)
	} else if in.Day != nil || in.Band != nil || in.Place != nil {
		return ErrDepInput // a band's job keeps the band's date, name and place
	}
	str(&f.note, in.Note)
	if in.Fee.Set {
		if in.Fee.Null {
			f.fee = nil
		} else {
			if v := in.Fee.Cents; v < 0 || v > maxDepFee {
				return ErrDepInput
			}
			v := in.Fee.Cents
			f.fee = &v
		}
	}
	if len([]rune(f.note)) > 500 {
		return ErrDepInput
	}
	if own && (!validDepDay(f.day) || f.band == "" || len([]rune(f.band)) > 120 || len([]rune(f.place)) > 200) {
		return ErrDepInput
	}
	return nil
}

// AddDepJob stores a job the person typed (a band off Akkoord).
func (s *Store) AddDepJob(ctx context.Context, acct int64, in DepJobInput) (DepJob, error) {
	var f depFields
	if err := applyDepInput(&f, in, true); err != nil {
		return DepJob{}, err
	}
	at := now()
	var paid any
	if in.Paid != nil && *in.Paid {
		paid = at
	}
	var id int64
	if err := s.DB.QueryRowContext(ctx, `INSERT INTO dep_jobs(account_id, source, day, band, place, fee, paid_at, note, created_at, updated_at)
		VALUES (?, 'own', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, acct, f.day, f.band, f.place, centsOrNull(f.fee), paid, f.note, at, at).Scan(&id); err != nil {
		return DepJob{}, err
	}
	return s.depJob(ctx, acct, id)
}

func (s *Store) depJob(ctx context.Context, acct, id int64) (DepJob, error) {
	js, err := s.depRows(ctx, acct, id)
	if err != nil {
		return DepJob{}, err
	}
	if len(js) == 0 || js[0].hidden {
		return DepJob{}, ErrNotFound
	}
	return js[0], nil
}

// UpdateDepJob changes a job of the account: fee, note and Betaald for any
// job; day, band and place only for the person's own.
func (s *Store) UpdateDepJob(ctx context.Context, acct, id int64, in DepJobInput) (DepJob, error) {
	j, err := s.depJob(ctx, acct, id)
	if err != nil {
		return DepJob{}, err
	}
	own := j.Source == "own"
	f := depFields{day: j.Day, band: j.Band, place: j.Place, note: j.Note, fee: j.OwnFee}
	if err := applyDepInput(&f, in, own); err != nil {
		return DepJob{}, err
	}
	paid := any(nil)
	if j.Paid != 0 {
		paid = j.Paid
	}
	if in.Paid != nil {
		switch {
		case !*in.Paid:
			paid = nil
		case j.Paid == 0:
			paid = now()
		}
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE dep_jobs SET day = ?, band = ?, place = ?, fee = ?, note = ?, paid_at = ?, updated_at = ? WHERE id = ? AND account_id = ?`,
		f.day, f.band, f.place, centsOrNull(f.fee), f.note, paid, now(), id, acct); err != nil {
		return DepJob{}, err
	}
	return s.depJob(ctx, acct, id)
}

// RemoveDepJob deletes the person's own job, or hides a band job so it
// does not come back.
func (s *Store) RemoveDepJob(ctx context.Context, acct, id int64) error {
	j, err := s.depJob(ctx, acct, id)
	if err != nil {
		return err
	}
	if j.Source == "own" || j.event == 0 {
		_, err = s.DB.ExecContext(ctx, `DELETE FROM dep_jobs WHERE id = ? AND account_id = ?`, id, acct)
	} else {
		_, err = s.DB.ExecContext(ctx, `UPDATE dep_jobs SET hidden = 1, updated_at = ? WHERE id = ? AND account_id = ?`, now(), id, acct)
	}
	return err
}

// Today is the server's local date (YYYY-MM-DD), as the ledger counts it.
func (s *Store) Today() string { return s.today() }

// DepSummary: what Ik → Overzicht says about Invalwerk. Show: the person is
// or was an invaller somewhere, keeps jobs, or is on the invallerlijst.
type DepSummary struct {
	Open      int64    `json:"open"`       // cents still to receive (past, not paid)
	OpenJobs  int      `json:"open_jobs"`  // how many
	OpenBands []string `json:"open_bands"` // from whom
	Coming    int      `json:"coming"`     // jobs still to come
	Year      int64    `json:"year"`       // cents this calendar year
	YearJobs  int      `json:"year_jobs"`
}

// DepOverview sums the account's Invalwerk; nil when it has nothing to show
// (never an invaller, no jobs, not on the invallerlijst).
func (s *Store) DepOverview(ctx context.Context, acct int64) (*DepSummary, error) {
	var show bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM dep_jobs WHERE account_id = ?1)
		OR EXISTS(SELECT 1 FROM members WHERE account_id = ?1 AND tier = 'invaller')
		OR EXISTS(SELECT 1 FROM invaller_spells x JOIN members m ON m.id = x.member_id WHERE m.account_id = ?1)
		OR EXISTS(SELECT 1 FROM invaller_optin WHERE account_id = ?1)`, acct).Scan(&show); err != nil || !show {
		return nil, err
	}
	js, err := s.DepJobs(ctx, acct)
	if err != nil {
		return nil, err
	}
	sum := DepSummary{OpenBands: []string{}}
	SumDepJobs(js, s.today(), &sum)
	return &sum, nil
}

// SumDepJobs fills sum from jobs as of today (YYYY-MM-DD).
func SumDepJobs(js []DepJob, today string, sum *DepSummary) {
	year := today[:4]
	for _, j := range js {
		fee := int64(0)
		if j.Fee != nil {
			fee = *j.Fee
		}
		if j.Stale != "" && j.Paid == 0 {
			continue // the band dropped it; counts only once the person says it was paid
		}
		if j.Day > today {
			sum.Coming++
		} else if j.Paid == 0 && fee > 0 {
			sum.Open += fee
			sum.OpenJobs++
			if !slices.Contains(sum.OpenBands, j.Band) {
				sum.OpenBands = append(sum.OpenBands, j.Band)
			}
		}
		if strings.HasPrefix(j.Day, year) && j.Day <= today {
			sum.Year += fee
			sum.YearJobs++
		}
	}
}
