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
	jobOrder    = []string{"probe", "peaks", "proxy", "rlow", "short", "chapter", "publish", "align", "align-vocal", "mprep", "mstream", "parts"}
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

// SetJobReserve changes how long a job of this kind waits for a machine
// before this server, when it is a holder too, takes it (the reserve
// delay). The mode follows from the holders (SetDuty) and is not set here.
// A stale rev or an unknown kind gives ErrStale. Running jobs are not
// touched.
func (s *Store) SetJobReserve(ctx context.Context, a Actor, kind string, fallback, rev int64) (int64, error) {
	if fallback < 0 || fallback > 86400 {
		return 0, ErrBadPlacement
	}
	var next int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var mode string
		err := tx.QueryRowContext(ctx, `UPDATE placement SET fallback_s=?,rev=rev+1 WHERE subject='job:'||? AND rev=? RETURNING rev,mode`,
			fallback, kind, rev).Scan(&next, &mode)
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

var ErrBadPlacement = errors.New("the reserve delay must be 0..86400 s")

// deriveMode writes a job kind's mode from its holders: this server alone
// "app", this server and machines "auto" (this server as reserve), machines
// only "worker". Partijen have no lane here and stay "worker". A kind other
// than Partijen without any holder gives ErrDutyLast.
func deriveMode(ctx context.Context, tx *sql.Tx, subject string) error {
	mode := "worker"
	if subject != "job:parts" {
		var app, others int
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(sum(d.machine_id=?),0),coalesce(sum(d.machine_id<>?),0)
 FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active' WHERE d.subject=?`, AppMachine, AppMachine, subject).Scan(&app, &others); err != nil {
			return err
		}
		switch {
		case app > 0 && others > 0:
			mode = "auto"
		case app > 0:
			mode = "app"
		case others > 0:
			mode = "worker"
		default:
			return ErrDutyLast
		}
	}
	_, err := tx.ExecContext(ctx, `UPDATE placement SET mode=?,rev=rev+1 WHERE subject=? AND mode<>?`, mode, subject, mode)
	return err
}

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
// server. Backups may have several (ClassHolders); this is the first.
func (s *Store) ClassHolder(ctx context.Context, class string) (string, error) {
	var id string
	err := s.DB.QueryRowContext(ctx, `SELECT d.machine_id FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active'
 WHERE d.subject='class:'||? ORDER BY d.created_at,d.rowid LIMIT 1`, class).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// ClassHolders are the active machines that hold a data class, in the
// order they got it.
func (s *Store) ClassHolders(ctx context.Context, class string) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT d.machine_id FROM placement_machines d JOIN machines m ON m.id=d.machine_id AND m.state='active'
 WHERE d.subject='class:'||? ORDER BY d.created_at,d.rowid`, class)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// Duty errors. ErrDutyHeld: another machine holds this data class (one
// machine per class). ErrDutyInUse: the data still depends on it.
var (
	ErrDutyHeld  = errors.New("another machine holds this data class")
	ErrDutyInUse = errors.New("data still lives on this machine")
	ErrDuty      = errors.New("unknown duty")
	// ErrDutyLast: nothing else does this kind. Every kind but Partijen
	// keeps at least one holder.
	ErrDutyLast = errors.New("no other machine or this server does this kind")
)

// SetDuty gives a machine a duty or takes it away, fenced on the machine's
// revision; it returns the new revision. This server is the machine
// AppMachine. A job kind's mode follows from its holders (deriveMode), and
// taking away its last holder is refused (ErrDutyLast), except for
// Partijen, which then wait. A data class has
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
		return s.setDutyTx(ctx, tx, a, id, subject, on, rev, inUse, &next)
	})
	return next, err
}

func (s *Store) setDutyTx(ctx context.Context, tx *sql.Tx, a Actor, id, subject string, on bool, rev int64, inUse func(*sql.Tx) (bool, error), next *int64) error {
	isJob := strings.HasPrefix(subject, "job:")
	isClass := !isJob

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
	var known bool
	if err := tx.QueryRowContext(ctx, `SELECT true FROM placement WHERE subject=?`, subject).Scan(&known); errors.Is(err, sql.ErrNoRows) {
		return ErrDuty
	} else if err != nil {
		return err
	}
	var has bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines WHERE subject=? AND machine_id=?)`, subject, id).Scan(&has); err != nil {
		return err
	}
	if has == on {
		*next = mrev
		return nil
	}
	if on {
		if isClass {
			var removing bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machine_folders WHERE machine_id=? AND class=? AND state='removing')`, id, strings.TrimPrefix(subject, "class:")).Scan(&removing); err != nil {
				return err
			}
			if removing {
				return ErrStale
			}
			// One machine per data class, except backups: any number of
			// machines may each keep a full copy (DESIGN §9, Backups as a
			// policy).
			var holder string
			err := tx.QueryRowContext(ctx, `SELECT machine_id FROM placement_machines WHERE subject=?`, subject).Scan(&holder)
			if err == nil && holder != id && subject != "class:backups" {
				return ErrDutyHeld
			}
			if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode='machine',rev=rev+1 WHERE subject=?`, subject); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO placement_machines(subject,machine_id,created_at) VALUES(?,?,?)`, subject, id, s.clock()); err != nil {
			return err
		}
		if isJob {
			if err := deriveMode(ctx, tx, subject); err != nil {
				return err
			}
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
			// Back to this server once no machine holds the class.
			if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode=CASE WHEN EXISTS(SELECT 1 FROM placement_machines WHERE subject=?1) THEN 'machine' ELSE 'app' END,rev=rev+1 WHERE subject=?1`, subject); err != nil {
				return err
			}
		} else if err := deriveMode(ctx, tx, subject); err != nil {
			return err
		}
	}
	if err := tx.QueryRowContext(ctx, `UPDATE machines SET rev=rev+1 WHERE id=? RETURNING rev`, id).Scan(next); err != nil {
		return err
	}
	what := "off"
	if on {
		what = "on"
	}
	return s.logTx(ctx, tx, a, "machine duty", id, subject+" "+what)
}

