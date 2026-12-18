package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
)

// JobPlacement is where one derivation kind may run (migration 0089).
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
}

// JobPlacements lists every kind with its queue counts. Counts include all
// bands but never subjects, so the admin console learns nothing private.
func (s *Store) JobPlacements(ctx context.Context) ([]JobPlacement, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.kind,p.mode,p.fallback_s,p.rev,
 (SELECT count(*) FROM jobs WHERE kind=p.kind AND state='queued'),
 (SELECT count(*) FROM jobs WHERE kind=p.kind AND state='leased'),
 (SELECT count(*) FROM jobs WHERE kind=p.kind AND state='failed'),
 coalesce((SELECT group_concat(DISTINCT runner_id) FROM jobs WHERE kind=p.kind AND state='leased' AND runner_id!=''),'')
 FROM job_placement p ORDER BY CASE p.kind WHEN 'probe' THEN 0 WHEN 'peaks' THEN 1 WHEN 'proxy' THEN 2 WHEN 'short' THEN 3
 WHEN 'chapter' THEN 4 WHEN 'publish' THEN 5 WHEN 'align' THEN 6 WHEN 'align-vocal' THEN 7 WHEN 'mprep' THEN 8 ELSE 9 END,p.kind`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []JobPlacement{}
	for rows.Next() {
		var p JobPlacement
		var running string
		if err := rows.Scan(&p.Kind, &p.Mode, &p.Fallback, &p.Rev, &p.Queued, &p.Leased, &p.Failed, &running); err != nil {
			return nil, err
		}
		p.Running = []string{}
		if running != "" {
			p.Running = strings.Split(running, ",")
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// SetJobPlacement changes one kind on revision rev. A stale rev or an
// unknown kind gives ErrStale. Running jobs are not touched.
func (s *Store) SetJobPlacement(ctx context.Context, a Actor, kind, mode string, fallback, rev int64) (int64, error) {
	if mode != "app" && mode != "auto" && mode != "worker" || fallback < 0 || fallback > 86400 {
		return 0, ErrBadPlacement
	}
	var next int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, `UPDATE job_placement SET mode=?,fallback_s=?,rev=rev+1 WHERE kind=? AND rev=? RETURNING rev`,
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
