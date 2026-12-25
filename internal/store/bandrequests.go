package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// "Band aanvragen" (DESIGN §6.4): someone with no contact on this server
// asks to start a band. An admin approves or rejects it. The requester holds
// a private status code (shown once, kept in their browser); once approved,
// the status shows a single-use start code that makes the band with them as
// its first lid and signs them in. No email. Requests expire after 30 days.

const (
	RequestTTL    = 30 * 86400
	maxOpenQueue  = 200 // open requests at once (a flood fills no disk)
	maxPerHour    = 30  // new requests per hour, server-wide
	requestLenCap = 600
)

// RequestCode is 16 symbols of the pairing alphabet (≈78 bits).
func RequestCode() string { return invite.Pair() + invite.Pair() }

// CanonRequestCode reads a typed status or start code (any case, dashes, spaces).
func CanonRequestCode(s string) (string, bool) {
	var b strings.Builder
	for _, r := range strings.ToUpper(strings.TrimSpace(s)) {
		switch {
		case r == '-' || r == ' ' || r == '–' || r == '—':
		case r < 128 && strings.IndexByte(invite.PairAlphabet, byte(r)) >= 0:
			b.WriteRune(r)
		default:
			return "", false
		}
	}
	if b.Len() != 16 {
		return "", false
	}
	return b.String(), true
}

// GroupRequestCode shows a code as K7QM-3XPA-H4KD-9WXY.
func GroupRequestCode(c string) string {
	if len(c) != 16 {
		return c
	}
	return c[:4] + "-" + c[4:8] + "-" + c[8:12] + "-" + c[12:]
}

// BandRequest is what the public form sends.
type MusicianDetails struct {
	Region      string   `json:"region,omitempty"`
	Instruments []string `json:"instruments,omitempty"`
}

type BandRequest struct {
	MusicianDetails
	Known   string `json:"known,omitempty"`
	Name    string `json:"name"`
	Band    string `json:"band"`
	Note    string `json:"note"`
	Contact string `json:"contact"`
	Age16   bool   `json:"age16"` // "Ik ben 16 of ouder" (required)
	// Kind: "band" or "solo" (Solo of duo, E95); empty is a band.
	Kind   string `json:"kind,omitempty"`
	Client string `json:"-"`
	// "Ik wil meespelen" on a public night page: the night, the instrument
	// chosen for it and whether its house rules were ticked (migration 0219).
	Night           int64  `json:"-"`
	NightInstrument string `json:"-"`
	NightRules      bool   `json:"-"`
}

// Band kinds (E95): a band, or a solo act or duo ("Solo of duo"). The kind
// is a manual choice; it sets the invite's preset tier and the first words,
// never a count rule (those follow the number of lids).
const (
	KindBand = "band"
	KindSolo = "solo"
)

// ValidBandKind: "" (a band), "band" or "solo".
func ValidBandKind(k string) bool { return k == "" || k == KindBand || k == KindSolo }

// BandKindOf: the stored kind for a valid one ("" is a band).
func BandKindOf(k string) string {
	if k == KindSolo {
		return KindSolo
	}
	return KindBand
}

// ErrQueueFull: too many requests server-wide (a flood).
var ErrQueueFull = errors.New("request queue full")

