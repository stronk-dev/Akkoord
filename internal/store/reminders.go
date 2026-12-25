package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"time"
)

// A reminder names a question. The caller never supplies recipients or text.
type Reminder struct {
	Event int64  `json:"event"`
	Day   string `json:"day"`
	Part  string `json:"part"`
	Conv  int64  `json:"conv"`
}

func (s *Store) RemindersEnabled(ctx context.Context, m Member) (bool, error) {
	var enabled bool
	err := s.DB.QueryRowContext(ctx, `SELECT NOT reminders_muted FROM members
        WHERE id=? AND workspace_id=? AND removed_at IS NULL`, m.ID, m.Workspace.ID).Scan(&enabled)
	return enabled, err
}

func (s *Store) SetRemindersEnabled(ctx context.Context, m Member, enabled bool) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `UPDATE members SET reminders_muted=?
        WHERE id=? AND workspace_id=? AND removed_at IS NULL`, !enabled, m.ID, m.Workspace.ID); err != nil {
		return err
	}
	if !enabled {
		// Do not surface queued reminders again if the member opts back in.
		if _, err = tx.ExecContext(ctx, `UPDATE notices SET read_at=coalesce(read_at,?), by_member=NULL WHERE member_id=? AND kind='reminder'`, nowMS(), m.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Only whole-band proposals. No private conversations, recording anchors,
// regular messages, shared spaces or proposals that have already been decided.
func openReminderProposal(c Conv) bool {
	if d := c.Decision; d != nil {
		return c.Scope == ScopeInternal && c.Kind == KindTopic && c.Recording == 0 && c.Archived == 0 &&
			c.ClosedAt == 0 && d.State == "pending" && d.Deadline > nowMS()
	}
	return isProposal(c) && c.Scope == ScopeInternal && c.Recording == 0 && c.Archived == 0 &&
		c.ClosedAt == 0 && (c.Kind != KindDrop || (c.Song != 0 && !c.SongArchived))
}

// The global directory supplies automatic Planner replies. A manual override
// is also an answer, so the precedence between them does not matter here.
func (s *Store) reminderBusy(ctx context.Context, ws int64, q Reminder) (map[int64]bool, error) {
	if q.Event == 0 {
		return nil, nil
	}
	days, err := s.cells().busyDays(ctx, ws, q.Day, q.Day)
	if err != nil {
		return nil, err
	}
	busy := map[int64]bool{}
	for _, d := range days {
		if d.Part == q.Part && d.Answer != "" {
			busy[d.Member] = true
		}
	}
	return busy, nil
}

// Shared by send and bell/push. Recheck both hats and the current answer.
// For Planner the question belongs to the slot, not the event's creator.
// The sender's own condition (a lid, or the invaller who planned the event)
// follows in waiting().
const waitingForReminder = `
    JOIN members m ON m.workspace_id=sender.workspace_id AND m.id<>sender.id
    WHERE sender.workspace_id=? AND sender.removed_at IS NULL
      AND m.removed_at IS NULL AND NOT m.reminders_muted
      AND NOT EXISTS (SELECT 1 FROM person_blocks b WHERE
        (b.account_id=m.account_id AND b.blocked_account=sender.account_id)
        OR (b.account_id=sender.account_id AND b.blocked_account=m.account_id))`

func (q Reminder) waiting() (string, []any) {
	if q.Conv != 0 {
		return waitingForReminder + ` AND sender.tier='lid' AND m.tier='lid'
            AND NOT EXISTS (SELECT 1 FROM conversation_votes WHERE conversation_id=? AND member_id=m.id)
            AND NOT EXISTS (SELECT 1 FROM conversation_reads WHERE conversation_id=? AND member_id=m.id AND muted)`, []any{q.Conv, q.Conv}
	}
	// Whoever may edit the event may remind (MayManageEvent): a lid, or the
	// invaller who planned it.
	return waitingForReminder + ` AND (sender.tier='lid' OR sender.tier='invaller'
            AND EXISTS (SELECT 1 FROM events ev WHERE ev.id=? AND ev.workspace_id=sender.workspace_id AND ev.created_by=sender.id))
        AND m.tier IN ('lid','invaller')
        AND NOT EXISTS (SELECT 1 FROM availability WHERE day=? AND part=? AND member_id=m.id)`, []any{q.Event, q.Day, q.Part}
}

// The bell also checks s.Conv and openReminderProposal before disclosing a vote.
func (s *Store) pendingReminder(ctx context.Context, m Member, n Notice) bool {
	q := Reminder{Event: n.Event, Day: n.Day, Part: n.What, Conv: n.Conv}
	if n.Conv == 0 {
		if n.Event == 0 || !q.liveEvent(ctx, s.DB, m.Workspace.ID, s.clockNow()) {
			return false
		}
		busy, err := s.reminderBusy(ctx, m.Workspace.ID, q)
		if err != nil || busy[m.ID] {
			return false
		}
		// An invaller nobody asked for this date is not waited for (asked.go).
		if skip, err := s.unasked(ctx, m.Workspace.ID, q.Event); err != nil || skip[m.ID] {
			return false
		}
	}
	where, args := q.waiting()
	var ok bool
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM notices n JOIN members sender ON sender.id=n.by_member `+where+
		` AND n.id=? AND n.member_id=m.id AND m.id=?)`, append(append([]any{m.Workspace.ID}, args...), n.ID, m.ID)...).Scan(&ok)
	return err == nil && ok
}

// liveEvent: the date still takes a reminder: not geschrapt and not begun
// (askOpen's clock, S63), so a Herinner after the start is refused and one
// sent before it leaves the bell, push and mail once it starts.
func (q Reminder) liveEvent(ctx context.Context, db interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, ws int64, now time.Time) bool {
	var ok bool
	day := now.Format(time.DateOnly)
	err := db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM events e WHERE e.workspace_id=? AND e.id=? AND e.day=? AND e.part=?
        AND NOT (e.day < ? OR e.day = ? AND ? >= `+eventStartSQL+`) AND e.state<>'geschrapt')`,
		ws, q.Event, q.Day, q.Part, day, day, now.Format("15:04")).Scan(&ok)
	return err == nil && ok
}

