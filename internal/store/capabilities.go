package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Capabilities describe the band's entitlement. A disconnected worker
// doesn't change the stored entitlement, nor can a plan create a worker.
type Capabilities struct {
	Parts     string `json:"parts"`
	Video     bool   `json:"video"`
	Alignment bool   `json:"alignment"`
	Live      bool   `json:"live"`
}
type Overrides struct {
	Parts     *string `json:"parts,omitempty"`
	Video     *bool   `json:"video,omitempty"`
	Alignment *bool   `json:"alignment,omitempty"`
	Live      *bool   `json:"live,omitempty"`
}

func validMode(s string) bool { return s == "auto" || s == "off" || s == "request" }
func Ceiling(a, b int64) int64 {
	if a <= 0 {
		return b
	}
	if b <= 0 {
		return a
	}
	return min(a, b)
}

func features(ctx context.Context, q queryer, ws int64) (Capabilities, error) {
	var f Capabilities
	err := q.QueryRowContext(ctx, "SELECT parts,video,alignment,live FROM band_features WHERE workspace_id=?", ws).Scan(&f.Parts, &f.Video, &f.Alignment, &f.Live)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return f, err
}

func (s *Store) Features(ctx context.Context, ws int64) (Capabilities, error) {
	return features(ctx, s.DB, ws)
}

func (s *Store) MaxFile(ctx context.Context, ws, limit int64) (int64, error) {
	var mb int64
	err := s.DB.QueryRowContext(ctx, "SELECT p.max_file_mb FROM workspaces w JOIN plans p ON w.plan=p.key WHERE w.id=?", ws).Scan(&mb)
	return Ceiling(limit, mb<<20), err
}

