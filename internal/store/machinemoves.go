package store

// Vervangen door (DESIGN §9, Machines): every duty of a machine goes to
// another machine. The stored objects of recordings and the sealed
// database backups are copied and checked one by one; the catalogue is
// built on the new machine; each data class moves in one step once its
// part is there, and the processing kinds follow last. The server
// (machinereplace.go) does the copying; this file keeps the list and the
// switches. One move at a time.

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// Move is one replacement of a machine.
type Move struct {
	ID     int64  `json:"id"`
	From   string `json:"from"`
	To     string `json:"to"`
	Target string `json:"-"`
	// copying | failed | done | stopped | cleaning (Kopieën opruimen)
	State     string `json:"state"`
	Reason    string `json:"reason,omitempty"`
	Catalogue bool   `json:"catalogue,omitempty"`
	Created   int64  `json:"created"`
	Finished  int64  `json:"finished,omitempty"`
}

// MoveObject is one stored object of a move.
type MoveObject struct {
	Key    string
	Kind   string // audio | parts | media | card | backup | bfile
	Ref    int64  // a backup or bfile: when it was made
	Size   int64  // of the original (a backup: of the sealed object; a bfile: of the file it seals)
	Digest string
	State  string
	Tries  int
}

// MoveProgress counts a move's objects by state; Bytes are of the
// originals (what a person uploaded). Total, Done and the bytes count
// recordings, photos and videos; Backups and BackupsDone the sealed
// database backups.
type MoveProgress struct {
	Total       int64 `json:"total"`
	Done        int64 `json:"done"`
	Failed      int64 `json:"failed"`
	Missing     int64 `json:"missing"` // already gone or damaged on the old machine
	Bytes       int64 `json:"bytes"`
	BytesDone   int64 `json:"bytes_done"`
	Backups     int64 `json:"backups"`
	BackupsDone int64 `json:"backups_done"`
}

var (
	// ErrMoveOpen: a move is already running or waits for the admin.
	ErrMoveOpen = errors.New("a move is already open")
	// ErrMoveHolder: the old machine holds nothing, or one of the two is
	// not active.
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

type rowQuerier interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// moveBackupsSQL lists the sealed objects in the backups folder of machine
// ?1: database snapshots (backup: key, size and SHA-256 of the sealed
// object as shipped), and the sealed copies of recordings and media files
// (bfile: backup_objects names the object by its id, stored under
// BackupObjectKey, with the size and SHA-256 of the file it seals, so it
// is checked by unsealing it on this server).
func moveBackupsSQL(ctx context.Context, q rowQuerier) string {
	out := `SELECT key AS object_key,'backup' AS kind,created_at AS ref,bytes AS size,sha256 AS digest FROM db_backups WHERE machine_id=?1 AND bytes>0`
	if tableExists(ctx, q, "backup_objects") {
		out += ` UNION ALL SELECT '` + backupObjectPrefix + `'||obj,'bfile',created_at,bytes,sha256 FROM backup_objects WHERE dest=?1 AND bytes>0`
	}
	return out
}

// backupObjectPrefix: the pool key of a sealed file copy is this prefix and
// its object id (backupdir.ObjectKey).
const backupObjectPrefix = "ako-"

// BackupObjectKey is the pool key of the sealed file copy obj.
func BackupObjectKey(obj string) string { return backupObjectPrefix + obj }

// backupKinds: the kinds of a move's objects that live in the backups pool.
const backupKinds = `('backup','bfile')`

func tableExists(ctx context.Context, q rowQuerier, name string) bool {
	var ok bool
	q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)`, name).Scan(&ok)
	return ok
}

// MoveEstimate is what a move would copy now: objects and original bytes,
// and the upper bound of the stored bytes on the new machine; the sealed
// backups and their bytes.
type MoveEstimate struct {
	Objects     int64 `json:"objects"`
	Bytes       int64 `json:"bytes"`
	Stored      int64 `json:"stored"`
	Audio       int64 `json:"audio"`
	Parts       int64 `json:"parts"`
	Media       int64 `json:"media"`
	Cards       int64 `json:"cards"`
	Backups     int64 `json:"backups"`
	BackupBytes int64 `json:"backup_bytes"`
}

// StoredSize is the upper bound of an original's stored size: the header
// and a 32-byte tag per 256 KiB chunk (vaultcodec FORMAT.md).
func StoredSize(n int64) int64 { return n + 160 + ((n+262143)/262144)*32 }

// EstimateMove counts what a move from machine from would copy: the
// recordings on target when it holds them, and its backups.
func (s *Store) EstimateMove(ctx context.Context, from, target string) (out MoveEstimate, err error) {
	duties, err := s.Duties(ctx)
	if err != nil {
		return out, err
	}
	if slices.Contains(duties[from], "class:recordings") && target != "" {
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
				return out, err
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
		if err = rows.Err(); err != nil {
			return out, err
		}
	}
	if slices.Contains(duties[from], "class:backups") {
		err = s.DB.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(size),0) FROM (`+moveBackupsSQL(ctx, s.DB)+`)`, from).Scan(&out.Backups, &out.BackupBytes)
	}
	return out, err
}

