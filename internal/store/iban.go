package store

import (
	"context"
	"database/sql"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/stronk-dev/akkoord/internal/pot"
)

// An optional own account number (DESIGN §10.6, E53). The person types it
// under Ik → Instellingen → Jij; it belongs to the account and holds in
// every band. Only whoever owes that person sees it, next to that one
// transfer: the payer of an open Verrekenen transfer (every lid when the
// pot pays) and a person whose Wie betaalde wat balance says they owe.
// Akkoord moves no money and links no payment service; this is only the
// number to type into one's own bank app. Never public, never in a band
// export or another person's export, never in a notice or a log.

// PayTo is where to transfer to, shown to the payer only.
type PayTo struct {
	IBAN string `json:"iban"`           // grouped in fours, as banks print it
	Name string `json:"name,omitempty"` // ten name van (optional)
}

// MyIBAN is the account's own number, for its own settings row.
type MyIBAN struct {
	IBAN string `json:"iban"` // grouped; "" when not set
	Name string `json:"name"`
	At   int64  `json:"at,omitempty"` // unix ms of the last change
}

// MyIBAN reads the account's own number.
func (s *Store) MyIBAN(ctx context.Context, acct int64) (MyIBAN, error) {
	var iban sql.NullString
	var at sql.NullInt64
	var out MyIBAN
	err := s.DB.QueryRowContext(ctx, `SELECT iban, iban_name, iban_at FROM accounts WHERE id = ?`, acct).Scan(&iban, &out.Name, &at)
	if err == sql.ErrNoRows {
		return out, ErrNotFound
	}
	if iban.Valid && iban.String != "" {
		out.IBAN = pot.GroupIBAN(iban.String)
	}
	out.At = at.Int64
	return out, err
}

// SetMyIBAN stores (or, with an empty iban, removes) the account's number
// and the optional holder name. pot.ErrIBAN for a number that fails the
// check.
func (s *Store) SetMyIBAN(ctx context.Context, acct int64, iban, name string) (MyIBAN, error) {
	name = strings.Join(strings.Fields(name), " ")
	if utf8.RuneCountInString(name) > 70 {
		name = string([]rune(name)[:70])
	}
	now := time.Now().UnixMilli()
	if strings.TrimSpace(iban) == "" {
		if _, err := s.DB.ExecContext(ctx, `UPDATE accounts SET iban = NULL, iban_name = '', iban_at = ? WHERE id = ?`, now, acct); err != nil {
			return MyIBAN{}, err
		}
		return s.MyIBAN(ctx, acct)
	}
	v, err := pot.NormIBAN(iban)
	if err != nil {
		return MyIBAN{}, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE accounts SET iban = ?, iban_name = ?, iban_at = ? WHERE id = ?`, v, name, now, acct); err != nil {
		return MyIBAN{}, err
	}
	return s.MyIBAN(ctx, acct)
}

// payToMember: the number of the account behind a member, or nil.
func (s *Store) payToMember(ctx context.Context, member int64) *PayTo {
	if member <= 0 {
		return nil
	}
	var iban sql.NullString
	var name string
	s.DB.QueryRowContext(ctx, `SELECT a.iban, a.iban_name FROM members m JOIN accounts a ON a.id = m.account_id
		WHERE m.id = ? AND a.deleted_at IS NULL`, member).Scan(&iban, &name)
	if !iban.Valid || iban.String == "" {
		return nil
	}
	return &PayTo{IBAN: pot.GroupIBAN(iban.String), Name: name}
}

// hasIBAN: the account behind a member has a number.
func (s *Store) hasIBAN(ctx context.Context, member int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT coalesce(a.iban, '') != '' FROM members m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`, member).Scan(&ok)
	return ok
}

// PotPayTo adds the payment details to m's Pot view, for the read handler
// only (never an export): on each open transfer m pays (as a lid, also the
// pot's), the receiver's number, or NoIBAN when they have none; AskIBAN
// when someone owes m an open transfer and m has no number yet.
func (s *Store) PotPayTo(ctx context.Context, m Member, bm *BandMoney) {
	lid := m.Tier == TierLid || m.Tier == "" // as PotView
	for i := range bm.Open {
		x := &bm.Open[i]
		if x.State != "open" || x.To == pot.PotKey {
			continue
		}
		if x.From == m.ID || x.From == pot.PotKey && lid {
			x.PayTo = s.payToMember(ctx, x.To)
			x.NoIBAN = x.PayTo == nil
		}
		if x.To == m.ID && !s.hasIBAN(ctx, m.ID) {
			bm.AskIBAN = true
		}
	}
}

// WbwPayTo adds the payment details to acct's Wie betaalde wat overview,
// for the read handler only: on each person acct owes, their number;
// AskIBAN when someone owes acct and acct has no number.
func (s *Store) WbwPayTo(ctx context.Context, acct int64, v *WbwView) {
	var mine bool
	s.DB.QueryRowContext(ctx, `SELECT coalesce(iban, '') != '' FROM accounts WHERE id = ?`, acct).Scan(&mine)
	for i := range v.People {
		b := &v.People[i]
		switch {
		case b.Balance < 0:
			b.PayTo = s.payToMember(ctx, b.Member)
			b.NoIBAN = b.PayTo == nil
		case b.Balance > 0 && !mine:
			v.AskIBAN = true
		}
	}
}
