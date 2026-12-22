package store

import (
	"context"
	"database/sql"
	"errors"
)

// AvailabilityBase is one day part as seen in the preview. An unanswered
// part has an empty answer. The current member always supplies the identity.
type AvailabilityBase struct {
	Day       string `json:"day"`
	Part      string `json:"part"`
	Answer    string `json:"answer"`
	Updated   int64  `json:"updated_at"`
	Confirmed int64  `json:"confirmed_at"`
	Weekly    bool   `json:"weekly"`
}

// AvailabilityUndo is kept server-side. Restoring an old hand answer must
// not renew its age or turn it into a fresh override in another band.
type AvailabilityUndo struct {
	before []Availability
	answer string
	at     int64
}

func (s *Store) SetAvailabilityRange(ctx context.Context, m Member, base []AvailabilityBase, answer string) (AvailabilityUndo, error) {
	undo := AvailabilityUndo{answer: answer, at: nowMS()}
	err := s.changeAnswers(ctx, m, base, func(tx *sql.Tx, _ int, old Availability) error {
		undo.before = append(undo.before, old)
		t := undo.at / 1000
		return writeAvailability(ctx, tx, m, Availability{Day: old.Day, Part: old.Part, Answer: answer, Updated: t, Confirmed: t, setMS: undo.at})
	})
	return undo, err
}

func (s *Store) UndoAvailabilityRange(ctx context.Context, m Member, undo AvailabilityUndo) error {
	base := make([]AvailabilityBase, len(undo.before))
	for i, a := range undo.before {
		base[i] = AvailabilityBase{Day: a.Day, Part: a.Part, Answer: undo.answer, Updated: undo.at / 1000, Confirmed: undo.at / 1000}
	}
	return s.changeAnswers(ctx, m, base, func(tx *sql.Tx, i int, current Availability) error {
		old := undo.before[i]
		if current.setMS != undo.at || old.Member != m.ID {
			return ErrStale
		}
		if old.Weekly {
			old.Answer = ""
		}
		return writeAvailability(ctx, tx, m, old)
	})
}

// Check the whole selection against the preview in one write transaction.
// Busy dates are never overridden in bulk, including on undo.
func (s *Store) changeAnswers(ctx context.Context, m Member, base []AvailabilityBase, write func(*sql.Tx, int, Availability) error) error {
	if len(base) == 0 {
		return ErrConflict
	}
	first, last := base[0].Day, base[0].Day
	for _, a := range base {
		first = min(first, a.Day)
		last = max(last, a.Day)
	}
	busy, err := s.cells().busyDays(ctx, m.Workspace.ID, first, last)
	if err != nil {
		return err
	}
	blocked := map[string]bool{}
	for _, d := range busy {
		if d.Member == m.ID {
			blocked[d.Day+d.Part] = true
		}
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `UPDATE availability SET answer=answer WHERE 0`); err != nil {
			return err
		}
		for i, b := range base {
			if blocked[b.Day+b.Part] {
				return ErrStale
			}
			a := Availability{Member: m.ID, Day: b.Day, Part: b.Part}
			err := tx.QueryRowContext(ctx, `SELECT answer,updated_at,confirmed_at,weekly,set_ms,coalesce(answered_by,0) FROM availability WHERE member_id=? AND day=? AND part=?`, m.ID, b.Day, b.Part).Scan(&a.Answer, &a.Updated, &a.Confirmed, &a.Weekly, &a.setMS, &a.By)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if a.Answer != b.Answer || a.Updated != b.Updated || a.Confirmed != b.Confirmed || a.Weekly != b.Weekly {
				return ErrStale
			}
			if err := write(tx, i, a); err != nil {
				return err
			}
		}
		return nil
	})
}
