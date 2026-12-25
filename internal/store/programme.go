package store

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

// A committee's programme (J16, S39; DESIGN §10.14c). A buurtfeest
// committee, a student association or a café runs one afternoon or evening
// with several performances, a time schedule and volunteers itself, on
// every server, also one without a Bemiddelaar (band leader's decision, 23
// Dec 2026). It is an evening request in mode 'programma': the same code,
// code group, handover, delete and 90-day purge as a mediated request, the
// same proof of work and limits on the form. Nobody waits for it: the
// committee holds the code, and each band gets only what the committee
// sends it.
//
//   - The schedule (evening_slots): performance slots, the committee's own
//     rows and soundchecks, saved on programme_rev (rule 4: ErrStale).
//   - A slot gets a band four ways: an invitation link for a band the
//     committee knows (/avond/plek/{token}), a band on Akkoord (the same
//     link), Zoek een band voor ons (a mediated request for that slot in
//     the same code group, only when the server has a Bemiddelaar), or only
//     a name ("zelf geregeld", never bevestigd).
//   - On the slot link a band without Akkoord says Ja with a band name and
//     a first name; a lid says Ja for their band: the gig is a voorstel in
//     the band's planner and the band gets a line on the programme's card
//     (evening_asks role gekozen + evening_lines), with the slot's times.
//     Confirming that line makes the gig an optie; when every band line
//     and the committee's own line are confirmed the card is rond, the
//     gigs bevestigd and fees wait in Pot (K58, afterCardChange).
//   - Volunteers (evening_tasks, evening_task_names): tasks with a time
//     window and a number of places, one helpers link where anyone signs
//     up anyone by name; names are deleted at noon the day after.
//   - The draaiboek link: the whole day read-only for the sound person or
//     the café; Uitloop on the day shifts every later row on every page
//     without asking anyone again.
//   - The commissielink: everything in the three tabs and the card's
//     money, never the contact phone, delete, handover or another
//     commissielink.
//
// Who sees what (design §5): a band sees other bands' names only once they
// said yes and never their money (EveningCard.ForBand); volunteers and the
// draaiboek link see no money; the address goes to bands after their Ja,
// volunteers after signing up and the draaiboek link; the committee's
// phone only with share_contact, to bands with a Ja and volunteers with a
// shift.

// Limits (design §5).
const (
	ProgrammeSlotsMax = EveningAskMax // performances
	programmeRowsMax  = 30            // all rows of the schedule
	programmeTasksMax = 30
	programmeNamesMax = 20 // names per task, reserves included
)

// Programme errors.
var (
	ErrNotProgramme = errors.New("not a programme")
	ErrSlotTaken    = errors.New("this slot already has a band")
)

// ProgrammeIn is the committee's form (Programma maken).
type ProgrammeIn struct {
	Kind, Title, Day, Start, End, Place, Town, Region string
	Indoor                                            bool
	Present                                           []string
	Slots                                             int
	Name, Org, Phone, Client                          string
	ShareContact                                      bool
}

// CreateProgramme stores a programme with n empty performance slots and the
// committee's own card line, and returns its code (shown once). typed adds
// it to an existing code (Volgend jaar opnieuw, or a second programme).
// Server-wide limits as SubmitEvening, without needing a mediator.
func (s *Store) CreateProgramme(ctx context.Context, in ProgrammeIn, typed string) (string, int64, error) {
	if in.Slots < 1 || in.Slots > ProgrammeSlotsMax {
		return "", 0, ErrBadChoice
	}
	code := RequestCode()
	owner := HashToken("evening:" + code)
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if typed != "" {
			var ok bool
			if code, ok = CanonRequestCode(typed); !ok {
				return ErrNotFound
			}
			owner = HashToken("evening:" + code)
			if tx.QueryRowContext(ctx, `SELECT 1 FROM evening_requests WHERE owner_hash=? AND expires_at>?`, owner, s.clock()).Scan(new(int)) != nil {
				return ErrNotFound
			}
		}
		var open, day int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_requests WHERE state NOT IN ('rond','afgezegd','afgewezen')`).Scan(&open)
		tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_requests WHERE created_at > ?`, s.clock()-86400).Scan(&day)
		if open >= eveningOpenMax || day >= eveningPerDay {
			return ErrQueueFull
		}
		var err error
		id, err = s.insertProgramme(ctx, tx, owner, in)
		if err != nil {
			return err
		}
		for range in.Slots {
			if _, err := tx.ExecContext(ctx, `INSERT INTO evening_slots(request_id,kind,created_at) VALUES (?,'optreden',?)`, id, s.clock()); err != nil {
				return err
			}
		}
		return nil
	})
	return code, id, err
}

