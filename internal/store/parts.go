package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

const partsModelSQL = `, coalesce((SELECT model_set FROM recording_parts WHERE recording_id=r.id AND audio_rev=r.audio_rev),'')`

func (s *Store) PartsAllowed(ws int64) bool {
	return s.PartsWorkspace == 0 || s.PartsWorkspace == ws
}

// A policy can pause an automatic row between claims. Keep its identity,
// attempt count and failure budget intact while it waits.
const partsEligible = `EXISTS (SELECT 1 FROM part_sources src WHERE src.id=j.recording_id AND src.workspace_id=j.workspace_id AND src.eligible)`

func (s *Store) ScheduleParts(ctx context.Context, id, gen int64) error {
	return s.scheduleParts(ctx, s.DB, id, gen, false)
}

func (s *Store) scheduleParts(ctx context.Context, q queryer, id, gen int64, preserveLease bool) error {
	_, err := q.ExecContext(ctx, `INSERT INTO jobs(workspace_id,recording_id,kind,spec_json,created_at,updated_at,priority)
 SELECT r.workspace_id,r.id,'parts',json_object('gen',?3),?1,?1,
 CASE WHEN rp.gen IS NOT NULL THEN -1 WHEN ?2!=0 THEN 6000000000+r.created_at
 WHEN r.source_rev>0 OR r.kind!='session' THEN 5000000000
 ELSE r.created_at END
 FROM part_sources r LEFT JOIN recording_parts rp ON rp.recording_id=r.id
 WHERE (?4=0 OR r.workspace_id=?4) AND (?2=0 OR r.id=?2) AND r.eligible AND coalesce(rp.gen,0)<?3
 ORDER BY r.id DESC
 ON CONFLICT(recording_id,kind,chapter) DO UPDATE SET state='queued',spec_json=excluded.spec_json,
 priority=excluded.priority,updated_at=?1,error='',failures=0,runner_id='',lease_until=0,not_before=0,result=0
 WHERE json_extract(jobs.spec_json,'$.gen')<?3 AND (NOT ?5 OR jobs.state!='leased')`, nowMS(), id, gen, s.PartsWorkspace, preserveLease)
	return err
}

type PartFile struct {
	Offset, Size int64
	Ext, MIME    string
}

// PartSet is internal only; never serialize a key, target or digest to a client.
type PartSet struct {
	Workspace, Recording, AudioRev     int64
	WantedPolicy                       string
	JobID, Attempt                     int64
	State                              string
	Gen, Bytes, MadeAt                 int64
	Model, WeightsSHA, Version, Runner string
	Key, Digest, Policy, Target        string
	Files                              map[string]PartFile
}

// Parts reads source, job and active generation together. viewer=0 is for
// internal workers only. A listener's access is checked again on this read.
func (s *Store) Parts(ctx context.Context, ws, id, viewer int64) (p PartSet, err error) {
	var manifest string
	err = s.DB.QueryRowContext(ctx, `SELECT r.workspace_id,r.id,r.audio_rev,`+s.placementSQL()+`,
 coalesce(j.id,0),coalesce(j.attempt,0),
 CASE WHEN NOT src.eligible AND coalesce(j.state,'queued')='queued' THEN 'deferred' ELSE coalesce(j.state,'queued') END,
 coalesce(t.gen,0),coalesce(t.bytes,0),coalesce(t.made_at,0),
 coalesce(t.model_set,''),coalesce(t.weights_sha,''),coalesce(t.worker_version,''),coalesce(t.runner_id,''),
 coalesce(t.object_key,''),coalesce(t.digest,''),coalesce(t.policy,''),coalesce(t.target,''),coalesce(t.manifest,'{}')
 FROM recordings r JOIN part_sources src ON src.id=r.id LEFT JOIN recording_policies p ON p.workspace_id=r.workspace_id
 LEFT JOIN jobs j ON j.recording_id=r.id AND j.kind='parts'
 LEFT JOIN recording_parts t ON t.recording_id=r.id AND t.audio_rev=r.audio_rev
 WHERE r.workspace_id=?1 AND r.id=?2 AND (?3=0 OR `+visibleSQL("?3")+`)`, ws, id, viewer).Scan(
		&p.Workspace, &p.Recording, &p.AudioRev, &p.WantedPolicy, &p.JobID, &p.Attempt, &p.State,
		&p.Gen, &p.Bytes, &p.MadeAt, &p.Model, &p.WeightsSHA, &p.Version, &p.Runner, &p.Key, &p.Digest, &p.Policy, &p.Target, &manifest)
	if err == nil {
		err = json.Unmarshal([]byte(manifest), &p.Files)
	}
	return
}

