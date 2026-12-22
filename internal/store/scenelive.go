package store

import "context"

// A Scene destination is a band, a musician's card, or an event. Account
// IDs, public keys and stream settings stay inside the server.
type SceneLiveScope struct {
	Band, Card, Event int64
	Now               bool
	// Hosted: only the upcoming nights a person hosts without a band (their
	// public musician page, P0-35); never a band's night or a stream.
	Hosted int64 `json:"-"`
}

type SceneBroadcast struct {
	Public bool
	SceneLiveScope
	ID, Host, Started, Stopped, Until   int64
	State, Title, Day, Part, Start, Key string
}

// SceneBroadcasts selects candidates, never a viewing grant. The caller
// checks each audience before presenting anything, including a date.
// Do not associate a band event with the private card of its performer.
func (s *Store) SceneBroadcasts(ctx context.Context, scope SceneLiveScope) ([]SceneBroadcast, error) {
	rows, err := s.DB.QueryContext(ctx, `
SELECT l.id,l.streamer,coalesce(l.workspace_id,0),coalesce(c.id,0),coalesce(l.event_id,0),l.state,
 coalesce(w.name,c.name,e.host_name,''),coalesce(e.day,''),coalesce(e.part,''),coalesce(e.start,''),
 l.started_at,l.stopped_at,l.replay_until,coalesce(l.public_key,''), l.audience='public'
 FROM live_streams l
 LEFT JOIN events e ON e.id=l.event_id
 LEFT JOIN workspaces w ON w.id=l.workspace_id
 LEFT JOIN musician_cards c ON l.event_id IS NULL AND c.account_id=l.streamer AND c.shown
 WHERE NOT l.trial AND l.started_at>0 AND l.seen_at>0
 AND (l.state IN ('live','interrupted') OR (NOT ?6 AND l.state='ended' AND l.record AND l.audience='public'
   AND l.rights AND l.public_key IS NOT NULL AND (l.replay='always' OR l.replay='30d' AND l.replay_until>?4)))
 AND (l.event_id IS NOT NULL OR c.id IS NOT NULL)
 AND (?1=0 OR w.id=?1) AND (?2=0 OR c.id=?2) AND (?3=0 OR e.id=?3) AND ?7=0
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='band' AND h.target_id=w.id)
UNION ALL
SELECT 0,coalesce(e.owner_account,(
  SELECT m.account_id FROM members m JOIN accounts a ON a.id=m.account_id
  WHERE m.workspace_id=e.workspace_id AND m.removed_at IS NULL AND m.tier='lid' AND coalesce(a.frozen_until,0)<=?4
  ORDER BY (a.probation_off IS NULL AND a.admin_at IS NULL),a.created_at,m.id LIMIT 1),0),
 coalesce(e.workspace_id,0),0,e.id,'upcoming',coalesce(w.name,e.host_name,''),e.day,e.part,coalesce(e.start,''),0,0,0,'',ls.audience='public'
 FROM live_settings ls JOIN events e ON e.id=ls.event_id LEFT JOIN workspaces w ON w.id=e.workspace_id
 WHERE NOT ?6 AND ls.enabled AND e.state='bevestigd' AND e.day>=?5 AND ?2=0
 AND (?1=0 OR w.id=?1) AND (?3=0 OR e.id=?3) AND (?7=0 OR e.workspace_id IS NULL AND e.owner_account=?7)
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='band' AND h.target_id=w.id)
 AND NOT EXISTS(SELECT 1 FROM live_streams l WHERE l.event_id=e.id AND NOT l.trial AND l.seen_at>0)
 ORDER BY 11 DESC,8,10,5,1 DESC`, scope.Band, scope.Card, scope.Event, s.clock(), s.today(), scope.Now, scope.Hosted)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []SceneBroadcast
	for rows.Next() {
		var v SceneBroadcast
		if err := rows.Scan(&v.ID, &v.Host, &v.Band, &v.Card, &v.Event, &v.State, &v.Title, &v.Day, &v.Part, &v.Start, &v.Started, &v.Stopped, &v.Until, &v.Key, &v.Public); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

// An unpublished source or session recording is never a fallback for
// a missing public player. Only the release page may offer its own copy.
func (s *Store) StreamReleases(ctx context.Context, id int64) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT x.id FROM media m JOIN releases x ON (x.media_id=m.id OR x.recording_id=m.session_recording)
 WHERE m.source_stream=? AND m.source_moment IS NULL AND x.state='live' AND x.release_at IS NULL AND x.mod_hidden=0
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=x.id)
 ORDER BY x.media_id IS NULL,x.id DESC`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