func (s *Store) insertProgramme(ctx context.Context, tx *sql.Tx, owner []byte, in ProgrammeIn) (int64, error) {
	present, _ := json.Marshal(in.Present)
	if in.Present == nil {
		present = []byte("[]")
	}
	expires := s.clock() + eveningTTL
	if t, err := time.ParseInLocation(time.DateOnly, in.Day, time.Local); err == nil {
		expires = t.Unix() + eveningTTL
	}
	_, unique := NewToken()
	now := s.clock()
	res, err := tx.ExecContext(ctx, `INSERT INTO evening_requests(status_hash, owner_hash, mode, state, kind, title, day, start, end_time, has_place, place, town, region, indoor, present,
		bands, name, org, phone, client, share_contact, created_at, expires_at, proposal_at, answer, answer_at, card_rev, mediator_name)
		VALUES (?,?,'programma','afspraken',?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'goed',?,1,'')`,
		unique, owner, in.Kind, in.Title, in.Day, in.Start, in.End, in.Place, in.Town, in.Region, in.Indoor, string(present),
		in.Slots, in.Name, in.Org, in.Phone, in.Client, in.ShareContact, now, expires, now, now)
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	provides := []string{}
	for _, x := range in.Present {
		provides = append(provides, strings.ToLower(label(EveningPresent, x)))
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO evening_lines(request_id, position, party, label, included) VALUES (?,100,'organisator','Commissie',?)`, id, strings.Join(provides, ", "))
	return id, err
}

// ---------- reading ----------

// ProgrammeSlot is one row of the schedule.
type ProgrammeSlot struct {
	ID         int64    `json:"id"`
	Kind       string   `json:"kind"` // optreden | onderdeel | soundcheck
	Label      string   `json:"label"`
	Start      string   `json:"start"`
	End        string   `json:"end"`
	Fee        int64    `json:"fee,omitempty"`
	ForSlot    int64    `json:"for_slot,omitempty"` // a soundcheck's performance
	Band       string   `json:"band,omitempty"`     // the band's name, when the viewer may see it
	State      string   `json:"state"`              // '' | uitgenodigd | ja | kanniet | naam | gezocht | bevestigd | geenantwoord
	By         string   `json:"by,omitempty"`       // who said Ja (first name / member), the committee only
	Workspace  int64    `json:"band_id,omitempty"`
	Line       int64    `json:"line,omitempty"`
	Sought     int64    `json:"sought,omitempty"`
	Order      int      `json:"order,omitempty"` // n-th performance
	Brings     []string `json:"brings,omitempty"`
	Plot       bool     `json:"plot,omitempty"`
	Mine       bool     `json:"mine,omitempty"`
	Link       string   `json:"link,omitempty"` // the slot's invitation token (committee only)
	Removed    int64    `json:"removed_at,omitempty"`
	AnsweredAt int64    `json:"answered_at,omitempty"`
}

// TaskName is a name on a task.
type TaskName struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Via        string `json:"via"` // link | commissie
	Created    int64  `json:"created_at"`
	Reserve    bool   `json:"reserve,omitempty"`
	Me         bool   `json:"me,omitempty"`
	Removed    int64  `json:"removed_at,omitempty"`
	RemovedVia string `json:"removed_via,omitempty"`
	browser    []byte
}

// ProgrammeTask is a volunteer task with its names (the first Places are
// in, the rest reserve and move up when someone leaves).
type ProgrammeTask struct {
	ID      int64      `json:"id"`
	Label   string     `json:"label"`
	Start   string     `json:"start"`
	End     string     `json:"end"`
	Places  int        `json:"places"`
	Info    string     `json:"info"`
	Names   []TaskName `json:"names"`
	Gone    []TaskName `json:"gone,omitempty"` // removed names, the committee's list
	Removed int64      `json:"removed_at,omitempty"`
}

// Taken: names in the task, not reserves.
func (t ProgrammeTask) Taken() int {
	n := 0
	for _, x := range t.Names {
		if !x.Reserve {
			n++
		}
	}
	return n
}

// Programme is the whole programme as the committee sees it; the
// projections below cut it for everyone else.
type Programme struct {
	Request      int64           `json:"request"`
	Kind         string          `json:"kind"`
	Title        string          `json:"title"`
	Day          string          `json:"day"`
	Start        string          `json:"start"`
	End          string          `json:"end"`
	Place        string          `json:"place"`
	Town         string          `json:"town"`
	Region       string          `json:"region,omitempty"`
	Indoor       bool            `json:"indoor"`
	Present      []string        `json:"present"`
	Address      string          `json:"address,omitempty"`
	Name         string          `json:"name,omitempty"`
	Org          string          `json:"org,omitempty"`
	Phone        string          `json:"phone,omitempty"`
	ShareContact bool            `json:"share_contact"`
	Rev          int64           `json:"rev"`
	State        string          `json:"state"`
	Uitloop      int             `json:"uitloop"`
	Slots        []ProgrammeSlot `json:"slots"`
	Tasks        []ProgrammeTask `json:"tasks"`
	Card         *EveningCard    `json:"card,omitempty"`
	Links        map[string]bool `json:"links,omitempty"` // which shared links exist (committee)
	Cancelled    int64           `json:"cancelled_at,omitempty"`
	Deleted      int64           `json:"deleted_at,omitempty"`
	Expires      int64           `json:"expires,omitempty"` // helpers and draaiboek links stop (noon the day after)
}

// IsProgramme reports whether request id is a committee's programme.
func (s *Store) IsProgramme(ctx context.Context, id int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT mode='programma' FROM evening_requests WHERE id=?`, id).Scan(&ok)
	return ok
}

// Programme loads request id as the committee sees it (ErrNotProgramme for a
// mediated request). browser: the helpers page's cookie hash, for Me.
func (s *Store) Programme(ctx context.Context, id int64) (Programme, error) {
	return s.programme(ctx, s.DB, id, nil)
}

func (s *Store) programme(ctx context.Context, q queryer, id int64, browser []byte) (Programme, error) {
	var p Programme
	var mode, present, uitloopDay string
	err := q.QueryRowContext(ctx, `SELECT id, mode, kind, title, day, start, end_time, place, town, region, indoor, present, venue_address, name, org, phone, share_contact,
		programme_rev, state, uitloop, uitloop_day, coalesce(cancelled_at,0), coalesce(deleted_at,0) FROM evening_requests WHERE id=?`, id).
		Scan(&p.Request, &mode, &p.Kind, &p.Title, &p.Day, &p.Start, &p.End, &p.Place, &p.Town, &p.Region, &p.Indoor, &present, &p.Address, &p.Name, &p.Org, &p.Phone, &p.ShareContact,
			&p.Rev, &p.State, &p.Uitloop, &uitloopDay, &p.Cancelled, &p.Deleted)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, err
	}
	if mode != "programma" {
		return p, ErrNotProgramme
	}
	json.Unmarshal([]byte(present), &p.Present)
	if p.Present == nil {
		p.Present = []string{}
	}
	if p.Title == "" {
		p.Title = strings.TrimSpace(EveningKindLabel(p.Kind) + " " + p.Town)
	}
	if uitloopDay != s.today() {
		p.Uitloop = 0 // Uitloop is for the day only
	}
	p.Expires = CrewExpiry(p.Day)
	if p.Slots, err = s.programmeSlots(ctx, q, p); err != nil {
		return p, err
	}
	if p.Tasks, err = s.programmeTasks(ctx, q, id, browser, p.Expires); err != nil {
		return p, err
	}
	if c, err := s.eveningCard(ctx, q, id); err == nil {
		p.Card = &c
		for i, sl := range p.Slots {
			for _, l := range c.Lines {
				if sl.Line != 0 && l.ID == sl.Line {
					p.Slots[i].Brings, p.Slots[i].Plot = l.Brings, l.Plot
					switch {
					case l.Cancelled != 0:
						p.Slots[i].State = "kanniet"
					case l.Confirmed != 0:
						p.Slots[i].State = "bevestigd"
					}
				}
			}
		}
	}
	p.Links = map[string]bool{}
	rows, err := q.QueryContext(ctx, `SELECT kind FROM evening_links WHERE request_id=? AND revoked_at IS NULL AND kind<>'plek'`, id)
	if err != nil {
		return p, err
	}
	for rows.Next() {
		var k string
		rows.Scan(&k)
		p.Links[k] = true
	}
	rows.Close()
	return p, rows.Err()
}

// clockAt: HH:MM of a minute count (wraps at midnight).
func clockAt(m int) string {
	m = ((m % 1440) + 1440) % 1440
	return fmt.Sprintf("%02d:%02d", m/60, m%60)
}

// dayMin: a time's minute on the programme's day, overnight-safe: a time
// before the programme's start (by more than its soundchecks could be)
// belongs after midnight.
func dayMin(start, t string) int {
	m, s := clockMin(t), clockMin(start)
	if m < 0 {
		return 1 << 20
	}
	if s >= 0 && m < s-6*60 {
		m += 1440
	}
	return m
}