// openMoveStates: a move in one of these states holds the one place.
const openMoveStates = `('copying','failed','cleaning')`

// StartMove opens a move of every duty of machine from to another active
// machine and lists the objects it copies first. A stopped earlier move to
// the same machine is not reopened: its objects are listed again, and
// those already on the new machine are only checked.
func (s *Store) StartMove(ctx context.Context, a Actor, from, to, target string) (Move, error) {
	var m Move
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var open bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machine_moves WHERE state IN `+openMoveStates+`)`).Scan(&open); err != nil {
			return err
		}
		if open {
			return ErrMoveOpen
		}
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active' AND m.transport<>'builtin' WHERE d.machine_id=?1)
 AND EXISTS(SELECT 1 FROM machines WHERE id=?2 AND state='active' AND transport<>'builtin') AND ?1<>?2`, from, to).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrMoveHolder
		}
		now := s.clock()
		if err := tx.QueryRowContext(ctx, `INSERT INTO machine_moves(from_machine,to_machine,target,state,created_at) VALUES(?,?,?,'copying',?) RETURNING id`,
			from, to, target, now).Scan(&m.ID); err != nil {
			return err
		}
		var rec bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines WHERE subject='class:recordings' AND machine_id=?)`, from).Scan(&rec)
		if rec && target != "" {
			if _, err := addMoveObjects(ctx, tx, m.ID, target); err != nil {
				return err
			}
		}
		m = Move{ID: m.ID, From: from, To: to, Target: target, State: "copying", Created: now}
		return s.logTx(ctx, tx, a, "machine replace", from, "every duty to "+to)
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

// CatchUpBackups adds the sealed backups on machine from that the move
// does not list yet.
func (s *Store) CatchUpBackups(ctx context.Context, id int64, from string) (n int64, err error) {
	err = s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO machine_move_objects(move_id,object_key,kind,ref,size,digest)
 SELECT ?2,x.object_key,x.kind,x.ref,x.size,x.digest FROM (`+moveBackupsSQL(ctx, tx)+`) x`, from, id)
		if err != nil {
			return err
		}
		n, err = res.RowsAffected()
		return err
	})
	return
}

// BackupLive reports which sealed objects machine id still holds for this
// server: a backup pruned meanwhile has no place on the new machine.
func (s *Store) BackupLive(ctx context.Context, id string) (map[string]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key FROM (`+moveBackupsSQL(ctx, s.DB)+`)`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		out[k] = true
	}
	return out, rows.Err()
}

func scanMove(r interface{ Scan(...any) error }) (Move, error) {
	var m Move
	err := r.Scan(&m.ID, &m.From, &m.To, &m.Target, &m.State, &m.Reason, &m.Catalogue, &m.Created, &m.Finished)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return m, err
}

const moveCols = `id,from_machine,to_machine,target,state,reason,catalogue,created_at,finished_at`

// OpenMove is the move that is copying, waits for the admin, or cleans up.
func (s *Store) OpenMove(ctx context.Context) (Move, error) {
	return scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves WHERE state IN `+openMoveStates+` ORDER BY id DESC LIMIT 1`))
}

// LatestMove is the newest move, whatever its state.
func (s *Store) LatestMove(ctx context.Context) (Move, error) {
	return scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves ORDER BY id DESC LIMIT 1`))
}

// MoveByID is one move.
func (s *Store) MoveByID(ctx context.Context, id int64) (Move, error) {
	return scanMove(s.DB.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves WHERE id=?`, id))
}

