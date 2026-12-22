package store

import (
	"context"
	"database/sql"
	"errors"
)

// Voor een bandgenoot invullen (UX §4ay): a lid who heard a bandmate's answer
// elsewhere ("ik kan" in the group app, at the bar) records it for them. The
// answer counts like any other (Kom je?, Compleet, the badge, reminders stop
// asking), is marked "via {naam}" wherever answers show, and names who gave
// it in the trail. The member's own answer always wins: a via answer never
// replaces it, and the member changes or confirms a via answer with one tap
// of their own.

// ErrOwnAnswer: the member answered this day part themselves.
var ErrOwnAnswer = errors.New("the member answered themselves")

// SetAvailabilityFor records answer for member target of by's band on day
// and part, as given via by. answer "" takes back an answer that was given
// via someone (never the member's own). ErrNotFound: target is no lid or
// invaller of by's band, or is by. ErrOwnAnswer: target answered this day
// part themselves (also through their weekly rehearsal answer).
func (s *Store) SetAvailabilityFor(ctx context.Context, by Member, target int64, day, part, answer string) error {
	if target == by.ID || by.Tier != TierLid {
		return ErrNotFound
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		// Acquire the writer before reading (see SetAvailability).
		if _, err := tx.ExecContext(ctx, `UPDATE availability SET answer=answer WHERE 0`); err != nil {
			return err
		}
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))`,
			target, by.Workspace.ID).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrNotFound
		}
		var old string
		var via int64
		err := tx.QueryRowContext(ctx, `SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = ?`, target, day, part).Scan(&old, &via)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			if answer == "" {
				return nil // nothing to take back
			}
		case err != nil:
			return err
		case via == 0:
			return ErrOwnAnswer
		}
		t, ms := now(), nowMS()
		if old == answer && answer != "" {
			// The same answer heard again: re-confirmed, now via by.
			_, err := tx.ExecContext(ctx, `UPDATE availability SET confirmed_at = ?, set_ms = ?, answered_by = ? WHERE member_id = ? AND day = ? AND part = ?`, t, ms, by.ID, target, day, part)
			return err
		}
		m := Member{ID: target, Workspace: by.Workspace}
		return writeAvailability(ctx, tx, m, Availability{Day: day, Part: part, Answer: answer, Updated: t, Confirmed: t, setMS: ms, By: by.ID})
	})
}