// RequestParts accepts a deferred recording only once per audio revision.
// Only the current uploader/helpers can request a deferred source or retry
// failure. Recheck access after taking the writer lock, before scheduling.
func (s *Store) RequestParts(ctx context.Context, ws, id, member, audioRev, gen int64) error {
	if !s.PartsAllowed(ws) {
		return ErrStale
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO part_requests(recording_id,audio_rev)
 SELECT r.id,r.audio_rev FROM recordings r JOIN part_sources src ON src.id=r.id
 LEFT JOIN jobs j ON j.recording_id=r.id AND j.kind='parts'
 WHERE r.workspace_id=?1 AND r.id=?2 AND r.audio_rev=?3
 AND src.mode!='off' AND (NOT src.eligible OR j.state='failed') AND coalesce(j.state,'')!='leased'
 AND NOT EXISTS(SELECT 1 FROM recording_parts WHERE recording_id=r.id AND gen>=?5)
 AND EXISTS(SELECT 1 FROM members m WHERE m.workspace_id=?1 AND m.id=?4 AND m.removed_at IS NULL AND m.tier IN ('lid','invaller'))
 AND (r.uploaded_by=?4 OR EXISTS (SELECT 1 FROM recording_helpers WHERE recording_id=r.id AND member_id=?4))
 ON CONFLICT(recording_id) DO UPDATE SET audio_rev=excluded.audio_rev`, ws, id, audioRev, member, gen)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		if err = s.scheduleParts(ctx, tx, id, gen, true); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `UPDATE jobs SET state='queued',failures=0,error='',runner_id='',not_before=0,updated_at=?
 WHERE workspace_id=? AND recording_id=? AND kind='parts' AND state='failed'`, nowMS(), ws, id)
		return err
	})
}

func (s *Store) BandPartBytes(ctx context.Context, ws int64) int64 {
	var n int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(bytes),0) FROM recording_parts WHERE workspace_id=?`, ws).Scan(&n)
	return n
}

// Keep a migration's staging key across interrupted attempts for the same
// immutable source, target and storage job. A policy change replaces the job.
// Never reuse an expired reservation that a sweep could already be deleting.
// Model output always has its own fresh key.
func (s *Store) ReserveParts(ctx context.Context, p *PartSet, previous string) error {
	j, ok := ctx.Value(leaseKey{}).(Job)
	if !ok || j.Workspace != p.Workspace || j.Recording != p.Recording {
		return ErrLease
	}
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		if j.Kind == "storage" {
			var key string
			err := tx.QueryRowContext(ctx, `UPDATE part_retirements SET sweep_at=unixepoch()+7*3600
 WHERE workspace_id=? AND target=? AND sweep_at>unixepoch()
 AND object_key=(SELECT json_extract(spec_json,'$.staging') FROM jobs WHERE id=? AND json_extract(spec_json,'$.source')=?)
 RETURNING object_key`, p.Workspace, p.Target, j.ID, previous).Scan(&key)
			if err == nil {
				p.Key = key
				return nil
			}
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			if _, err = tx.ExecContext(ctx, `UPDATE jobs SET spec_json=json_object('staging',?,'source',?) WHERE id=?`, p.Key, previous, j.ID); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO part_retirements(object_key,workspace_id,target,sweep_at) VALUES(?,?,?,unixepoch()+7*3600)`, p.Key, p.Workspace, p.Target)
		return err
	})
}

// Only swap a verified bundle into place if the same source, policy, lease
// and predecessor are still current. A concurrent move or re-separation
// cannot silently roll back a newer generation. The old key retires by trigger.
func (s *Store) InstallParts(ctx context.Context, p PartSet, previous string) error {
	j, ok := ctx.Value(leaseKey{}).(Job)
	if !ok || j.Workspace != p.Workspace || j.Recording != p.Recording ||
		!(j.Kind == "storage" || j.Kind == "parts" && j.Input.Gen == p.Gen && s.PartsAllowed(j.Workspace)) {
		return ErrLease
	}
	if p.Policy != p.WantedPolicy && !(j.Kind == "parts" && p.Policy == "local" && (p.WantedPolicy == "local+s3" || p.WantedPolicy == "s3+local")) {
		return ErrStale
	}
	manifest, err := json.Marshal(p.Files)
	if err != nil {
		return err
	}
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		var key string
		var gen int64
		err := tx.QueryRowContext(ctx, `SELECT coalesce(t.object_key,''),coalesce(t.gen,0) FROM recordings r
 LEFT JOIN recording_policies p ON p.workspace_id=r.workspace_id
 LEFT JOIN recording_parts t ON t.recording_id=r.id
 WHERE r.workspace_id=? AND r.id=? AND r.audio_rev=? AND `+s.placementSQL()+`=?`, p.Workspace, p.Recording, p.AudioRev, p.WantedPolicy).Scan(&key, &gen)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStale
		}
		if err != nil {
			return err
		}
		if key != previous || j.Kind == "parts" && p.Gen <= gen || j.Kind == "storage" && p.Gen != gen {
			return ErrStale
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM part_retirements WHERE object_key=? AND workspace_id=? AND target=? AND sweep_at>unixepoch()`, p.Key, p.Workspace, p.Target)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		if _, err = tx.ExecContext(ctx, `DELETE FROM recording_parts WHERE recording_id=?`, p.Recording); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO recording_parts(recording_id,workspace_id,audio_rev,gen,model_set,weights_sha,worker_version,runner_id,made_at,bytes,manifest,object_key,digest,policy,target)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, p.Recording, p.Workspace, p.AudioRev, p.Gen, p.Model, p.WeightsSHA, p.Version, p.Runner, p.MadeAt, p.Bytes, string(manifest), p.Key, p.Digest, p.Policy, p.Target)
		return err
	})
}