// MoveTodo lists up to limit objects of a move still to copy: the sealed
// backups, or everything else.
func (s *Store) MoveTodo(ctx context.Context, id int64, limit int, backups bool) ([]MoveObject, error) {
	op := " NOT IN "
	if backups {
		op = " IN "
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,kind,ref,size,digest,state,tries FROM machine_move_objects WHERE move_id=? AND state='todo' AND kind`+op+backupKinds+` ORDER BY rowid LIMIT ?`, id, limit)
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
	err = s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(kind NOT IN `+backupKinds+`),0),coalesce(sum(kind NOT IN `+backupKinds+` AND state='done'),0),coalesce(sum(state='failed'),0),coalesce(sum(state='missing' AND reason='lost'),0),
 coalesce(sum(CASE WHEN kind NOT IN `+backupKinds+` THEN size ELSE 0 END),0),coalesce(sum(CASE WHEN kind NOT IN `+backupKinds+` AND state='done' THEN size ELSE 0 END),0),
 coalesce(sum(kind IN `+backupKinds+`),0),coalesce(sum(kind IN `+backupKinds+` AND state='done'),0)
 FROM machine_move_objects WHERE move_id=? AND state<>'gone' AND NOT (state='missing' AND reason<>'lost')`, id).Scan(&p.Total, &p.Done, &p.Failed, &p.Missing, &p.Bytes, &p.BytesDone, &p.Backups, &p.BackupsDone)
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

// MoveCopied lists the recordings keys moves copied to machine to, also by
// an earlier move that was stopped.
func (s *Store) MoveCopied(ctx context.Context, to string) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT o.object_key FROM machine_move_objects o JOIN machine_moves m ON m.id=o.move_id
 WHERE m.to_machine=? AND o.state='done' AND o.kind<>'backup'`, to)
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
// the list). Only an open move changes; a cleanup only ends as stopped.
func (s *Store) SetMoveState(ctx context.Context, a Actor, id int64, state, reason string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var from, cur string
		if err := tx.QueryRowContext(ctx, `SELECT from_machine,state FROM machine_moves WHERE id=?`, id).Scan(&from, &cur); errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return err
		}
		switch {
		case cur == "copying" || cur == "failed":
		case cur == "cleaning" && state == "stopped":
		default:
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

// SetMoveCatalogue notes that the new machine was asked to build the
// catalogue.
func (s *Store) SetMoveCatalogue(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE machine_moves SET catalogue=1 WHERE id=?`, id)
	return err
}

// switchClass moves data class subject from the old machine to the new
// one inside tx; both must still be active and the old one the holder.
func switchClass(ctx context.Context, tx *sql.Tx, m Move, subject string, now int64) error {
	var ok bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines WHERE subject=? AND machine_id=?)
 AND EXISTS(SELECT 1 FROM machines WHERE id=? AND state='active')`, subject, m.From, m.To).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrMoveHolder
	}
	if _, err := tx.ExecContext(ctx, `UPDATE placement_machines SET machine_id=?,created_at=? WHERE subject=? AND machine_id=?`, m.To, now, subject, m.From); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE placement SET rev=rev+1 WHERE subject=?`, subject); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id IN (?,?)`, m.From, m.To)
	return err
}

func (s *Store) copyingMoveTx(ctx context.Context, tx *sql.Tx, id int64) (Move, error) {
	m, err := scanMove(tx.QueryRowContext(ctx, `SELECT `+moveCols+` FROM machine_moves WHERE id=?`, id))
	if err != nil {
		return m, err
	}
	if m.State != "copying" {
		return m, ErrStale
	}
	return m, nil
}

// SwitchRecordings moves class:recordings from the old machine to the new
// one in one step.
func (s *Store) SwitchRecordings(ctx context.Context, a Actor, id int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		m, err := s.copyingMoveTx(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := switchClass(ctx, tx, m, "class:recordings", s.clock()); err != nil {
			return err
		}
		var n int64
		tx.QueryRowContext(ctx, `SELECT count(*) FROM machine_move_objects WHERE move_id=? AND state='done' AND kind<>'backup'`, id).Scan(&n)
		return s.logTx(ctx, tx, a, "machine replace recordings", m.From, fmt.Sprintf("class:recordings to %s, %d objects", m.To, n))
	})
}

// SwitchBackups moves class:backups and the rows of its sealed objects to
// the new machine in one step. A backup that was missing or damaged on the
// old machine is no longer listed: nothing could restore from it.
func (s *Store) SwitchBackups(ctx context.Context, a Actor, id int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		m, err := s.copyingMoveTx(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := switchClass(ctx, tx, m, "class:backups", s.clock()); err != nil {
			return err
		}
		lost := `SELECT object_key FROM machine_move_objects WHERE move_id=?1 AND kind='backup' AND state='missing'`
		lostFiles := `SELECT substr(object_key,` + fmt.Sprint(len(backupObjectPrefix)+1) + `) FROM machine_move_objects WHERE move_id=?1 AND kind='bfile' AND state='missing'`
		if _, err := tx.ExecContext(ctx, `DELETE FROM db_backups WHERE machine_id=?2 AND key IN (`+lost+`)`, id, m.From); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE db_backups SET machine_id=? WHERE machine_id=?`, m.To, m.From); err != nil {
			return err
		}
		// The sealed file copies (backup_objects, backup_files) follow
		// when this server keeps them. A copy left behind is forgotten with
		// the file rows that pointed at it, so the next backup on the new
		// machine seals those files again.
		for _, t := range []string{"backup_files", "backup_objects"} {
			if !tableExists(ctx, tx, t) {
				continue
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM `+t+` WHERE dest=?2 AND obj IN (`+lostFiles+`)`, id, m.From); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE `+t+` SET dest=? WHERE dest=?`, m.To, m.From); err != nil {
				return err
			}
		}
		var n int64
		tx.QueryRowContext(ctx, `SELECT count(*) FROM machine_move_objects WHERE move_id=? AND state='done' AND kind IN `+backupKinds, id).Scan(&n)
		return s.logTx(ctx, tx, a, "machine replace backups", m.From, fmt.Sprintf("class:backups to %s, %d objects", m.To, n))
	})
}

