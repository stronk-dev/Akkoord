package store

import (
	"context"
	"database/sql"
	"time"
)

// VenueChoice is the band's own report of a phone call. There is no
// provider calendar. Only workspaces with a synthetic fixture see this.
type VenueChoice struct {
	Rev      int64  `json:"rev"`
	Phase    string `json:"phase"`
	Room     string `json:"room"`
	Day      string `json:"day"`
	Start    string `json:"start"`
	Until    string `json:"until"`
	Amount   int64  `json:"amount"`
	Deadline string `json:"deadline"`
	Checked  string `json:"checked"`
	Paid     bool   `json:"recorded"`
	Review   bool   `json:"review"`
}

const venueCurrent = `c.day=e.day AND c.part=e.part AND c.start=e.start AND c.label=e.place AND e.kind='repetitie' AND e.state!='geschrapt'`

func (s *Store) Venue(ctx context.Context, m Member, id int64) (*VenueChoice, error) {
	if m.Tier != TierLid {
		return nil, ErrForbidden
	}
	var v VenueChoice
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(c.rev,0),coalesce(c.phase,''),coalesce(c.room,''),coalesce(c.day,e.day),coalesce(c.start,e.start,''),coalesce(c.until,''),coalesce(c.amount,0),coalesce(c.deadline,''),coalesce(b.display_name,''), c.wbw IS NOT NULL OR c.pot IS NOT NULL, c.phase IS 'confirmed' AND NOT coalesce((`+venueCurrent+`),0)
 FROM events e JOIN venue_pilot p ON p.workspace_id=e.workspace_id
 LEFT JOIN venue_choices c ON c.event_id=e.id LEFT JOIN members b ON b.id=c.checked_by
 WHERE e.workspace_id=? AND e.id=? AND e.kind='repetitie' AND e.state!='geschrapt'`, m.Workspace.ID, id).Scan(&v.Rev, &v.Phase, &v.Room, &v.Day, &v.Start, &v.Until, &v.Amount, &v.Deadline, &v.Checked, &v.Paid, &v.Review)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return &v, err
}

func venueTime(v string) bool { _, err := time.Parse("15:04", v); return len(v) == 5 && err == nil }

func (s *Store) ChangeVenue(ctx context.Context, m Member, id, base int64, v VenueChoice) error {
	if m.Tier != TierLid {
		return ErrForbidden
	}
	ws := m.Workspace.ID
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var day, part, place, phase, old string
	var rev int64
	err = tx.QueryRowContext(ctx, `SELECT e.day,e.part,e.place,coalesce(c.rev,0),coalesce(c.phase,''),coalesce(c.label,'')
 FROM events e JOIN venue_pilot p ON p.workspace_id=e.workspace_id LEFT JOIN venue_choices c ON c.event_id=e.id
 WHERE e.id=? AND e.workspace_id=? AND e.rev=? AND e.kind='repetitie' AND e.state!='geschrapt'`, id, ws, base).Scan(&day, &part, &place, &rev, &phase, &old)
	if err == sql.ErrNoRows {
		return ErrStale
	}
	if err != nil {
		return err
	}
	if rev != v.Rev {
		return ErrStale
	}
	switch v.Phase {
	case "lost":
		if phase != "confirmed" && phase != "pending" {
			return ErrBadChoice
		}
		if _, err = tx.ExecContext(ctx, `UPDATE venue_choices SET rev=rev+1,phase='lost' WHERE event_id=?`, id); err != nil {
			return err
		}
		if phase == "confirmed" && place == old {
			_, err = tx.ExecContext(ctx, `UPDATE events SET place='',updated_by=?,updated_at=?,rev=rev+1 WHERE id=? AND workspace_id=?`, m.ID, now(), id, ws)
		}
	case "pending", "confirmed":
		if v.Room != "A" && v.Room != "B" || !venueTime(v.Start) || !venueTime(v.Until) || v.Start >= v.Until || v.Amount < 0 || v.Amount > 10000000 || v.Day != day {
			return ErrBadChoice
		}
		if v.Deadline != "" {
			if _, err = time.Parse("2006-01-02", v.Deadline); err != nil || v.Deadline > day {
				return ErrBadChoice
			}
		}
		if v.Phase == "pending" && phase == "confirmed" {
			return ErrConflict
		}
		label := "Studio Demo · Zaal " + v.Room
		if v.Phase == "confirmed" {
			var clash bool
			err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM venue_choices c JOIN events e ON e.id=c.event_id
    WHERE e.workspace_id=? AND e.id!=? AND c.phase='confirmed' AND c.room=? AND c.day=? AND c.start<? AND c.until>? AND e.state!='geschrapt')`, ws, id, v.Room, day, v.Until, v.Start).Scan(&clash)
			if err != nil {
				return err
			}
			if clash {
				return ErrConflict
			}
			if _, err = tx.ExecContext(ctx, `UPDATE events SET place=?,start=?,updated_by=?,updated_at=?,rev=rev+1 WHERE id=? AND workspace_id=?`, label, v.Start, m.ID, now(), id, ws); err != nil {
				return err
			}
		}
		// Replacing a room never erases a payment or suggests a second charge.
		_, err = tx.ExecContext(ctx, `INSERT INTO venue_choices(event_id,rev,phase,room,label,day,part,start,until,amount,deadline,checked_by)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_id) DO UPDATE SET rev=excluded.rev,phase=excluded.phase,room=excluded.room,label=excluded.label,day=excluded.day,part=excluded.part,start=excluded.start,until=excluded.until,amount=excluded.amount,deadline=excluded.deadline,checked_by=excluded.checked_by`, id, rev+1, v.Phase, v.Room, label, day, part, v.Start, v.Until, v.Amount, v.Deadline, m.ID)
	default:
		return ErrBadChoice
	}
	if err != nil {
		return err
	}
	if err = logChange(ctx, tx, m, day, part, "gewijzigd", "repetitie"); err != nil {
		return err
	}
	return tx.Commit()
}

// The ledger insert and this claim commit together, whichever route wins.
func claimVenueCost(ctx context.Context, tx *sql.Tx, ws, id, rev, wbwID, potID int64) error {
	res, err := tx.ExecContext(ctx, `UPDATE venue_choices AS c SET wbw=?,pot=?,rev=rev+1
 WHERE event_id=? AND rev=? AND wbw IS NULL AND pot IS NULL AND phase='confirmed'
 AND EXISTS(SELECT 1 FROM events e JOIN venue_pilot p ON p.workspace_id=e.workspace_id WHERE e.id=c.event_id AND e.workspace_id=? AND `+venueCurrent+`)`, nullable(wbwID), nullable(potID), id, rev, ws)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrConflict
	}
	return nil
}
