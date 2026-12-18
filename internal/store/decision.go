package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// Decision is the public part of an internal proposal. The inverse operation
// and revision guards never come from the client.
type Decision struct {
	Target   SongRoleTarget   `json:"target"`
	Deadline int64            `json:"deadline"`
	State    string           `json:"state"`
	Before   *SongPart        `json:"before,omitempty"`
	After    SongPart         `json:"after"`
	Names    map[int64]string `json:"names"`
	Muted    bool             `json:"muted"`
}
type decisionRecord struct {
	Target  SongRoleTarget
	Before  *SongPart // resolved for comparison
	After   SongPart
	EditKey string // empty creates a new part
	Base    string
	Undo    RoleEdit // restore just the explicit override, or remove it
}
type PartProposal struct {
	Target   SongRoleTarget `json:"target"`
	Edit     RoleEdit       `json:"edit"`
	Deadline int64          `json:"deadline"`
}

func decisionLock(ctx context.Context, tx *sql.Tx) error {
	// A writer must own the lock before checking the deadline and base.
	_, err := tx.ExecContext(ctx, "UPDATE conversations SET decision_at=decision_at WHERE 0")
	return err
}
func decisionMember(ctx context.Context, tx *sql.Tx, m Member) error {
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.id=? AND w.id=? AND m.tier='lid' AND m.removed_at IS NULL AND w.status!='readonly')`, m.ID, m.Workspace.ID).Scan(&ok)
	if err != nil {
		return err
	}
	if !ok {
		return ErrForbidden
	}
	return nil
}
func decisionPlan(ctx context.Context, tx *sql.Tx, m Member, t SongRoleTarget) (rolePlan, error) {
	var p rolePlan
	if err := decisionMember(ctx, tx, m); err != nil {
		return p, err
	}
	var active bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id=? AND workspace_id=? AND archived_at IS NULL AND deleted_at IS NULL AND version_of IS NULL)`, t.Song, m.Workspace.ID).Scan(&active); err != nil {
		return p, err
	}
	if !active {
		return p, ErrNotFound
	}
	err := p.load(ctx, tx, m, t)
	return p, err
}

func (s *Store) ProposePart(ctx context.Context, m Member, q PartProposal) (Conv, error) {
	var id int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := decisionLock(ctx, tx); err != nil {
			return err
		}
		at := nowMS()
		t, e := q.Target, q.Edit
		if q.Deadline <= at || time.UnixMilli(q.Deadline).UTC().Year() > 9999 || t.Song < 1 || e.Part == nil || e.Base == "" {
			return ErrBadChoice
		}
		p, err := decisionPlan(ctx, tx, m, t)
		if err != nil {
			return err
		}
		r := p.resolve(t)
		var candidate roleSnapshot
		if err = p.prepare(m, r, e, &candidate); err != nil {
			return err
		}
		d := decisionRecord{Target: t, EditKey: e.Key, Base: e.Base, After: candidate.parts[indexPart(candidate.parts, candidate.key)]}
		if i := indexPart(r.Parts, e.Key); i >= 0 {
			d.Before = &r.Parts[i]
		}
		prev := p.snapshots[t].parts
		if i := indexPart(prev, e.Key); i >= 0 {
			d.Undo.Part = &prev[i]
		}
		// Only one pending proposal against a given revision. Applying one
		// would invalidate another based on the same roster.
		var duplicate bool
		if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE workspace_id=? AND song_id=? AND decision_state='pending' AND json_extract(decision_json,'$.Base')=?)`, m.Workspace.ID, t.Song, e.Base).Scan(&duplicate); err != nil {
			return err
		}
		if duplicate {
			return ErrConflict
		}
		payload, err := json.Marshal(d)
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO conversations(scope,kind,workspace_id,title,song_id,version_id,setlist_id,event_id,created_by,created_at,last_at,decision_json,decision_due,decision_state)
    VALUES('internal','topic',?,?,?,?,?,?,?,?,?,?,?,'pending')`, m.Workspace.ID, d.After.Label, t.Song, nullable(t.Version), nullable(t.Set), nullable(t.Event), m.ID, at, at, string(payload), q.Deadline)
		if err != nil {
			return err
		}
		id, err = res.LastInsertId()
		return err
	})
	if err != nil {
		return Conv{}, err
	}
	return s.Conv(ctx, m, id)
}

