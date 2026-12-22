package store

import (
	"context"
	"database/sql"
	"strings"
	"time"
)

// FWConfig contains only a sealed credential bundle. Its provider tenant,
// key identifiers and private key never reach even an admin response.
type FWConfig struct {
	Rev           int64  `json:"rev"`
	On            bool   `json:"on"`
	Disconnecting bool   `json:"disconnecting"`
	Endpoint      string `json:"endpoint"`
	Prefix        string `json:"-"`
	Secret        []byte `json:"-"`
	Verified      bool   `json:"verified"`
	Tier          string `json:"tier"`
	VideoDays     int    `json:"video_days"`
	DVRDays       int    `json:"dvr_days"`
	Orphans       int    `json:"orphans"`
	OrphanBytes   int64  `json:"orphan_bytes"`
	Checked       int64  `json:"checked"`
	Rotated       int64  `json:"rotated"`
	Failures      int    `json:"failures"`
	Issue         string `json:"issue"`
}

func (c FWConfig) Ready() bool {
	return c.On && !c.Disconnecting && c.Verified && c.Rotated != 0 && c.Issue != "key" && len(c.Secret) > 0 && c.Failures < 3
}
func (s *Store) Frameworks(ctx context.Context) (c FWConfig, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT rev,enabled,disconnecting,endpoint,prefix,secret,verified,tier,video_days,dvr_days,orphan_count,orphan_bytes,checked_at,rotated_at,failures,issue FROM fw_connector WHERE id=1`).Scan(&c.Rev, &c.On, &c.Disconnecting, &c.Endpoint, &c.Prefix, &c.Secret, &c.Verified, &c.Tier, &c.VideoDays, &c.DVRDays, &c.Orphans, &c.OrphanBytes, &c.Checked, &c.Rotated, &c.Failures, &c.Issue)
	return
}

func (s *Store) SaveFrameworks(ctx context.Context, c FWConfig, a Actor, action string) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE fw_connector SET rev=rev+1, enabled=?,disconnecting=?,endpoint=?,prefix=?,secret=?,verified=?,tier=?,video_days=?,dvr_days=?,orphan_count=?,orphan_bytes=?,checked_at=?,rotated_at=?,failures=?,issue=? WHERE rev=?`, c.On, c.Disconnecting, c.Endpoint, c.Prefix, c.Secret, c.Verified, c.Tier, c.VideoDays, c.DVRDays, c.Orphans, c.OrphanBytes, c.Checked, c.Rotated, c.Failures, c.Issue, c.Rev)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		if action != "" {
			return s.logTx(ctx, tx, a, "frameworks", action, "")
		}
		return nil
	})
}

func (s *Store) SetFrameworks(ctx context.Context, a Actor, on bool) error {
	c, err := s.Frameworks(ctx)
	if err != nil {
		return err
	}
	if on && (c.Disconnecting || !c.Verified || c.Issue == "key" || c.Rotated == 0 || len(c.Secret) == 0) {
		return ErrBadChoice
	}
	c.On = on
	return s.SaveFrameworks(ctx, c, a, map[bool]string{true: "on", false: "off"}[on])
}

type FWObject struct {
	ID, Workspace, Account, Media, Event int64
	Kind, Remote, Name, State            string
	Bytes, Seconds                       int64
	OnlyCopy                             bool
	VideoRole                            string
	Attempts                             int
	AudGen                               int64
}