// AddBandRequest stores a request; returns the status code (shown once).
// ErrAge16 without the "16 of ouder" declaration.
func (s *Store) AddBandRequest(ctx context.Context, q BandRequest) (string, error) {
	if !q.Age16 {
		return "", ErrAge16
	}
	code := RequestCode()
	err := s.tx(ctx, func(tx *sql.Tx) error {
		s.expireRequests(ctx, tx)
		var open, hour int
		tx.QueryRowContext(ctx, `SELECT count(*) FROM band_requests WHERE state = 'open'`).Scan(&open)
		tx.QueryRowContext(ctx, `SELECT count(*) FROM band_requests WHERE created_at > ?`, s.clock()-3600).Scan(&hour)
		if open >= maxOpenQueue || hour >= maxPerHour {
			return ErrQueueFull
		}
		inst, _ := json.Marshal(q.Instruments)
		var rules any
		if q.NightRules {
			rules = s.clock()
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO band_requests(status_hash, name, band_name, note, contact, client, created_at, expires_at, age16_at, region, instruments_json, known, event_id, event_instrument, event_rules_at, kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			HashToken("status:"+code), q.Name, q.Band, q.Note, q.Contact, q.Client, s.clock(), s.clock()+RequestTTL, s.clock(), q.Region, string(inst), q.Known, nullable(q.Night), q.NightInstrument, rules, BandKindOf(q.Kind))
		return err
	})
	return code, err
}

func (s *Store) expireRequests(ctx context.Context, q queryer) {
	q.ExecContext(ctx, `UPDATE band_requests SET state = 'expired', start_hash = NULL WHERE state IN ('open', 'approved') AND expires_at <= ?`, s.clock())
}

// RequestStatus is what the requester sees.
type RequestStatus struct {
	MusicianDetails
	State   string `json:"state"` // open | approved | rejected | used | expired
	Name    string `json:"name"`
	Band    string `json:"band"`
	Note    string `json:"note,omitempty"` // the admin's note (rejected)
	Start   string `json:"start,omitempty"`
	Expires int64  `json:"expires"`
	Created int64  `json:"created"`
	Slug    string `json:"slug,omitempty"`  // used: the band
	Age16   bool   `json:"age16"`           // the request carries the "16 of ouder" declaration
	Night   int64  `json:"night,omitempty"` // "Ik wil meespelen": the night it was sent from (0 once deleted)
	Kind    string `json:"kind"`            // band | solo (E95)
}

// BandRequestStatus looks a request up by its status code. Approved: a new
// start code each time (the previous one stops working).
func (s *Store) BandRequestStatus(ctx context.Context, typed string) (RequestStatus, error) {
	code, ok := CanonRequestCode(typed)
	if !ok {
		return RequestStatus{}, ErrNotFound
	}
	var st RequestStatus
	err := s.tx(ctx, func(tx *sql.Tx) error {
		s.expireRequests(ctx, tx)
		var id int64
		var ws sql.NullInt64
		var inst string
		err := tx.QueryRowContext(ctx, `SELECT id, state, name, band_name, decision_note, expires_at, created_at, workspace_id, age16_at IS NOT NULL, region, instruments_json, coalesce(event_id, 0), kind FROM band_requests WHERE status_hash = ?`,
			HashToken("status:"+code)).Scan(&id, &st.State, &st.Name, &st.Band, &st.Note, &st.Expires, &st.Created, &ws, &st.Age16, &st.Region, &inst, &st.Night, &st.Kind)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if st.Region != "" {
			if err := json.Unmarshal([]byte(inst), &st.Instruments); err != nil {
				return err
			}
		}
		if st.State != "rejected" && !(st.Region != "" && st.State == "approved") {
			st.Note = ""
		}
		if ws.Valid {
			tx.QueryRowContext(ctx, `SELECT coalesce(slug, '') FROM workspaces WHERE id = ?`, ws.Int64).Scan(&st.Slug)
		}
		if st.State == "approved" {
			st.Start = RequestCode()
			_, err = tx.ExecContext(ctx, `UPDATE band_requests SET start_hash = ? WHERE id = ?`, HashToken("start:"+st.Start), id)
		}
		return err
	})
	return st, err
}

// StartRequestedBand uses a start code: the band is made, the requester is
// its first lid. acct 0: a new account and a fresh session (returned);
// signed in: a member of that account, no new session. The new account
// keeps the request's "16 of ouder" declaration; a request made before
// that rule needs age16 (else ErrAge16, and the start code stays valid).
func (s *Store) StartRequestedBand(ctx context.Context, typed string, acct int64, age16 bool) (token string, m Member, err error) {
	code, ok := CanonRequestCode(typed)
	if !ok {
		return "", m, ErrNotFound
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		s.expireRequests(ctx, tx)
		var id int64
		var name, band, kind string
		var declared sql.NullInt64
		err := tx.QueryRowContext(ctx, `UPDATE band_requests SET state = 'used', start_hash = NULL WHERE start_hash = ? AND state = 'approved' AND region = ''
			RETURNING id, name, band_name, age16_at, kind`, HashToken("start:"+code)).Scan(&id, &name, &band, &declared, &kind)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO workspaces(name, slug, allowed, plan, kind) VALUES (?, ?, 1, `+defaultPlanSQL+`, ?)`, band, s.freeSlug(ctx, band), BandKindOf(kind))
		if err != nil {
			return err
		}
		ws, _ := res.LastInsertId()
		at := nowMS()
		for _, c := range DefaultChannels {
			if _, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope, workspace_id, kind, title, created_at, last_at) VALUES (?, ?, 'channel', ?, ?, ?)`, c[1], ws, c[0], at, at); err != nil {
				return err
			}
		}
		if !declared.Valid && age16 {
			declared = sql.NullInt64{Int64: s.clock(), Valid: true}
		}
		fresh := acct == 0
		if fresh {
			if !declared.Valid {
				return ErrAge16 // rolls back: the start code stays valid
			}
			res, err := tx.ExecContext(ctx, "INSERT INTO accounts(age16_at) VALUES (?)", declared.Int64)
			if err != nil {
				return err
			}
			acct, _ = res.LastInsertId()
		} else if declared.Valid {
			if _, err := tx.ExecContext(ctx, `UPDATE accounts SET age16_at = coalesce(age16_at, ?) WHERE id = ?`, declared.Int64, acct); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET created_by_account = ? WHERE id = ?`, acct, ws); err != nil {
			return err
		}
		res, err = tx.ExecContext(ctx, `INSERT INTO members(workspace_id, display_name, account_id, tier) VALUES (?,?,?, 'lid')`, ws, name, acct)
		if err != nil {
			return err
		}
		mid, _ := res.LastInsertId()
		if !fresh {
			if err := copyAvatar(ctx, tx, acct, mid); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE band_requests SET workspace_id = ? WHERE id = ?`, ws, id); err != nil {
			return err
		}
		if fresh {
			if token, err = newSession(ctx, tx, acct, ws, true); err != nil {
				return err
			}
		}
		m = Member{ID: mid, DisplayName: name, Account: acct}
		return tx.QueryRowContext(ctx, `SELECT id, name, slug FROM workspaces WHERE id = ?`, ws).Scan(&m.Workspace.ID, &m.Workspace.Name, &m.Workspace.Slug)
	})
	return token, m, err
}

