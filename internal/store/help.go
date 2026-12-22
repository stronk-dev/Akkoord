package store

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
)

// Hoe werkt dit? per place (F17, I20 design §7.2). What the account keeps:
// whether the explanation opens by itself on a first visit (the setting
// "Uitleg bij het eerste bezoek") and which places already opened it. Only
// place keys and times, never what the person read or did there.

// HelpPlaceMax: how many places one account can mark. The app has about
// forty; the cap keeps a misbehaving client from filling the table.
const HelpPlaceMax = 200

// ErrHelpPlace: a place key the app never writes, or one more than HelpPlaceMax.
var ErrHelpPlace = errors.New("unknown place")

var helpPlace = regexp.MustCompile(`^[a-z][A-Za-z0-9]{0,39}$`)

// ValidHelpPlace: a place key as the app writes it ("liedjes", "bandPot"; web/src/app/helppure.ts).
func ValidHelpPlace(p string) bool { return helpPlace.MatchString(p) }

// HelpState: the setting (on unless the account switched it off, or existed
// before the feature landed) and the places seen, oldest first.
func (s *Store) HelpState(ctx context.Context, acct int64) (auto bool, seen []string, err error) {
	auto = true
	var a int
	switch err = s.DB.QueryRowContext(ctx, `SELECT auto FROM help_pref WHERE account_id = ?`, acct).Scan(&a); {
	case err == nil:
		auto = a == 1
	case errors.Is(err, sql.ErrNoRows):
		err = nil
	default:
		return
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT place FROM help_seen WHERE account_id = ? ORDER BY seen_at, place`, acct)
	if err != nil {
		return
	}
	defer rows.Close()
	seen = []string{}
	for rows.Next() {
		var p string
		if err = rows.Scan(&p); err != nil {
			return
		}
		seen = append(seen, p)
	}
	err = rows.Err()
	return
}

// SetHelpAuto stores the setting as an explicit choice.
func (s *Store) SetHelpAuto(ctx context.Context, acct int64, on bool) error {
	v := 0
	if on {
		v = 1
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO help_pref(account_id, auto, at) VALUES (?, ?, ?)
		ON CONFLICT(account_id) DO UPDATE SET auto = excluded.auto, at = excluded.at`, acct, v, s.nowTime().UnixMilli())
	return err
}

// MarkHelpSeen records that the explanation of place opened by itself.
// Marking a place twice keeps the first time. ErrHelpPlace for a key the app
// never writes, or when the account already marked HelpPlaceMax places.
func (s *Store) MarkHelpSeen(ctx context.Context, acct int64, place string) error {
	if !ValidHelpPlace(place) {
		return ErrHelpPlace
	}
	res, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO help_seen(account_id, place, seen_at)
		SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM help_seen WHERE account_id = ?1) < ?4`,
		acct, place, s.nowTime().UnixMilli(), HelpPlaceMax)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		var there bool
		s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM help_seen WHERE account_id = ? AND place = ?)`, acct, place).Scan(&there)
		if !there {
			return ErrHelpPlace
		}
	}
	return nil
}
