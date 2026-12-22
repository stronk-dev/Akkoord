package store

import (
	"context"
	"database/sql"
)

// Broadcasting choices are account-wide. The server applies the same
// settings, host and plan checks as a direct visit to each event.
type BroadcastChoice struct {
	ID      int64  `json:"id"`
	Day     string `json:"day"`
	Kind    string `json:"kind"`
	Part    string `json:"part"`
	Place   string `json:"place"`
	Band    string `json:"band"`
	Slug    string `json:"slug,omitempty"`
	Setlist int64  `json:"setlist,omitempty"`
	Enabled bool   `json:"enabled"`
}

func (s *Store) BroadcastChoices(ctx context.Context, acct int64) ([]BroadcastChoice, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT e.id,e.day,CASE WHEN e.workspace_id IS NULL THEN coalesce(se.hub_kind,'open') ELSE e.kind END,
 e.part,CASE WHEN e.workspace_id IS NULL THEN coalesce(nullif(e.venue,''),e.city) ELSE e.place END,coalesce(w.name,e.host_name,''),coalesce(w.slug,''),coalesce(e.setlist_id,0)
 FROM events e LEFT JOIN workspaces w ON w.id=e.workspace_id LEFT JOIN social_events se ON se.event_id=e.id
 WHERE e.state='bevestigd' AND e.day=?1 AND ((e.workspace_id IS NULL AND (e.owner_account=?2
  OR EXISTS(SELECT 1 FROM live_settings ls WHERE ls.event_id=e.id AND ls.cohost=?2))) OR EXISTS(
 SELECT 1 FROM members m WHERE m.workspace_id=e.workspace_id AND m.account_id=?2 AND m.removed_at IS NULL AND m.tier='lid'))
 ORDER BY e.part,e.start,e.id`, s.today(), acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var choices []BroadcastChoice
	for rows.Next() {
		var v BroadcastChoice
		if err := rows.Scan(&v.ID, &v.Day, &v.Kind, &v.Part, &v.Place, &v.Band, &v.Slug, &v.Setlist); err != nil {
			return nil, err
		}
		choices = append(choices, v)
	}
	return choices, rows.Err()
}

// Band and home broadcasts have independent follow targets. Even when
// the performer has a card, following the band never reveals that card.
// The host band's own lids and invallers hear it too, without following
// (LIVE.md); a member who also follows is one row, so one notice.
// Narrow recipients before inserting a notice. The player gate runs again
// for the bell, its unread count, email and delivery to a device.
const bandLiveFollowers = `
 SELECT l.id AS stream_id, l.workspace_id, f.account_id, w.name
 FROM live_streams l JOIN (SELECT workspace_id, account_id FROM band_follows
   UNION SELECT workspace_id, account_id FROM members WHERE removed_at IS NULL AND tier IN ('lid','invaller')) f ON f.workspace_id=l.workspace_id
 JOIN workspaces w ON w.id=l.workspace_id
 JOIN live_settings ls ON ls.event_id=l.event_id AND ls.enabled
 JOIN events e ON e.id=l.event_id AND e.workspace_id=l.workspace_id AND e.state='bevestigd'
 JOIN fw_objects o ON o.id=l.object_id AND o.state='ready'
 WHERE NOT l.trial AND l.started_at>0 AND l.seen_at>0 AND l.state IN ('live','interrupted')
 AND f.account_id<>l.streamer AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='band' AND h.target_id=l.workspace_id)
 AND NOT EXISTS(SELECT 1 FROM person_blocks p WHERE p.account_id=f.account_id AND p.blocked_account=l.streamer)
 AND NOT EXISTS(SELECT 1 FROM members a JOIN person_blocks p ON p.account_id=a.account_id
     WHERE a.workspace_id=l.workspace_id AND a.tier='lid' AND a.removed_at IS NULL AND p.blocked_account=f.account_id)
 AND NOT EXISTS(SELECT 1 FROM members a JOIN band_blocks b ON
    (b.workspace_id=l.workspace_id AND b.blocked_ws=a.workspace_id OR b.blocked_ws=l.workspace_id AND b.workspace_id=a.workspace_id)
    WHERE a.account_id=f.account_id AND a.removed_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM event_rsvps r WHERE r.event_id=l.event_id AND r.account_id=f.account_id AND r.status='removed')
 AND NOT EXISTS(SELECT 1 FROM members a WHERE a.workspace_id=l.workspace_id AND a.account_id=f.account_id AND a.removed_at IS NULL AND a.tier='wacht')
 AND (l.audience='hub' OR (l.audience='public' AND l.rights) OR EXISTS(
   SELECT 1 FROM members a WHERE a.workspace_id=l.workspace_id AND a.account_id=f.account_id AND a.removed_at IS NULL
   AND (a.tier IN ('lid','invaller') OR (l.audience='aanhang' AND a.tier='aanhang'))))`

// Commit recipients and the first signal together. Reconnects do not tell
// late followers about a show already in progress.
func changeLiveNotices(ctx context.Context, tx *sql.Tx, id int64, firstSignal bool) ([]int64, error) {
	var rows *sql.Rows
	var err error
	if firstSignal {
		rows, err = tx.QueryContext(ctx, `INSERT INTO scene_notices(account_id,kind,band_name,what,count,created_at,owner_account,stream_id,workspace_id)
 SELECT account_id,'live',name,'broadcast',1,?1,streamer,stream_id,NULL FROM live_followers WHERE stream_id=?2
 UNION ALL
 SELECT account_id,'live',name,'broadcast',1,?1,NULL,stream_id,workspace_id FROM (`+bandLiveFollowers+`) WHERE stream_id=?2
 ON CONFLICT DO NOTHING RETURNING account_id`, nowMS(), id)
	} else {
		// Expire open bells after a stop, without scheduling new deliveries.
		rows, err = tx.QueryContext(ctx, `UPDATE scene_notices SET what='ended',band_name='' WHERE stream_id=? AND what='broadcast' RETURNING account_id`, id)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var account int64
		if err := rows.Scan(&account); err != nil {
			return nil, err
		}
		out = append(out, account)
	}
	return out, rows.Err()
}
