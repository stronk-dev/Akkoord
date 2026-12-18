package store

import (
	"context"
	"database/sql"
	"errors"
)

// ---------- the personal agenda feed (DESIGN §7.0.1, Ik → Agenda) ----------

// NewAccountFeed replaces the account's personal feed token: an old
// subscription URL stops working.
func (s *Store) NewAccountFeed(ctx context.Context, acct int64) (string, error) {
	tok, h := NewToken()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM account_feeds WHERE account_id = ?`, acct); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO account_feeds(token_hash, account_id, created_at) VALUES (?,?,?)`, h, acct, now()); err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

// RevokeAccountFeed stops the account's personal feed.
func (s *Store) RevokeAccountFeed(ctx context.Context, acct int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM account_feeds WHERE account_id = ?`, acct)
	return err
}

// AccountFeedSince: when the account's current feed link was made (0: none).
func (s *Store) AccountFeedSince(ctx context.Context, acct int64) (int64, error) {
	var at int64
	err := s.DB.QueryRowContext(ctx, `SELECT created_at FROM account_feeds WHERE account_id = ?`, acct).Scan(&at)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return at, err
}

// AccountFeed resolves a personal feed token to its account.
func (s *Store) AccountFeed(ctx context.Context, token string) (int64, error) {
	var acct int64
	err := s.DB.QueryRowContext(ctx, `SELECT account_id FROM account_feeds WHERE token_hash = ?`, HashToken(token)).Scan(&acct)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return acct, err
}

// FeedBand is one band's part of a personal feed.
type FeedBand struct {
	Name   string
	Events []Event
}

// AccountFeedEvents lists, per band of the account, the events from `from`
// (YYYY-MM-DD) on as the account's tier in that band allows:
//   - lid and invaller: what the band's own feed carries (the renderer
//     leaves out proposals);
//   - aanhang: confirmed gigs only, without the planner note or the setlist
//     name; the gig details keep only their public part (times, address,
//     parking), as in aanhang's planner;
//   - wacht, oud-lid or a removed member: nothing.
func (s *Store) AccountFeedEvents(ctx context.Context, acct int64, from string) ([]FeedBand, error) {
	ms, err := s.AccountMembers(ctx, acct)
	if err != nil {
		return nil, err
	}
	out := []FeedBand{}
	for _, m := range ms {
		if !Full(m.Tier) && m.Tier != TierAanhang {
			continue
		}
		evs, err := s.AllEvents(ctx, m.Workspace.ID, from)
		if err != nil {
			return nil, err
		}
		if m.Tier == TierAanhang {
			evs = aanhangFeed(evs)
		}
		out = append(out, FeedBand{Name: m.Workspace.Name, Events: evs})
	}
	return out, nil
}

// aanhangFeed keeps the confirmed gigs, stripped to what aanhang may read.
func aanhangFeed(evs []Event) []Event {
	out := []Event{}
	for _, e := range evs {
		if e.Kind != "optreden" || e.State != "bevestigd" {
			continue
		}
		e.Note, e.CreatedBy, e.SetlistName, e.Setlist = "", "", "", 0
		if e.Details != nil {
			if d := e.Details.Public(); !d.Empty() {
				e.Details = &d
			} else {
				e.Details = nil
			}
		}
		out = append(out, e)
	}
	return out
}
