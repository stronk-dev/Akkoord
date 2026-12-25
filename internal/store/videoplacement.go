package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"fmt"
	"strings"
)

// Video policies name the backend the administrator approved. Only the
// existing transfer engine translates the one configured target to "s3".
type VideoPolicy struct {
	Policy    string `json:"policy"`
	Delivery  bool   `json:"delivery"`
	Small     bool   `json:"small"`
	Temporary bool   `json:"temporary"`
}

func (p VideoPolicy) Valid() bool {
	switch p.Policy {
	case "follow", "local", "worker", "worker+local", "s3", "s3+local", "frameworks", "frameworks+local":
		return true
	}
	return false
}

type VideoBand struct {
	VideoPolicy
	Band       int64  `json:"band"`
	Name       string `json:"name"`
	Override   bool   `json:"override"`
	Recordings string `json:"recordings"`
	Local      int64  `json:"local"`
	Frameworks int64  `json:"frameworks_bytes"`
	Remote     int64  `json:"remote"`
	Kept       int64  `json:"kept"`
}
type VideoReport struct {
	Rev        int64       `json:"rev"`
	Default    VideoPolicy `json:"default"`
	Bands      []VideoBand `json:"bands"`
	Local      int64       `json:"local"`
	Frameworks int64       `json:"frameworks_bytes"`
	Remote     int64       `json:"remote"`
	Kept       int64       `json:"kept"`
	Exceptions int         `json:"exceptions"`
}

const videoRule = `coalesce((SELECT policy FROM video_policies WHERE workspace_id=m.workspace_id),(SELECT policy FROM video_policies WHERE workspace_id=0))`
const followsRecordings = `(m.kind!='video' OR ` + videoRule + `='follow')`
const videoSmall = `coalesce((SELECT small FROM video_policies WHERE workspace_id=m.workspace_id),(SELECT small FROM video_policies WHERE workspace_id=0))`
const videoTemporary = `coalesce((SELECT temporary FROM video_policies WHERE workspace_id=m.workspace_id),(SELECT temporary FROM video_policies WHERE workspace_id=0))`
const videoDelivery = `coalesce((SELECT delivery FROM video_policies WHERE workspace_id=m.workspace_id),(SELECT delivery FROM video_policies WHERE workspace_id=0))`

// Only a verified sole original with external playback can displace the
// local playback cache immediately. Keep local playback during migration.
const videoCache = `((NOT ` + videoTemporary + ` OR m.video_used_at>unixepoch()-2592000)
 AND NOT (` + videoDelivery + ` AND ` + videoRule + `='frameworks' AND EXISTS(
 SELECT 1 FROM media_copies c WHERE c.media_id=m.id AND c.target='frameworks' AND c.s3_ok AND NOT c.local_ok)))`

func (s *Store) mediaPlacementSQL() string {
	// Retained private items keep their copies. Card uploads follow the server rule.
	rule := `CASE WHEN m.kind!='video' OR (m.workspace_id IS NULL AND NOT m.card_video) THEN ` + ruleSQL + ` ELSE CASE ` + videoRule + `
 WHEN 'follow' THEN ` + ruleSQL + ` WHEN 'frameworks' THEN 'local' WHEN 'frameworks+local' THEN 'local' WHEN 'worker' THEN 's3' WHEN 'worker+local' THEN 'local+s3' ELSE ` + videoRule + ` END END`
	if s.MirrorOnly() {
		return `(CASE WHEN (` + rule + `)='s3' THEN 'local+s3' ELSE ` + rule + ` END)`
	}
	return rule
}