func (s *Store) programmeSlots(ctx context.Context, q queryer, p Programme) ([]ProgrammeSlot, error) {
	rows, err := q.QueryContext(ctx, `SELECT s.id, s.kind, s.label, s.start, s.end_time, s.fee, coalesce(s.for_slot,0), s.band, s.state, s.answered_by, coalesce(s.answered_at,0),
		coalesce(s.workspace_id,0), coalesce(s.line_id,0), coalesce(s.sought,0), coalesce(s.removed_at,0), coalesce(w.name,'')
		FROM evening_slots s LEFT JOIN workspaces w ON w.id=s.workspace_id WHERE s.request_id=? ORDER BY s.id`, p.Request)
	if err != nil {
		return nil, err
	}
	out := []ProgrammeSlot{}
	for rows.Next() {
		var x ProgrammeSlot
		var wsName string
		if err := rows.Scan(&x.ID, &x.Kind, &x.Label, &x.Start, &x.End, &x.Fee, &x.ForSlot, &x.Band, &x.State, &x.By, &x.AnsweredAt, &x.Workspace, &x.Line, &x.Sought, &x.Removed, &wsName); err != nil {
			rows.Close()
			return nil, err
		}
		if x.Workspace != 0 && wsName != "" {
			x.Band = wsName
		}
		out = append(out, x)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// A slot handed to a mediator shows the band the mediator found, once
	// its line is on that request's card.
	for i, x := range out {
		if x.State != "gezocht" || x.Sought == 0 {
			continue
		}
		var name string
		var confirmed, cancelled int64
		if q.QueryRowContext(ctx, `SELECT label, coalesce(confirmed_at,0), coalesce(cancelled_at,0) FROM evening_lines WHERE request_id=? AND party='band' ORDER BY cancelled_at IS NOT NULL, id LIMIT 1`, x.Sought).
			Scan(&name, &confirmed, &cancelled) == nil && cancelled == 0 {
			out[i].Band = name
			out[i].State = "ja"
			if confirmed != 0 {
				out[i].State = "bevestigd"
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return dayMin(p.Start, out[i].Start) < dayMin(p.Start, out[j].Start) })
	n := 0
	for i := range out {
		if out[i].Kind == "optreden" && out[i].Removed == 0 {
			n++
			out[i].Order = n
		}
		// On the day an invitation nobody answered reads Geen antwoord.
		if out[i].State == "uitgenodigd" && p.Day <= s.today() {
			out[i].State = "geenantwoord"
		}
	}
	return out, nil
}

func (s *Store) programmeTasks(ctx context.Context, q queryer, id int64, browser []byte, expires int64) ([]ProgrammeTask, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, label, start, end_time, places, info, coalesce(removed_at,0) FROM evening_tasks WHERE request_id=? ORDER BY id`, id)
	if err != nil {
		return nil, err
	}
	out := []ProgrammeTask{}
	for rows.Next() {
		var t ProgrammeTask
		if err := rows.Scan(&t.ID, &t.Label, &t.Start, &t.End, &t.Places, &t.Info, &t.Removed); err != nil {
			rows.Close()
			return nil, err
		}
		t.Names = []TaskName{}
		out = append(out, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	gone := expires <= s.clock() // names are deleted at noon the day after
	for i := range out {
		if gone {
			continue
		}
		nr, err := q.QueryContext(ctx, `SELECT id, name, via, created_at, coalesce(removed_at,0), removed_via, browser FROM evening_task_names WHERE task_id=? ORDER BY created_at, id`, out[i].ID)
		if err != nil {
			return nil, err
		}
		in := 0
		for nr.Next() {
			var x TaskName
			if err := nr.Scan(&x.ID, &x.Name, &x.Via, &x.Created, &x.Removed, &x.RemovedVia, &x.browser); err != nil {
				nr.Close()
				return nil, err
			}
			x.Me = browser != nil && x.browser != nil && string(x.browser) == string(browser)
			if x.Removed != 0 {
				out[i].Gone = append(out[i].Gone, x)
				continue
			}
			in++
			x.Reserve = in > out[i].Places
			out[i].Names = append(out[i].Names, x)
		}
		nr.Close()
		if err := nr.Err(); err != nil {
			return nil, err
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return clockMin(out[i].Start) < clockMin(out[j].Start) })
	return out, nil
}

// ---------- projections ----------

// saidYes: the slot's band may be named to the other bands, volunteers and
// the draaiboek link (design §5: other bands' names once they said yes).
func saidYes(state string) bool {
	return state == "ja" || state == "bevestigd" || state == "naam"
}

// active: the rows still on the schedule.
func (p Programme) active() []ProgrammeSlot {
	out := []ProgrammeSlot{}
	for _, x := range p.Slots {
		if x.Removed == 0 {
			out = append(out, x)
		}
	}
	return out
}

// ForCommittee: owner sees everything; a commissielink (owner false) never
// the contact phone.
func (p Programme) ForCommittee(owner bool) Programme {
	if !owner {
		p.Phone = ""
	}
	return p
}

// Public: what every link holder outside the committee sees: rows and
// times, the bands that said yes, no money, contacts or member names, no
// address unless shown below, no tasks' removed names.
func (p Programme) public() Programme {
	out := p
	// The organisation's name stays: it is what a band or helper recognises.
	out.Name, out.Phone, out.Address, out.Region, out.Card, out.Links = "", "", "", "", nil, nil
	out.Slots = []ProgrammeSlot{}
	for _, x := range p.active() {
		x.Fee, x.By, x.Link, x.Sought, x.Line, x.AnsweredAt = 0, "", "", 0, 0, 0
		if !saidYes(x.State) {
			x.Band, x.Brings, x.Plot = "", nil, false
		}
		if x.State != "bevestigd" {
			x.State = map[bool]string{true: "ja", false: ""}[saidYes(x.State)]
		}
		x.Workspace = 0
		out.Slots = append(out.Slots, x)
	}
	return out
}

// ForDraaiboek: the read-only link for the sound person or the café: all
// rows, bands that said yes with what they bring, the volunteers' names,
// the address and the committee's name, never money or a phone.
func (p Programme) ForDraaiboek() Programme {
	out := p.public()
	out.Address, out.Name = p.Address, p.Name
	out.Tasks = []ProgrammeTask{}
	for _, t := range p.Tasks {
		if t.Removed == 0 {
			t.Gone = nil
			out.Tasks = append(out.Tasks, t)
		}
	}
	return out
}

// ForHelpers: the helpers link: rows and times, tasks and names; the
// address and the contact only once this browser has a shift (and the
// contact only with share_contact).
func (p Programme) ForHelpers() Programme {
	out := p.ForDraaiboek()
	signed := false
	for _, t := range out.Tasks {
		for _, n := range t.Names {
			signed = signed || n.Me
		}
	}
	if !signed {
		out.Address, out.Name = "", ""
	}
	if signed && p.ShareContact {
		out.Name, out.Phone = p.Name, p.Phone
	} else {
		out.Name = ""
	}
	for i := range out.Slots {
		out.Slots[i].Brings, out.Slots[i].Plot = nil, false
	}
	return out
}

// ForSlot: the slot link: the programme without other bands' names until
// they said yes; this slot's fee; the address and the committee's phone
// only after this slot's Ja (the phone with share_contact).
func (p Programme) ForSlot(slot int64) Programme {
	out := p.public()
	out.Tasks = nil
	var mine ProgrammeSlot
	for _, x := range p.Slots {
		if x.ID == slot {
			mine = x
		}
	}
	for i := range out.Slots {
		out.Slots[i].Brings, out.Slots[i].Plot = nil, false
		if out.Slots[i].ID == slot {
			out.Slots[i].Mine, out.Slots[i].Fee, out.Slots[i].Band, out.Slots[i].State = true, mine.Fee, mine.Band, mine.State
		}
	}
	yes := saidYes(mine.State)
	if yes {
		out.Address = p.Address
	}
	if p.ShareContact {
		out.Name = p.Name
		if yes {
			out.Phone = p.Phone
		}
	}
	return out
}

// ForBand: the programme block on a band's afspraak page: every row, other
// bands once they said yes with their Neemt mee, the band's own slot and
// soundcheck; money only on the band's own line (the card's ForBand).
func (p Programme) ForBand(ws int64) Programme {
	out := p.public()
	out.Tasks = nil
	out.Address = p.Address
	for i, x := range out.Slots {
		for _, y := range p.Slots {
			if y.ID == x.ID && y.Workspace == ws && ws != 0 {
				out.Slots[i].Mine, out.Slots[i].Fee = true, y.Fee // only its own money
			}
		}
	}
	if p.ShareContact {
		out.Name, out.Phone = p.Name, p.Phone
	}
	return out
}

// ---------- the committee's edits ----------

// SlotEdit: a row added or changed. ID 0 adds one of Kind.
type SlotEdit struct {
	ID    int64   `json:"id"`
	Kind  string  `json:"kind"`
	Label *string `json:"label"`
	Start *string `json:"start"`
	End   *string `json:"end"`
	Fee   *int64  `json:"fee"`
}

// programmeTx runs f on the programme's current revision and bumps it.
func (s *Store) programmeTx(ctx context.Context, id, baseRev int64, f func(tx *sql.Tx, p Programme) error) (Programme, error) {
	var stale bool
	err := s.tx(ctx, func(tx *sql.Tx) error {
		p, err := s.programme(ctx, tx, id, nil)
		if err != nil {
			return err
		}
		if p.Rev != baseRev {
			stale = true
			return ErrStale
		}
		if p.Cancelled != 0 || p.Deleted != 0 {
			return ErrEveningState
		}
		if err := f(tx, p); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id)
		return err
	})
	p, _ := s.Programme(ctx, id)
	if stale {
		return p, ErrStale
	}
	return p, err
}

// changes collects what an edit did to bands' gigs, for notices after the
// transaction.
type programmeChanges struct {
	gigs []programmeGig
}

type programmeGig struct {
	ws  int64
	gig Event
}

// SaveSlot adds or changes a row. A changed time of a slot whose band has a
// card line clears only that line's confirmation (UpdateLine's rule) and
// moves the band's gig; the members get the change notice without the fee.
// It returns the members notified.
func (s *Store) SaveSlot(ctx context.Context, id, baseRev int64, e SlotEdit) (Programme, []int64, error) {
	var ch programmeChanges
	p, err := s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		for _, t := range []*string{e.Start, e.End} {
			if t != nil && *t != "" && clockMin(*t) < 0 {
				return ErrBadChoice
			}
		}
		if e.Fee != nil && (*e.Fee < 0 || *e.Fee > 10_000_000) {
			return ErrBadChoice
		}
		if e.ID == 0 {
			if e.Kind != "optreden" && e.Kind != "onderdeel" && e.Kind != "soundcheck" {
				return ErrBadChoice
			}
			if len(p.active()) >= programmeRowsMax || e.Kind == "optreden" && countKind(p, "optreden") >= ProgrammeSlotsMax {
				return ErrAskLimit
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO evening_slots(request_id,kind,label,start,end_time,fee,created_at) VALUES (?,?,?,?,?,?,?)`,
				id, e.Kind, deref(e.Label), deref(e.Start), deref(e.End), derefInt(e.Fee), s.clock())
			return err
		}
		i := slices.IndexFunc(p.Slots, func(x ProgrammeSlot) bool { return x.ID == e.ID && x.Removed == 0 })
		if i < 0 {
			return ErrNotFound
		}
		old := p.Slots[i]
		nw := old
		if e.Label != nil {
			nw.Label = *e.Label
		}
		if e.Start != nil {
			nw.Start = *e.Start
		}
		if e.End != nil {
			nw.End = *e.End
		}
		if e.Fee != nil {
			nw.Fee = *e.Fee
		}
		return s.writeSlot(ctx, tx, p, old, nw, &ch)
	})
	return p, s.notifyGigs(ctx, ch), err
}

