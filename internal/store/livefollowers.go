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
 WHERE e.state='bevestigd' AND e.day=? AND ((e.workspace_id IS NULL AND e.owner_account=?) OR EXISTS(
 SELECT 1 FROM members m WHERE m.workspace_id=e.workspace_id AND m.account_id=? AND m.removed_at IS NULL AND m.tier='lid'))
 ORDER BY e.part,e.start,e.id`, s.today(), acct, acct)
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

// Commit recipients and the first signal together. Reconnects do not tell
// late followers about a show already in progress.
func changeLiveNotices(ctx context.Context, tx *sql.Tx, id int64, firstSignal bool) ([]int64, error) {
	var rows *sql.Rows
	var err error
	if firstSignal {
		rows, err = tx.QueryContext(ctx, `INSERT INTO scene_notices(account_id,kind,band_name,what,count,created_at,owner_account,stream_id)
 SELECT account_id,'live',name,'broadcast',1,?,streamer,stream_id FROM live_followers WHERE stream_id=?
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