// QueuedRequest is a request as admins see it.
type QueuedRequest struct {
	MusicianDetails
	Known       string        `json:"known,omitempty"`
	ID          int64         `json:"id"`
	State       string        `json:"state"`
	Name        string        `json:"name"`
	Band        string        `json:"band"`
	Note        string        `json:"note"`
	Contact     string        `json:"contact,omitempty"`
	Created     int64         `json:"created"`
	Expires     int64         `json:"expires"`
	DecidedBy   string        `json:"decided_by,omitempty"`
	DecidedAt   int64         `json:"decided_at,omitempty"`
	Decision    string        `json:"decision_note,omitempty"`
	SameClient  int           `json:"same_client"` // requests from the same network in 30 days (rate info)
	BandID      int64         `json:"band_id,omitempty"`
	Night       *RequestNight `json:"night,omitempty"` // "Ik wil meespelen": the night it came from
	Kind        string        `json:"kind"`            // band | solo (Solo of duo, E95)
	OpenTotal   int           `json:"-"`
	LastHourAll int           `json:"-"`
}

// RequestNight is the night a musician's request came from, as the admin
// sees it beside the request: kind, host and day, and the instrument chosen.
type RequestNight struct {
	ID         int64  `json:"id"`
	Kind       string `json:"kind"` // gig | jam | open
	Host       string `json:"host"`
	Day        string `json:"day"`
	Instrument string `json:"instrument,omitempty"`
}