func countKind(p Programme, kind string) int {
	n := 0
	for _, x := range p.active() {
		if x.Kind == kind {
			n++
		}
	}
	return n
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func derefInt(p *int64) int64 {
	if p == nil {
		return 0
	}
	return *p
}

// writeSlot saves a row; a band line follows its times (confirmation cleared).
func (s *Store) writeSlot(ctx context.Context, tx *sql.Tx, p Programme, old, nw ProgrammeSlot, ch *programmeChanges) error {
	if _, err := tx.ExecContext(ctx, `UPDATE evening_slots SET label=?, start=?, end_time=?, fee=? WHERE id=? AND request_id=?`, nw.Label, nw.Start, nw.End, nw.Fee, nw.ID, p.Request); err != nil {
		return err
	}
	if old.Line == 0 || old.Start == nw.Start && old.End == nw.End {
		return nil
	}
	var cancelled sql.NullInt64
	tx.QueryRowContext(ctx, `SELECT cancelled_at FROM evening_lines WHERE id=?`, old.Line).Scan(&cancelled)
	if cancelled.Valid {
		return nil
	}
	var diffs []string
	if old.Start != nw.Start {
		diffs = append(diffs, fmt.Sprintf("Begin %s → %s", orDash(old.Start), orDash(nw.Start)))
	}
	if old.End != nw.End {
		diffs = append(diffs, fmt.Sprintf("Eind %s → %s", orDash(old.End), orDash(nw.End)))
	}
	if _, err := tx.ExecContext(ctx, `UPDATE evening_lines SET set_start=?, set_end=?, confirmed_at=NULL, confirmed_by='', changed=? WHERE id=?`, nw.Start, nw.End, strings.Join(diffs, "; "), old.Line); err != nil {
		return err
	}
	gig, err := applyGigLine(ctx, tx, p.Request, old.Workspace, old.Start, nw.Start, false)
	if err != nil {
		return err
	}
	if gig.ID != 0 {
		ch.gigs = append(ch.gigs, programmeGig{old.Workspace, gig})
	}
	return s.afterCardChange(ctx, tx, p.Request)
}

func (s *Store) notifyGigs(ctx context.Context, ch programmeChanges) []int64 {
	var out []int64
	for _, g := range ch.gigs {
		out = append(out, s.NotifyEventChange(ctx, Member{Workspace: Workspace{ID: g.ws}}, g.gig, "changed", nil)...)
	}
	return out
}

// RemoveSlot takes a row off the schedule (Ongedaan maken: RestoreSlot). A
// slot whose band said yes with an account keeps its line: the band cancels
// it (Afzeggen) or the committee asks another band first.
func (s *Store) RemoveSlot(ctx context.Context, id, baseRev, slot int64, restore bool) (Programme, error) {
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		i := slices.IndexFunc(p.Slots, func(x ProgrammeSlot) bool { return x.ID == slot })
		if i < 0 {
			return ErrNotFound
		}
		x := p.Slots[i]
		if !restore && x.Line != 0 && x.State != "kanniet" {
			return ErrSlotTaken
		}
		var at any
		if !restore {
			at = s.clock()
		} else if x.Kind == "optreden" && countKind(p, "optreden") >= ProgrammeSlotsMax {
			return ErrAskLimit
		}
		_, err := tx.ExecContext(ctx, `UPDATE evening_slots SET removed_at=? WHERE id=? AND request_id=?`, at, slot, id)
		return err
	})
}

