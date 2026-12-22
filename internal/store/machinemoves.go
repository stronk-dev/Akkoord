package store

// Vervangen door (DESIGN §9, Machines): the stored objects of recordings
// go from the machine that holds the class to another machine, copied and
// checked one by one, and then the duty moves in one step. The server
// (machinereplace.go) does the copying; this file keeps the list and the
// switch. One move at a time.

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// Move is one replacement of a holder.
type Move struct {
	ID       int64  `json:"id"`
	Class    string `json:"class"`
	From     string `json:"from"`
	To       string `json:"to"`
	Target   string `json:"-"`
	State    string `json:"state"` // copying | failed | done | stopped
	Reason   string `json:"reason,omitempty"`
	Created  int64  `json:"created"`
	Finished int64  `json:"finished,omitempty"`
}

// MoveObject is one stored object of a move.
type MoveObject struct {
	Key    string
	Kind   string // audio | parts | media | card
	Ref    int64
	Size   int64 // of the original, not the stored bytes
	Digest string
	State  string
	Tries  int
}

// MoveProgress counts a move's objects by state; Bytes are of the
// originals (what a person uploaded).
type MoveProgress struct {
	Total     int64 `json:"total"`
	Done      int64 `json:"done"`
	Failed    int64 `json:"failed"`
	Missing   int64 `json:"missing"` // already gone from the old machine
	Bytes     int64 `json:"bytes"`
	BytesDone int64 `json:"bytes_done"`
}

var (
	// ErrMoveOpen: a move is already running or waits for the admin.
	ErrMoveOpen = errors.New("a move is already open")
	// ErrMoveHolder: the old machine no longer holds the class, or the new
	// one is not active.
	ErrMoveHolder = errors.New("the holder changed")
)

// moveObjectsSQL lists every object of this app on a target with what it
// belongs to: originals, Partijen bundles, photos and videos, and the
// recordings on musicians' cards. Retired keys wait for their deletion and
// are not copied.
const moveObjectsSQL = `SELECT c.object_key AS object_key,'audio' AS kind,r.id AS ref,r.size AS size,c.digest AS digest,c.s3_ok AS there FROM recording_copies c JOIN recordings r ON r.id=c.recording_id WHERE c.target=?1 AND r.size>0
 UNION ALL SELECT b.object_key,'parts',b.recording_id,b.bytes,b.digest,b.policy!='local' FROM recording_parts b WHERE b.target=?1
 UNION ALL SELECT m.object_key,'media',m.media_id,m.size,m.digest,m.s3_ok FROM media_copies m WHERE m.target=?1 AND m.media_id IS NOT NULL AND m.size>0
 UNION ALL SELECT k.object_key,'card',k.id,k.size,k.digest,k.remote_ok FROM card_recordings k WHERE k.target=?1 AND k.object_key<>'' AND k.size>0`

// MoveEstimate is what a move would copy now: objects and original bytes,
// and the upper bound of the stored bytes on the new machine.
type MoveEstimate struct {
	Objects int64 `json:"objects"`
	Bytes   int64 `json:"bytes"`
	Stored  int64 `json:"stored"`
	Audio   int64 `json:"audio"`
	Parts   int64 `json:"parts"`
	Media   int64 `json:"media"`
	Cards   int64 `json:"cards"`
}

// StoredSize is the upper bound of an original's stored size: the header
// and a 32-byte tag per 256 KiB chunk (vaultcodec FORMAT.md).
func StoredSize(n int64) int64 { return n + 160 + ((n+262143)/262144)*32 }

// EstimateMove counts what a move from target would copy.
func (s *Store) EstimateMove(ctx context.Context, target string) (out MoveEstimate, err error) {
	rows, err := s.DB.QueryContext(ctx, moveObjectsSQL, target)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, kind, digest string
		var ref, size int64
		var there bool
		if err = rows.Scan(&key, &kind, &ref, &size, &digest, &there); err != nil {
			return
		}
		out.Objects++
		out.Bytes += size
		out.Stored += StoredSize(size)
		switch kind {
		case "audio":
			out.Audio++
		case "parts":
			out.Parts++
		case "media":
			out.Media++
		case "card":
			out.Cards++
		}
	}
	return out, rows.Err()
}

