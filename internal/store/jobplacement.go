package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strconv"
	"strings"
)

// One placement model (migration 0099): rows per job kind ('job:peaks') and
// per data class ('class:recordings'), and the machines that have each duty.

// JobPlacement is where one job kind may run.
type JobPlacement struct {
	Kind     string `json:"kind"`
	Mode     string `json:"mode"` // app | auto | worker
	Fallback int64  `json:"fallback_s"`
	Rev      int64  `json:"rev"`
	Queued   int64  `json:"queued"`
	Leased   int64  `json:"leased"`
	Failed   int64  `json:"failed"`
	// Running lists the machines (runner ids) with a running attempt now.
	Running []string `json:"running"`
	// P50 is the median run in milliseconds over the last finished runs;
	// PerHour the median per hour of media, for kinds that scale with it.
	P50     int64 `json:"p50_ms,omitempty"`
	PerHour int64 `json:"p50_hour_ms,omitempty"`
	// Machines: ids of the active machines with this duty.
	Machines []string `json:"machines"`
}

// Data classes a machine can hold, and the job kinds placement knows.
var (
	DataClasses = []string{"recordings", "catalogue", "backups"}
	jobOrder    = []string{"probe", "peaks", "proxy", "short", "chapter", "publish", "align", "align-vocal", "mprep", "mstream", "parts"}
)

// JobPlacements lists every kind with its queue counts and machines. Counts
// include all bands but never subjects, so the admin console learns nothing
// private.
func (s *Store) JobPlacements(ctx context.Context) ([]JobPlacement, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT substr(p.subject,5),p.mode,p.fallback_s,p.rev,
 (SELECT count(*) FROM jobs WHERE kind=substr(p.subject,5) AND state='queued'),
 (SELECT count(*) FROM jobs WHERE kind=substr(p.subject,5) AND state='leased'),
 (SELECT count(*) FROM jobs WHERE kind=substr(p.subject,5) AND state='failed'),
 coalesce((SELECT group_concat(DISTINCT runner_id) FROM jobs WHERE kind=substr(p.subject,5) AND state='leased' AND runner_id!=''),''),
 coalesce((SELECT group_concat(d.machine_id) FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active' WHERE d.subject=p.subject),'')
 FROM placement p WHERE p.subject LIKE 'job:%'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []JobPlacement{}
	for rows.Next() {
		var p JobPlacement
		var running, ms string
		if err := rows.Scan(&p.Kind, &p.Mode, &p.Fallback, &p.Rev, &p.Queued, &p.Leased, &p.Failed, &running, &ms); err != nil {
			return nil, err
		}
		p.Running = []string{}
		if running != "" {
			p.Running = strings.Split(running, ",")
		}
		p.Machines = []string{}
		if ms != "" {
			p.Machines = strings.Split(ms, ",")
			slices.Sort(p.Machines)
		}
		out = append(out, p)
	}
	slices.SortStableFunc(out, func(a, b JobPlacement) int {
		ia, ib := slices.Index(jobOrder, a.Kind), slices.Index(jobOrder, b.Kind)
		if ia < 0 {
			ia = len(jobOrder)
		}
		if ib < 0 {
			ib = len(jobOrder)
		}
		if ia != ib {
			return ia - ib
		}
		return strings.Compare(a.Kind, b.Kind)
	})
	return out, rows.Err()
}

// SetJobPlacement changes one kind on revision rev. A stale rev or an
// unknown kind gives ErrStale. Running jobs are not touched. Partijen have
// no local lane, so they stay on machines.
func (s *Store) SetJobPlacement(ctx context.Context, a Actor, kind, mode string, fallback, rev int64) (int64, error) {
	if mode != "app" && mode != "auto" && mode != "worker" || fallback < 0 || fallback > 86400 || kind == "parts" && mode != "worker" {
		return 0, ErrBadPlacement
	}
	var next int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `UPDATE placement SET mode=?,fallback_s=?,rev=rev+1 WHERE subject='job:'||? AND rev=? RETURNING rev`,
			mode, fallback, kind, rev).Scan(&next)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "job_placement", kind, mode+" "+strconv.FormatInt(fallback, 10))
	})
	return next, err
}

var ErrBadPlacement = errors.New("mode must be app, auto or worker and the delay 0..86400 s")

