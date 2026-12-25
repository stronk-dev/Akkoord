package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
)

// A byte is counted once in Bytes, even if it is already on both disks.
// Local and Remote describe the current generation. Only a verified
// receipt for the active target counts toward Remote.
type PlacementSize struct {
	Bytes  int64 `json:"bytes"`
	Local  int64 `json:"local"`
	Remote int64 `json:"remote"`
}

type PlacementException struct {
	Band   string `json:"band"`
	Policy string `json:"policy"`
}

type PlacementPlan struct {
	FromFrameworks bool                 `json:"-"`
	From           string               `json:"from"`
	To             string               `json:"to"`
	Band           string               `json:"band,omitempty"`
	Exceptions     []PlacementException `json:"exceptions"`
	Originals      PlacementSize        `json:"originals"`
	Parts          PlacementSize        `json:"parts"`
	Media          PlacementSize        `json:"media"`
	ToLocal        int64                `json:"to_local"`
	ToRemote       int64                `json:"to_remote"`
	Verify         int64                `json:"verify"`
	Retain         int64                `json:"retain"`
	RetireLocal    int64                `json:"retire_local"`
	RetireRemote   int64                `json:"retire_remote"`
	LocalPeak      int64                `json:"local_peak"`
	MediaPeak      int64                `json:"media_peak"`
	RemotePeak     int64                `json:"remote_peak"`
	Running        int64                `json:"running"`
	Queued         int64                `json:"queued"`
	Unsafe         bool                 `json:"unsafe"`
	// Internal only. Includes the source generation, receipt, destination
	// and policy revision. Equal file sizes alone cannot authorize a move.
	Stamp   [32]byte `json:"-"`
	Machine *Machine `json:"-"`
	target  string
	// also: the other open store (M65), whose copies are known too.
	also string
}

// knows: dest is the plan's store or the other open one.
func (p *PlacementPlan) knows(dest string) bool {
	return dest != "" && (dest == p.target || dest == p.also)
}

func firstOf(also []string) string {
	if len(also) > 0 {
		return also[0]
	}
	return ""
}

func (s *Store) PreviewPlacement(ctx context.Context, target string, band int64, policy string, also ...string) (out PlacementPlan, err error) {
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		var e error
		out, e = placementPlan(ctx, tx, target, band, policy, also...)
		return e
	})
	return
}

