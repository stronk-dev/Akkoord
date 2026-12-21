package store

import (
	"context"
	"database/sql"
	"time"
)

// NotificationPrefs is personal, across bands and devices. Only a verified
// address can receive the overview. Consent lives on that address, so removing
// it or unsubscribing works independently of these topic choices.
type NotificationPrefs struct {
	PleinPrefs
	Scene  bool `json:"scene"`
	Band   bool `json:"band"`
	Email  bool `json:"email"`
	Legacy bool `json:"legacy"`
}

func (s *Store) NotificationPrefs(ctx context.Context, acct int64) (NotificationPrefs, error) {
	p := NotificationPrefs{PleinPrefs: DefaultPleinPrefs}
	var chosen bool
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(quiet,1),coalesce(quiet_from,23),coalesce(quiet_to,9),coalesce(tz_min,60),coalesce(digest,0),
 coalesce(quiet_zone,'Europe/Amsterdam'),coalesce(weekly_scene,1),coalesce(weekly_band,0),coalesce(weekly_chosen,0),
 EXISTS(SELECT 1 FROM mail_addresses WHERE account_id=a.id AND verified_at IS NOT NULL AND digest=1)
 FROM accounts a LEFT JOIN plein_prefs p ON p.account_id=a.id WHERE a.id=?`, acct).Scan(&p.Quiet, &p.From, &p.To, &p.TZ, &p.Digest, &p.Zone, &p.Scene, &p.Band, &chosen, &p.Email)
	p.Legacy = p.Email && !chosen
	if p.Legacy {
		p.Band = true
	}
	return p, err
}

// Quiet-only changes never recombine old subscriptions or opt back into mail.
// A stale tab may not silently undo an unsubscribe.
func (s *Store) PutNotificationPrefs(ctx context.Context, acct int64, p NotificationPrefs, weekly, wasEmail bool, now time.Time) error {
	if p.Quiet && p.From == p.To {
		return ErrPlein
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if !weekly {
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM plein_prefs WHERE account_id=? AND digest=1)`, acct).Scan(&p.Digest); err != nil {
				return err
			}
		}
		if err := putQuiet(ctx, tx, acct, p.PleinPrefs); err != nil {
			return err
		}
		until := QuietUntil(p.PleinPrefs, now)
		if until.IsZero() {
			until = now
		}
		if _, err := tx.ExecContext(ctx, `UPDATE plein_held SET release_at=? WHERE account_id=? AND kind!='check-topic'`, until.UnixMilli(), acct); err != nil {
			return err
		}
		if !weekly {
			return nil
		}
		var email bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM mail_addresses WHERE account_id=? AND verified_at IS NOT NULL AND digest=1)`, acct).Scan(&email); err != nil {
			return err
		}
		if email != wasEmail {
			return ErrConflict
		}
		if p.Email && !(p.Scene || p.Band || p.Digest) {
			return ErrPlein
		}
		if p.Email != email {
			if err := affected(tx.ExecContext(ctx, `UPDATE mail_addresses SET digest=? WHERE account_id=? AND verified_at IS NOT NULL`, p.Email, acct)); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `UPDATE plein_prefs SET weekly_scene=?,weekly_band=?,weekly_chosen=1 WHERE account_id=?`, p.Scene, p.Band, acct)
		return err
	})
}

// Week is assembled for the viewer, never cached in a public snapshot. The
// mail renderer receives counts only for scene and pleinen, never text.
type Week struct {
	Events        []WeekEvent   `json:"events,omitempty"`
	Pleinen       []DigestPlein `json:"pleinen,omitempty"`
	ActivePleinen int           `json:"-"`
	Upcoming      int           `json:"upcoming,omitempty"`
	Matches       int           `json:"matches,omitempty"`
	Releases      int           `json:"releases,omitempty"`
	Lines         []FollowLine  `json:"lines,omitempty"`
	Band          bool          `json:"band"`
}

func (s *Store) Week(ctx context.Context, acct int64, now time.Time, since int64, mail bool) (Week, error) {
	var out Week
	p, err := s.NotificationPrefs(ctx, acct)
	if err != nil {
		return out, err
	}
	if mail && !p.Email {
		return out, nil
	}
	if p.Legacy {
		if mail {
			p.Scene = false
			p.Digest = false
		} else {
			p.Band = false
		}
	} else if !mail && p.Email {
		return out, nil
	}
	now = now.In(p.Location())
	out.Band = p.Band
	if p.Band {
		mon := now.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
		out.Events, err = s.AccountWeek(ctx, acct, mon.Format(time.DateOnly), mon.AddDate(0, 0, 6).Format(time.DateOnly))
		if err != nil {
			return out, err
		}
	}
	if p.Scene {
		items, err := s.SceneAgenda(ctx, acct, now.Format(time.DateOnly), false)
		if err != nil {
			return out, err
		}
		for _, a := range items {
			if a.Followed && !a.Host && a.SharedAt > since && !(a.Kind == "jam" && a.Series != nil && a.Series.Following) {
				out.Upcoming++
			}
		}
		out.Matches = s.prikMatchesSince(ctx, acct, since)
		lines, n := s.followedSince(ctx, acct, since)
		out.Releases = n
		if !mail {
			out.Lines = lines
		}
	}
	if p.Digest {
		ps, err := s.Digest(ctx, Member{Account: acct, Tier: TierHome}, now)
		if err != nil {
			return out, err
		}
		out.ActivePleinen = len(ps)
		if !mail {
			out.Pleinen = ps
		}
	}
	return out, nil
}