// DistributeSlots: Tijden verdelen. The performances share the time from
// Begin to Einde evenly, with changeover minutes between them (the
// committee picks 10, 15, 20 or 30; nothing is preselected).
func (s *Store) DistributeSlots(ctx context.Context, id, baseRev int64, changeover int) (Programme, []int64, error) {
	var ch programmeChanges
	p, err := s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		if changeover < 0 || changeover > 120 {
			return ErrBadChoice
		}
		var sets []ProgrammeSlot
		for _, x := range p.active() {
			if x.Kind == "optreden" {
				sets = append(sets, x)
			}
		}
		b, e := clockMin(p.Start), clockMin(p.End)
		if e <= b {
			e += 1440
		}
		n := len(sets)
		if n == 0 {
			return ErrBadChoice
		}
		each := (e - b - (n-1)*changeover) / n
		if each < 10 {
			return ErrBadChoice
		}
		at := b
		for _, x := range sets {
			nw := x
			nw.Start, nw.End = clockAt(at), clockAt(at+each)
			if err := s.writeSlot(ctx, tx, p, x, nw, &ch); err != nil {
				return err
			}
			at += each + changeover
		}
		return nil
	})
	return p, s.notifyGigs(ctx, ch), err
}

// ShiftAfter: Alles erna opschuiven. Every row that starts at or after the
// given row's start (soundchecks before Begin stay) moves by delta minutes.
func (s *Store) ShiftAfter(ctx context.Context, id, baseRev, slot int64, delta int) (Programme, []int64, error) {
	var ch programmeChanges
	p, err := s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		if delta == 0 || delta < -600 || delta > 600 {
			return ErrBadChoice
		}
		i := slices.IndexFunc(p.Slots, func(x ProgrammeSlot) bool { return x.ID == slot && x.Removed == 0 })
		if i < 0 {
			return ErrNotFound
		}
		// The row was just moved by delta: everything that came after it
		// before the move follows (its old start), also a row the move passed.
		from := dayMin(p.Start, p.Slots[i].Start) - delta
		for _, x := range p.active() {
			if x.ID == slot || x.Kind == "soundcheck" || x.Start == "" || dayMin(p.Start, x.Start) < from {
				continue
			}
			nw := x
			nw.Start = clockAt(clockMin(x.Start) + delta)
			if x.End != "" {
				nw.End = clockAt(clockMin(x.End) + delta)
			}
			if err := s.writeSlot(ctx, tx, p, x, nw, &ch); err != nil {
				return err
			}
		}
		return nil
	})
	return p, s.notifyGigs(ctx, ch), err
}

