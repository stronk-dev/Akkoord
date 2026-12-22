package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
)

// Moderation a place can delegate (DESIGN §10.5, SOCIAL §6): a report
// about a message in a plein (the Café included) names that plein, and the
// plein's moderators see it on the plein and answer it there with the
// plein's own tools: hide with a reason the author sees (and may appeal),
// or no action; both go into the plein's log. Beheer keeps seeing every
// report. Two categories stay with beheer: something unlawful (DSA) and
// someone younger than 16 (U12) are decisions about an account, not about
// one message, so a moderator may hide the message but the report stays
// open in Beheer. A moderator never sees who reported, and never a report
// about themselves: with no other moderator such a report is beheer's.

// pleinHandledSQL: report r (alias r) is answered by its plein's
// moderators: about a plein, not a category for beheer only, and with a
// current moderator who is not the reported person.
const pleinHandledSQL = `(r.plein_id IS NOT NULL AND r.category NOT IN ('onwettig', 'jonger16')
	AND EXISTS(SELECT 1 FROM forum_moderators pm WHERE pm.plein_id = r.plein_id AND pm.person != coalesce(r.target_account, 0)
		AND EXISTS(SELECT 1 FROM forum_people f WHERE f.person = pm.person)))`

// AdminOnlyReport: a category beheer answers itself, also in a plein.
func AdminOnlyReport(category string) bool { return category == "onwettig" || category == "jonger16" }

// PleinOfMessage: the plein message msg was written in (0: none).
func (s *Store) PleinOfMessage(ctx context.Context, msg int64) int64 {
	var id int64
	s.DB.QueryRowContext(ctx, `SELECT p.id FROM messages m JOIN conversations c ON c.id = m.conversation_id
		JOIN pleinen p ON p.space_id = c.space_id WHERE m.id = ?`, msg).Scan(&id)
	return id
}

// PleinReport is a report as a plein's moderator sees it: what was sent
// along and why, never who sent it.
type PleinReport struct {
	ID          int64      `json:"id"`
	Message     int64      `json:"message"`
	TargetLabel string     `json:"target_label"`
	Category    string     `json:"category"`
	Note        string     `json:"note,omitempty"`
	Snapshot    []SnapItem `json:"snapshot"`
	State       string     `json:"state"`
	DecidedBy   string     `json:"decided_by,omitempty"`
	DecidedAt   int64      `json:"decided_at,omitempty"`
	At          int64      `json:"at"`
	Hidden      bool       `json:"hidden,omitempty"`     // the message is hidden (by a moderator or beheer)
	AdminOnly   bool       `json:"admin_only,omitempty"` // beheer decides; the moderator may hide the message
}

// PleinReports lists plein id's reports for moderator acct: open first,
// then the newest decided (50 in all), never one about acct.
func (s *Store) PleinReports(ctx context.Context, id, acct int64) ([]PleinReport, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.target_id, r.target_label, r.category, r.note, r.snapshot_json, r.state, r.decided_by, coalesce(r.decided_at, 0), r.created_at,
		coalesce((SELECT m.hidden_at IS NOT NULL OR m.mod_hidden = 1 FROM messages m WHERE m.id = r.target_id), 0)
		FROM reports r WHERE r.plein_id = ? AND coalesce(r.target_account, 0) != ? ORDER BY r.state != 'open', r.id DESC LIMIT 50`, id, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PleinReport{}
	for rows.Next() {
		var x PleinReport
		var snap string
		if err := rows.Scan(&x.ID, &x.Message, &x.TargetLabel, &x.Category, &x.Note, &snap, &x.State, &x.DecidedBy, &x.DecidedAt, &x.At, &x.Hidden); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(snap), &x.Snapshot)
		if x.Snapshot == nil {
			x.Snapshot = []SnapItem{}
		}
		x.AdminOnly = AdminOnlyReport(x.Category)
		out = append(out, x)
	}
	return out, rows.Err()
}

// pleinWaitingSQL: open report r still waits for a moderator: not one
// that beheer decides whose message is hidden already (the moderator has
// done what they can). Used for the count, the bell and its expiry.
const pleinWaitingSQL = `(r.state = 'open' AND NOT (r.category IN ('onwettig', 'jonger16')
	AND EXISTS(SELECT 1 FROM messages m WHERE m.id = r.target_id AND (m.hidden_at IS NOT NULL OR m.mod_hidden = 1))))`

// OpenPleinReports: how many reports of plein id wait for moderator acct.
func (s *Store) OpenPleinReports(ctx context.Context, id, acct int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM reports r WHERE r.plein_id = ? AND `+pleinWaitingSQL+` AND coalesce(r.target_account, 0) != ?`, id, acct).Scan(&n)
	return n
}

// Moderator answers to a report in a plein.
const (
	PleinReportHide    = "hide"    // hide the message with a reason (the plein's own hide)
	PleinReportDismiss = "dismiss" // nothing against the plein's rules
)