// Consent uses the same votes as repertoire proposals, but never a majority.
// Only an outstanding objection blocks. Retracting removes the response.
func (s *Store) respondDecision(ctx context.Context, m Member, c Conv, choice string) (Conv, error) {
	if choice != "nee" && choice != "ja" && choice != "neutraal" {
		return c, ErrBadChoice
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		if err := decisionLock(ctx, tx); err != nil {
			return err
		}
		if err := decisionMember(ctx, tx, m); err != nil {
			return err
		}
		at := nowMS()
		res, err := tx.ExecContext(ctx, `UPDATE conversations SET last_at=?,decision_at=? WHERE id=? AND workspace_id=? AND decision_state='pending' AND decision_due>?`, at, at, c.ID, m.Workspace.ID, at)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrConflict
		}
		if choice == "neutraal" {
			_, err = tx.ExecContext(ctx, "DELETE FROM conversation_votes WHERE conversation_id=? AND member_id=?", c.ID, m.ID)
		} else {
			_, err = tx.ExecContext(ctx, `INSERT INTO conversation_votes(conversation_id,member_id,choice,at) VALUES (?,?,?,?)
     ON CONFLICT(conversation_id,member_id) DO UPDATE SET choice=excluded.choice,at=excluded.at`, c.ID, m.ID, choice, at)
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO conversation_reads(member_id,conversation_id,seen_at) VALUES(?,?,?)
    ON CONFLICT(member_id,conversation_id) DO UPDATE SET seen_at=max(seen_at,excluded.seen_at)`, m.ID, c.ID, at)
		return err
	})
	if err != nil && !errors.Is(err, ErrConflict) {
		return c, err
	}
	current, getErr := s.Conv(ctx, m, c.ID)
	if getErr != nil {
		return Conv{}, getErr
	}
	return current, err
}

func (s *Store) DecisionAction(ctx context.Context, m Member, id int64, action string) (Conv, error) {
	c, err := s.Conv(ctx, m, id)
	if err != nil {
		return c, err
	}
	if c.Decision == nil {
		return c, ErrBadChoice
	}
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if err := decisionLock(ctx, tx); err != nil {
			return err
		}
		if err := decisionMember(ctx, tx, m); err != nil {
			return err
		}
		at := nowMS()
		switch action {
		case "mute", "unmute":
			_, err := tx.ExecContext(ctx, `INSERT INTO conversation_reads(member_id,conversation_id,seen_at,muted) VALUES(?,?,?,?)
       ON CONFLICT(member_id,conversation_id) DO UPDATE SET muted=excluded.muted,seen_at=max(seen_at,excluded.seen_at)`, m.ID, id, at, action == "mute")
			return err
		case "withdraw":
			if c.CreatedBy != m.ID {
				return ErrForbidden
			}
			res, err := tx.ExecContext(ctx, `UPDATE conversations SET last_at=?1,decision_at=?1,closed_at=?1,closed_by=?2,outcome='closed',decision_state='withdrawn'
       WHERE id=?3 AND workspace_id=?4 AND created_by=?2 AND decision_state='pending' AND decision_due>?1`, at, m.ID, id, m.Workspace.ID)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return ErrConflict
			}
			return nil
		case "undo":
			var raw string
			err := tx.QueryRowContext(ctx, `SELECT decision_json FROM conversations WHERE id=? AND workspace_id=? AND decision_state='applied'`, id, m.Workspace.ID).Scan(&raw)
			if errors.Is(err, sql.ErrNoRows) {
				return ErrConflict
			}
			if err != nil {
				return err
			}
			var d decisionRecord
			if err = json.Unmarshal([]byte(raw), &d); err != nil {
				return err
			}
			p, err := decisionPlan(ctx, tx, m, d.Target)
			if err != nil {
				return err
			}
			if err = p.change(ctx, tx, m, p.resolve(d.Target), d.Undo); err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE conversations SET last_at=?1,decision_at=?1,closed_at=?1,closed_by=?2,outcome='closed',decision_state='undone' WHERE id=?3`, at, m.ID, id)
			return err
		default:
			return ErrBadChoice
		}
	})
	if err != nil {
		return c, err
	}
	return s.Conv(ctx, m, id)
}

type DecisionUpdate struct {
	ID, Workspace int64
	Applied       bool
}

// ResolveDecisions is safe to repeat across restarts and concurrent workers.
// A technical failure rolls back both the role revision and the decision.
func (s *Store) ResolveDecisions(ctx context.Context) ([]DecisionUpdate, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM conversations WHERE decision_state='pending' AND decision_due<=? ORDER BY decision_due,id LIMIT 64`, nowMS())
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err = rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	var updates []DecisionUpdate
	var failures error
	for _, id := range ids {
		var u DecisionUpdate
		err = s.tx(ctx, func(tx *sql.Tx) error {
			if err := decisionLock(ctx, tx); err != nil {
				return err
			}
			at := nowMS()
			var raw string
			var m Member
			var blocked bool
			err := tx.QueryRowContext(ctx, `SELECT c.workspace_id,coalesce(c.created_by,0),c.decision_json,
    EXISTS(SELECT 1 FROM conversation_votes v WHERE v.conversation_id=c.id AND v.choice='nee')
    FROM conversations c WHERE c.id=? AND c.decision_state='pending' AND c.decision_due<=?`, id, at).Scan(&m.Workspace.ID, &m.ID, &raw, &blocked)
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			if err != nil {
				return err
			}
			var d decisionRecord
			if err = json.Unmarshal([]byte(raw), &d); err != nil {
				return err
			}
			state, outcome := "blocked", "closed"
			if !blocked {
				p, err := decisionPlan(ctx, tx, m, d.Target)
				if err == nil {
					err = p.change(ctx, tx, m, p.resolve(d.Target), RoleEdit{Base: d.Base, Key: d.EditKey, Part: &d.After})
				}
				switch {
				case errors.Is(err, ErrNotFound), errors.Is(err, ErrStale), errors.Is(err, ErrBadChoice), errors.Is(err, ErrForbidden):
					state = "stale"
				case err != nil:
					return err
				default:
					var next rolePlan
					if err = next.load(ctx, tx, m, d.Target); err != nil {
						return err
					}
					d.Undo.Base = next.resolve(d.Target).Base
					d.Undo.Key = next.snapshots[d.Target].key
					d.After.Key = d.Undo.Key
					state, outcome = "applied", "applied"
				}
			}
			b, err := json.Marshal(d)
			if err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE conversations SET last_at=?1,decision_at=?1,closed_at=?1,decision_state=?2,outcome=?3,decision_json=?4 WHERE id=?5`, at, state, outcome, string(b), id)
			u = DecisionUpdate{id, m.Workspace.ID, state == "applied"}
			return err
		})
		if err != nil {
			failures = errors.Join(failures, err)
		} else if u.ID != 0 {
			updates = append(updates, u)
		}
	}
	return updates, failures
}