// AddSoundchecks: + Soundcheck. One row per performance before Begin, in
// reverse running order (the last band first), each minutes long; existing
// soundcheck rows are replaced.
func (s *Store) AddSoundchecks(ctx context.Context, id, baseRev int64, minutes int) (Programme, error) {
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		if minutes < 5 || minutes > 90 {
			return ErrBadChoice
		}
		var sets []ProgrammeSlot
		for _, x := range p.active() {
			if x.Kind == "optreden" {
				sets = append(sets, x)
			}
		}
		if len(sets) == 0 || len(p.active())-countKind(p, "soundcheck")+len(sets) > programmeRowsMax {
			return ErrBadChoice
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM evening_slots WHERE request_id=? AND kind='soundcheck'`, id); err != nil {
			return err
		}
		at := clockMin(p.Start) - minutes*len(sets)
		for i := len(sets) - 1; i >= 0; i-- {
			if _, err := tx.ExecContext(ctx, `INSERT INTO evening_slots(request_id,kind,start,end_time,for_slot,created_at) VALUES (?,'soundcheck',?,?,?,?)`,
				id, clockAt(at), clockAt(at+minutes), sets[i].ID, s.clock()); err != nil {
				return err
			}
			at += minutes
		}
		return nil
	})
}

// SlotBand: the committee fills a slot. how: uitgenodigd (Een band die we
// kennen, or a band on Akkoord: the slot link), naam (Alleen een naam,
// "zelf geregeld"), open (Andere band vragen: the slot is open again and
// its old link dies).
func (s *Store) SlotBand(ctx context.Context, id, baseRev, slot int64, how, band string) (Programme, error) {
	s.MailSecret(ctx) // made once, outside the transaction that signs the link
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		i := slices.IndexFunc(p.Slots, func(x ProgrammeSlot) bool { return x.ID == slot && x.Removed == 0 && x.Kind == "optreden" })
		if i < 0 {
			return ErrNotFound
		}
		x := p.Slots[i]
		taken := x.Line != 0 && x.State != "kanniet" || x.State == "gezocht" && x.Sought != 0
		switch how {
		case "uitgenodigd", "naam":
			if taken || x.State == "ja" {
				return ErrSlotTaken
			}
			if band == "" {
				return ErrBadChoice
			}
			if _, err := tx.ExecContext(ctx, `UPDATE evening_slots SET band=?, state=?, answered_by='', answered_at=NULL, workspace_id=NULL, line_id=NULL WHERE id=?`, band, how, slot); err != nil {
				return err
			}
			if how == "uitgenodigd" {
				return s.renewLink(ctx, tx, id, "plek", slot)
			}
			return s.revokeLinks(ctx, tx, id, "plek", slot)
		case "open":
			if taken {
				return ErrSlotTaken
			}
			if _, err := tx.ExecContext(ctx, `UPDATE evening_slots SET band='', state='', answered_by='', answered_at=NULL, workspace_id=NULL, line_id=NULL, sought=NULL WHERE id=?`, slot); err != nil {
				return err
			}
			return s.revokeLinks(ctx, tx, id, "plek", slot)
		}
		return ErrBadChoice
	})
}

// SeekBand: Zoek een band voor ons. Only with a Bemiddelaar on the server:
// the slot becomes a mediated request in the same code group, with the
// slot's time and the programme's what and where; the mediator sees only
// that (K58 works as today).
func (s *Store) SeekBand(ctx context.Context, id, baseRev, slot int64) (Programme, error) {
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		var mediator bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE mediator_at IS NOT NULL AND deleted_at IS NULL)`).Scan(&mediator)
		if !mediator {
			return ErrNoMediator
		}
		i := slices.IndexFunc(p.Slots, func(x ProgrammeSlot) bool { return x.ID == slot && x.Removed == 0 && x.Kind == "optreden" })
		if i < 0 {
			return ErrNotFound
		}
		x := p.Slots[i]
		if x.State != "" && x.State != "kanniet" && x.State != "geenantwoord" && x.State != "uitgenodigd" || x.Line != 0 && x.State != "kanniet" {
			return ErrSlotTaken
		}
		if x.Start == "" || x.End == "" {
			return ErrBadChoice
		}
		var owner []byte
		var phone, name, org, client, present string
		var expires int64
		tx.QueryRowContext(ctx, `SELECT owner_hash, name, org, phone, client, present, expires_at FROM evening_requests WHERE id=?`, id).Scan(&owner, &name, &org, &phone, &client, &present, &expires)
		_, unique := NewToken()
		res, err := tx.ExecContext(ctx, `INSERT INTO evening_requests(status_hash, owner_hash, kind, day, start, end_time, has_place, place, town, region, indoor, present, bands, wishes,
			name, org, phone, via, client, created_at, expires_at) VALUES (?,?,?,?,?,?,1,?,?,?,?,?,1,?,?,?,?,'programma',?,?,?)`,
			unique, owner, p.Kind, p.Day, x.Start, x.End, p.Place, p.Town, p.Region, p.Indoor, present, "Programma: "+p.Title+fmt.Sprintf(", optreden %d", x.Order),
			name, org, phone, client, s.clock(), expires)
		if err != nil {
			return err
		}
		req, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE evening_slots SET state='gezocht', sought=?, band='', answered_by='', workspace_id=NULL, line_id=NULL WHERE id=?`, req, slot); err != nil {
			return err
		}
		return s.revokeLinks(ctx, tx, id, "plek", slot)
	})
}

// ProgrammeContact: the place's address and meeting point, the programme's
// name and the share tick (owner only for the tick: it shares the phone).
func (s *Store) ProgrammeContact(ctx context.Context, id, baseRev int64, title, address *string, share *bool) (Programme, error) {
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		_, err := tx.ExecContext(ctx, `UPDATE evening_requests SET title=coalesce(?,title), venue_address=coalesce(?,venue_address), share_contact=coalesce(?,share_contact) WHERE id=?`,
			title, address, share, id)
		return err
	})
}

// ---------- tasks ----------

// TaskEdit: a task added (ID 0) or changed.
type TaskEdit struct {
	ID     int64  `json:"id"`
	Label  string `json:"label"`
	Start  string `json:"start"`
	End    string `json:"end"`
	Places int    `json:"places"`
	Info   string `json:"info"`
}

// SaveTask adds or changes a volunteer task.
func (s *Store) SaveTask(ctx context.Context, id, baseRev int64, t TaskEdit) (Programme, error) {
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		if t.Label == "" || t.Places < 1 || t.Places > programmeNamesMax || t.Start != "" && clockMin(t.Start) < 0 || t.End != "" && clockMin(t.End) < 0 {
			return ErrBadChoice
		}
		if t.ID == 0 {
			n := 0
			for _, x := range p.Tasks {
				if x.Removed == 0 {
					n++
				}
			}
			if n >= programmeTasksMax {
				return ErrAskLimit
			}
			_, err := tx.ExecContext(ctx, `INSERT INTO evening_tasks(request_id,label,start,end_time,places,info,created_at) VALUES (?,?,?,?,?,?,?)`, id, t.Label, t.Start, t.End, t.Places, t.Info, s.clock())
			return err
		}
		res, err := tx.ExecContext(ctx, `UPDATE evening_tasks SET label=?, start=?, end_time=?, places=?, info=? WHERE id=? AND request_id=? AND removed_at IS NULL`, t.Label, t.Start, t.End, t.Places, t.Info, t.ID, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// RemoveTask takes a task off (restore: Ongedaan maken).
func (s *Store) RemoveTask(ctx context.Context, id, baseRev, task int64, restore bool) (Programme, error) {
	return s.programmeTx(ctx, id, baseRev, func(tx *sql.Tx, p Programme) error {
		var at any
		if !restore {
			at = s.clock()
		}
		res, err := tx.ExecContext(ctx, `UPDATE evening_tasks SET removed_at=? WHERE id=? AND request_id=?`, at, task, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// AddTaskName puts a name on a task: by the committee (via commissie) or
// on the helpers link (via link, browser: the cookie's hash). A full task
// takes the name as a reserve. Not after the names were deleted.
func (s *Store) AddTaskName(ctx context.Context, id, task int64, name, via string, browser []byte) (int64, error) {
	var nid int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var day string
		var removed sql.NullInt64
		if err := tx.QueryRowContext(ctx, `SELECT r.day, t.removed_at FROM evening_tasks t JOIN evening_requests r ON r.id=t.request_id
			WHERE t.id=? AND r.id=? AND r.mode='programma' AND r.deleted_at IS NULL AND r.cancelled_at IS NULL`, task, id).Scan(&day, &removed); err != nil || removed.Valid {
			return ErrNotFound
		}
		if CrewExpiry(day) <= s.clock() {
			return ErrNotFound
		}
		var n int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM evening_task_names WHERE task_id=? AND removed_at IS NULL`, task).Scan(&n)
		if n >= programmeNamesMax {
			return ErrAskLimit
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO evening_task_names(task_id,name,via,browser,created_at) VALUES (?,?,?,?,?)`, task, name, via, browser, s.clock())
		if err != nil {
			return err
		}
		nid, _ = res.LastInsertId()
		_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id)
		return err
	})
	return nid, err
}

// RemoveTaskName takes a name off (anyone with the link, or the committee);
// restore puts it back (Ongedaan maken) at its old place in the order.
func (s *Store) RemoveTaskName(ctx context.Context, id, nameID int64, via string, restore bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var day string
		if err := tx.QueryRowContext(ctx, `SELECT r.day FROM evening_task_names n JOIN evening_tasks t ON t.id=n.task_id JOIN evening_requests r ON r.id=t.request_id
			WHERE n.id=? AND r.id=? AND r.deleted_at IS NULL`, nameID, id).Scan(&day); err != nil || CrewExpiry(day) <= s.clock() {
			return ErrNotFound
		}
		q := `UPDATE evening_task_names SET removed_at=?, removed_via=? WHERE id=? AND removed_at IS NULL`
		args := []any{s.clock(), via, nameID}
		if restore {
			q, args = `UPDATE evening_task_names SET removed_at=NULL, removed_via='' WHERE id=? AND removed_at IS NOT NULL`, []any{nameID}
		}
		res, err := tx.ExecContext(ctx, q, args...)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		_, err = tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id)
		return err
	})
}

// ---------- the day ----------

// SetUitloop: on the programme's day only, the minutes every later row
// slips (0: Weer op schema). Not a revision of the agreed times: nobody
// confirms again, and it resets itself the next day.
func (s *Store) SetUitloop(ctx context.Context, id int64, minutes int) error {
	if minutes < 0 || minutes > 600 {
		return ErrBadChoice
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE evening_requests SET uitloop=?, uitloop_day=?, programme_rev=programme_rev+1 WHERE id=? AND mode='programma' AND day=? AND deleted_at IS NULL AND cancelled_at IS NULL`,
		minutes, s.today(), id, s.today())
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrEveningState
	}
	return nil
}

// ---------- links ----------

func (s *Store) programmeToken(ctx context.Context, link, gen int64) string {
	mac := s.MailMAC(ctx, "avond:"+strconv.FormatInt(link, 10)+":"+strconv.FormatInt(gen, 10))
	return base64.RawURLEncoding.EncodeToString(mac[:18])
}

