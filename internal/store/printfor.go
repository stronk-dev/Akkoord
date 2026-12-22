package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// PrintFor is what a bandmate needs to print a song or a set for this member
// (Voor wie in the print dialogs, docs/UX.md §4b4 (d)): their part, key, capo
// and paper. Only print settings leave the account's document; the rest of it
// (theme, language, filters, notices) never does.
type PrintFor struct {
	ID         int64           `json:"id"`
	Name       string          `json:"name"`
	Instrument string          `json:"instrument"` // this band's instrument ('' = the account's, in settings)
	Usual      []string        `json:"usual"`      // the parts they usually play here
	Settings   json.RawMessage `json:"settings"`   // print keys only (PrintSettingKeys)
	Views      []SongView      `json:"views"`      // their own key and capo per song
}

// PrintSettingKeys are the settings that shape a printed sheet: paper, fit,
// what is shown and how chords and grips are written. Everything else in the
// account's document stays with the account.
var PrintSettingKeys = []string{
	"paper", "margin", "punch", "duplex", "printFoot", "setIndex", "maxPages", "columns", "textSize",
	"printAllParts", "hideTabs", "hideSolos", "grips", "capoView", "sheetReading", "sheetPart",
	"accidentals", "hNotation", "lefty", "lab", "diaSize", "instrument", "chordColor", "chordBold",
}

// PrintProfile loads member id of band ws for a bandmate's print. Only a lid
// or an invaller is printed for (ErrNotFound otherwise).
func (s *Store) PrintProfile(ctx context.Context, ws, id int64) (PrintFor, error) {
	out := PrintFor{ID: id, Usual: []string{}, Views: []SongView{}}
	var acct sql.NullInt64
	var tier string
	err := s.DB.QueryRowContext(ctx, `SELECT display_name, coalesce(instrument, ''), account_id, tier FROM members
		WHERE id = ? AND workspace_id = ? AND removed_at IS NULL`, id, ws).Scan(&out.Name, &out.Instrument, &acct, &tier)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && tier != TierLid && tier != TierInvaller) {
		return out, ErrNotFound
	}
	if err != nil {
		return out, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT role FROM member_roles WHERE member_id = ? AND usual = 1 ORDER BY role`, id)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var r string
		if err := rows.Scan(&r); err != nil {
			rows.Close()
			return out, err
		}
		out.Usual = append(out.Usual, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	doc := map[string]json.RawMessage{}
	if acct.Valid {
		all, err := s.MemberSettings(ctx, acct.Int64)
		if err != nil {
			return out, err
		}
		var full map[string]json.RawMessage
		if json.Unmarshal(all.Settings, &full) == nil {
			for _, k := range PrintSettingKeys {
				if v, ok := full[k]; ok {
					doc[k] = v
				}
			}
		}
	}
	out.Settings, _ = json.Marshal(doc)
	out.Views, err = s.MySongViews(ctx, ws, id)
	return out, err
}