// TrackFW is the source boundary for future upload and stream jobs. It
// checks ownership again at registration. A source may disappear mid-job.
// A night hosted by a person: its host, or the co-host the host named.
func (s *Store) TrackFW(ctx context.Context, o FWObject) (int64, error) {
	if (o.Workspace == 0) == (o.Account == 0) || o.Remote == "" || o.Media != 0 && o.Event != 0 {
		return 0, ErrBadChoice
	}
	c, err := s.Frameworks(ctx)
	if err != nil {
		return 0, err
	}
	if !c.Ready() || !strings.HasPrefix(o.Name, c.Prefix+o.Kind+"-") {
		return 0, ErrBadChoice
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO fw_objects(workspace_id,owner_account,media_id,event_id,kind,remote_id,remote_name,state,bytes,seconds,only_copy,created_at,changed_at)
 SELECT ?1,?2,?3,?4,?5,?6,?7,'pending',?8,?9,?10,?11,?11 FROM fw_connector WHERE rev=?12 AND enabled=1 AND disconnecting=0
 AND (?3 IS NULL OR EXISTS(SELECT 1 FROM media WHERE id=?3 AND kind='video' AND state='ready' AND workspace_id IS ?1 AND (?1 IS NOT NULL OR owner_account=?2)))
 AND (?4 IS NULL OR EXISTS(SELECT 1 FROM events WHERE id=?4 AND workspace_id IS ?1 AND (?1 IS NOT NULL OR owner_account=?2
  OR EXISTS(SELECT 1 FROM live_settings ls WHERE ls.event_id=?4 AND ls.cohost=?2))))`, nullable(o.Workspace), nullable(o.Account), nullable(o.Media), nullable(o.Event), o.Kind, o.Remote, o.Name, o.Bytes, o.Seconds, o.OnlyCopy, s.clock(), c.Rev)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return 0, ErrNotFound
	}
	return res.LastInsertId()
}

type FWUsage struct {
	Plan      string `json:"plan,omitempty"`
	Workspace int64  `json:"workspace,omitempty"`
	Account   int64  `json:"account,omitempty"`
	Name      string `json:"name"`
	Count     int64  `json:"count"`
	Bytes     int64  `json:"bytes"`
	Seconds   int64  `json:"seconds"`
	Pending   int64  `json:"pending"`
	Failed    int64  `json:"failed"`
	Only      int64  `json:"only"`
}

func (s *Store) FWUsage(ctx context.Context) ([]FWUsage, error) {
	now := time.Unix(s.clock(), 0)
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	rows, err := s.DB.QueryContext(ctx, `WITH usage AS (
 SELECT workspace_id,owner_account,1 AS objects,bytes,
 CASE WHEN kind='stream' AND created_at>=?1 AND NOT EXISTS(SELECT 1 FROM live_streams l WHERE l.object_id=f.id) THEN seconds ELSE 0 END AS seconds,
 state IN ('pending','deleting') OR EXISTS(SELECT 1 FROM live_streams l WHERE l.object_id=f.id AND l.archive_state IN ('fetch','placing')) AS pending,
 state='failed' OR issue<>'' OR EXISTS(SELECT 1 FROM live_streams l WHERE l.object_id=f.id AND l.archive_error!='') AS failed,only_copy
 FROM fw_objects f WHERE state<>'gone'
 UNION ALL
 SELECT workspace_id,owner_account,0,0,max(0,coalesce(nullif(stopped_at,0),?2)-max(started_at,?1)),0,0,0
 FROM live_time WHERE stopped_at=0 OR stopped_at>?1
 )
 SELECT coalesce(f.workspace_id,0),coalesce(f.owner_account,0),coalesce(w.name,(SELECT display_name FROM members WHERE account_id=f.owner_account ORDER BY id LIMIT 1),''),
 sum(f.objects),sum(f.bytes),sum(f.seconds),sum(f.pending),sum(f.failed),sum(f.only_copy),
 CASE WHEN f.owner_account IS NOT NULL THEN 'basis' ELSE coalesce(w.plan,'') END
 FROM usage f LEFT JOIN workspaces w ON w.id=f.workspace_id
 GROUP BY f.workspace_id,f.owner_account ORDER BY sum(f.bytes) DESC`, month.Unix(), now.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FWUsage
	for rows.Next() {
		var u FWUsage
		if err = rows.Scan(&u.Workspace, &u.Account, &u.Name, &u.Count, &u.Bytes, &u.Seconds, &u.Pending, &u.Failed, &u.Only, &u.Plan); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) FWObjects(ctx context.Context, work bool) ([]FWObject, error) {
	q := `SELECT id,kind,remote_id,remote_name,state,bytes,seconds,attempts,only_copy,video_role,coalesce(media_id,0),aud_gen FROM fw_objects WHERE state<>'gone'`
	var args []any
	if work {
		q += ` AND state IN ('pending','deleting') AND due<=? ORDER BY state,due,id LIMIT 1`
		args = append(args, s.clock())
	}
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FWObject
	for rows.Next() {
		var o FWObject
		if err = rows.Scan(&o.ID, &o.Kind, &o.Remote, &o.Name, &o.State, &o.Bytes, &o.Seconds, &o.Attempts, &o.OnlyCopy, &o.VideoRole, &o.Media, &o.AudGen); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// There is no retry ceiling on removal. Polls use the same durable
// exponential backoff and resume from due on process startup.
func (s *Store) FinishFW(ctx context.Context, o FWObject, state, issue string) error {
	now := s.clock()
	due := now + min(int64(300), int64(2)<<min(8, o.Attempts))
	_, err := s.DB.ExecContext(ctx, `UPDATE fw_objects SET state=?,issue=?,bytes=?,seconds=?,attempts=attempts+1,due=?,changed_at=? WHERE id=? AND state=?`, state, issue, o.Bytes, o.Seconds, due, now, o.ID, o.State)
	return err
}
func (s *Store) PurgeFW(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM fw_objects WHERE state='gone' AND changed_at<=?`, s.clock()-30*86400)
	return err
}

// Disconnect marks the entire inventory before touching remote storage.
// The connector remains sealed and resumable until the prefix is empty.
func (s *Store) DisconnectFW(ctx context.Context, c FWConfig, a Actor, inventory []FWObject) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE fw_connector SET rev=rev+1,enabled=0,disconnecting=1 WHERE rev=? AND NOT EXISTS(SELECT 1 FROM media_copies WHERE target='frameworks')
 AND NOT EXISTS(SELECT 1 FROM live_streams WHERE archive_state IN ('fetch','placing') OR (record AND NOT trial AND seen_at>0 AND state!='ended'))
 AND NOT EXISTS(SELECT 1 FROM video_policies WHERE policy LIKE 'frameworks%' OR delivery)
 AND NOT EXISTS(SELECT 1 FROM fw_objects WHERE only_copy AND state<>'gone')`, c.Rev)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrBadChoice
		}
		for _, o := range inventory {
			if !strings.HasPrefix(o.Name, c.Prefix) || c.Prefix == "" || o.Remote == "" {
				return ErrBadChoice
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO fw_objects(kind,remote_id,remote_name,state,bytes,created_at,changed_at)
 VALUES(?,?,?,'deleting',?,?,?) ON CONFLICT(kind,remote_id) DO UPDATE SET state='deleting',due=0`, o.Kind, o.Remote, o.Name, o.Bytes, s.clock(), s.clock()); err != nil {
				return err
			}
		}
		if _, err = tx.ExecContext(ctx, `UPDATE fw_objects SET state='deleting',due=0,attempts=0 WHERE state<>'gone'`); err != nil {
			return err
		}
		if !c.Disconnecting {
			return s.logTx(ctx, tx, a, "frameworks", "disconnect", "")
		}
		return nil
	})
}