// SwitchCatalogue moves class:catalogue to the new machine and, when the
// catalogue was served there, the location with it (prior must still be
// current).
func (s *Store) SwitchCatalogue(ctx context.Context, a Actor, id int64, prior, next *CatalogueLocation) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		m, err := s.copyingMoveTx(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := switchClass(ctx, tx, m, "class:catalogue", s.clock()); err != nil {
			return err
		}
		if prior != nil && next != nil {
			if err := s.moveCatalogueTx(ctx, tx, a, *prior, *next, "machine replace"); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "machine replace catalogue", m.From, "class:catalogue to "+m.To)
	})
}

// FinishMove gives the new machine the processing kinds in take, takes
// every remaining duty from the old machine (a kind nobody else does goes
// back to this server, Partijen wait) and closes the move.
func (s *Store) FinishMove(ctx context.Context, a Actor, id int64, take []string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		m, err := s.copyingMoveTx(ctx, tx, id)
		if err != nil {
			return err
		}
		var classes bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines WHERE machine_id=? AND subject LIKE 'class:%')`, m.From).Scan(&classes); err != nil {
			return err
		}
		if classes {
			return ErrMoveHolder
		}
		now := s.clock()
		for _, sub := range take {
			if !strings.HasPrefix(sub, "job:") {
				continue
			}
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO placement_machines(subject,machine_id,created_at) SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM placement WHERE subject=?1)`, sub, m.To, now); err != nil {
				return err
			}
		}
		if err := dropDuties(ctx, tx, m.From); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id IN (?,?)`, m.From, m.To); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE machine_moves SET state='done',reason='',finished_at=? WHERE id=?`, now, id); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "machine replace done", m.From, fmt.Sprintf("every duty to %s; kinds %s", m.To, strings.Join(take, ",")))
	})
}

// MoveLeft is what stopped moves left on a machine that it does not hold
// as a duty: stored objects and their bytes, and whether it was asked to
// build the catalogue (Kopieën opruimen).
type MoveLeft struct {
	Objects   int64 `json:"objects"`
	Bytes     int64 `json:"bytes"`
	Catalogue bool  `json:"catalogue,omitempty"`
}

const leftSQL = `SELECT DISTINCT o.object_key AS object_key,o.kind AS kind,o.size AS size FROM machine_move_objects o JOIN machine_moves m ON m.id=o.move_id
 WHERE m.to_machine=?1 AND m.state IN ('stopped','cleaning') AND o.state='done'
 AND NOT EXISTS(SELECT 1 FROM placement_machines d WHERE d.machine_id=?1 AND d.subject=CASE WHEN o.kind IN ` + backupKinds + ` THEN 'class:backups' ELSE 'class:recordings' END)`

