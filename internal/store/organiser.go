package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// OrganiserRequest is the switcher, never a contact or another band's view.
type OrganiserRequest struct {
	ID    int64  `json:"id"`
	Day   string `json:"day"`
	Start string `json:"start"`
	Kind  string `json:"kind"`
	Town  string `json:"town"`
	Mode  string `json:"mode,omitempty"` // programma: a committee's programme
}

func (s *Store) OrganiserRequests(ctx context.Context, typed string) ([]OrganiserRequest, error) {
	code, ok := CanonRequestCode(typed)
	if !ok {
		return nil, ErrNotFound
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id,day,start,kind,town,mode FROM evening_requests WHERE owner_hash=? AND expires_at>? ORDER BY id DESC`, HashToken("evening:"+code), s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []OrganiserRequest
	for rows.Next() {
		var r OrganiserRequest
		if err := rows.Scan(&r.ID, &r.Day, &r.Start, &r.Kind, &r.Town, &r.Mode); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, ErrNotFound
	}
	return out, nil
}

// Handover codes are not status credentials. Only the recipient gets the
// fresh owner code. Reissuing an invitation invalidates the previous one.
func (s *Store) OfferEvenings(ctx context.Context, typed string, revoke bool) (string, error) {
	code, ok := CanonRequestCode(typed)
	if !ok {
		return "", ErrNotFound
	}
	owner := HashToken("evening:" + code)
	if revoke {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM evening_handover WHERE owner_hash=?`, owner)
		return "", err
	}
	claim := RequestCode()
	res, err := s.DB.ExecContext(ctx, `INSERT OR REPLACE INTO evening_handover(owner_hash,claim_hash,until_at)
 SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM evening_requests WHERE owner_hash=?1 AND expires_at>?)`, owner, HashToken("handover:"+claim), s.clock()+86400, s.clock())
	if err != nil {
		return "", err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return "", ErrNotFound
	}
	return GroupRequestCode(claim), nil
}

func (s *Store) AcceptEvenings(ctx context.Context, typed, name, phone string) (string, error) {
	claim, ok := CanonRequestCode(typed)
	if !ok || name == "" || phone == "" {
		return "", ErrNotFound
	}
	code := RequestCode()
	err := s.erase(ctx, func(tx *sql.Tx) error {
		var old []byte
		now := s.clock()
		err := tx.QueryRowContext(ctx, `DELETE FROM evening_handover WHERE claim_hash=? AND until_at>? RETURNING owner_hash`, HashToken("handover:"+claim), now).Scan(&old)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM evening_mail WHERE request_id IN (SELECT id FROM evening_requests WHERE owner_hash=?)`, old); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `UPDATE evening_requests SET owner_hash=?, name=?, phone=?, call_note='',client='' WHERE owner_hash=? AND expires_at>?`, HashToken("evening:"+code), name, phone, old, now)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return GroupRequestCode(code), nil
}

// A pending address is never returned, even to the mediator.
func (s *Store) OrganiserContact(ctx context.Context, id int64) (address, state string) {
	var pending, failed bool
	err := s.DB.QueryRowContext(ctx, `SELECT address,verify_hash IS NOT NULL,failed FROM evening_mail JOIN evening_requests ON id=request_id
 WHERE id=? AND expires_at>? AND (verify_hash IS NULL OR added_at>?2-86400)`, id, s.clock()).Scan(&address, &pending, &failed)
	if err != nil {
		return "", ""
	}
	if pending {
		return "", "pending"
	}
	if failed {
		return address, "failed"
	}
	return address, "verified"
}

func (s *Store) BeginOrganiserMail(ctx context.Context, id int64, address string) (string, error) {
	tok, h := NewToken()
	now := s.clock()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO evening_mail(request_id,address,verify_hash,added_at)
 SELECT id,?,?,? FROM evening_requests WHERE id=? AND expires_at>?3 AND state NOT IN ('afgezegd','afgewezen')
 ON CONFLICT(request_id) DO UPDATE SET address=excluded.address,verify_hash=excluded.verify_hash,added_at=excluded.added_at
 WHERE verify_hash IS NOT NULL AND added_at<=?3-86400`, address, h, now, id)
	if err != nil {
		return "", err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return "", ErrNotFound
	}
	return tok, nil
}

func (s *Store) VerifyOrganiserMail(ctx context.Context, token string) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `UPDATE evening_mail SET verify_hash=NULL WHERE verify_hash=? AND added_at>?-86400
 AND request_id IN (SELECT id FROM evening_requests WHERE expires_at>?2 AND state NOT IN ('afgezegd','afgewezen')) RETURNING request_id`, HashToken(token), s.clock()).Scan(&id)
	return id, err
}

