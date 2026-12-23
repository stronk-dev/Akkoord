package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// Decision is the public part of an internal proposal. The inverse operation
// and revision guards never come from the client.
type Decision struct {
	Change     *ChangeSummary `json:"change,omitempty"`
	pick       decisionTake
	Review     int64            `json:"review"`
	Volunteers []int64          `json:"volunteers,omitempty"`
	Method     string           `json:"method,omitempty"`
	DecidedBy  int64            `json:"decided_by,omitempty"`
	DecidedAt  int64            `json:"decided_at,omitempty"`
	Target     SongRoleTarget   `json:"target"`
	Deadline   int64            `json:"deadline"`
	State      string           `json:"state"`
	Before     *SongPart        `json:"before,omitempty"`
	After      SongPart         `json:"after"`
	Names      map[int64]string `json:"names"`
	Muted      bool             `json:"muted"`
	// Guest: an invaller's or coach's change proposal (J11, S66). It never
	// applies by itself: silence counts nothing, so it needs a lid's Akkoord.
	Guest bool `json:"guest,omitempty"`
}
type decisionRecord struct {
	Change               *changeRecord `json:",omitempty"`
	Revision             int64         // Increment for every response, even within the same millisecond.
	Volunteers           []int64
	Method               string // deadline, unanimous, apply, reject, or unanswered (a guest's at the deadline without Akkoord)
	DecidedBy, DecidedAt int64
	Target               SongRoleTarget
	Before               *SongPart // resolved for comparison
	After                SongPart
	EditKey              string // empty creates a new part
	Base                 string
	PartBase             string   // absent on older proposals, which still require an exact Base
	Undo                 RoleEdit // restore just the explicit override, or remove it
	// Guest: made by an invaller or coach (S66). Silence counts nothing: at
	// the deadline it applies only with a lid's Akkoord and no Bezwaar.
	Guest bool `json:",omitempty"`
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
func activeLid(ctx context.Context, tx *sql.Tx, m Member) error {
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

// activeFull: m is a lid or invaller (a coach too) of a band that is not
// read-only. Only the author's own steps on a guest proposal ask this.
func activeFull(ctx context.Context, tx *sql.Tx, m Member) error {
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN workspaces w ON w.id=m.workspace_id
 WHERE m.id=? AND w.id=? AND m.tier IN ('lid','invaller') AND m.removed_at IS NULL AND w.status!='readonly')`, m.ID, m.Workspace.ID).Scan(&ok)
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
	if err := activeLid(ctx, tx, m); err != nil {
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

// A decision approves one change. Preserve the target and eligible roster,
// the part as reviewed (including inheritance), its raw override for undo,
// and any existing namesakes. Other assignments can advance independently.
func (p *rolePlan) decisionBase(r SongRoles, d decisionRecord) string {
	h := sha256.New()
	fmt.Fprintln(h, r.SongRoleTarget, p.songs[r.Song].band, p.eventRev, p.setRev)
	for _, m := range p.members {
		fmt.Fprintln(h, m.ID, m.Tier)
	}
	enc := json.NewEncoder(h)
	for _, part := range r.Parts {
		if part.Key == d.EditKey || strings.EqualFold(part.Label, d.After.Label) {
			_ = enc.Encode(part)
		}
	}
	overrides := p.snapshots[r.SongRoleTarget].parts
	if i := indexPart(overrides, d.EditKey); i >= 0 {
		_ = enc.Encode(overrides[i])
	}
	return hex.EncodeToString(h.Sum(nil))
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
		d.PartBase = p.decisionBase(r, d)
		if i := indexPart(r.Parts, e.Key); i >= 0 {
			d.Before = &r.Parts[i]
		}
		prev := p.snapshots[t].parts
		if i := indexPart(prev, e.Key); i >= 0 {
			d.Undo.Part = &prev[i]
		}
		// The editor links one pending discussion per scope, even after a direct edit.
		var duplicate bool
		if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversations WHERE workspace_id=? AND song_id=? AND version_id IS nullif(?,0) AND setlist_id IS nullif(?,0) AND event_id IS nullif(?,0) AND decision_kind IS NULL AND decision_state='pending')`, m.Workspace.ID, t.Song, t.Version, t.Set, t.Event).Scan(&duplicate); err != nil {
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
		if err := activeLid(ctx, tx, m); err != nil {
			return err
		}
		at := nowMS()
		res, err := tx.ExecContext(ctx, `UPDATE conversations SET last_at=?,decision_at=?,
 decision_json=json_set(decision_json,'$.Revision',coalesce(json_extract(decision_json,'$.Revision'),0)+1) WHERE id=? AND workspace_id=? AND decision_state='pending' AND decision_due>?`, at, at, c.ID, m.Workspace.ID, at)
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
		if err != nil || choice != "ja" {
			return err
		}
		// Only explicit votes from current full members count, including
		// the author. Resolve in the final voter's transaction.
		var unanimous bool
		if err := tx.QueryRowContext(ctx, `SELECT NOT EXISTS(
 SELECT 1 FROM members m WHERE m.workspace_id=? AND m.removed_at IS NULL AND m.tier='lid'
 AND NOT EXISTS(SELECT 1 FROM conversation_votes v WHERE v.conversation_id=? AND v.member_id=m.id AND v.choice='ja'))`, m.Workspace.ID, c.ID).Scan(&unanimous); err != nil || !unanimous {
			return err
		}
		_, err = resolveDecision(ctx, tx, c.ID, at, "unanimous", m, 0)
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

func (s *Store) DecisionAction(ctx context.Context, m Member, id int64, action string, review int64) (Conv, error) {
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
		member := activeLid
		if action == "withdraw" || action == "mute" || action == "unmute" {
			member = activeFull // the author of a guest proposal (S66) withdraws or mutes it too
		}
		if err := member(ctx, tx, m); err != nil {
			return err
		}
		at := nowMS()
		switch action {
		case "apply", "reject":
			_, err := resolveDecision(ctx, tx, id, at, action, m, review)
			return err
		case "volunteer", "retract":
			var raw string
			err := tx.QueryRowContext(ctx, `SELECT decision_json FROM conversations WHERE id=? AND workspace_id=? AND decision_state='pending' AND decision_due>?`, id, m.Workspace.ID, at).Scan(&raw)
			if errors.Is(err, sql.ErrNoRows) {
				return ErrConflict
			}
			if err != nil {
				return err
			}
			var d decisionRecord
			if err := json.Unmarshal([]byte(raw), &d); err != nil {
				return err
			}
			if d.After.State != "open" || review != d.Revision+1 {
				return ErrConflict
			}
			if i := slices.Index(d.Volunteers, m.ID); i >= 0 && action == "retract" {
				d.Volunteers = slices.Delete(d.Volunteers, i, i+1)
			} else if i < 0 && action == "volunteer" {
				d.Volunteers = append(d.Volunteers, m.ID)
			} else {
				return ErrConflict
			}
			d.Revision++
			b, err := json.Marshal(d)
			if err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE conversations SET last_at=?1,decision_at=?1,decision_json=?2 WHERE id=?3`, at, string(b), id)
			return err
		case "mute", "unmute":
			// A proposal's mute is total: no mentions either (announce.go quiet).
			_, err := tx.ExecContext(ctx, `INSERT INTO conversation_reads(member_id,conversation_id,seen_at,muted,quiet) VALUES(?,?,?,?,?)
       ON CONFLICT(member_id,conversation_id) DO UPDATE SET muted=excluded.muted,quiet=excluded.quiet,seen_at=max(seen_at,excluded.seen_at)`, m.ID, id, at, action == "mute", action == "mute")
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
			if d.Change != nil {
				if err = d.Change.apply(ctx, tx, m, d.Target, true); err != nil {
					return err
				}
			} else {
				p, err := decisionPlan(ctx, tx, m, d.Target)
				if err != nil {
					return err
				}
				if err = p.change(ctx, tx, m, p.resolve(d.Target), d.Undo); err != nil {
					return err
				}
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
	Author        int64 // who made it: a guest author hears the result too
	Applied       bool
	Kind          string
	Target        SongRoleTarget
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
			var err error
			u, err = resolveDecision(ctx, tx, id, nowMS(), "deadline", Member{}, 0)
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

// All three paths share the same lock, roster validation, revision and undo.
// A member's explicit resolution is recorded separately from the votes.
func resolveDecision(ctx context.Context, tx *sql.Tx, id, at int64, method string, actor Member, review int64) (DecisionUpdate, error) {
	var u DecisionUpdate
	var raw string
	var author Member
	var due int64
	var objection bool
	err := tx.QueryRowContext(ctx, `SELECT c.workspace_id,coalesce(c.created_by,0),c.decision_json,c.decision_due,
 EXISTS(SELECT 1 FROM conversation_votes v JOIN members m ON m.id=v.member_id
 WHERE v.conversation_id=c.id AND v.choice='nee' AND m.workspace_id=c.workspace_id AND m.removed_at IS NULL AND m.tier='lid')
 FROM conversations c WHERE c.id=? AND c.decision_state='pending'`, id).Scan(&author.Workspace.ID, &author.ID, &raw, &due, &objection)
	if errors.Is(err, sql.ErrNoRows) {
		if method == "deadline" {
			return u, nil
		}
		return u, ErrConflict
	}
	if err != nil {
		return u, err
	}
	if method == "deadline" && due > at {
		return u, nil
	}
	if method != "deadline" && (due <= at || author.Workspace.ID != actor.Workspace.ID) {
		return u, ErrConflict
	}
	var d decisionRecord
	if err = json.Unmarshal([]byte(raw), &d); err != nil {
		return u, err
	}
	d.Method, d.DecidedAt = method, at
	writer := author
	switch method {
	case "apply", "reject":
		if review != d.Revision+1 {
			return u, ErrConflict
		}
		d.DecidedBy = actor.ID
		writer = actor
	case "unanimous":
		if objection {
			return u, ErrConflict
		}
	case "deadline":
	default:
		return u, ErrBadChoice
	}
	state, outcome := "blocked", "closed"
	if d.Guest && method == "deadline" && !objection {
		// Silence counts nothing on a guest's proposal (S66): without a
		// lid's Akkoord it lapses and nothing changes.
		var agreed bool
		if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM conversation_votes v JOIN members m ON m.id=v.member_id
 WHERE v.conversation_id=? AND v.choice='ja' AND m.workspace_id=? AND m.removed_at IS NULL AND m.tier='lid')`, id, author.Workspace.ID).Scan(&agreed); err != nil {
			return u, err
		}
		if !agreed {
			d.Method = "unanswered" // closed as blocked: nobody objected, nobody agreed
		}
	}
	if d.Method != "unanswered" && method != "reject" && (!objection || method == "apply") {
		var p rolePlan
		if d.Change != nil {
			check := activeLid
			if d.Guest {
				check = activeFull
			}
			err = check(ctx, tx, author)
			if err == nil {
				err = d.Change.apply(ctx, tx, writer, d.Target, false)
			}
		} else if p, err = decisionPlan(ctx, tx, author, d.Target); err == nil {
			r := p.resolve(d.Target)
			base := d.Base
			if base != r.Base && d.PartBase != "" && d.PartBase == p.decisionBase(r, d) {
				// Append to the latest snapshot under the same writer lock. Never
				// restore the rest of the lineup from the proposal's original base.
				base = r.Base
			}
			err = p.change(ctx, tx, writer, r, RoleEdit{Base: base, Key: d.EditKey, Part: &d.After})
		}
		switch {
		case errors.Is(err, ErrNotFound), errors.Is(err, ErrStale), errors.Is(err, ErrBadChoice), errors.Is(err, ErrForbidden):
			state = "stale"
		case err != nil:
			return u, err
		default:
			if d.Change != nil {
				state, outcome = "applied", "applied"
				break
			}
			var next rolePlan
			if err = next.load(ctx, tx, writer, d.Target); err != nil {
				return u, err
			}
			d.Undo.Base = next.resolve(d.Target).Base
			d.Undo.Key = next.snapshots[d.Target].key
			d.After.Key = d.Undo.Key
			state, outcome = "applied", "applied"
		}
	}
	if x := d.Change; x != nil {
		u.Kind = x.Summary.Kind
		x.Lines, x.Insert, x.NextSet = nil, "", nil
		if state != "applied" {
			x.PriorSet, x.Grip, x.OldGrip = nil, nil, nil
		}
	}
	b, err := json.Marshal(d)
	if err != nil {
		return u, err
	}
	_, err = tx.ExecContext(ctx, `UPDATE conversations SET last_at=?1,decision_at=?1,closed_at=?1,decision_state=?2,outcome=?3,decision_json=?4,closed_by=nullif(?5,0) WHERE id=?6`, at, state, outcome, string(b), d.DecidedBy, id)
	u.ID, u.Workspace, u.Applied, u.Target, u.Author = id, author.Workspace.ID, state == "applied", d.Target, author.ID
	return u, err
}