// ErrAdminOnly: beheer answers this report.
var ErrAdminOnly = errors.New("report: for beheer")

// DecidePleinReport answers report id of plein for a moderator (a.Account,
// who is not the reported person). Hide uses the plein's own hide, so the
// author sees the reason and may appeal as always; a report beheer answers
// stays open after a hide. Both answers go into the plein's log.
func (s *Store) DecidePleinReport(ctx context.Context, a Actor, plein, id int64, action, reason string) (PleinReport, error) {
	var x PleinReport
	var target int64
	err := s.DB.QueryRowContext(ctx, `SELECT target_id, category, state, coalesce(target_account, 0) FROM reports WHERE id = ? AND plein_id = ?`, id, plein).Scan(&x.Message, &x.Category, &x.State, &target)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && target != 0 && target == a.Account) {
		return x, ErrNotFound
	}
	if err != nil {
		return x, err
	}
	if x.State != "open" {
		return x, ErrConflict
	}
	x.ID, x.AdminOnly = id, AdminOnlyReport(x.Category)
	label := a.Name + " · moderator"
	switch action {
	case PleinReportHide:
		if reason == "" {
			return x, ErrPlein
		}
		var hidden bool
		s.DB.QueryRowContext(ctx, `SELECT hidden_at IS NOT NULL FROM messages WHERE id = ?`, x.Message).Scan(&hidden)
		if !hidden {
			if err := s.HidePleinMessage(ctx, a, plein, x.Message, true, reason, false); err != nil {
				return x, err
			}
		}
		x.Hidden = true
		if x.AdminOnly {
			return x, s.logPlein(ctx, s.DB, plein, a.Account, a.Name, "melding: verborgen, beheer beslist", x.Message, reason, "")
		}
		x.State = "actioned"
	case PleinReportDismiss:
		if x.AdminOnly {
			return x, ErrAdminOnly
		}
		x.State = "dismissed"
	default:
		return x, ErrBadChoice
	}
	x.DecidedBy, x.DecidedAt = label, s.clock()
	return x, s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE reports SET state = ?, decided_by = ?, decided_at = ? WHERE id = ? AND state = 'open'`, x.State, label, x.DecidedAt, id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrConflict
		}
		what := map[string]string{"actioned": "melding: verborgen", "dismissed": "melding: geen actie"}[x.State]
		return s.logPlein(ctx, tx, plein, a.Account, a.Name, what, x.Message, reason, "")
	})
}

// PleinReportModerators: the accounts that get a bell notice about a new
// report in plein id (its moderators but the reported person). Empty when
// beheer answers it (no other moderator, or a category for beheer only).
func (s *Store) PleinReportModerators(ctx context.Context, id, target int64, category string) []int64 {
	if AdminOnlyReport(category) {
		return nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT pm.person FROM forum_moderators pm WHERE pm.plein_id = ? AND pm.person != ?
		AND EXISTS(SELECT 1 FROM forum_people f WHERE f.person = pm.person)`, id, target)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		if rows.Scan(&a) == nil {
			out = append(out, a)
		}
	}
	return out
}

// NotifyPleinReport puts a 'plein' notice "report" in each moderator's
// bell (not the reported person's). It names the plein, never the reporter
// or the message, and lasts while the plein has an open report for them.
// Bell only: no push, no mail (like beheer's own queue).
func (s *Store) NotifyPleinReport(ctx context.Context, id, target int64, category string) []int64 {
	told := s.PleinReportModerators(ctx, id, target, category)
	for _, acct := range told {
		s.DB.ExecContext(ctx, `DELETE FROM scene_notices WHERE account_id = ? AND kind = 'plein' AND what = 'report' AND detail = ?`, acct, strconv.FormatInt(id, 10))
		s.addPleinNotice(ctx, acct, "report", id)
	}
	return told
}

// PleinReportOf: the plein a report is about, with its title (0, "": none).
func (s *Store) PleinReportOf(ctx context.Context, report int64) (int64, string) {
	var id int64
	var title string
	s.DB.QueryRowContext(ctx, `SELECT p.id, CASE WHEN p.id = (SELECT plein_id FROM cafe) THEN 'Café' ELSE p.title END
		FROM reports r JOIN pleinen p ON p.id = r.plein_id WHERE r.id = ?`, report).Scan(&id, &title)
	return id, title
}

// Cafe loads the Café (ErrNotFound on a database without one).
func (s *Store) Cafe(ctx context.Context) (Plein, error) {
	ps, err := s.scanPleinen(ctx, `p.id = (SELECT plein_id FROM cafe)`)
	if err != nil {
		return Plein{}, err
	}
	if len(ps) == 0 {
		return Plein{}, ErrNotFound
	}
	return ps[0], nil
}