func (s *Store) OrganiserMailView(ctx context.Context, token string) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM evening_mail_links JOIN evening_requests ON request_id=id WHERE read_hash=? AND expires_at>?`, HashToken(token), s.clock()).Scan(&id)
	return id, err
}

// OrganiserStopValid: does this stop link still name an address? Stopping
// deletes the address and with it its links.
func (s *Store) OrganiserStopValid(ctx context.Context, token string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM evening_mail_links WHERE stop_hash=?)`, HashToken(token)).Scan(&ok)
	return ok
}

// StopOrganiserMail deletes the address the stop link names; ErrNotFound
// for a token that names none (made up, or already used).
func (s *Store) StopOrganiserMail(ctx context.Context, token string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM evening_mail WHERE request_id=(SELECT request_id FROM evening_mail_links WHERE stop_hash=?)`, HashToken(token))
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Do not mark a replacement contact when a late SMTP result arrives.
func (s *Store) OrganiserDelivery(ctx context.Context, id int64, read string, failed bool) {
	s.DB.ExecContext(ctx, `UPDATE evening_mail SET failed=? WHERE request_id=?
 AND EXISTS(SELECT 1 FROM evening_mail_links WHERE request_id=?2 AND read_hash=?)`, failed, id, HashToken(read))
}

type OrganiserNotice struct {
	Address, Day, Kind, Read, Stop string
}

// Claim at most one notice for a change. Only agreement edits that
// actually ask the organiser to return carry a new revision.
func (s *Store) OrganiserNotice(ctx context.Context, id int64, edit bool) (n OrganiserNotice, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var state, prev string
		var rev int64
		err := tx.QueryRowContext(ctx, `SELECT address,day,state,last_notice,card_rev FROM evening_mail JOIN evening_requests ON id=request_id WHERE id=? AND expires_at>? AND verify_hash IS NULL`, id, s.clock()).Scan(&n.Address, &n.Day, &state, &prev, &rev)
		if err != nil {
			return err
		}
		n.Kind = state
		switch state {
		case "afgewezen":
			_, err = tx.ExecContext(ctx, `DELETE FROM evening_mail WHERE request_id=?`, id)
			return err
		case "gebeld", "rond":
		case "voorstel", "afspraken":
			if edit || (state == "afspraken" && prev == "") {
				n.Kind = "gewijzigd"
			} else if state == "afspraken" || prev != "" && prev != "gebeld" {
				return ErrNotFound
			}
		default:
			return ErrNotFound
		}
		key := n.Kind
		if edit && key == "gewijzigd" {
			key += fmt.Sprint(rev)
		}
		if key == prev {
			return ErrNotFound
		}
		if _, err = tx.ExecContext(ctx, `UPDATE evening_mail SET last_notice=? WHERE request_id=?`, key, id); err != nil {
			return err
		}
		var read, stop []byte
		n.Read, read = NewToken()
		n.Stop, stop = NewToken()
		_, err = tx.ExecContext(ctx, `INSERT INTO evening_mail_links(request_id,read_hash,stop_hash) VALUES(?,?,?)`, id, read, stop)
		return err
	})
	return n, err
}

func (s *Store) PurgeOrganiserContacts(ctx context.Context) error {
	now := s.clock()
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM evening_handover WHERE until_at<=?`, now); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM evening_mail WHERE (verify_hash IS NOT NULL AND added_at<=?-86400)
 OR request_id IN (SELECT id FROM evening_requests WHERE expires_at<=?1 OR state IN ('afgewezen','afgezegd'))`, now)
	return err
}
