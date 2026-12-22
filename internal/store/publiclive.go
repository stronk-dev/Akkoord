package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
)

// PublicLive carries identifiers only inside the server. Title comes from
// the public band name, or the host's name on a night hosted by a person
// (as on the public agenda), never a file, song, event note or member. A
// home stream is "Live" here; the server names it after the musician only
// while their card has a public page (P0-35). Date is the night's day, or
// the day a home stream started.
type PublicLive struct {
	Started, Stopped, Until                          int64
	Record                                           bool
	PremiereStart, PremiereUntil                     int64
	VideoAudience                                    string
	Key, Title, Date                                 string
	Event, Stream, Media, Workspace, Owner, Uploader int64
	Replay                                           bool
	Parts                                            int
}

// One query for the entire public agenda, or for one band page. The player
// repeats the audience check before issuing each grant. A night hosted by a
// person is streamed by that host or the co-host they named (P0-37). Home streams are
// by direct link, or on the musician's own public page, and never mixed into an agenda.
func (s *Store) PublicLive(ctx context.Context, ws, event int64, key string, agenda bool) ([]PublicLive, error) {
	return s.publicLive(ctx, ws, event, key, agenda, 0)
}

// PublicCardLive: the public streams of one musician for their public page
// (P0-35): their home streams and the nights hosted by them without a band.
func (s *Store) PublicCardLive(ctx context.Context, account int64, agenda bool) ([]PublicLive, error) {
	if account == 0 {
		return nil, nil
	}
	return s.publicLive(ctx, 0, 0, "", agenda, account)
}

func (s *Store) publicLive(ctx context.Context, ws, event int64, key string, agenda bool, card int64) ([]PublicLive, error) {
	q := `SELECT l.public_key,coalesce(w.name,e.host_name,'Live'),coalesce(l.event_id,0),l.id,0,coalesce(w.id,0),l.streamer,0,l.state='ended',
 CASE WHEN l.state='ended' THEN (SELECT count(*) FROM live_recordings r JOIN fw_objects f ON f.id=r.object_id WHERE r.stream_id=l.id AND f.state='ready' AND f.aud_due IS NULL) ELSE 1 END,coalesce(e.day,CASE WHEN l.event_id IS NULL THEN date(l.started_at,'unixepoch','localtime') END,'')
 FROM live_streams l
 JOIN fw_connector k ON k.id=1
 JOIN accounts a ON a.id=l.streamer
 LEFT JOIN events e ON e.id=l.event_id AND e.workspace_id IS l.workspace_id
 LEFT JOIN live_settings ls ON ls.event_id=l.event_id
 LEFT JOIN workspaces w ON w.id=l.workspace_id
 JOIN plans p ON p.key=coalesce(w.plan,'basis')
 LEFT JOIN band_features bf ON bf.workspace_id=w.id
 LEFT JOIN social_events se ON se.event_id=e.id
 LEFT JOIN band_pages bp ON bp.workspace_id=w.id
 LEFT JOIN band_page_gigs bg ON bg.event_id=e.id AND bg.workspace_id=w.id
 WHERE l.public_key IS NOT NULL AND (?1='' OR l.public_key=?1)
 AND (?2=0 OR w.id=?2 AND bp.public_on) AND (?3=0 OR e.id=?3)
 AND (?7=0 OR l.workspace_id IS NULL AND (l.event_id IS NULL AND l.streamer=?7 OR e.owner_account=?7))
 AND l.audience='public' AND l.rights AND NOT l.trial AND l.seen_at>0 AND l.started_at>0
 AND coalesce(a.frozen_until,0)<=?4 AND (a.probation_off IS NOT NULL OR a.admin_at IS NOT NULL OR a.created_at<=?4-?5)
 AND p.may_public AND coalesce(bf.live,p.live) AND (NOT l.record OR coalesce(bf.video,p.video))
 AND ((l.state='live' AND EXISTS (SELECT 1 FROM fw_objects o WHERE o.id=l.object_id AND o.state='ready'))
   OR (l.state='ended' AND l.record
     AND NOT EXISTS (SELECT 1 FROM live_recordings r JOIN fw_objects f ON f.id=r.object_id
        WHERE r.stream_id=l.id AND (f.state!='ready' OR f.aud_due IS NOT NULL OR (f.expires_at>0 AND f.expires_at<=?4)))
     AND ((l.replay='always' AND k.dvr_days=0 AND lower(k.tier) NOT IN ('','free'))
       OR (l.replay='30d' AND (k.dvr_days=0 OR k.dvr_days>=30) AND l.replay_until>?4))))
 AND ((l.event_id IS NULL AND l.workspace_id IS NULL AND (?1<>'' OR ?7=l.streamer) AND EXISTS (
  SELECT 1 FROM musician_cards c WHERE c.account_id=l.streamer AND c.shown))
 OR (?6 AND e.state='bevestigd' AND ls.enabled AND ls.audience='public'
 AND ((w.id IS NOT NULL AND w.status!='readonly'
  AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='band' AND h.target_id=w.id)
  AND EXISTS (SELECT 1 FROM members m WHERE m.workspace_id=w.id AND m.account_id=l.streamer AND m.tier='lid' AND m.removed_at IS NULL))
 OR (l.workspace_id IS NULL AND e.owner_account IS NOT NULL AND (l.streamer=e.owner_account OR l.streamer=ls.cohost)))
 AND ` + s.openbaar() + `))
 UNION ALL
 SELECT m.public_key,w.name,0,0,m.id,w.id,by_member.account_id,coalesce(m.owner_account,0),1,1,''
 FROM media m JOIN workspaces w ON w.id=m.workspace_id
 JOIN members by_member ON by_member.id=m.public_by AND by_member.workspace_id=w.id AND by_member.tier='lid' AND by_member.removed_at IS NULL
 JOIN accounts a ON a.id=by_member.account_id
 JOIN plans p ON p.key=w.plan LEFT JOIN band_features bf ON bf.workspace_id=w.id
 JOIN band_pages bp ON bp.workspace_id=w.id AND bp.public_on
 JOIN fw_objects o ON o.media_id=m.id AND o.state='ready' AND o.kind='vod' AND o.aud_due IS NULL
 JOIN fw_video_wanted v ON v.id=m.id AND v.role=o.video_role
 WHERE ?7=0 AND m.public_key IS NOT NULL AND (?1<>'' AND m.public_key=?1 OR ?1='' AND ?2=w.id AND ?3=0)
 AND m.shared_at>0 AND m.source_stream IS NOT NULL AND w.status!='readonly' AND p.may_public AND coalesce(bf.video,p.video)
 AND (o.expires_at=0 OR o.expires_at>?4) AND coalesce(a.frozen_until,0)<=?4
 AND (a.probation_off IS NOT NULL OR a.admin_at IS NOT NULL OR a.created_at<=?4-?5)
 AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='band' AND h.target_id=w.id)
 ORDER BY 9,4 DESC,5 DESC`
	rows, err := s.DB.QueryContext(ctx, q, key, ws, event, s.clock(), ProbationDays*86400, agenda, card)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PublicLive
	for rows.Next() {
		var v PublicLive
		if err := rows.Scan(&v.Key, &v.Title, &v.Event, &v.Stream, &v.Media, &v.Workspace, &v.Owner, &v.Uploader, &v.Replay, &v.Parts, &v.Date); err != nil {
			return nil, err
		}
		if v.Parts > 0 {
			out = append(out, v)
		}
	}
	return out, rows.Err()
}

