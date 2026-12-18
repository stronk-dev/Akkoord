package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"time"
)

// Long-unused accounts (Beheer → Mensen → Lang niet gebruikt). Nothing is
// ever deleted on its own: the admin sees which accounts nobody used for
// InactiveMonths and decides per account. The server's privacy text states
// the rule (server/policy.go).
//
// Last activity uses only what is already stored, no new tracking:
//   - a session's last_seen_at (refreshed at most daily while a device is
//     used) and seen (the Mijn apparaten stamp, at most every 5 minutes);
//   - a passkey's last_used_at (every passkey sign-in);
//   - the account's password_at (only the person sets a password);
//   - the account's created_at, so a new account is never "long unused";
//   - what the person wrote, in any band and also as a former member: the
//     newest message (band chat, song and recording comments, 1-on-1s),
//     song revision and uploaded recording.
//
// Signing out deletes that device's session, so an account that signed out
// everywhere, uses only a password and wrote nothing counts from its last
// password change or its creation. The admin decides per account and sees
// the date, so such an account may show up early but never vanishes.

const (
	keyInactiveMonths     = "inactive_months"
	DefaultInactiveMonths = 24
	MinInactiveMonths     = 3
	MaxInactiveMonths     = 120
)

// lastActiveSQL: an account's last sign of use, for an accounts row a. The
// authored part is one index lookup per member of the account (migration
// 0104): messages (chat, comments, notes; unix ms), song revisions and
// recordings it uploaded; and messages written as the person (a Gesprek
// or a plein, also from no band: author_account, migration 0108).
const lastActiveSQL = `max(a.created_at, coalesce(a.password_at, 0),
 coalesce((SELECT max(max(x.last_seen_at, coalesce(x.seen, 0))) FROM sessions x WHERE x.account_id=a.id), 0),
 coalesce((SELECT max(k.last_used_at) FROM passkeys k WHERE k.account_id=a.id), 0),
 coalesce((SELECT max(g.created_at) FROM messages g WHERE g.author_account=a.id), 0)/1000,
 coalesce((SELECT max(max(
   coalesce((SELECT max(g.created_at) FROM messages g WHERE g.author_id=mm.id), 0)/1000,
   coalesce((SELECT max(v.created_at) FROM revisions v WHERE v.author_id=mm.id), 0),
   coalesce((SELECT max(r.created_at) FROM recordings r WHERE r.uploaded_by=mm.id), 0)))
  FROM members mm WHERE mm.account_id=a.id), 0))`

// ErrNotInactive: the account was used within the threshold (or is gone).
var ErrNotInactive = errors.New("this account was used recently")

// InactiveMonths: after how many months without use an account is listed.
func (s *Store) InactiveMonths(ctx context.Context) int {
	n := s.intSetting(ctx, keyInactiveMonths, DefaultInactiveMonths)
	if n < MinInactiveMonths || n > MaxInactiveMonths {
		return DefaultInactiveMonths
	}
	return n
}

// SetInactiveMonths sets the threshold (MinInactiveMonths–MaxInactiveMonths).
func (s *Store) SetInactiveMonths(ctx context.Context, a Actor, n int) error {
	if n < MinInactiveMonths || n > MaxInactiveMonths {
		return fmt.Errorf("inactive_months %d–%d", MinInactiveMonths, MaxInactiveMonths)
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyInactiveMonths, strconv.Itoa(n)); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "set", keyInactiveMonths, strconv.Itoa(n))
	})
}

// inactiveCutoff: accounts last used before this unix time are listed;
// months 0 uses the setting.
func (s *Store) inactiveCutoff(ctx context.Context, months int) int64 {
	if months <= 0 {
		months = s.InactiveMonths(ctx)
	}
	return time.Unix(s.clock(), 0).AddDate(0, -months, 0).Unix()
}

// InactiveAccounts: the Lang niet gebruikt list, longest unused first
// (months 0: the setting; `akkoord admin inactive`).
func (s *Store) InactiveAccounts(ctx context.Context, months int) ([]AccountInfo, error) {
	if months != 0 && (months < MinInactiveMonths || months > MaxInactiveMonths) {
		return nil, fmt.Errorf("months %d–%d", MinInactiveMonths, MaxInactiveMonths)
	}
	page, err := s.AdminAccountsPage(ctx, AdminQuery{Category: "inactive", Sort: "idle", InactiveMonths: months})
	return page.Items, err
}

// AccountLastActive: the account's last sign of use (see lastActiveSQL).
func (s *Store) AccountLastActive(ctx context.Context, acct int64) (int64, error) {
	var at int64
	err := s.DB.QueryRowContext(ctx, `SELECT `+lastActiveSQL+` FROM accounts a WHERE a.id = ? AND a.deleted_at IS NULL`, acct).Scan(&at)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return at, err
}

// DeleteInactive: an admin deletes a long-unused account with the normal
// Account verwijderen and its defaults: every band keeps the name, songs,
// ink and recordings; a band where this was the last lid becomes read-only.
// Refused (ErrNotInactive) when the account was used within the threshold.
func (s *Store) DeleteInactive(ctx context.Context, by Actor, acct int64) (Deleted, error) {
	at, err := s.AccountLastActive(ctx, acct)
	if err != nil {
		return Deleted{}, err
	}
	if at >= s.inactiveCutoff(ctx, 0) {
		return Deleted{}, ErrNotInactive
	}
	return s.DeleteAccount(ctx, acct, s.AccountName(ctx, acct), DeleteOpts{OrphanOK: true, Kin: &by, Inactive: true,
		Note: "lang niet gebruikt, laatst " + time.Unix(at, 0).Format("2006-01-02")})
}
