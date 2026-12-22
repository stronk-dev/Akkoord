package store

import (
	"context"
	"time"
)

// Operator notices (DESIGN §6.4, *The server calls its admins*): a band
// request or a report waits, the backup is missing or stale, a disk is
// nearly full, a machine with a duty is out of contact. The server checks
// these conditions (server/opsnotices.go); the store remembers which are
// active (ops_conditions) so each one reaches the admins once, until it is
// resolved. The notice is a scene notice of kind server in each admin's bell,
// so push and e-mail follow the person's own choices (kind "beheer").

// OpsCondition is one active server condition.
type OpsCondition struct {
	Key   string        // stable per condition: "requests", "backup_none", "disk:db", "machine:<id>"
	What  string        // requests | reports | backup_none | backup_stale | backup_sheet | disk | machine
	Label string        // the disk ("db", "recordings", "media") or the machine's name; never an address or a secret
	Count int           // how many wait (requests, reports)
	After time.Duration // how long the condition must hold before the admins hear of it
}

// SyncOps records the conditions active now. A new condition starts its
// clock; one that has held for its After is told to every admin, once. A
// condition no longer active is forgotten, and its unread notices are marked
// read, so the next time it happens is news again. It returns the keys told
// now and the admins told.
func (s *Store) SyncOps(ctx context.Context, active []OpsCondition, now time.Time) (told []string, admins []int64, err error) {
	type row struct {
		since    int64
		notified bool
	}
	known := map[string]row{}
	rows, err := s.DB.QueryContext(ctx, `SELECT key, since, noticed_at IS NOT NULL FROM ops_conditions`)
	if err != nil {
		return nil, nil, err
	}
	for rows.Next() {
		var k string
		var r row
		if err := rows.Scan(&k, &r.since, &r.notified); err != nil {
			rows.Close()
			return nil, nil, err
		}
		known[k] = r
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	sec := now.Unix()
	keep := map[string]bool{}
	for _, c := range active {
		keep[c.Key] = true
		r, ok := known[c.Key]
		if !ok {
			if _, err := s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO ops_conditions(key, since) VALUES (?, ?)`, c.Key, sec); err != nil {
				return nil, nil, err
			}
			r = row{since: sec}
		}
		if r.notified || sec-r.since < int64(c.After/time.Second) {
			continue
		}
		// Claim the condition first, so two sweeps never both tell.
		res, err := s.DB.ExecContext(ctx, `UPDATE ops_conditions SET noticed_at = ? WHERE key = ? AND noticed_at IS NULL`, sec, c.Key)
		if err != nil {
			return nil, nil, err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			continue
		}
		if admins == nil {
			admins = s.Admins(ctx)
		}
		for _, a := range admins {
			if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, what, band_name, count, created_at, detail) VALUES (?, 'server', ?, ?, ?, ?, ?)`,
				a, c.What, c.Label, c.Count, nowMS(), c.Key); err != nil {
				return nil, nil, err
			}
		}
		told = append(told, c.Key)
	}
	for k := range known {
		if keep[k] {
			continue
		}
		if _, err := s.DB.ExecContext(ctx, `DELETE FROM ops_conditions WHERE key = ?`, k); err != nil {
			return nil, nil, err
		}
		if _, err := s.DB.ExecContext(ctx, `UPDATE scene_notices SET read_at = ? WHERE kind = 'server' AND detail = ? AND read_at IS NULL`, nowMS(), k); err != nil {
			return nil, nil, err
		}
	}
	if len(told) == 0 {
		admins = nil
	}
	for _, a := range admins {
		s.noticed(a, 0, 0)
	}
	return told, admins, nil
}