type VideoPublication struct {
	Key, ReplayKey string
	Rev            int64
	Replay         bool
}

func (s *Store) VideoPublication(ctx context.Context, id int64) (v VideoPublication, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT coalesce(m.public_key,''),m.public_rev,coalesce(l.public_key,''),
 m.source_moment IS NULL AND l.audience='public' AND l.rights AND NOT l.trial AND l.state='ended' AND (l.replay='always' OR l.replay='30d' AND l.replay_until>?)
 FROM media m JOIN live_streams l ON l.id=m.source_stream WHERE m.id=?`, s.clock(), id).Scan(&v.Key, &v.Rev, &v.ReplayKey, &v.Replay)
	return
}

// The signed-in handler checked consent. A transfer, deletion, tier
// change or unshare in the meantime cannot publish another owner's item.
func (s *Store) SetPublicVideo(ctx context.Context, m Member, it Media, rev int64, on bool) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE media SET public_rev=public_rev+1,
 public_key=CASE WHEN ?1 THEN lower(hex(randomblob(16))) END,
 public_by=CASE WHEN ?1 THEN ?2 END,public_at=CASE WHEN ?1 THEN ?3 END,fw_retry=0
 WHERE id=?4 AND workspace_id=?5 AND source_stream=?6 AND public_rev=?7 AND (public_key IS NULL)=?1
 AND EXISTS(SELECT 1 FROM members WHERE id=?2 AND workspace_id=?5 AND account_id=?8 AND tier='lid' AND removed_at IS NULL)
 AND (NOT ?1 OR (kind='video' AND state='ready' AND warn='' AND shared_at>0 AND EXISTS(
 SELECT 1 FROM band_pages WHERE workspace_id=?5 AND public_on)))`, on, m.ID, s.clock(), it.ID, m.Workspace.ID, it.SourceStream, rev, m.Account)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrStale
	}
	return nil
}

func (s *Store) StopReplay(ctx context.Context, id, acct int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE live_streams SET replay='none',replay_until=0,public_key=NULL
 WHERE id=?1 AND state='ended' AND audience='public' AND replay!='none' AND
 (streamer=?2 OR EXISTS(SELECT 1 FROM members m WHERE m.account_id=?2 AND m.workspace_id=live_streams.workspace_id AND m.tier='lid' AND m.removed_at IS NULL)
 OR workspace_id IS NULL AND EXISTS(SELECT 1 FROM events e WHERE e.id=live_streams.event_id AND e.owner_account=?2))`, id, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrNotFound
	}
	return nil
}

func (o FWObject) Audience() string {
	if o.AudGen == 0 {
		return o.Name
	}
	return o.Name + "-v" + strconv.FormatInt(o.AudGen, 10)
}

func (s *Store) NextAudience(ctx context.Context) (o FWObject, ok bool) {
	err := s.DB.QueryRowContext(ctx, `SELECT id,kind,remote_id,remote_name,aud_gen FROM fw_objects WHERE aud_due<=? AND state!='gone' ORDER BY aud_due,id LIMIT 1`, s.clock()).Scan(&o.ID, &o.Kind, &o.Remote, &o.Name, &o.AudGen)
	return o, err == nil
}

func (s *Store) ChangedAudience(ctx context.Context, o FWObject, ok bool) {
	_, _ = s.DB.ExecContext(ctx, `UPDATE fw_objects SET aud_due=CASE WHEN ? THEN NULL ELSE ? END WHERE id=? AND aud_gen=?`, ok, s.clock()+15, o.ID, o.AudGen)
}

func (s *Store) PublicFWVideo(ctx context.Context, media int64) (FWVideo, error) {
	v, _, err := scanFWVideo(s.DB.QueryRowContext(ctx, videoWanted+` WHERE v.id=? AND v.published AND v.shared AND f.video_role=v.role AND f.state='ready' AND f.aud_due IS NULL AND (f.expires_at=0 OR f.expires_at>?)`, media, s.clock()))
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return v, err
}