// renewLink makes the link of kind (for a slot: that slot's) or replaces
// it with a new generation, so an old copy stops working.
func (s *Store) renewLink(ctx context.Context, tx *sql.Tx, id int64, kind string, slot int64) error {
	var link, gen int64
	err := tx.QueryRowContext(ctx, `SELECT id, gen FROM evening_links WHERE request_id=? AND kind=? AND coalesce(slot_id,0)=?`, id, kind, slot).Scan(&link, &gen)
	if errors.Is(err, sql.ErrNoRows) {
		res, err := tx.ExecContext(ctx, `INSERT INTO evening_links(request_id,kind,slot_id,gen,token_hash,created_at) VALUES (?,?,?,1,randomblob(32),?)`, id, kind, nullable(slot), s.clock())
		if err != nil {
			return err
		}
		link, _ = res.LastInsertId()
		gen = 0
	} else if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE evening_links SET gen=?, token_hash=?, revoked_at=NULL, created_at=? WHERE id=?`, gen+1, HashToken(s.programmeToken(ctx, link, gen+1)), s.clock(), link)
	return err
}

func (s *Store) revokeLinks(ctx context.Context, tx *sql.Tx, id int64, kind string, slot int64) error {
	_, err := tx.ExecContext(ctx, `UPDATE evening_links SET revoked_at=? WHERE request_id=? AND kind=? AND coalesce(slot_id,0)=? AND revoked_at IS NULL`, s.clock(), id, kind, slot)
	return err
}

// ProgrammeLink returns the token of a link of kind (helpen, draaiboek,
// commissie; plek with slot), making it when there is none (create) or a
// fresh one when renew. "" when there is none and create is false.
func (s *Store) ProgrammeLink(ctx context.Context, id int64, kind string, slot int64, create, renew bool) (string, error) {
	if !slices.Contains([]string{"plek", "helpen", "draaiboek", "commissie"}, kind) || (kind == "plek") != (slot != 0) {
		return "", ErrBadChoice
	}
	var link, gen int64
	var revoked sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT id, gen, revoked_at FROM evening_links WHERE request_id=? AND kind=? AND coalesce(slot_id,0)=?`, id, kind, slot).Scan(&link, &gen, &revoked)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	if errors.Is(err, sql.ErrNoRows) || revoked.Valid || renew {
		if !create && !renew {
			return "", nil
		}
		s.MailSecret(ctx) // made once, outside the transaction that signs the link
		if err := s.tx(ctx, func(tx *sql.Tx) error {
			if err := s.renewLink(ctx, tx, id, kind, slot); err != nil {
				return err
			}
			_, err := tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id)
			return err
		}); err != nil {
			return "", err
		}
		return s.ProgrammeLink(ctx, id, kind, slot, false, false)
	}
	return s.programmeToken(ctx, link, gen), nil
}

// RevokeProgrammeLink: Intrekken.
func (s *Store) RevokeProgrammeLink(ctx context.Context, id int64, kind string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.revokeLinks(ctx, tx, id, kind, 0); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id)
		return err
	})
}

// ProgrammeByToken resolves a programme link: the programme, the link's
// kind and its slot. Dead: revoked or replaced; the programme deleted or
// cancelled; a slot, helpers or draaiboek link after noon the day after; a
// commissielink when the code expired.
func (s *Store) ProgrammeByToken(ctx context.Context, token string) (int64, string, int64, error) {
	if token == "" || len(token) > 64 {
		return 0, "", 0, ErrNotFound
	}
	var id, slot, expires, deleted int64
	var kind, day string
	err := s.DB.QueryRowContext(ctx, `SELECT l.request_id, l.kind, coalesce(l.slot_id,0), r.day, r.expires_at, coalesce(r.deleted_at,0)+coalesce(r.cancelled_at,0)
		FROM evening_links l JOIN evening_requests r ON r.id=l.request_id WHERE l.token_hash=? AND l.revoked_at IS NULL AND r.mode='programma'`, HashToken(token)).
		Scan(&id, &kind, &slot, &day, &expires, &deleted)
	if err != nil || deleted != 0 || expires <= s.clock() {
		return 0, "", 0, ErrNotFound
	}
	if kind != "commissie" && CrewExpiry(day) <= s.clock() {
		return 0, "", 0, ErrNotFound
	}
	if kind == "plek" {
		var removed sql.NullInt64
		if s.DB.QueryRowContext(ctx, `SELECT removed_at FROM evening_slots WHERE id=?`, slot).Scan(&removed) != nil || removed.Valid {
			return 0, "", 0, ErrNotFound
		}
	}
	return id, kind, slot, nil
}

// ProgrammeView: the programme for a link's holder, cut to what they see;
// browser is the helpers page's cookie hash.
func (s *Store) ProgrammeView(ctx context.Context, id int64, browser []byte) (Programme, error) {
	return s.programme(ctx, s.DB, id, browser)
}

// ---------- the band's answer ----------

// AnswerSlot: a band without Akkoord answers on the slot link: Ja with a
// band name and a first name ("Ja (via de link, Henk)", never bevestigd),
// Kunnen niet (the link stops), or Toch niet after a Ja.
func (s *Store) AnswerSlot(ctx context.Context, id, slot int64, answer, band, name string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var state string
		var line sql.NullInt64
		if err := tx.QueryRowContext(ctx, `SELECT state, line_id FROM evening_slots WHERE id=? AND request_id=? AND removed_at IS NULL AND kind='optreden'`, slot, id).Scan(&state, &line); err != nil {
			return ErrNotFound
		}
		if line.Valid {
			return ErrSlotTaken // a band on Akkoord answers on its own afspraak page
		}
		switch {
		case answer == "ja" && (state == "uitgenodigd" || state == "") && band != "" && name != "":
			_, err := tx.ExecContext(ctx, `UPDATE evening_slots SET state='ja', band=?, answered_by=?, answered_at=? WHERE id=?`, band, name, s.clock(), slot)
			if err != nil {
				return err
			}
		case answer == "nee" && (state == "uitgenodigd" || state == "" || state == "ja"):
			if _, err := tx.ExecContext(ctx, `UPDATE evening_slots SET state='kanniet', answered_at=? WHERE id=?`, s.clock(), slot); err != nil {
				return err
			}
			if err := s.revokeLinks(ctx, tx, id, "plek", slot); err != nil {
				return err
			}
		default:
			return ErrEveningState
		}
		_, err := tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id)
		return err
	})
}

