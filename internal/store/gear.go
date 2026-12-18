package store

import (
	"context"
	"database/sql"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// GearBoard is always projected for a single full member. The server
// supplies the calendar date and allowed moves from the same snapshot.
type GearBoard struct {
	Today string     `json:"today"`
	Items []GearItem `json:"items"`
}
type GearItem struct {
	ID      int64      `json:"id"`
	Base    int64      `json:"base"`
	Name    string     `json:"name"`
	Band    bool       `json:"band"`
	Keeper  int64      `json:"keeper"`
	Owner   string     `json:"owner"`
	Retired bool       `json:"retired"`
	Loans   []GearLoan `json:"loans"`
	Actions []string   `json:"actions"`
}
type GearLoan struct {
	ID       int64    `json:"id"`
	Borrower int64    `json:"borrower"`
	Who      string   `json:"who"`
	From     string   `json:"from"`
	Until    string   `json:"until"`
	State    string   `json:"state"`
	Overdue  bool     `json:"overdue"`
	By       string   `json:"by"`
	At       int64    `json:"at"`
	Actions  []string `json:"actions"`
}
type GearChange struct {
	Action string `json:"action"`
	Item   int64  `json:"item"`
	Base   int64  `json:"base"`
	Loan   int64  `json:"loan"`
	Name   string `json:"name"`
	Band   bool   `json:"band"`
	From   string `json:"from"`
	Until  string `json:"until"`
}

// Gear days include both the pickup and planned return date. A late
// return holds physical custody, even if a later reservation has started.
func (g *GearItem) project(me int64, today string) {
	manager := g.Keeper == me || g.Band
	busy, out := false, false
	for _, l := range g.Loans {
		if l.State == "out" {
			out = true
		}
		if l.State == "out" || l.State == "asked" || l.State == "reserved" {
			busy = true
		}
	}
	if !g.Retired {
		if g.Keeper != me || g.Band {
			g.Actions = append(g.Actions, "ask")
		}
		if manager && !busy {
			g.Actions = append(g.Actions, "archive")
		}
		if g.Band && g.Keeper == 0 {
			g.Actions = append(g.Actions, "claim")
		}
	}
	for i := range g.Loans {
		l := &g.Loans[i]
		other := l.Borrower != me
		switch l.State {
		case "asked":
			if !other {
				l.Actions = []string{"cancel"}
			} else if manager {
				l.Actions = []string{"reserve", "decline"}
			}
		case "reserved":
			if manager && other && !out && l.From <= today && l.Until >= today {
				l.Actions = append(l.Actions, "handover")
			}
			if !other || manager {
				l.Actions = append(l.Actions, "cancel")
			}
		case "out":
			l.Overdue = l.Until < today
			if other {
				l.Actions = []string{"return"}
			}
		}
	}
}

func readGear(ctx context.Context, tx *sql.Tx, m Member, id int64, today string) (GearBoard, error) {
	b := GearBoard{Today: today, Items: []GearItem{}}
	rows, err := tx.QueryContext(ctx, `SELECT i.id,i.name,i.band_owned,coalesce(i.keeper,0),coalesce(m.display_name,''),i.archived,
 (SELECT max(id) FROM gear_revisions WHERE item_id=i.id)
 FROM gear_items i LEFT JOIN members m ON m.id=i.keeper
 WHERE i.workspace_id=?1 AND (?2=0 OR i.id=?2)
 AND (i.archived=0 OR EXISTS(SELECT 1 FROM gear_loans WHERE item_id=i.id AND state='out'))
 ORDER BY i.name COLLATE NOCASE,i.id`, m.Workspace.ID, id)
	if err != nil {
		return b, err
	}
	defer rows.Close()
	index := map[int64]int{}
	for rows.Next() {
		var g GearItem
		if err = rows.Scan(&g.ID, &g.Name, &g.Band, &g.Keeper, &g.Owner, &g.Retired, &g.Base); err != nil {
			return b, err
		}
		index[g.ID] = len(b.Items)
		b.Items = append(b.Items, g)
	}
	if err = rows.Err(); err != nil {
		return b, err
	}
	if id != 0 && len(b.Items) == 0 {
		return b, ErrNotFound
	}
	// Keep closed receipts bounded on the board. The revision log remains intact.
	loans, err := tx.QueryContext(ctx, `WITH ranked AS (
 SELECT l.*,CASE WHEN l.state IN ('asked','reserved') AND last_day<?3 THEN 'expired' ELSE l.state END AS status
 FROM gear_loans l JOIN gear_items i ON i.id=l.item_id
 WHERE i.workspace_id=?1 AND (?2=0 OR i.id=?2) AND (i.archived=0 OR l.state='out')
 ), visible AS (
 SELECT *,row_number() OVER (PARTITION BY item_id,status IN ('asked','reserved','out') ORDER BY changed_at DESC,id DESC) AS position FROM ranked
 )
 SELECT v.item_id,v.id,coalesce(v.borrower,0),coalesce(b.display_name,'Oud-lid'),v.first_day,v.last_day,v.status,
 coalesce(a.display_name,''),v.changed_at
 FROM visible v LEFT JOIN members b ON b.id=v.borrower LEFT JOIN members a ON a.id=v.actor
 WHERE status IN ('asked','reserved','out') OR position<=5 ORDER BY v.first_day,v.id`, m.Workspace.ID, id, today)
	if err != nil {
		return b, err
	}
	defer loans.Close()
	for loans.Next() {
		var key int64
		var l GearLoan
		if err = loans.Scan(&key, &l.ID, &l.Borrower, &l.Who, &l.From, &l.Until, &l.State, &l.By, &l.At); err != nil {
			return b, err
		}
		if i, ok := index[key]; ok {
			b.Items[i].Loans = append(b.Items[i].Loans, l)
		}
	}
	if err = loans.Err(); err != nil {
		return b, err
	}
	for i := range b.Items {
		b.Items[i].project(m.ID, today)
	}
	return b, nil
}

func (s *Store) Gear(ctx context.Context, m Member) (GearBoard, error) {
	var board GearBoard
	if m.Tier != TierLid {
		return board, ErrForbidden
	}
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		var err error
		board, err = readGear(ctx, tx, m, 0, time.Now().Format(time.DateOnly))
		return err
	})
	return board, err
}