// LeftOn is what stopped moves left on machine to.
func (s *Store) LeftOn(ctx context.Context, to string) (out MoveLeft, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT count(*),coalesce(sum(size),0) FROM (`+leftSQL+`)`, to).Scan(&out.Objects, &out.Bytes)
	if err != nil {
		return
	}
	err = s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machine_moves m WHERE m.to_machine=?1 AND m.state IN ('stopped','cleaning') AND m.catalogue=1)
 AND NOT EXISTS(SELECT 1 FROM placement_machines WHERE machine_id=?1 AND subject='class:catalogue')`, to).Scan(&out.Catalogue)
	return
}

// LeftObjects lists up to limit objects stopped moves left on machine to.
func (s *Store) LeftObjects(ctx context.Context, to string, limit int) ([]MoveObject, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,kind FROM (`+leftSQL+`) LIMIT ?2`, to, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MoveObject
	for rows.Next() {
		var o MoveObject
		if err := rows.Scan(&o.Key, &o.Kind); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// CatalogueLeftDone: the catalogue stopped moves had built on machine to
// is removed.
func (s *Store) CatalogueLeftDone(ctx context.Context, to string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE machine_moves SET catalogue=0 WHERE to_machine=? AND state IN ('stopped','cleaning')`, to)
	return err
}

// StartCleanup (Kopieën opruimen) reopens the latest move, stopped, to
// delete what it and earlier stopped moves left on its new machine.
func (s *Store) StartCleanup(ctx context.Context, a Actor, id int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var open bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machine_moves WHERE state IN `+openMoveStates+`)`).Scan(&open); err != nil {
			return err
		}
		if open {
			return ErrMoveOpen
		}
		var to, state string
		var latest int64
		if err := tx.QueryRowContext(ctx, `SELECT id,to_machine,state FROM machine_moves ORDER BY id DESC LIMIT 1`).Scan(&latest, &to, &state); errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		} else if err != nil {
			return err
		}
		if latest != id || state != "stopped" {
			return ErrStale
		}
		if _, err := tx.ExecContext(ctx, `UPDATE machine_moves SET state='cleaning' WHERE id=?`, id); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "machine replace cleanup", to, "")
	})
}

// MoveCopiedBackups lists the sealed backups move id copied.
func (s *Store) MoveCopiedBackups(ctx context.Context, id int64) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key FROM machine_move_objects WHERE move_id=? AND kind IN `+backupKinds+` AND state='done'`, id)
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

// BoundTarget is the recordings target this server is bound to ("" when
// recordings were never on a machine).
func (s *Store) BoundTarget(ctx context.Context) string { return s.Setting(ctx, workerBinding) }

// LeftBehind is what the last move to a machine could not take along from
// the machine it replaced: database snapshots and sealed file copies that
// were missing or damaged there. Beheer names them on the Back-up card.
type LeftBehind struct {
	From      string  `json:"from"`
	At        int64   `json:"at"`        // when the move finished
	Snapshots []int64 `json:"snapshots"` // when each snapshot left behind was made
	Files     int64   `json:"files"`     // sealed file copies left behind; the next backup seals them again
}

// BackupsLeftBehind is what the newest finished move to machine to left
// behind (nil when it took everything, or none moved backups there).
func (s *Store) BackupsLeftBehind(ctx context.Context, to string) (*LeftBehind, error) {
	var id int64
	out := LeftBehind{Snapshots: []int64{}}
	err := s.DB.QueryRowContext(ctx, `SELECT id,from_machine,finished_at FROM machine_moves WHERE to_machine=? AND state='done' ORDER BY id DESC LIMIT 1`, to).Scan(&id, &out.From, &out.At)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT kind,ref FROM machine_move_objects WHERE move_id=? AND kind IN `+backupKinds+` AND state='missing' AND reason='lost' ORDER BY ref`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind string
		var at int64
		if err := rows.Scan(&kind, &at); err != nil {
			return nil, err
		}
		if kind == "backup" {
			out.Snapshots = append(out.Snapshots, at)
		} else {
			out.Files++
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out.Snapshots) == 0 && out.Files == 0 {
		return nil, nil
	}
	return &out, nil
}