// Check the result again under the write lock, even if a vote or tier change
// landed between viewing the proposal and claiming today's reminder.
func (q Reminder) check(ctx context.Context, tx *sql.Tx, ws int64, now time.Time) error {
	if q.Conv == 0 {
		if !q.liveEvent(ctx, tx, ws, now) {
			return ErrNotFound
		}
		return nil
	}
	var decision bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations
	 WHERE workspace_id=? AND id=? AND scope='internal' AND kind='topic' AND recording_id IS NULL
	 AND closed_at IS NULL AND archived_at IS NULL AND decision_state='pending' AND decision_due>?)`, ws, q.Conv, nowMS()).Scan(&decision); err != nil || decision {
		return err
	}
	// Silence counts nothing (23 Dec 2026): a proposal whose standing already
	// turned still takes votes, so a reminder goes as long as someone has not
	// voted and nobody carried it out or closed it.
	var ja, nee, neutral, total int
	err := tx.QueryRowContext(ctx, `SELECT count(*) FILTER(WHERE v.choice='ja'),count(*) FILTER(WHERE v.choice='nee'),
        count(*) FILTER(WHERE v.choice='neutraal'), count(*)
        FROM conversations c JOIN members m ON m.workspace_id=c.workspace_id AND m.tier='lid' AND m.removed_at IS NULL
        LEFT JOIN conversation_votes v ON v.conversation_id=c.id AND v.member_id=m.id
        WHERE c.workspace_id=? AND c.id=? AND c.scope='internal' AND c.kind IN ('add','drop')
        AND c.recording_id IS NULL AND c.closed_at IS NULL AND c.archived_at IS NULL
        AND (c.kind='add' OR EXISTS (SELECT 1 FROM songs WHERE id=c.song_id AND archived_at IS NULL AND deleted_at IS NULL))
        GROUP BY c.id`, ws, q.Conv).Scan(&ja, &nee, &neutral, &total)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && ja+nee+neutral >= total) {
		return ErrNotFound
	}
	return err
}

// Remind returns members for live invalidation only. The client learns
// whether today's reminder was already sent, never who muted or blocked it.
func (s *Store) Remind(ctx context.Context, m Member, q Reminder) ([]int64, bool, error) {
	ws := m.Workspace.ID
	question := "slot:" + q.Day + ":" + q.Part
	if q.Conv > 0 && q.Event == 0 && q.Day == "" && q.Part == "" {
		c, err := s.Conv(ctx, m, q.Conv)
		if err != nil {
			return nil, false, err
		}
		if !openReminderProposal(c) {
			return nil, false, ErrNotFound
		}
		question = "vote:" + strconv.FormatInt(q.Conv, 10)
		q.Part = "vote"
	} else if q.Event <= 0 || q.Conv != 0 || !q.liveEvent(ctx, s.DB, ws, s.clockNow()) {
		return nil, false, ErrNotFound
	}
	busy, err := s.reminderBusy(ctx, ws, q)
	if err != nil {
		return nil, false, err
	}
	skip := map[int64]bool{}
	if q.Event > 0 {
		// An invaller nobody asked for this date is not waited for (asked.go).
		if skip, err = s.unasked(ctx, ws, q.Event); err != nil {
			return nil, false, err
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()
	today := time.Now().Format(time.DateOnly)
	if _, err = tx.ExecContext(ctx, `DELETE FROM reminder_days WHERE workspace_id=? AND day<?`, ws, today); err != nil {
		return nil, false, err
	}
	var allowed bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE workspace_id=? AND id=? AND removed_at IS NULL
        AND (tier='lid' OR tier='invaller' AND ?>0 AND EXISTS (SELECT 1 FROM events WHERE id=? AND workspace_id=? AND created_by=?)))`,
		ws, m.ID, q.Event, q.Event, ws, m.ID).Scan(&allowed); err != nil {
		return nil, false, err
	}
	if !allowed {
		return nil, false, ErrNotFound
	}
	if err = q.check(ctx, tx, ws, s.clockNow()); err != nil {
		return nil, false, err
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO reminder_days(workspace_id,question,day) VALUES(?,?,?) ON CONFLICT DO NOTHING`, ws, question, today)
	if err != nil {
		return nil, false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, true, nil
	}
	where, args := q.waiting()
	rows, err := tx.QueryContext(ctx, `SELECT m.id FROM members sender `+where+` AND sender.id=?`, append(append([]any{ws}, args...), m.ID)...)
	if err != nil {
		return nil, false, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, false, err
		}
		if !busy[id] && !skip[id] {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, false, err
	}
	at := nowMS()
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id,kind,by_member,created_at,event_id,day,what,conversation_id)
            VALUES(?,'reminder',?,?,?,?,?,?)`, id, m.ID, at, nullable(q.Event), q.Day, q.Part, nullable(q.Conv)); err != nil {
			return nil, false, err
		}
		// Replace yesterday's copy of this question, retaining the new notice id.
		if _, err := tx.ExecContext(ctx, `DELETE FROM notices WHERE member_id=? AND kind='reminder' AND day=? AND what=?
            AND conversation_id IS ? AND created_at<?`, id, q.Day, q.Part, nullable(q.Conv), at); err != nil {
			return nil, false, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, false, err
	}
	for _, id := range ids {
		s.noticed(0, id, 0)
	}
	return ids, false, nil
}