func capabilityRevision(ctx context.Context, tx *sql.Tx, key string, ws, base int64, snapshot any) (int64, error) {
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return 0, err
	}
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO capability_revisions(plan_key,workspace_id,base,snapshot) VALUES(?,?,?,?) RETURNING id`, key, nullable(ws), nullable(base), string(raw)).Scan(&id)
	return id, err
}

// SavePlan remains compatible with existing operator scripts. HTTP clients
// and the CLI supply a base separately to distinguish create from replace.
func (s *Store) SavePlan(ctx context.Context, a Actor, p Plan) error {
	return s.SavePlanAt(ctx, a, p, nil)
}

func (s *Store) SavePlanAt(ctx context.Context, a Actor, p Plan, base *int64) error {
	p.Key = invite.Slug(p.Key)
	const maxMB = (1<<63 - 1) >> 20
	if p.LiveHours < 0 || p.LiveHours > (1<<63-1)/3600 || p.FrameworksGB < 0 || p.FrameworksGB > (1<<63-1)>>30 || p.Key == "" || len(p.Key) > 24 || p.MaxMembers < 0 || p.StorageMB < 0 || p.MediaMB < 0 || p.MaxFileMB < 0 || p.StorageMB > maxMB || p.MediaMB > maxMB || p.MaxFileMB > maxMB {
		return ErrPlan
	}
	if p.Label == "" {
		p.Label = p.Key
	}
	if len([]rune(p.Description)) > 600 {
		return ErrPlan
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, "UPDATE plans SET rev=rev WHERE 0"); err != nil {
			return err
		}
		var prev int64
		var rank int
		old := Capabilities{Parts: "auto", Video: true, Alignment: true}
		var maxFile, liveHours, gb int64
		err := tx.QueryRowContext(ctx, "SELECT rev,plan_rank,max_file_mb,parts,video,alignment,live,live_hours,frameworks_gb FROM plans WHERE key=?", p.Key).Scan(&prev, &rank, &maxFile, &old.Parts, &old.Video, &old.Alignment, &old.Live, &liveHours, &gb)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if base != nil && *base != prev {
			return ErrStale
		}
		if p.Parts == "" {
			p.LiveHours, p.FrameworksGB = liveHours, gb
			p.MaxFileMB, p.Parts, p.Video, p.Alignment, p.Live = maxFile, old.Parts, old.Video, old.Alignment, old.Live
		}
		if !validMode(p.Parts) {
			return ErrPlan
		}
		if p.Rank < 0 || p.Rank > 1000000000 {
			return ErrPlan
		}
		if p.Key == BasePlan {
			p.Rank = 0
		} else if p.Rank == 0 {
			p.Rank = rank
			if rank == 0 {
				if err := tx.QueryRowContext(ctx, "SELECT coalesce(max(plan_rank),0)+10 FROM plans").Scan(&p.Rank); err != nil {
					return err
				}
				if p.Rank > 1000000000 {
					p.Rank = 1000000000
				}
			}
		}
		p.Rev, p.Bands = 0, 0
		next, err := capabilityRevision(ctx, tx, p.Key, 0, prev, p)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO plans(key,label,max_members,storage_mb,media_mb,may_invite,may_public,max_file_mb,parts,video,alignment,live,live_hours,frameworks_gb,rev,description,offered,plan_rank)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET
 label=excluded.label,max_members=excluded.max_members,storage_mb=excluded.storage_mb,media_mb=excluded.media_mb,
 may_invite=excluded.may_invite,may_public=excluded.may_public,max_file_mb=excluded.max_file_mb,parts=excluded.parts,
 video=excluded.video,alignment=excluded.alignment,live=excluded.live,live_hours=excluded.live_hours,frameworks_gb=excluded.frameworks_gb,rev=excluded.rev,
 description=excluded.description,offered=excluded.offered,plan_rank=excluded.plan_rank`,
			p.Key, p.Label, p.MaxMembers, p.StorageMB, p.MediaMB, p.MayInvite, p.MayPublic, p.MaxFileMB, p.Parts, p.Video, p.Alignment, p.Live, p.LiveHours, p.FrameworksGB, next, p.Description, p.Offered, p.Rank)
		if err != nil {
			return err
		}
		if old.Parts != p.Parts || old.Video != p.Video || old.Alignment != p.Alignment {
			if err := s.featuresChanged(ctx, tx, p.Key, 0, next); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "plan", p.Key, fmt.Sprintf("%s: volgorde %d, leden %d, opslag %d MB, media %d MB, bestand %d MB, uitnodigen %v, openbare pagina %v, partijen %s, video %v, uitlijnen %v, live %v", p.Label, p.Rank, p.MaxMembers, p.StorageMB, p.MediaMB, p.MaxFileMB, p.MayInvite, p.MayPublic, p.Parts, p.Video, p.Alignment, p.Live))
	})
}

// Assignment and overrides share one base. A stale band form cannot turn
// permissions back on after a second operator selected a different plan.
func (s *Store) SetBandFeatures(ctx context.Context, a Actor, ws int64, plan *string, overrides *Overrides, base *int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error { return s.setBandFeaturesTx(ctx, tx, a, ws, plan, overrides, base) })
}

func (s *Store) setBandFeaturesTx(ctx context.Context, tx *sql.Tx, a Actor, ws int64, plan *string, overrides *Overrides, base *int64) error {
	if _, err := tx.ExecContext(ctx, "UPDATE workspaces SET cap_rev=cap_rev WHERE 0"); err != nil {
		return err
	}
	name, err := s.bandName(ctx, tx, ws)
	if err != nil {
		return err
	}
	var key, raw string
	var prev int64
	if err := tx.QueryRowContext(ctx, "SELECT plan,cap_overrides,cap_rev FROM workspaces WHERE id=?", ws).Scan(&key, &raw, &prev); err != nil {
		return err
	}
	if base != nil && *base != prev {
		return ErrStale
	}
	if plan != nil {
		var ok bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM plans WHERE key=?)", *plan).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return ErrPlan
		}
		key = *plan
	}
	if overrides != nil {
		if overrides.Parts != nil && !validMode(*overrides.Parts) {
			return ErrPlan
		}
		b, err := json.Marshal(overrides)
		if err != nil {
			return err
		}
		raw = string(b)
	}
	next, err := capabilityRevision(ctx, tx, key, ws, prev, json.RawMessage(raw))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "UPDATE workspaces SET plan=?,cap_overrides=?,cap_rev=? WHERE id=?", key, raw, next, ws); err != nil {
		return err
	}
	if err = s.featuresChanged(ctx, tx, key, ws, next); err != nil {
		return err
	}
	if plan != nil {
		if err = s.logTx(ctx, tx, a, "band_plan", name, key); err != nil {
			return err
		}
	}
	if overrides != nil {
		return s.logTx(ctx, tx, a, "band_capabilities", name, raw)
	}
	return nil
}

