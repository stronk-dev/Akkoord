package store

import (
	"context"
	"database/sql"
)

const coffeeLife = 14 * 86400

// CoffeeTarget only resolves a real introduction. Never accept an account
// ID supplied by the browser or reveal the other person's memberships.
func (s *Store) CoffeeTarget(ctx context.Context, viewer, card, mutual int64) (int64, string, error) {
	var account int64
	var name string
	switch {
	case card > 0 && mutual == 0:
		c, err := s.CardOf(ctx, viewer, card)
		if err != nil {
			return 0, "", err
		}
		return c.Acct, c.Name, nil
	case mutual > 0 && card == 0:
		err := s.DB.QueryRowContext(ctx, `SELECT CASE WHEN i.account_id=?1 THEN i.to_account ELSE i.account_id END
   FROM prikbord_interest i JOIN prikbord_posts p ON p.id=i.post_id
   WHERE i.id=?2 AND i.state='mutual' AND ?1 IN (i.to_account,i.account_id)
   AND p.kind='beschikbaar' AND (instr(','||p.commitments||',',',jammen,')>0 OR instr(','||p.commitments||',',',sessie,')>0)`, viewer, mutual).Scan(&account)
		if err != nil {
			return 0, "", ErrNotFound
		}
		// A mutual introduction does not grant permission to disclose a
		// musician's other profiles.
		name = "Je match"
	default:
		return 0, "", ErrNotFound
	}
	return account, name, nil
}

// A silent no must count exactly like no answer. Count dropped and
// blocked attempts too, including on simultaneous sends from two tabs.
func (s *Store) RequestCoffee(ctx context.Context, from Member, to int64, name, text, preference string, deliver bool) (Contact, error) {
	switch preference {
	case "", "day", "evening", "weekend", "jam":
	default:
		return Contact{}, ErrBadChoice
	}
	if from.Account == to || to == 0 || !s.HasHome(ctx, to) {
		return Contact{}, ErrNotFound
	}
	label := from.DisplayName
	if c, err := s.Card(ctx, from.Account); err == nil && c.On {
		label = c.Name
	}
	state := "pending"
	if !deliver {
		state = "dropped"
	}
	now := s.clock()
	var id int64
	// One statement serializes the limits with the insert.
	err := s.DB.QueryRowContext(ctx, `INSERT INTO contact_requests(from_account,to_account,body,state,created_at,to_label,kind,preference,from_label)
 SELECT ?1,?2,?3,?4,?5,?6,'coffee',?7,?8
 WHERE NOT EXISTS(SELECT 1 FROM contact_requests WHERE from_account=?1 AND to_account=?2 AND kind='coffee' AND created_at>?5-?9)
 AND (SELECT count(*) FROM contact_requests WHERE from_account=?1 AND kind='coffee' AND state NOT IN ('accepted','withdrawn') AND created_at>?5-?10)<3
 AND (SELECT count(*) FROM contact_requests WHERE from_account=?1 AND created_at>?5-86400)<?11
 RETURNING id`, from.Account, to, text, state, now, name, preference, label, contactQuiet, coffeeLife, ContactsPerDay).Scan(&id)
	if err == sql.ErrNoRows {
		return Contact{}, ErrRate
	}
	if err != nil {
		return Contact{}, err
	}
	if deliver {
		s.AddAlert(ctx, nil, to, "contact_request", label, 0, "")
	}
	return Contact{ID: id, To: name, Kind: "coffee", Preference: preference, Text: text, State: "pending", At: now}, nil
}

func (s *Store) CoffeeReport(ctx context.Context, viewer, id int64) (account int64, label, body string, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT from_account,from_label,body FROM contact_requests WHERE id=? AND to_account=? AND kind='coffee' AND state='pending' AND created_at>?`, id, viewer, s.clock()-coffeeLife).Scan(&account, &label, &body)
	if err != nil {
		err = ErrNotFound
	}
	return
}

// Card-only contacts have no member id. An account block remains
// manageable in the existing personal block list by its own row id.
func (s *Store) blockContact(ctx context.Context, acct, other, id int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `INSERT INTO person_blocks(account_id,blocked_account,name,created_at)
 SELECT to_account,from_account,from_label,? FROM contact_requests c WHERE c.id=? AND c.to_account=? AND c.from_account=? AND c.state='pending'
 AND NOT EXISTS(SELECT 1 FROM person_blocks WHERE account_id=c.to_account AND blocked_account=c.from_account)`, s.clock(), id, acct, other)
		if err != nil {
			return err
		}
		if err := forgetSamen(ctx, tx, acct, other); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE contact_requests SET state=CASE WHEN to_account=?1 THEN 'blocked' ELSE 'withdrawn' END,decided_at=?3
  WHERE state='pending' AND ((to_account=?1 AND from_account=?2) OR (to_account=?2 AND from_account=?1))`, acct, other, s.clock())
		return err
	})
}