func (s *Store) ChangeGear(ctx context.Context, m Member, q GearChange) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		// Lock before loading the current version and checking other reservations.
		if _, err := tx.ExecContext(ctx, "UPDATE gear_items SET actor=actor WHERE 0"); err != nil {
			return err
		}
		if err := activeLid(ctx, tx, m); err != nil {
			return err
		}
		now := time.Now()
		today := now.Format(time.DateOnly)
		if q.Action == "add" {
			name := strings.TrimSpace(q.Name)
			if q.Item != 0 || q.Loan != 0 || q.Base != 0 || name == "" || strings.ContainsAny(name, "\r\n") || utf8.RuneCountInString(name) > 80 {
				return ErrBadChoice
			}
			_, err := tx.ExecContext(ctx, "INSERT INTO gear_items(workspace_id,name,band_owned,keeper,actor) VALUES(?,?,?,?,?)", m.Workspace.ID, name, q.Band, m.ID, m.ID)
			return err
		}
		if q.Item < 1 {
			return ErrBadChoice
		}
		b, err := readGear(ctx, tx, m, q.Item, today)
		if err != nil {
			return err
		}
		g := b.Items[0]
		if g.Base != q.Base {
			return ErrConflict
		}
		actions := g.Actions
		var loan GearLoan
		if q.Loan != 0 {
			for _, l := range g.Loans {
				if l.ID == q.Loan {
					loan = l
					break
				}
			}
			if loan.ID == 0 {
				return ErrNotFound
			}
			actions = loan.Actions
		}
		if !slices.Contains(actions, q.Action) {
			return ErrForbidden
		}
		switch q.Action {
		case "archive":
			_, err = tx.ExecContext(ctx, "UPDATE gear_items SET archived=1,actor=? WHERE id=?", m.ID, g.ID)
		case "claim":
			_, err = tx.ExecContext(ctx, "UPDATE gear_items SET keeper=?,actor=? WHERE id=?", m.ID, m.ID, g.ID)
		case "ask":
			if q.From < today || q.Until < q.From {
				return ErrBadChoice
			}
			for _, day := range []string{q.From, q.Until} {
				if _, e := time.Parse(time.DateOnly, day); e != nil {
					return ErrBadChoice
				}
			}
			for _, l := range g.Loans {
				if l.From <= q.Until && q.From <= l.Until && (l.State == "reserved" || l.State == "out" || l.State == "asked" && l.Borrower == m.ID) {
					return ErrConflict
				}
			}
			_, err = tx.ExecContext(ctx, `INSERT INTO gear_loans(item_id,borrower,first_day,last_day,state,actor,changed_at)
    VALUES(?,?,?,?,'asked',?,?)`, g.ID, m.ID, q.From, q.Until, m.ID, now.Unix())
		default:
			if q.Action == "reserve" {
				// Asked dates are tentative. Only this transaction can award the slot.
				_, err = tx.ExecContext(ctx, `UPDATE gear_loans SET state='declined',actor=?,changed_at=?
     WHERE item_id=? AND id!=? AND state='asked' AND first_day<=? AND last_day>=?`, m.ID, now.Unix(), g.ID, loan.ID, loan.Until, loan.From)
				if err != nil {
					return err
				}
			}
			state := map[string]string{"reserve": "reserved", "cancel": "cancelled", "decline": "declined", "handover": "out", "return": "returned"}[q.Action]
			_, err = tx.ExecContext(ctx, "UPDATE gear_loans SET state=?,actor=?,changed_at=? WHERE id=? AND item_id=?", state, m.ID, now.Unix(), loan.ID, g.ID)
		}
		return err
	})
}