// StartMove opens a move from the machine holding class:recordings to
// another active machine and lists the objects on target. A failed or
// stopped earlier move to the same machine is not reopened: its objects are
// listed again, and those already on the new machine are only checked.
func (s *Store) StartMove(ctx context.Context, a Actor, from, to, target string) (Move, error) {
	var m Move
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var open bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machine_moves WHERE state IN ('copying','failed'))`).Scan(&open); err != nil {
			return err
		}
		if open {
			return ErrMoveOpen
		}
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active' WHERE d.subject='class:recordings' AND d.machine_id=?)
 AND EXISTS(SELECT 1 FROM machines WHERE id=? AND state='active') AND ?<>?`, from, to, from, to).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrMoveHolder
		}
		now := s.clock()
		if err := tx.QueryRowContext(ctx, `INSERT INTO machine_moves(class,from_machine,to_machine,target,state,created_at) VALUES('recordings',?,?,?,'copying',?) RETURNING id`,
			from, to, target, now).Scan(&m.ID); err != nil {
			return err
		}
		if _, err := addMoveObjects(ctx, tx, m.ID, target); err != nil {
			return err
		}
		m = Move{ID: m.ID, Class: "recordings", From: from, To: to, Target: target, State: "copying", Created: now}
		return s.logTx(ctx, tx, a, "machine replace", from, "class:recordings to "+to)
	})
	return m, err
}

// addMoveObjects lists the objects on target that the move does not have
// yet; it returns how many joined.
func addMoveObjects(ctx context.Context, tx *sql.Tx, id int64, target string) (int64, error) {
	res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO machine_move_objects(move_id,object_key,kind,ref,size,digest)
 SELECT ?2,x.object_key,x.kind,x.ref,x.size,x.digest FROM (`+moveObjectsSQL+`) x`, target, id)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// CatchUpMove adds the objects stored on target since the move began.
func (s *Store) CatchUpMove(ctx context.Context, id int64, target string) (n int64, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		n, err = addMoveObjects(ctx, tx, id, target)
		return err
	})
	return
}

func scanMove(r interface{ Scan(...any) error }) (Move, error) {
	var m Move
	err := r.Scan(&m.ID, &m.Class, &m.From, &m.To, &m.Target, &m.State, &m.Reason, &m.Created, &m.Finished)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return m, err
}

const moveCols = `id,class,from_machine,to_machine,target,state,reason,created_at,finished_at`

// OpenMove is the move that is copying or waits for the admin.
func (s *Store) OpenMove(ctx context.Context) (Move, error) {
	return scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves WHERE state IN ('copying','failed') ORDER BY id DESC LIMIT 1`))
}

// LatestMove is the newest move, whatever its state.
func (s *Store) LatestMove(ctx context.Context) (Move, error) {
	return scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves ORDER BY id DESC LIMIT 1`))
}

// MoveByID is one move.
func (s *Store) MoveByID(ctx context.Context, id int64) (Move, error) {
	return scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves WHERE id=?`, id))
}

// MoveTodo lists up to limit objects of a move still to copy.
func (s *Store) MoveTodo(ctx context.Context, id int64, limit int) ([]MoveObject, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,kind,ref,size,digest,state,tries FROM machine_move_objects WHERE move_id=? AND state='todo' ORDER BY rowid LIMIT ?`, id, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MoveObject
	for rows.Next() {
		var o MoveObject
		if err := rows.Scan(&o.Key, &o.Kind, &o.Ref, &o.Size, &o.Digest, &o.State, &o.Tries); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// SetMoveObject records the outcome for one object. A try counts only for
// a failure the object itself caused.
func (s *Store) SetMoveObject(ctx context.Context, id int64, key, state, reason string, try bool) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE machine_move_objects SET state=?,reason=?,tries=tries+? WHERE move_id=? AND object_key=?`,
		state, reason, map[bool]int{true: 1}[try], id, key)
	return err
}

