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

// FeedBand is one band's part of a personal feed. Label, when set, names
// the events instead of their planner kind; UID is their UID prefix
// ("event" when empty).
type FeedBand struct {
	Name   string
	Slug   string // the band's URL name, for a band's own events
	Tier   string // the account's tier in that band (aanhang has no date page)
	Label  string
	UID    string
	Events []Event
}

// sceneLabel and the invaller label follow Ik → Agenda (commitmentLabel).
var sceneLabel = map[string]string{"jam": "Open jam", "open": "Open repetitie", "gig": "Optreden"}

// AccountFeedEvents lists, per band of the account, the events from `from`
// (YYYY-MM-DD) on as the account's tier in that band allows:
//   - lid and invaller: what the band's own feed carries (the renderer
//     leaves out proposals);
//   - aanhang: confirmed gigs only, without the planner note or the setlist
//     name; the gig details keep only their public part (times, address,
//     parking), as in aanhang's planner;
//   - wacht, oud-lid or a removed member: nothing.
//
// Then, as in Ik → Agenda (MyAgenda): scene events the account answered
// "going" (kind, band, day, part, start and state; never the host's place
// or note) and invalbeurten it accepted (instrument, band, day, part,
// start, place and state), until `to`.
func (s *Store) AccountFeedEvents(ctx context.Context, acct int64, from, to string) ([]FeedBand, error) {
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
			evs = AanhangFeed(evs)
		}
		out = append(out, FeedBand{Name: m.Workspace.Name, Slug: m.Workspace.Slug, Tier: m.Tier, Events: evs})
	}
	seen := map[int64]bool{}
	for _, b := range out {
		for _, e := range b.Events {
			seen[e.ID] = true
		}
	}
	mine, err := s.MyAgenda(ctx, acct, from, to)
	if err != nil {
		return nil, err
	}
	for _, a := range mine {
		e := Event{ID: a.ID, Day: a.Day, Part: a.Part, Start: a.Start, State: a.State}
		switch a.Source {
		case "scene":
			if seen[a.ID] {
				continue
			}
			label := sceneLabel[a.Kind]
			if label == "" {
				label = a.Kind
			}
			out = append(out, FeedBand{Name: a.Band, Label: label, Events: []Event{e}})
		case "invaller":
			e.ID, e.Place = a.Request, a.Place
			out = append(out, FeedBand{Name: a.Band, Label: "Invallen · " + a.Kind, UID: "inval", Events: []Event{e}})
		}
	}
	return out, nil
}

// AanhangFeed keeps the confirmed gigs, stripped to what aanhang may read
// (the personal feed, and one gig's calendar entry: planner.go eventICS).
func AanhangFeed(evs []Event) []Event {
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