// AskOnce asks members ids about date ev once, the way a new date asks
// (M37: putting someone on a date asks them; A2 BC-4): the same reminder
// notice as Herinner, by push and mail under their "datum" kind, only for
// who the date now asks, has not answered, is not held elsewhere, has not
// muted reminders and has not been asked about it before. It never claims
// the band's reminder of the day, so a Herinner later that day still goes
// to the others. Returns who was asked.
func (s *Store) AskOnce(ctx context.Context, m Member, ev int64, ids []int64) ([]int64, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	ws := m.Workspace.ID
	e, err := s.Event(ctx, ws, ev)
	if err != nil {
		return nil, err
	}
	q := Reminder{Event: ev, Day: e.Day, Part: e.Part}
	if !q.liveEvent(ctx, s.DB, ws, s.clockNow()) {
		return nil, nil
	}
	busy, err := s.reminderBusy(ctx, ws, q)
	if err != nil {
		return nil, err
	}
	skip, err := s.unasked(ctx, ws, ev)
	if err != nil {
		return nil, err
	}
	where, args := q.waiting()
	at := nowMS()
	var out []int64
	for _, id := range ids {
		if busy[id] || skip[id] || id == m.ID {
			continue
		}
		var ok bool
		if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM members sender `+where+` AND sender.id = ? AND m.id = ?)
			AND NOT EXISTS (SELECT 1 FROM notices WHERE member_id = ? AND kind = 'reminder' AND event_id = ?)`,
			append(append([]any{ws}, args...), m.ID, id, id, ev)...).Scan(&ok); err != nil {
			return out, err
		}
		if !ok {
			continue
		}
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO notices(member_id, kind, by_member, created_at, event_id, day, what) VALUES (?, 'reminder', ?, ?, ?, ?, ?)`,
			id, m.ID, at, ev, e.Day, e.Part); err != nil {
			return out, err
		}
		s.noticed(0, id, 0)
		out = append(out, id)
	}
	return out, nil
}

// Unasked: the band's invallers date ev does not ask (askedRule), read
// before a change that may add or remove them (a line-up save, a delete).
func (s *Store) Unasked(ctx context.Context, ws, ev int64) map[int64]bool {
	skip, err := s.unasked(ctx, ws, ev)
	if err != nil {
		return map[int64]bool{}
	}
	return skip
}