// MoveCounts is a move's progress.
func (s *Store) MoveCounts(ctx context.Context, id int64) (p MoveProgress, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(state='done'),0),coalesce(sum(state='failed'),0),coalesce(sum(state='missing' AND reason='lost'),0),
 coalesce(sum(size),0),coalesce(sum(CASE WHEN state='done' THEN size ELSE 0 END),0)
 FROM machine_move_objects WHERE move_id=? AND state<>'gone' AND NOT (state='missing' AND reason<>'lost')`, id).Scan(&p.Total, &p.Done, &p.Failed, &p.Missing, &p.Bytes, &p.BytesDone)
	return
}

// MoveLive reports which keys of a move still belong to a live object on
// target. A key deleted meanwhile has no place on the new machine.
func (s *Store) MoveLive(ctx context.Context, target string) (map[string]bool, error) {
	rows, err := s.DB.QueryContext(ctx, moveObjectsSQL, target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var key, kind, digest string
		var ref, size int64
		var there bool
		if err := rows.Scan(&key, &kind, &ref, &size, &digest, &there); err != nil {
			return nil, err
		}
		out[key] = true
	}
	return out, rows.Err()
}

// MoveCopied lists the keys moves copied to machine to, also by an
// earlier move that was stopped.
func (s *Store) MoveCopied(ctx context.Context, to string) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT o.object_key FROM machine_move_objects o JOIN machine_moves m ON m.id=o.move_id
 WHERE m.to_machine=? AND o.state='done'`, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// MoveGone marks a key deleted from machine to.
func (s *Store) MoveGone(ctx context.Context, to, key string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE machine_move_objects SET state='gone',reason='' WHERE object_key=? AND move_id IN (SELECT id FROM machine_moves WHERE to_machine=?)`, key, to)
	return err
}

// SetMoveState ends or reopens a move: failed (waits for the admin),
// stopped, or copying again (Opnieuw proberen: failed objects go back on
// the list). Only an open move changes.
func (s *Store) SetMoveState(ctx context.Context, a Actor, id int64, state, reason string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var from, cur string
		if err := tx.QueryRowContext(ctx, `SELECT from_machine,state FROM machine_moves WHERE id=?`, id).Scan(&from, &cur); errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return err
		}
		if cur != "copying" && cur != "failed" {
			return ErrStale
		}
		finished := int64(0)
		if state == "stopped" {
			finished = s.clock()
		}
		if _, err := tx.ExecContext(ctx, `UPDATE machine_moves SET state=?,reason=?,finished_at=? WHERE id=?`, state, reason, finished, id); err != nil {
			return err
		}
		if state == "copying" {
			if _, err := tx.ExecContext(ctx, `UPDATE machine_move_objects SET state='todo',tries=0,reason='' WHERE move_id=? AND state='failed'`, id); err != nil {
				return err
			}
		}
		if a.Name == "" && a.Account == 0 {
			return nil
		}
		return s.logTx(ctx, tx, a, "machine replace "+state, from, reason)
	})
}

// FinishMove moves class:recordings from the old machine to the new one in
// one step and closes the move. The old machine keeps its other duties.
func (s *Store) FinishMove(ctx context.Context, a Actor, id int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var m Move
		var err error
		if m, err = scanMove(tx.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves WHERE id=?`, id)); err != nil {
			return err
		}
		if m.State != "copying" {
			return ErrStale
		}
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines WHERE subject='class:recordings' AND machine_id=?)
 AND EXISTS(SELECT 1 FROM machines WHERE id=? AND state='active')`, m.From, m.To).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrMoveHolder
		}
		if _, err := tx.ExecContext(ctx, `UPDATE placement_machines SET machine_id=?,created_at=? WHERE subject='class:recordings' AND machine_id=?`, m.To, s.clock(), m.From); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE placement SET rev=rev+1 WHERE subject='class:recordings'`); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id IN (?,?)`, m.From, m.To); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE machine_moves SET state='done',reason='',finished_at=? WHERE id=?`, s.clock(), id); err != nil {
			return err
		}
		var n int64
		tx.QueryRowContext(ctx, `SELECT count(*) FROM machine_move_objects WHERE move_id=? AND state='done'`, id).Scan(&n)
		return s.logTx(ctx, tx, a, "machine replace done", m.From, fmt.Sprintf("class:recordings to %s, %d objects", m.To, n))
	})
}
