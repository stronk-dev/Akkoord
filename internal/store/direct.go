package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"
)

// DirectTerms is the complete, explicitly shared organiser line. None of the
// event notes, contacts or set content can be taken from this projection.
type DirectTerms struct {
	Label        string `json:"label"`
	SetStart     string `json:"set_start"`
	SetEnd       string `json:"set_end"`
	Fee          int64  `json:"fee"`
	FeeNote      string `json:"fee_note"`
	VAT          string `json:"vat"`
	Included     string `json:"included"`
	FeeForm      string `json:"fee_form"`
	PayStatus    string `json:"pay_status"`
	Cancellation string `json:"cancellation"`
}

type DirectCard struct {
	Card      EveningCard `json:"card"`
	Shared    bool        `json:"shared"`
	Code      string      `json:"code,omitempty"`
	EventRev  int64       `json:"event_rev,omitempty"`
	Workspace int64       `json:"-"`
	// AskedBy: the gig was made from this visitor's question on the public
	// band page (W34); they see the card on their status page once shared.
	// The band's view only.
	AskedBy string `json:"asked_by,omitempty"`
}

type DirectEdit struct {
	Action   string      `json:"action"`
	Rev      int64       `json:"rev"`
	EventRev int64       `json:"event_rev"`
	Terms    DirectTerms `json:"terms"`
}

func (s *Store) DirectAgreement(ctx context.Context, ws, event int64, edit *DirectEdit) (DirectCard, error) {
	if ws == 0 || event == 0 || (edit != nil && edit.Action == "confirm") {
		return DirectCard{}, ErrNotFound
	}
	return s.directAgreement(ctx, ws, event, nil, edit)
}

// Read or confirm exactly the current line holding this code. An earlier
// snapshot with the same hash cannot revive a rotated or revoked code.
func (s *Store) DirectOrganiser(ctx context.Context, code string, confirm bool, rev int64) (DirectCard, error) {
	typed := strings.ToUpper(strings.TrimSpace(code))
	if !strings.HasPrefix(typed, "DIRECT-") {
		return DirectCard{}, ErrNotFound
	}
	key, ok := CanonRequestCode(typed[len("DIRECT-"):])
	if !ok {
		return DirectCard{}, ErrNotFound
	}
	var edit *DirectEdit
	if confirm {
		edit = &DirectEdit{Action: "confirm", Rev: rev}
	}
	return s.directAgreement(ctx, 0, 0, HashToken("direct:"+key), edit)
}

func (s *Store) directAgreement(ctx context.Context, ws, event int64, hash []byte, edit *DirectEdit) (DirectCard, error) {
	var out DirectCard
	run := s.tx
	if edit == nil {
		run = s.snapshot
	}
	err := run(ctx, func(tx *sql.Tx) error {
		if hash != nil {
			err := tx.QueryRowContext(ctx, `SELECT workspace_id,event_id FROM direct_agreements d WHERE code_hash=?
      AND rev=(SELECT max(rev) FROM direct_agreements WHERE event_id=d.event_id) LIMIT 1`, hash).Scan(&ws, &event)
			if err == sql.ErrNoRows {
				return ErrNotFound
			}
			if err != nil {
				return err
			}
		}
		c := &out.Card
		var eventRev, confirmed int64
		var body string
		var token []byte
		err := tx.QueryRowContext(ctx, `SELECT w.name,e.day,e.place,coalesce(e.start,''),e.rev,coalesce(d.rev,0),coalesce(d.body,''),
       coalesce(d.changed_at,0),coalesce(d.confirmed_at,0),d.code_hash
     FROM events e JOIN workspaces w ON w.id=e.workspace_id
     LEFT JOIN direct_agreements d ON d.event_id=e.id AND d.workspace_id=e.workspace_id
     WHERE e.id=? AND e.workspace_id=? AND e.kind='optreden' AND e.state!='geschrapt'
       AND NOT EXISTS (SELECT 1 FROM evening_asks WHERE event_id=e.id)
     ORDER BY d.rev DESC LIMIT 1`, event, ws).Scan(&c.BandName, &c.Day, &c.Place, &c.Start, &eventRev, &c.Rev, &body, &c.Changed, &confirmed, &token)
		if err == sql.ErrNoRows {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		out.Workspace = ws
		if hash == nil {
			out.EventRev = eventRev
		}
		terms := DirectTerms{SetStart: c.Start}
		if hash == nil {
			// Made from a visitor's question: they are the organiser to start with.
			tx.QueryRowContext(ctx, `SELECT name FROM band_questions WHERE event_id = ? AND workspace_id = ? AND created_at > ?`, event, ws, nowMS()-BandQuestionKeep).Scan(&out.AskedBy)
			terms.Label = out.AskedBy
		}
		if body != "" {
			if err = json.Unmarshal([]byte(body), &terms); err != nil {
				return err
			}
		}
		if edit != nil {
			if c.Rev != edit.Rev || hash == nil && eventRev != edit.EventRev {
				return ErrStale
			}
			now := time.Now().Unix()
			switch edit.Action {
			case "save":
				if edit.Terms.Label == "" {
					return ErrEveningState
				}
				prior := terms
				terms = edit.Terms
				prior.PayStatus = terms.PayStatus
				if prior != terms {
					confirmed = 0
				}
				if prior.Label != terms.Label {
					token = nil
				}
			case "share":
				if body == "" {
					return ErrEveningState
				}
				code := RequestCode()
				token = HashToken("direct:" + code)
				out.Code = "DIRECT-" + code
			case "revoke":
				token = nil
			case "confirm":
				if hash == nil || confirmed != 0 {
					return ErrEveningState
				}
				confirmed = now
			default:
				return ErrEveningState
			}
			encoded, err := json.Marshal(terms)
			if err != nil {
				return err
			}
			c.Rev++
			c.Changed = now
			if _, err = tx.ExecContext(ctx, `INSERT INTO direct_agreements(workspace_id,event_id,rev,body,changed_at,confirmed_at,code_hash) VALUES(?,?,?,?,?,?,?)`,
				ws, event, c.Rev, string(encoded), now, confirmed, token); err != nil {
				return err
			}
		}
		out.Shared = len(token) != 0
		c.Kind = "direct"
		c.CancelTerms = terms.Cancellation
		c.Total = terms.Fee
		c.State = "afspraken"
		c.Waiting = 1
		if confirmed != 0 {
			c.State = "rond"
			c.Waiting = 0
			c.Rond = confirmed
		}
		c.Lines = []CardLine{{ID: 1, Party: "organisator", Label: terms.Label, SetStart: terms.SetStart, SetEnd: terms.SetEnd,
			Fee: terms.Fee, FeeNote: terms.FeeNote, VAT: terms.VAT, Included: terms.Included, FeeForm: terms.FeeForm, PayStatus: terms.PayStatus, Confirmed: confirmed}}
		return nil
	})
	return out, err
}