// The same test applies to claims, retries and installation. The existing
// selection policy can still leave an auto job deferred between attempts.
func jobPermitted(alias string) string {
	return fmt.Sprintf(`(CASE
 WHEN %[1]s.workspace_id IS NULL THEN %[1]s.kind IN ('mclean','mprep','mstream','storage') AND EXISTS(
 SELECT 1 FROM media md JOIN card_recordings c ON c.media_id=md.id AND c.account_id=md.owner_account
 WHERE md.id=%[1]s.media_id AND md.workspace_id IS NULL AND md.card_video AND c.kind='video')
 WHEN %[1]s.kind='parts' THEN EXISTS (SELECT 1 FROM part_sources src WHERE src.id=%[1]s.recording_id AND src.workspace_id=%[1]s.workspace_id AND src.eligible)
 WHEN %[1]s.kind IN ('align','align-vocal') THEN EXISTS(SELECT 1 FROM band_features cap WHERE cap.workspace_id=%[1]s.workspace_id AND cap.alignment)
 WHEN %[1]s.kind IN ('mclean','mprep','mstream') THEN EXISTS(SELECT 1 FROM media md JOIN band_features cap ON cap.workspace_id=md.workspace_id
 WHERE md.id=%[1]s.media_id AND md.workspace_id=%[1]s.workspace_id AND (md.kind!='video' OR cap.video))
 ELSE 1 END)`, alias)
}

const capabilityWake = "capability_wake"

func (s *Store) featuresChanged(ctx context.Context, tx *sql.Tx, key string, ws, rev int64) error {
	// Supersede any revoked lease in this same transaction. Keep queued
	// rows and backoff intact. A worker finishing late cannot install output.
	if _, err := tx.ExecContext(ctx, `UPDATE jobs AS j SET state='queued',runner_id='',lease_until=0,updated_at=?
 WHERE state='leased' AND workspace_id IN (SELECT id FROM workspaces WHERE plan=? AND (?3=0 OR id=?3))
 AND NOT `+jobPermitted("j"), nowMS(), key, ws); err != nil {
		return err
	}
	return s.setSetting(ctx, tx, capabilityWake, strconv.FormatInt(rev, 10))
}

// A persistent wake lets a CLI change reach a running server. The server
// alone knows the worker generation and configured band scope.
func (s *Store) RefreshFeatures(ctx context.Context, gen int64, media bool) (bool, error) {
	if s.Setting(ctx, capabilityWake) == "" {
		return false, nil
	}
	changed := false
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, "DELETE FROM server_settings WHERE key=?", capabilityWake)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		changed = true
		if gen > 0 {
			if err := s.scheduleParts(ctx, tx, 0, gen, true); err != nil {
				return err
			}
		}
		if media {
			_, err = tx.ExecContext(ctx, `INSERT INTO jobs(workspace_id,media_id,kind,spec_json,created_at,updated_at)
 SELECT m.workspace_id,m.id,'mprep','{}',?1,?1 FROM media m JOIN band_features f ON f.workspace_id=m.workspace_id
 WHERE m.kind='video' AND f.video AND (m.state='processing' OR (m.state='ready' AND (m.stream='' OR m.poster=0) AND m.error=''))
 ON CONFLICT DO NOTHING`, nowMS())
		}
		return err
	})
	return changed, err
}