// RequestQueue: open requests first, then the last 50 decided ones.
func (s *Store) RequestQueue(ctx context.Context) ([]QueuedRequest, error) {
	s.expireRequests(ctx, s.DB)
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.state, r.name, r.band_name, r.note, r.contact, r.created_at, r.expires_at, r.decided_name, coalesce(r.decided_at, 0), r.decision_note,
			(SELECT count(*) FROM band_requests x WHERE x.client = r.client AND r.client <> '' AND x.created_at > ? ), coalesce(r.workspace_id, 0), r.region,r.instruments_json,r.known,
			coalesce(r.event_id, 0), coalesce(se.hub_kind, ''), coalesce(w.name, e.host_name, ''), coalesce(e.day, ''), r.event_instrument, r.kind
		FROM band_requests r LEFT JOIN events e ON e.id = r.event_id LEFT JOIN workspaces w ON w.id = e.workspace_id LEFT JOIN social_events se ON se.event_id = e.id
		ORDER BY r.state <> 'open', r.id DESC LIMIT 250`, s.clock()-RequestTTL)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []QueuedRequest{}
	for rows.Next() {
		var q QueuedRequest
		var inst string
		var night RequestNight
		if err := rows.Scan(&q.ID, &q.State, &q.Name, &q.Band, &q.Note, &q.Contact, &q.Created, &q.Expires, &q.DecidedBy, &q.DecidedAt, &q.Decision, &q.SameClient, &q.BandID, &q.Region, &inst, &q.Known,
			&night.ID, &night.Kind, &night.Host, &night.Day, &night.Instrument, &q.Kind); err != nil {
			return nil, err
		}
		if night.ID != 0 {
			q.Night = &night
		}
		if q.Region != "" {
			if err := json.Unmarshal([]byte(inst), &q.Instruments); err != nil {
				return nil, err
			}
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

// DecideRequest approves or rejects an open request (note: shown to the
// requester when rejected).
func (s *Store) DecideRequest(ctx context.Context, a Actor, id int64, approve bool, note string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		s.expireRequests(ctx, tx)
		state := "rejected"
		if approve {
			state = "approved"
		}
		var band string
		err := tx.QueryRowContext(ctx, `UPDATE band_requests SET state = ?, decided_by = ?, decided_name = ?, decided_at = ?, decision_note = ? WHERE id = ? AND state = 'open' RETURNING band_name`,
			state, nullable(a.Account), a.Name, s.clock(), note, id).Scan(&band)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		action := "request_reject"
		if approve {
			action = "request_approve"
		}
		if band == "" {
			band = "Muzikant"
		}
		return s.logTx(ctx, tx, a, action, fmt.Sprintf("%s (aanvraag %d)", band, id), note)
	})
}

// StartRequestedMusician consumes only an approved musician request. The
// approving admin is the inviter. A failed signup leaves the code usable.
// The night the request came from (NightAsk.Event 0: none) comes back
// with the new account, for the caller to sign it up there.
func (s *Store) StartRequestedMusician(ctx context.Context, typed string, in MusicianSignup) (string, NightAsk, error) {
	var ask NightAsk
	code, ok := CanonRequestCode(typed)
	if !ok {
		return "", ask, ErrNotFound
	}
	if in.Name == "" || len(in.Instruments) == 0 || in.Region == "" {
		return "", ask, ErrBadChoice
	}
	var token string
	err := s.tx(ctx, func(tx *sql.Tx) error {
		s.expireRequests(ctx, tx)
		var by int64
		err := tx.QueryRowContext(ctx, `UPDATE band_requests SET state='used',start_hash=NULL
 WHERE start_hash=? AND state='approved' AND region<>'' AND age16_at IS NOT NULL AND decided_by IS NOT NULL
 RETURNING decided_by, coalesce(event_id, 0), event_instrument, event_rules_at IS NOT NULL`, HashToken("start:"+code)).Scan(&by, &ask.Event, &ask.Instrument, &ask.Rules)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		token, ask.Account, err = s.createMusician(ctx, tx, by, in)
		return err
	})
	if err != nil {
		return "", NightAsk{}, err
	}
	return token, ask, nil
}