const remotePolicies = `SELECT EXISTS(SELECT 1 FROM server_settings WHERE key=? AND value!='local')
 OR EXISTS(SELECT 1 FROM recording_policies WHERE policy!='local')
 OR EXISTS(SELECT 1 FROM video_policies WHERE policy IN ('worker','worker+local'))`

// RecordingsInUse is SetDuty's check for class:recordings: a band or the
// server keeps copies (or originals) on the machine.
func RecordingsInUse(ctx context.Context) func(*sql.Tx) (bool, error) {
	return func(tx *sql.Tx) (bool, error) {
		var inUse bool
		err := tx.QueryRowContext(ctx, remotePolicies+` OR EXISTS(SELECT 1 FROM media_copies WHERE target LIKE 'worker-%')
 OR EXISTS(SELECT 1 FROM card_recordings WHERE target LIKE 'worker-%' AND object_key<>'')`, storageSetting).Scan(&inUse)
		return inUse, err
	}
}

// RecordingsRemote: some policy keeps recordings on the remote target.
func (s *Store) RecordingsRemote(ctx context.Context) bool {
	var inUse bool
	s.DB.QueryRowContext(ctx, remotePolicies, storageSetting).Scan(&inUse)
	return inUse
}

// machineNamed: beside the S3 backend (M65), a remote policy needs the
// machine only while a store choice can still send originals there: the
// server's choice is not S3, or a band has its own that is not. Video
// that names the machine always does.
const machineNamed = `SELECT EXISTS(SELECT 1 FROM video_policies WHERE policy IN ('worker','worker+local'))
 OR ((EXISTS(SELECT 1 FROM server_settings WHERE key=? AND value!='local') OR EXISTS(SELECT 1 FROM recording_policies WHERE policy!='local'))
 AND (coalesce((SELECT store FROM storage_choices WHERE workspace_id=0),'')!='s3' OR EXISTS(SELECT 1 FROM storage_choices WHERE workspace_id>0 AND store!='s3')))`

// RecordingsRemoteOn is RecordingsRemote; besideS3: the S3 backend is
// open beside the machine, so only a choice that names the machine counts.
func (s *Store) RecordingsRemoteOn(ctx context.Context, besideS3 bool) bool {
	if !besideS3 {
		return s.RecordingsRemote(ctx)
	}
	var inUse bool
	s.DB.QueryRowContext(ctx, machineNamed, storageSetting).Scan(&inUse)
	return inUse
}

// RecordingsInUseOn is RecordingsInUse; beside S3, a choice that names the
// machine or a copy still on a machine.
func RecordingsInUseOn(ctx context.Context, besideS3 bool) func(*sql.Tx) (bool, error) {
	if !besideS3 {
		return RecordingsInUse(ctx)
	}
	return func(tx *sql.Tx) (bool, error) {
		var inUse bool
		err := tx.QueryRowContext(ctx, machineNamed+` OR EXISTS(SELECT 1 FROM recording_copies WHERE target LIKE 'worker-%')
 OR EXISTS(SELECT 1 FROM media_copies WHERE target LIKE 'worker-%')
 OR EXISTS(SELECT 1 FROM recording_parts WHERE target LIKE 'worker-%')
 OR EXISTS(SELECT 1 FROM card_recordings WHERE target LIKE 'worker-%' AND object_key<>'')`, storageSetting).Scan(&inUse)
		return inUse, err
	}
}

// dropDuties removes every duty of a machine (revocation); data classes it
// held go back to this server, and so does a job kind no one else does.
func dropDuties(ctx context.Context, tx *sql.Tx, id string) error {
	if _, err := tx.ExecContext(ctx, `UPDATE placement SET mode='app',rev=rev+1 WHERE subject IN
 (SELECT subject FROM placement_machines WHERE machine_id=? AND subject LIKE 'class:%')`, id); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT subject FROM placement_machines WHERE machine_id=? AND subject LIKE 'job:%'`, id)
	if err != nil {
		return err
	}
	var jobs []string
	for rows.Next() {
		var sub string
		if err := rows.Scan(&sub); err != nil {
			rows.Close()
			return err
		}
		jobs = append(jobs, sub)
	}
	rows.Close()
	if _, err := tx.ExecContext(ctx, `DELETE FROM placement_machines WHERE machine_id=?`, id); err != nil {
		return err
	}
	for _, sub := range jobs {
		err := deriveMode(ctx, tx, sub)
		if errors.Is(err, ErrDutyLast) {
			if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO placement_machines(subject,machine_id,created_at) VALUES(?,?,0)`, sub, AppMachine); err != nil {
				return err
			}
			err = deriveMode(ctx, tx, sub)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// LeasedByRunner counts running jobs per kind and runner id.
func (s *Store) LeasedByRunner(ctx context.Context) (map[string]map[string]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT kind,runner_id,count(*) FROM jobs WHERE state='leased' GROUP BY kind,runner_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]map[string]int64{}
	for rows.Next() {
		var kind, runner string
		var n int64
		if err := rows.Scan(&kind, &runner, &n); err != nil {
			return nil, err
		}
		if out[kind] == nil {
			out[kind] = map[string]int64{}
		}
		out[kind][runner] += n
	}
	return out, rows.Err()
}