// VideoReport returns sizes and band names only. A copy counts as remote
// only after read-back on the configured target.
// also: the other open store (M65); copies in either count as remote.
func (s *Store) VideoReport(ctx context.Context, target string, also ...string) (out VideoReport, err error) {
	other := target
	if len(also) > 0 && also[0] != "" {
		other = also[0]
	}
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(ctx, `SELECT p.rev,d.policy,d.small,d.temporary,d.delivery FROM placement p,video_policies d WHERE p.subject='class:video' AND d.workspace_id=0`).Scan(&out.Rev, &out.Default.Policy, &out.Default.Small, &out.Default.Temporary, &out.Default.Delivery); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `SELECT w.id,w.name,v.workspace_id IS NOT NULL,coalesce(v.policy,d.policy),coalesce(v.small,d.small),coalesce(v.temporary,d.temporary),coalesce(v.delivery,d.delivery),`+s.placementSQL()+`,
 coalesce(sum(CASE WHEN coalesce(c.local_ok,1) THEN coalesce(c.size,m.size) END),0),
 coalesce(sum(CASE WHEN c.s3_ok AND c.target IN (?,?) THEN c.size END),0),
 coalesce(sum(CASE WHEN c.s3_ok AND c.target='frameworks' THEN c.size END),0),
 count(*) FILTER(WHERE m.warn!='')
 FROM workspaces w JOIN video_policies d ON d.workspace_id=0
 LEFT JOIN video_policies v ON v.workspace_id=w.id
 LEFT JOIN recording_policies p ON p.workspace_id=w.id
 LEFT JOIN media m ON m.workspace_id=w.id AND m.kind='video' AND m.state='ready'
 LEFT JOIN media_copies c ON c.media_id=m.id
 GROUP BY w.id ORDER BY w.name,w.id`, target, other)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var b VideoBand
			if err := rows.Scan(&b.Band, &b.Name, &b.Override, &b.Policy, &b.Small, &b.Temporary, &b.Delivery, &b.Recordings, &b.Local, &b.Remote, &b.Frameworks, &b.Kept); err != nil {
				return err
			}
			out.Local += b.Local
			out.Remote += b.Remote
			out.Frameworks += b.Frameworks
			out.Kept += b.Kept
			if b.Override {
				out.Exceptions++
			}
			out.Bands = append(out.Bands, b)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		// Show the personal contribution only in server totals. There is
		// no band override and no reason to disclose a person's identity.
		var local, remote, fw, kept int64
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(sum(CASE WHEN coalesce(c.local_ok,1) THEN coalesce(c.size,m.size) END),0),
 coalesce(sum(CASE WHEN c.s3_ok AND c.target IN (?,?) THEN c.size END),0),
 coalesce(sum(CASE WHEN c.s3_ok AND c.target='frameworks' THEN c.size END),0),count(*) FILTER(WHERE m.warn!='')
 FROM media m LEFT JOIN media_copies c ON c.media_id=m.id WHERE m.card_video AND m.state='ready'`, target, other).Scan(&local, &remote, &fw, &kept); err != nil {
			return err
		}
		out.Local += local
		out.Remote += remote
		out.Frameworks += fw
		out.Kept += kept
		return nil
	})
	return
}

func (s *Store) PreviewVideo(ctx context.Context, target string, band, rev int64, next VideoPolicy, also ...string) (out PlacementPlan, err error) {
	err = s.snapshot(ctx, func(tx *sql.Tx) error {
		var e error
		out, e = videoPlan(ctx, tx, target, band, rev, next, also...)
		return e
	})
	return
}

// Account for recording overrides band by band when returning to follow.
// The review binds each source generation and receipt, including equal-size replacements.
func videoPlan(ctx context.Context, tx *sql.Tx, target string, band, rev int64, next VideoPolicy, also ...string) (p PlacementPlan, err error) {
	p.target, p.also = target, firstOf(also)
	var current, recordingRev int64
	var def, rec string
	var exists bool
	if err = tx.QueryRowContext(ctx, `SELECT rev,(SELECT policy FROM video_policies WHERE workspace_id=0),
 coalesce((SELECT max(id) FROM admin_log WHERE action='storage'),0),
 coalesce((SELECT value FROM server_settings WHERE key='recording_storage'),'local'),
 EXISTS(SELECT 1 FROM workspaces WHERE id=?) FROM placement WHERE subject='class:video'`, band).Scan(&current, &def, &recordingRev, &rec, &exists); err != nil {
		return
	}
	if rev != current {
		return p, ErrStale
	}
	if band != 0 && !exists {
		return p, ErrNotFound
	}
	if !next.Valid() && !(band > 0 && next.Policy == "") {
		return p, ErrConflict
	}
	if next.Policy == "" {
		next.Policy = def
	}
	p.To = next.Policy
	h := sha256.New()
	fmt.Fprintf(h, "%q %d %d %d %q %+v\n", target, band, rev, recordingRev, rec, next)
	rows, e := tx.QueryContext(ctx, `SELECT m.id,coalesce(m.workspace_id,0),m.sha256,`+ruleSQL+`,coalesce(c.size,m.size),coalesce(c.local_ok,1),coalesce(c.s3_ok,0),
 coalesce(c.target,''),coalesce(c.object_key,''),coalesce(c.digest,'')
 FROM media m LEFT JOIN recording_policies p ON p.workspace_id=m.workspace_id LEFT JOIN media_copies c ON c.media_id=m.id
 WHERE m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video) AND `+mediaPlacedSQL+` AND ((?1=0 AND NOT EXISTS(SELECT 1 FROM video_policies WHERE workspace_id=m.workspace_id)) OR m.workspace_id=?1)
 ORDER BY m.id`, band)
	if e != nil {
		return p, e
	}
	defer rows.Close()
	for rows.Next() {
		var id, ws, n int64
		var local, remote bool
		var source, rule, dest, key, digest string
		if err = rows.Scan(&id, &ws, &source, &rule, &n, &local, &remote, &dest, &key, &digest); err != nil {
			return
		}
		fmt.Fprintf(h, "%d %d %s %d %t %t %q %q %q %q\n", id, ws, rule, n, local, remote, dest, key, digest, source)
		if dest != "" && !p.knows(dest) && dest != "frameworks" || remote && (digest == "" || dest == "") || !local && !remote {
			p.Unsafe = true
		}
		switch next.Policy {
		case "frameworks":
			p.To = "s3"
		case "frameworks+local":
			p.To = "local+s3"
		case "follow":
			p.To = rule
		case "worker":
			p.To = "s3"
		case "worker+local":
			p.To = "local+s3"
		}
		// Crossing backends always goes through a verified local copy.
		if dest == "frameworks" {
			p.FromFrameworks = true
		}
		if remote && (dest == "frameworks") != strings.HasPrefix(next.Policy, "frameworks") {
			p.RetireRemote += n
			if !local && p.To == "s3" {
				p.MediaPeak += n
				p.ToLocal += n
				p.RetireLocal += n
			}
			remote = false
		}
		p.add("media", n, local, remote && digest != "", false)
	}
	p.To = next.Policy
	copy(p.Stamp[:], h.Sum(nil))
	return p, rows.Err()
}

func (s *Store) SetVideoPolicy(ctx context.Context, a Actor, band, rev int64, next VideoPolicy, plan PlacementPlan) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		check, err := videoPlan(ctx, tx, plan.target, band, rev, next, plan.also)
		if err != nil {
			return err
		}
		if strings.HasPrefix(check.To, FWTarget) || next.Policy != "" && next.Delivery {
			var ready bool
			if err := tx.QueryRowContext(ctx, "SELECT enabled AND verified AND NOT disconnecting AND failures<3 AND rotated_at>0 AND length(secret)>0 FROM fw_connector WHERE id=1").Scan(&ready); err != nil {
				return err
			}
			if !ready {
				return ErrStale
			}
		}
		if plan.Stamp != check.Stamp || check.Unsafe {
			return ErrStale
		}
		if strings.HasPrefix(check.To, "worker") {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM placement_machines d JOIN machines m ON m.id=d.machine_id
 WHERE d.subject='class:recordings' AND m.state='active' AND m.paused_at=0 AND m.cert_not_after>?)`, s.clock()).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrStale
			}
		}
		if next.Policy == "" {
			_, err = tx.ExecContext(ctx, `DELETE FROM video_policies WHERE workspace_id=?`, band)
		} else {
			_, err = tx.ExecContext(ctx, `INSERT INTO video_policies(workspace_id,policy,small,temporary,delivery) VALUES(?,?,?,?,?)
 ON CONFLICT(workspace_id) DO UPDATE SET policy=excluded.policy,small=excluded.small,temporary=excluded.temporary,delivery=excluded.delivery`, band, next.Policy, next.Small, next.Temporary, next.Delivery)
		}
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE placement SET rev=rev+1,mode=CASE (SELECT policy FROM video_policies WHERE workspace_id=0)
 WHEN 'follow' THEN (SELECT mode FROM placement WHERE subject='class:recordings')
 WHEN 'local' THEN 'app' ELSE 'machine' END WHERE subject='class:video'`); err != nil {
			return err
		}
		// Fence only affected video transfers. Keep other bands' overrides,
		// photos, audio and exhausted processing retries intact.
		if _, err = tx.ExecContext(ctx, `DELETE FROM jobs WHERE media_id IN (SELECT m.id FROM media m WHERE m.kind='video' AND (m.workspace_id IS NOT NULL OR m.card_video) AND
 ((?1=0 AND NOT EXISTS(SELECT 1 FROM video_policies v WHERE v.workspace_id=m.workspace_id)) OR m.workspace_id=?1))
 AND (kind='storage' OR (kind IN ('mprep','mstream') AND state='done'))`, band); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE media AS m SET fw_retry=0 WHERE m.kind='video' AND fw_retry>0 AND
 ((?1=0 AND NOT EXISTS(SELECT 1 FROM video_policies v WHERE v.workspace_id=m.workspace_id)) OR m.workspace_id=?1)`, band); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "video storage", fmt.Sprint(band), next.Policy)
	})
}