// Duties maps each active machine to its duties (subjects).
func (s *Store) Duties(ctx context.Context) (map[string][]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT d.machine_id,d.subject FROM placement_machines d JOIN machines m ON m.id=d.machine_id
 WHERE m.state='active' ORDER BY d.machine_id,d.subject`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]string{}
	for rows.Next() {
		var id, sub string
		if err := rows.Scan(&id, &sub); err != nil {
			return nil, err
		}
		out[id] = append(out[id], sub)
	}
	return out, rows.Err()
}

// ClassHolder is the active machine that holds a data class, "" for this
// server.
func (s *Store) ClassHolder(ctx context.Context, class string) (string, error) {
	var id string
	err := s.DB.QueryRowContext(ctx, `SELECT d.machine_id FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active'
 WHERE d.subject='class:'||?`, class).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// Duty errors. ErrDutyHeld: another machine holds this data class (one
// machine per class). ErrDutyInUse: the data still depends on it.
var (
	ErrDutyHeld  = errors.New("another machine holds this data class")
	ErrDutyInUse = errors.New("data still lives on this machine")
	ErrDuty      = errors.New("unknown duty")
)

// SetDuty gives a machine a duty or takes it away, fenced on the machine's
// revision; it returns the new revision. Giving a job duty to a kind that
// runs only here moves the kind to "machines, else here". A data class has
// one machine; taking recordings away while a policy relies on a remote
// copy, or the catalogue while it is served there, is refused (the caller
// checks the catalogue with inUse).
func (s *Store) SetDuty(ctx context.Context, a Actor, id, subject string, on bool, rev int64, inUse func(*sql.Tx) (bool, error)) (int64, error) {
	_, isJob := strings.CutPrefix(subject, "job:")
	class, isClass := strings.CutPrefix(subject, "class:")
	if !isJob && !(isClass && slices.Contains(DataClasses, class)) {
		return 0, ErrDuty
	}
	var next int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var state string
		var mrev int64
		err := tx.QueryRowContext(ctx, `SELECT state,rev FROM machines WHERE id=?`, id).Scan(&state, &mrev)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if state != "active" || rev >= 0 && rev != mrev {
			return ErrStale
		}
		var mode string
		if err := tx.QueryRowContext(ctx, `SELECT mode FROM placement WHERE subject=?`, subject).Scan(&mode); errors.Is(err, sql.ErrNoRows) {
			return ErrDuty
		} else if err != nil {
			return err
		}
		var has bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines WHERE subject=? AND machine_id=?)`, subject, id).Scan(&has); err != nil {
			return err
		}
		if has == on {
			next = mrev
			return nil
		}
		if on {
			if isClass {
				var holder string
				err := tx.QueryRowContext(ctx, `SELECT machine_id FROM placement_machines WHERE subject=?`, subject).Scan(&holder)
				if err == nil && holder != id {
					return ErrDutyHeld
				}
				if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode='machine',rev=rev+1 WHERE subject=?`, subject); err != nil {
					return err
				}
			} else if mode == "app" {
				if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode='auto',rev=rev+1 WHERE subject=?`, subject); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO placement_machines(subject,machine_id,created_at) VALUES(?,?,?)`, subject, id, s.clock()); err != nil {
				return err
			}
		} else {
			if isClass && inUse != nil {
				busy, err := inUse(tx)
				if err != nil {
					return err
				}
				if busy {
					return ErrDutyInUse
				}
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM placement_machines WHERE subject=? AND machine_id=?`, subject, id); err != nil {
				return err
			}
			if isClass {
				if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode='app',rev=rev+1 WHERE subject=?`, subject); err != nil {
					return err
				}
			}
		}
		if err := tx.QueryRowContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id=? RETURNING rev`, id).Scan(&next); err != nil {
			return err
		}
		what := "off"
		if on {
			what = "on"
		}
		return s.logTx(ctx, tx, a, "machine duty", id, subject+" "+what)
	})
	return next, err
}

const remotePolicies = `SELECT EXISTS(SELECT 1 FROM server_settings WHERE key=? AND value!='local')
 OR EXISTS(SELECT 1 FROM recording_policies WHERE policy!='local')`

// RecordingsInUse is SetDuty's check for class:recordings: a band or the
// server keeps copies (or originals) on the machine.
func RecordingsInUse(ctx context.Context) func(*sql.Tx) (bool, error) {
	return func(tx *sql.Tx) (bool, error) {
		var inUse bool
		err := tx.QueryRowContext(ctx, remotePolicies, storageSetting).Scan(&inUse)
		return inUse, err
	}
}

// RecordingsRemote: some policy keeps recordings on the remote target.
func (s *Store) RecordingsRemote(ctx context.Context) bool {
	var inUse bool
	s.DB.QueryRowContext(ctx, remotePolicies, storageSetting).Scan(&inUse)
	return inUse
}

// dropDuties removes every duty of a machine (revocation); data classes it
// held go back to this server.
func dropDuties(ctx context.Context, tx *sql.Tx, id string) error {
	if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode='app',rev=rev+1 WHERE subject IN
 (SELECT subject FROM placement_machines WHERE machine_id=? AND subject LIKE 'class:%')`, id); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `DELETE FROM placement_machines WHERE machine_id=?`, id)
	return err
}