// AcceptSlot: a lid says Ja for their band on the slot link. The gig is a
// voorstel in the band's planner at once (marked Programma), the band gets
// a line on the programme's card with the slot's times and fee, and the lid
// is its aanspreekpunt (phone only when given).
func (s *Store) AcceptSlot(ctx context.Context, m Member, id, slot int64, phone string) error {
	if m.Tier != TierLid {
		return ErrForbidden
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		p, err := s.programme(ctx, tx, id, nil)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(p.Slots, func(x ProgrammeSlot) bool { return x.ID == slot && x.Removed == 0 && x.Kind == "optreden" })
		if i < 0 {
			return ErrNotFound
		}
		x := p.Slots[i]
		if x.Line != 0 || x.State != "" && x.State != "uitgenodigd" && x.State != "geenantwoord" {
			return ErrSlotTaken
		}
		var exists bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM evening_asks WHERE request_id=? AND workspace_id=?)`, id, m.Workspace.ID).Scan(&exists)
		if exists {
			return ErrSlotTaken // one slot per band on a programme
		}
		start := x.Start
		if start == "" {
			start = p.Start
		}
		place := p.Town
		if p.Place != "" {
			place = p.Place
		}
		ev, err := insertEvent(ctx, tx, m, Event{Day: p.Day, Part: DayPart(start), Kind: "optreden", Start: start, Place: place, Note: "Programma: " + p.Title, State: "voorstel"})
		if err != nil {
			return err
		}
		now := s.clock()
		if _, err := tx.ExecContext(ctx, `INSERT INTO evening_asks(request_id, workspace_id, asked_at, asked_by, deadline, answer, answered_at, answered_by, role, member_id, event_id)
			VALUES (?,?,?,'Programma',?,'interesse',?,?,'gekozen',?,?)`, id, m.Workspace.ID, now, CrewExpiry(p.Day), now, m.DisplayName, m.ID, ev); err != nil {
			return err
		}
		contact := m.DisplayName
		if phone != "" {
			contact += " · " + phone
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO evening_lines(request_id, position, party, workspace_id, label, set_start, set_end, fee, contact) VALUES (?,?,'band',?,?,?,?,?,?)`,
			id, x.Order, m.Workspace.ID, m.Workspace.Name, x.Start, x.End, x.Fee, contact)
		if err != nil {
			return err
		}
		line, _ := res.LastInsertId()
		if _, err := tx.ExecContext(ctx, `UPDATE evening_slots SET state='ja', workspace_id=?, line_id=?, band=?, answered_by=?, answered_at=? WHERE id=?`,
			m.Workspace.ID, line, m.Workspace.Name, m.DisplayName, now, slot); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1 WHERE id=?`, id); err != nil {
			return err
		}
		return s.afterCardChange(ctx, tx, id)
	})
}

// SetLineBrings: a band's own line on a programme: what it brings (the E80
// chips) and whether its stage plot goes on the draaiboek. Not a term of
// the agreement: the confirmation stays.
func (s *Store) SetLineBrings(ctx context.Context, m Member, id int64, brings []string, plot bool) error {
	keep := []string{}
	for _, b := range brings {
		if slices.Contains(BillBrings, b) && !slices.Contains(keep, b) {
			keep = append(keep, b)
		}
	}
	j, _ := json.Marshal(keep)
	res, err := s.DB.ExecContext(ctx, `UPDATE evening_lines SET brings=?, plot=? WHERE request_id=? AND workspace_id=? AND party='band' AND cancelled_at IS NULL
		AND EXISTS(SELECT 1 FROM evening_requests WHERE id=? AND mode='programma')`, string(j), plot, id, m.Workspace.ID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE evening_requests SET programme_rev=programme_rev+1, card_rev=card_rev+1 WHERE id=?`, id)
	return err
}

// ProgrammeOf reports whether request is a programme on which band ws has a line.
func (s *Store) ProgrammeOf(ctx context.Context, ws, request int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM evening_requests r JOIN evening_asks a ON a.request_id=r.id WHERE r.id=? AND r.mode='programma' AND a.workspace_id=?)`, request, ws).Scan(&ok)
	return ok
}

// ---------- next year ----------

// NextYear: Volgend jaar opnieuw. A copy on a new date under the same code:
// the rows and slots without bands, the tasks without names, the same
// place, kind, name and contact (no address: it is asked again).
func (s *Store) NextYear(ctx context.Context, id int64, day string) (int64, error) {
	var nid int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		p, err := s.programme(ctx, tx, id, nil)
		if err != nil {
			return err
		}
		if day <= p.Day || day < s.today() {
			return ErrBadChoice
		}
		var owner []byte
		var title string
		tx.QueryRowContext(ctx, `SELECT owner_hash, title FROM evening_requests WHERE id=?`, id).Scan(&owner, &title)
		in := ProgrammeIn{Kind: p.Kind, Title: title, Day: day, Start: p.Start, End: p.End, Place: p.Place, Town: p.Town, Region: p.Region, Indoor: p.Indoor,
			Present: p.Present, Slots: countKind(p, "optreden"), Name: p.Name, Org: p.Org, Phone: p.Phone, ShareContact: p.ShareContact}
		if nid, err = s.insertProgramme(ctx, tx, owner, in); err != nil {
			return err
		}
		ids := map[int64]int64{}
		for _, x := range p.active() {
			if x.Kind == "soundcheck" {
				continue
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO evening_slots(request_id,kind,label,start,end_time,fee,created_at) VALUES (?,?,?,?,?,?,?)`, nid, x.Kind, x.Label, x.Start, x.End, x.Fee, s.clock())
			if err != nil {
				return err
			}
			ids[x.ID], _ = res.LastInsertId()
		}
		for _, x := range p.active() {
			if x.Kind != "soundcheck" {
				continue
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO evening_slots(request_id,kind,label,start,end_time,for_slot,created_at) VALUES (?,?,?,?,?,?,?)`, nid, x.Kind, x.Label, x.Start, x.End, nullable(ids[x.ForSlot]), s.clock()); err != nil {
				return err
			}
		}
		for _, t := range p.Tasks {
			if t.Removed != 0 {
				continue
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO evening_tasks(request_id,label,start,end_time,places,info,created_at) VALUES (?,?,?,?,?,?,?)`, nid, t.Label, t.Start, t.End, t.Places, t.Info, s.clock()); err != nil {
				return err
			}
		}
		return nil
	})
	return nid, err
}

// ---------- erasing ----------

// eraseProgrammeTx: on Programma verwijderen and the 90-day purge, the
// volunteers' names, the names bands without Akkoord typed, the address
// and every link go with the committee's contact.
func eraseProgrammeTx(ctx context.Context, tx *sql.Tx, id int64) error {
	for _, q := range []string{
		`DELETE FROM evening_task_names WHERE task_id IN (SELECT id FROM evening_tasks WHERE request_id=?)`,
		`UPDATE evening_slots SET band=CASE WHEN workspace_id IS NULL THEN '' ELSE band END, answered_by='' WHERE request_id=?`,
		`UPDATE evening_requests SET venue_address='', title='' WHERE id=?`,
		`DELETE FROM evening_links WHERE request_id=?`,
	} {
		if _, err := tx.ExecContext(ctx, q, id); err != nil {
			return err
		}
	}
	return nil
}

// PurgeProgrammeNames deletes the volunteers' names at noon the day after
// the programme (the crew-link rule), even though the programme itself
// stays until EveningKeepDays.
func (s *Store) PurgeProgrammeNames(ctx context.Context) error {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT r.id, r.day FROM evening_requests r JOIN evening_tasks t ON t.request_id=r.id JOIN evening_task_names n ON n.task_id=t.id WHERE r.mode='programma'`)
	if err != nil {
		return err
	}
	var due []int64
	for rows.Next() {
		var id int64
		var day string
		rows.Scan(&id, &day)
		if CrewExpiry(day) <= s.clock() {
			due = append(due, id)
		}
	}
	rows.Close()
	if len(due) == 0 {
		return rows.Err()
	}
	return s.erase(ctx, func(tx *sql.Tx) error {
		for _, id := range due {
			if _, err := tx.ExecContext(ctx, `DELETE FROM evening_task_names WHERE task_id IN (SELECT id FROM evening_tasks WHERE request_id=?)`, id); err != nil {
				return err
			}
		}
		return nil
	})
}