func placementPlan(ctx context.Context, tx *sql.Tx, target string, band int64, policy string, also ...string) (p PlacementPlan, err error) {
	p.target, p.also = target, firstOf(also)
	var def string
	var rev int64
	if err = tx.QueryRowContext(ctx, `SELECT coalesce((SELECT value FROM server_settings WHERE key=?),'local'),
 coalesce((SELECT max(id) FROM admin_log WHERE action='storage'),0),
 (SELECT count(*) FROM jobs WHERE kind='storage' AND state='leased'),
 (SELECT count(*) FROM jobs WHERE kind='storage' AND state='queued')`, storageSetting).Scan(&def, &rev, &p.Running, &p.Queued); err != nil {
		return
	}
	p.From, p.To = def, policy
	if p.To == "" {
		p.To = def
	}
	h := sha256.New()
	fmt.Fprintf(h, "%q %d %q %q %d\n", target, band, def, policy, rev)
	p.Exceptions = []PlacementException{}
	if band != 0 {
		err = tx.QueryRowContext(ctx, `SELECT w.name,coalesce(o.policy,?) FROM workspaces w LEFT JOIN recording_policies o ON w.id=o.workspace_id WHERE w.id=?`, def, band).Scan(&p.Band, &p.From)
		if err == sql.ErrNoRows {
			err = ErrNotFound
		}
		if err != nil {
			return
		}
		fmt.Fprintf(h, "%q %q\n", p.Band, p.From)
	} else {
		rows, e := tx.QueryContext(ctx, `SELECT w.name,o.policy FROM recording_policies o JOIN workspaces w ON w.id=o.workspace_id ORDER BY w.id`)
		if e != nil {
			return p, e
		}
		defer rows.Close()
		for rows.Next() {
			var x PlacementException
			if err = rows.Scan(&x.Band, &x.Policy); err != nil {
				return
			}
			p.Exceptions = append(p.Exceptions, x)
			fmt.Fprintf(h, "%q %q\n", x.Band, x.Policy)
		}
		if err = rows.Err(); err != nil {
			return
		}
	}
	// Scope follows ScheduleStorage and ScheduleMedia. An explicit band
	// override stays excluded from a server-wide move even if equal today.
	rows, e := tx.QueryContext(ctx, `SELECT x.kind,x.id,x.rev,x.size,x.local,x.remote,x.dest,x.k,x.digest,x.installed
 FROM (
 SELECT 'audio' kind,r.id,r.workspace_id ws,r.audio_rev rev,r.size,coalesce(c.local_ok,1) local,coalesce(c.s3_ok,0) remote,
 coalesce(c.target,'') dest,r.local_token||':'||coalesce(c.object_key,'') k,coalesce(c.digest,'') digest,'' installed
 FROM recordings r LEFT JOIN recording_copies c ON c.recording_id=r.id WHERE `+originalsSQL+`
 UNION ALL SELECT 'parts',r.id,r.workspace_id,b.gen,b.bytes,b.policy!='s3',b.policy!='local',b.target,b.object_key,b.digest,b.policy
 FROM recording_parts b JOIN recordings r ON b.recording_id=r.id AND b.audio_rev=r.audio_rev WHERE `+originalsSQL+`
 UNION ALL SELECT 'media',m.id,m.workspace_id,0,coalesce(c.size,m.size),coalesce(c.local_ok,1),coalesce(c.s3_ok,0),
 coalesce(c.target,''),coalesce(c.object_key,''),coalesce(c.digest,''),''
 FROM media m LEFT JOIN media_copies c ON c.media_id=m.id WHERE `+mediaPlacedSQL+` AND `+followsRecordings+`
 ) x LEFT JOIN recording_policies o ON o.workspace_id=x.ws
 WHERE x.ws IS NOT NULL AND ((?1=0 AND o.workspace_id IS NULL) OR x.ws=?1)
 ORDER BY x.kind,x.id`, band)
	if e != nil {
		return p, e
	}
	defer rows.Close()
	for rows.Next() {
		var kind, dest, key, digest, installed string
		var id, gen, n int64
		var local, remote bool
		if err = rows.Scan(&kind, &id, &gen, &n, &local, &remote, &dest, &key, &digest, &installed); err != nil {
			return
		}
		fmt.Fprintf(h, "%s %d %d %d %t %t %q %q %q %q\n", kind, id, gen, n, local, remote, dest, key, digest, installed)
		if dest != "" && !p.knows(dest) || remote && (!p.knows(dest) || digest == "") || !local && !remote {
			p.Unsafe = true
		}
		// Reinstalling a bundle stages a fresh generation before retiring the
		// previous one, including on a disk that already holds the old bundle.
		rewrite := kind == "parts" && installed != p.To && !(installed == "local" && dest != "" && p.To == "local+s3")
		p.add(kind, n, local, remote && p.knows(dest) && digest != "", rewrite)
	}
	copy(p.Stamp[:], h.Sum(nil))
	return p, rows.Err()
}

func (p *PlacementPlan) add(kind string, n int64, local, remote, rewrite bool) {
	size := &p.Originals
	if kind == "parts" {
		size = &p.Parts
	}
	if kind == "media" {
		size = &p.Media
	}
	size.Bytes += n
	if local {
		size.Local += n
	}
	if remote {
		size.Remote += n
	}
	wantLocal, wantRemote := p.To != "s3", p.To != "local"
	if wantLocal && (!local || rewrite) {
		p.ToLocal += n
		if kind == "media" {
			p.MediaPeak += n
		} else {
			p.LocalPeak += n
		}
	}
	if wantRemote && (!remote || rewrite) {
		p.ToRemote += n
		// Upper bound for the encoded object including its header and tags.
		p.RemotePeak += n + 160 + ((n+262143)/262144)*16
	}
	if local && (!wantLocal || rewrite) {
		p.RetireLocal += n
	}
	if remote && (!wantRemote || rewrite) {
		p.RetireRemote += n
	}
	if local && wantLocal && !rewrite {
		p.Retain += n
	}
	if remote && wantRemote && !rewrite {
		p.Retain += n
	}
	if local != wantLocal || remote != wantRemote || rewrite {
		p.Verify += n
	}
}
