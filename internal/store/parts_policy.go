package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
)

type PartsPolicyReport struct {
	Rev     int64       `json:"rev"`
	Default string      `json:"default"`
	Bands   []PartsBand `json:"bands"`
}

type PartsBand struct {
	ID       int64  `json:"id"`
	Band     string `json:"band"`
	Override string `json:"override"`
	Bytes    int64  `json:"bytes"`
	Queued   int64  `json:"queued"`
	Deferred int64  `json:"deferred"`
	Running  int64  `json:"running"`
	// Impact of changing the rule. Only unselected sources without a
	// current set can change status. Keep private details out of the report.
	optional, unknown int64
	seconds           float64
}

type PartsPreview struct {
	Rev         int64  `json:"rev"`
	Band        int64  `json:"band"`
	Policy      string `json:"policy"`
	Defer       int64  `json:"defer"`
	Resume      int64  `json:"resume"`
	DeferBytes  int64  `json:"defer_bytes"`
	ResumeBytes int64  `json:"resume_bytes"`
	Unknown     int64  `json:"unknown"`
	Bytes       int64  `json:"bytes"`
	Running     int64  `json:"running"`
}

// BandPartsPolicy returns only the effective rule. The impact report scans
// recordings in every workspace and belongs on the policy editor alone.
func (s *Store) BandPartsPolicy(ctx context.Context, ws int64) (string, error) {
	var policy string
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(
 (SELECT policy FROM part_policies WHERE workspace_id=?),
 (SELECT policy FROM part_policy_revisions ORDER BY id DESC LIMIT 1))`, ws).Scan(&policy)
	return policy, err
}

func (s *Store) PartsPolicy(ctx context.Context, gen int64) (PartsPolicyReport, error) {
	report := PartsPolicyReport{Bands: []PartsBand{}}
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, "SELECT id,policy FROM part_policy_revisions ORDER BY id DESC LIMIT 1").Scan(&report.Rev, &report.Default); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `WITH work AS (
 SELECT r.workspace_id, t.bytes, j.state, r.eligible, r.duration,
 (r.mode='auto' AND NOT r.selected AND coalesce(t.gen,0)<?1 AND
   (coalesce(j.state,'queued')='queued' OR
    (j.state IN ('done','failed') AND json_extract(j.spec_json,'$.gen')<?1))) AS optional
 FROM part_sources r
 LEFT JOIN jobs j ON j.recording_id=r.id AND j.kind='parts'
 LEFT JOIN recording_parts t ON t.recording_id=r.id AND t.audio_rev=r.audio_rev
 )
 SELECT w.id,w.name,coalesce(p.policy,''),coalesce(sum(x.bytes),0),
 count(*) FILTER(WHERE x.state='queued' AND x.eligible),
 count(*) FILTER(WHERE x.optional AND NOT x.eligible),
 count(*) FILTER(WHERE x.state='leased'),
 count(*) FILTER(WHERE x.optional),
 count(*) FILTER(WHERE x.optional AND coalesce(x.duration,0)<=0),
 coalesce(sum(x.duration) FILTER(WHERE x.optional AND x.duration>0),0)
 FROM workspaces w
 LEFT JOIN part_policies p ON p.workspace_id=w.id
 LEFT JOIN work x ON x.workspace_id=w.id
 GROUP BY w.id ORDER BY w.name COLLATE NOCASE,w.id`, gen)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var b PartsBand
			if err := rows.Scan(&b.ID, &b.Band, &b.Override, &b.Bytes, &b.Queued, &b.Deferred, &b.Running, &b.optional, &b.unknown, &b.seconds); err != nil {
				return err
			}
			report.Bands = append(report.Bands, b)
		}
		return rows.Err()
	})
	return report, err
}

func (s *Store) validPartsPolicy(ws int64, policy string) bool {
	return ws >= 0 && (policy == "all" || policy == "takes" || ws > 0 && policy == "")
}

func (s *Store) PreviewPartsPolicy(ctx context.Context, ws int64, policy string, gen int64) (PartsPreview, error) {
	impact := PartsPreview{Band: ws, Policy: policy}
	if !s.validPartsPolicy(ws, policy) {
		return impact, ErrConflict
	}
	report, err := s.PartsPolicy(ctx, gen)
	if err != nil {
		return impact, err
	}
	impact.Rev = report.Rev
	if policy == "" {
		policy = report.Default
	}
	found := ws == 0
	for _, b := range report.Bands {
		if ws == 0 && b.Override != "" || ws != 0 && ws != b.ID {
			continue
		}
		found = true
		impact.Bytes += b.Bytes
		impact.Running += b.Running
		before := b.Override
		if before == "" {
			before = report.Default
		}
		if before == policy {
			continue
		}
		impact.Unknown += b.unknown
		estimate := int64(b.seconds * 460e6 / 3600)
		if policy == "takes" {
			impact.Defer += b.optional
			impact.DeferBytes += estimate
		} else {
			impact.Resume += b.optional
			impact.ResumeBytes += estimate
		}
	}
	if !found {
		return impact, ErrNotFound
	}
	return impact, nil
}

// The first statement takes the writer lock and checks the base. Claims
// therefore see either the entire previous rule or the entire new one.
// Deferred rows keep their attempt IDs and any backoff. Re-enabling a
// source with no row yet materialises the missing job in this transaction.
func (s *Store) SetPartsPolicy(ctx context.Context, a Actor, ws int64, policy string, rev, gen int64) error {
	if !s.validPartsPolicy(ws, policy) {
		return ErrConflict
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var next int64
		err := tx.QueryRowContext(ctx, `INSERT INTO part_policy_revisions(base,policy)
 SELECT id,CASE WHEN ?1=0 THEN ?2 ELSE policy END
 FROM part_policy_revisions WHERE id=?3 AND id=(SELECT max(id) FROM part_policy_revisions)
 RETURNING id`, ws, policy, rev).Scan(&next)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		if ws > 0 {
			var exists bool
			if err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM workspaces WHERE id=?)", ws).Scan(&exists); err != nil {
				return err
			}
			if !exists {
				return ErrNotFound
			}
			if policy == "" {
				_, err = tx.ExecContext(ctx, "DELETE FROM part_policies WHERE workspace_id=?", ws)
			} else {
				_, err = tx.ExecContext(ctx, `INSERT INTO part_policies(workspace_id,policy) VALUES(?,?)
 ON CONFLICT(workspace_id) DO UPDATE SET policy=excluded.policy`, ws, policy)
			}
			if err != nil {
				return err
			}
		}
		if _, err = tx.ExecContext(ctx, `UPDATE part_policy_revisions SET overrides=
 (SELECT json_group_object(workspace_id,policy) FROM part_policies) WHERE id=?`, next); err != nil {
			return err
		}
		if err = s.scheduleParts(ctx, tx, 0, gen, true); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "parts_policy", strconv.FormatInt(ws, 10), policy)
	})
}