// Only the lease that verified the same locally published generation may
// advertise a second copy. No replacement or retirement of the key is needed.
func (s *Store) ConfirmPartMirror(ctx context.Context, p PartSet) error {
	j, ok := ctx.Value(leaseKey{}).(Job)
	if !ok || j.Kind != "storage" || j.Workspace != p.Workspace || j.Recording != p.Recording {
		return ErrLease
	}
	if p.Target == "" || (p.WantedPolicy != "local+s3" && p.WantedPolicy != "s3+local") {
		return ErrStale
	}
	return CommitJobOutput(ctx, s.DB, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE recording_parts SET policy=?1
 WHERE workspace_id=?2 AND recording_id=?3 AND audio_rev=?4 AND gen=?5 AND object_key=?6 AND digest=?7 AND target=?8 AND policy='local'
 AND EXISTS(SELECT 1 FROM recordings r LEFT JOIN recording_policies p ON p.workspace_id=r.workspace_id
 WHERE r.workspace_id=?2 AND r.id=?3 AND r.audio_rev=?4 AND `+s.placementSQL()+`=?1)`, p.WantedPolicy, p.Workspace, p.Recording, p.AudioRev, p.Gen, p.Key, p.Digest, p.Target)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		return nil
	})
}

type RetiredPart struct{ Key, Target string }

func (s *Store) RetiredParts(ctx context.Context, target string) ([]RetiredPart, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT object_key,target FROM part_retirements WHERE (target='' OR target=?) AND sweep_at<=unixepoch() AND NOT EXISTS (SELECT 1 FROM recording_parts p WHERE p.object_key=part_retirements.object_key) ORDER BY sweep_at LIMIT 8`, target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RetiredPart
	for rows.Next() {
		var p RetiredPart
		if err := rows.Scan(&p.Key, &p.Target); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
func (s *Store) FinishRetiredPart(ctx context.Context, key string, deleted bool) error {
	q := `DELETE FROM part_retirements WHERE object_key=?`
	if !deleted {
		q = `UPDATE part_retirements SET sweep_at=unixepoch()+60 WHERE object_key=?`
	}
	_, err := s.DB.ExecContext(ctx, q, key)
	return err
}

// PartsQueue counts work in the configured scope, independent of the admin job list's 50-row
// limit. Never include a filename, an uploader or a recording identifier.
func (s *Store) PartsQueue(ctx context.Context) (map[string]int64, error) {
	var queued, running, done, failed int64
	err := s.DB.QueryRowContext(ctx, `SELECT count(*) FILTER(WHERE state='queued'),
 count(*) FILTER(WHERE state='leased'),count(*) FILTER(WHERE state='done'),
 count(*) FILTER(WHERE state='failed') FROM jobs j WHERE kind='parts' AND (?1=0 OR workspace_id=?1)
 AND (state IN ('leased','done') OR `+partsEligible+`)`, s.PartsWorkspace).Scan(&queued, &running, &done, &failed)
	if err != nil {
		return nil, err
	}
	return map[string]int64{"queued": queued, "running": running, "done": done, "failed": failed}, nil
}
