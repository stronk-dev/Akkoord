package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
)

// Admin calls (S86, DESIGN §6.4 *The server calls its admins*): besides band
// requests and reports, a problem report, a plan request, a held invite and
// a failed job each reach the admins as a notice, once, until resolved.

// AdminFirst gives, per queue, the one waiting item when exactly one waits
// (problems, plans, reports), so a notice or Vandaag's Beheer line can open
// that item itself instead of the list. A queue with none or several is
// left out.
func (s *Store) AdminFirst(ctx context.Context) map[string]int64 {
	out := map[string]int64{}
	for key, q := range map[string]string{
		"problems": `SELECT min(id), count(*) FROM problem_reports WHERE done_at IS NULL`,
		"plans":    `SELECT min(id), count(*) FROM plan_requests WHERE state='open'`,
		"reports":  `SELECT min(r.id), count(*) FROM reports r WHERE r.state='open' AND NOT ` + pleinHandledSQL,
	} {
		var id *int64
		var n int
		if s.DB.QueryRowContext(ctx, q).Scan(&id, &n) == nil && n == 1 && id != nil {
			out[key] = *id
		}
	}
	return out
}

// failedSeenKey: when an admin last looked at the failed jobs (unix ms).
const failedSeenKey = "jobs_failed_seen"

// FailedJobsUnseen counts the jobs that failed since an admin last opened
// Bewaken → Taken → Mislukt. Failed jobs stay in the list until retried, so
// the notice follows what is new to the admin, as a request queue does: the
// first failure tells, more failures add nothing until an admin looks, and
// after that the next failure is news again.
func (s *Store) FailedJobsUnseen(ctx context.Context) int {
	seen, _ := strconv.ParseInt(s.Setting(ctx, failedSeenKey), 10, 64)
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM jobs j WHERE j.state='failed' AND j.reason<>'cancelled' AND j.updated_at>? AND `+jobPermitted("j"), seen).Scan(&n)
	return n
}

// SeeFailedJobs records that an admin opened the failed jobs now.
func (s *Store) SeeFailedJobs(ctx context.Context) error {
	return s.setSetting(ctx, nil, failedSeenKey, strconv.FormatInt(nowMS(), 10))
}

// ErrHasLid: the band still has a lid, who runs it; the admin does not pick
// lids for a band that can do so itself.
var ErrHasLid = errors.New("the band has a lid")

// AppointLid is Beheer → Bands → band → *Lid aanwijzen* (S86): a band whose
// only lid is gone (their account was deleted, DESIGN §6.7 *Last lid*) gets a
// lid again from its remaining members, chosen by the admin. Refused while
// the band has a lid. The member must be signed up (an account, not a seat
// or a waiting request). A band made read-only because its last lid left
// (OrphanNote) opens again; any other state stays as it is. The admin log
// keeps who did it, for which band and member. The caller asks a fresh
// sign-in (adminOnly).
func (s *Store) AppointLid(ctx context.Context, a Actor, ws, member int64) (reopened bool, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var band, status, note string
		if err := tx.QueryRowContext(ctx, `SELECT name, status, status_note FROM workspaces WHERE id = ?`, ws).Scan(&band, &status, &note); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if _, err := openBandMove(ctx, tx, ws); err == nil {
			return ErrMoving
		}
		var has bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN accounts x ON x.id = m.account_id AND x.deleted_at IS NULL
			WHERE m.workspace_id = ? AND m.tier = 'lid' AND m.removed_at IS NULL)`, ws).Scan(&has); err != nil {
			return err
		}
		if has {
			return ErrHasLid
		}
		var name, tier string
		if err := tx.QueryRowContext(ctx, `SELECT m.display_name, m.tier FROM members m JOIN accounts x ON x.id = m.account_id AND x.deleted_at IS NULL
			WHERE m.id = ? AND m.workspace_id = ? AND m.removed_at IS NULL`, member, ws).Scan(&name, &tier); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		if tier == TierWacht {
			return ErrNotFound
		}
		if _, err := tx.ExecContext(ctx, `UPDATE members SET `+setTier+`, coach = 0 WHERE id = ?`, TierLid, s.today(), member); err != nil {
			return err
		}
		if status == BandReadonly && note == OrphanNote {
			if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status = ?, status_reason = '', status_note = '', status_at = NULL WHERE id = ?`, BandActive, ws); err != nil {
				return err
			}
			reopened = true
		}
		// The new lid is told in the bell (band leader's decision, 23 Dec
		// 2026): a fixed line that leads to Band; push and mail follow their
		// own choices under requests (server/push.go, kind "lid").
		if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, created_at) VALUES (?, 'lid', ?)`, member, nowMS()); err != nil {
			return err
		}
		detail := fmt.Sprintf("%s (lid %d) is lid", name, member)
		if reopened {
			detail += "; de band staat weer open"
		}
		return s.logTx(ctx, tx, a, "band_lid_appointed", fmt.Sprintf("%s (band %d)", band, ws), detail)
	})
	if err == nil {
		s.noticed(0, member, ws)
	}
	return reopened, err
}

// NoLid says whether a band has no lid with an account (Lid aanwijzen).
func (s *Store) NoLid(ctx context.Context, ws int64) bool {
	var has bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN accounts x ON x.id = m.account_id AND x.deleted_at IS NULL
		WHERE m.workspace_id = ? AND m.tier = 'lid' AND m.removed_at IS NULL)`, ws).Scan(&has)
	return !has
}
