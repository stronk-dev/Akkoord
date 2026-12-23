package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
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
// invaller of by's band, or is by. Any day part counts, with or without an
// appointment: a round of open dates is marked from the group chat too (G23,
// I21's baseline: someone marks the passive member's yes-days).
// ErrOwnAnswer: target answered this day part themselves. A standing weekly
// answer is a default, not their word for that date: a via answer may fill
// over it for that one date (leader, 22 Dec 2026), and taking it back brings
// the weekly answer back. The member hears of it in the bell only (kind
// invullen, never a push or a mail), until the answer is theirs again.
func (s *Store) SetAvailabilityFor(ctx context.Context, by Member, target int64, day, part, answer string) error {
	if target == by.ID || by.Tier != TierLid {
		return ErrNotFound
	}
	var ok bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE id = ? AND workspace_id = ? AND removed_at IS NULL AND tier IN ('lid', 'invaller'))`,
		target, by.Workspace.ID).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return s.setAvailabilityVia(ctx, by.Workspace.ID, by.ID, target, day, part, answer, false)
}

// setAvailabilityVia is the one write of an answer given for someone else:
// Invullen voor (SetAvailabilityFor) and a date round's grid or link
// (SetRoundCell). filler is the lid who heard it, or viaLink (-1: through the
// round's group link, who did not say). force fills over the member's own
// answer (the round page asked "Toch wijzigen?"); without it ErrOwnAnswer.
// The caller has checked that target belongs to the band.
func (s *Store) setAvailabilityVia(ctx context.Context, ws, filler, target int64, day, part, answer string, force bool) error {
	err := s.tx(ctx, func(tx *sql.Tx) error {
		// Acquire the writer before reading (see SetAvailability).
		if _, err := tx.ExecContext(ctx, `UPDATE availability SET answer=answer WHERE 0`); err != nil {
			return err
		}
		// The notice links the appointment when one goes ahead, else the day.
		var event sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT id FROM events WHERE workspace_id = ? AND day = ? AND part = ? AND state <> 'geschrapt' ORDER BY id LIMIT 1`,
			ws, day, part).Scan(&event)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		var old string
		var via int64
		var weekly bool
		err = tx.QueryRowContext(ctx, `SELECT answer, coalesce(answered_by, 0), weekly FROM availability WHERE member_id = ? AND day = ? AND part = ?`, target, day, part).Scan(&old, &via, &weekly)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			if answer == "" {
				return nil // nothing to take back
			}
		case err != nil:
			return err
		case via == 0 && !force && (!weekly || answer == ""):
			return ErrOwnAnswer
		}
		// One bell notice per date, the latest; none once it is taken back.
		if _, err := tx.ExecContext(ctx, `DELETE FROM notices WHERE member_id = ? AND kind = 'invullen' AND day = ? AND read_at IS NULL AND what LIKE ?`, target, day, "%:"+part); err != nil {
			return err
		}
		if answer != "" {
			if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, event_id, day, what, created_at) VALUES (?, 'invullen', ?, ?, ?, ?, ?)`,
				target, nullable(max(filler, 0)), event, day, answer+":"+part, nowMS()); err != nil {
				return err
			}
		}
		t, ms := now(), nowMS()
		if old == answer && answer != "" && !weekly {
			// The same answer heard again: re-confirmed, now via filler.
			_, err := tx.ExecContext(ctx, `UPDATE availability SET confirmed_at = ?, set_ms = ?, answered_by = ? WHERE member_id = ? AND day = ? AND part = ?`, t, ms, filler, target, day, part)
			return err
		}
		m := Member{ID: target, Workspace: Workspace{ID: ws}}
		return writeAvailability(ctx, tx, m, Availability{Day: day, Part: part, Answer: answer, Updated: t, Confirmed: t, setMS: ms, By: filler})
	})
	if err == nil {
		s.noticed(0, target, 0)
	}
	return err
}

// currentFillNotice: the answer is still the one a bandmate filled in. Once
// it is the member's own again (Klopt, their own answer) the notice is done.
func (s *Store) currentFillNotice(ctx context.Context, m Member, n *Notice) bool {
	answer, part, _ := strings.Cut(n.What, ":")
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM availability WHERE member_id = ? AND day = ? AND part = ? AND answered_by IS NOT NULL)`, m.ID, n.Day, part).Scan(&ok)
	n.What, n.State = answer, part
	return ok
}
