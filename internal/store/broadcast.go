package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

var ErrFWLimit = errors.New("Frameworks storage full")
var ErrLiveLimit = errors.New("no live hours left")
var ErrAlreadyLive = errors.New("already streaming")

type LiveBudget struct {
	Live    bool  `json:"live"`
	Video   bool  `json:"video"`
	Public  bool  `json:"public"`
	Hours   int64 `json:"hours"`
	Seconds int64 `json:"seconds"`
	GB      int64 `json:"gb"`
	Bytes   int64 `json:"bytes"`
}

// A home stream belongs to the account, even if its audience is one band.
// It uses the server's basis plan, independent of the band in the open tab.
func (s *Store) LiveBudget(ctx context.Context, ws, account int64) (b LiveBudget, err error) {
	if (ws == 0) == (account == 0) {
		return b, ErrBadChoice
	}
	now := time.Unix(s.clock(), 0)
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local).Unix()
	err = s.DB.QueryRowContext(ctx, `SELECT coalesce(b.live,p.live), coalesce(b.video,p.video),p.may_public,p.live_hours,p.frameworks_gb,
 (SELECT coalesce(sum(max(0,coalesce(nullif(stopped_at,0),?3)-max(started_at,?4))),0) FROM live_time
 WHERE workspace_id IS ?1 AND owner_account IS ?2 AND (stopped_at=0 OR stopped_at>?4)),
 (SELECT coalesce(sum(bytes),0) FROM fw_objects WHERE workspace_id IS ?1 AND owner_account IS ?2 AND state<>'gone')
 FROM plans p LEFT JOIN band_features b ON b.workspace_id=?1
 WHERE p.key=CASE WHEN ?1 IS NULL THEN 'basis' ELSE (SELECT plan FROM workspaces WHERE id=?1) END`, nullable(ws), nullable(account), now.Unix(), month).Scan(&b.Live, &b.Video, &b.Public, &b.Hours, &b.GB, &b.Seconds, &b.Bytes)
	return
}

func (b LiveBudget) Check(extraBytes int64) error {
	if extraBytes < 0 {
		return ErrBadChoice
	}
	if b.GB > 0 && (b.Bytes >= b.GB<<30 || extraBytes > (b.GB<<30)-b.Bytes) {
		return ErrFWLimit
	}
	return nil
}
func (s *Store) CheckFWQuota(ctx context.Context, workspace, account, extraBytes int64) error {
	b, err := s.LiveBudget(ctx, workspace, account)
	if err != nil {
		return err
	}
	return b.Check(extraBytes)
}

type LiveSettings struct {
	Rev      int64  `json:"rev"`
	Enabled  bool   `json:"enabled"`
	Audience string `json:"audience"`
	Record   bool   `json:"record"`
	Chat     bool   `json:"chat"`
	Session  bool   `json:"session"`
	Replay   string `json:"replay"`
	// CoHost: on a night hosted by a person, the account the host named to
	// start the stream too (0: none). Never sent to a client as an id.
	CoHost int64 `json:"-"`
}

func (s *Store) LiveSettings(ctx context.Context, event int64) (v LiveSettings, err error) {
	v.Chat = true
	v.Replay = "none"
	if event == 0 {
		v.Enabled = true
		v.Audience = "hub"
		return
	}
	err = s.DB.QueryRowContext(ctx, "SELECT rev,enabled,audience,record,chat,session,replay,coalesce(cohost,0) FROM live_settings WHERE event_id=?", event).Scan(&v.Rev, &v.Enabled, &v.Audience, &v.Record, &v.Chat, &v.Session, &v.Replay, &v.CoHost)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return
}

func (s *Store) SaveLiveSettings(ctx context.Context, event int64, v LiveSettings) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO live_settings(event_id,rev,enabled,audience,record,chat,session,replay,cohost)
 SELECT ?1,?2+1,?3,?4,?5,?6,?7,?8,?9 WHERE ?2=0 OR EXISTS(SELECT 1 FROM live_settings WHERE event_id=?1)
 ON CONFLICT(event_id) DO UPDATE SET rev=excluded.rev,enabled=excluded.enabled,audience=excluded.audience,
 record=excluded.record,chat=excluded.chat,session=excluded.session,replay=excluded.replay,cohost=excluded.cohost WHERE rev=?2`, event, v.Rev, v.Enabled, v.Audience, v.Record, v.Chat, v.Session, v.Replay, nullable(v.CoHost))
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		// Changing a published signup notice requires a fresh start.
		_, err = tx.ExecContext(ctx, `UPDATE live_streams SET state='stopping',stopped_at=?,due=0 WHERE event_id=? AND state NOT IN ('ended','stopping')`, s.clock(), event)
		return err
	})
}

type LiveStream struct {
	LiveSettings
	ID, Streamer, Workspace, Event, Band         int64
	Camera                                       int64 // the camera link it runs on (0: the streamer's own device)
	Rights, Notice, Trial, Encoder, ExpectDevice bool
	Object                                       FWObject
	State, Playback                              string
	Created, Started, Seen, Stopped, ReplayUntil int64
}

func (s *Store) ReserveBroadcast(ctx context.Context, b *LiveStream) error {
	b.Created = s.clock()
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO live_streams(streamer,workspace_id,event_id,audience_band,audience,record,chat,session,replay,rights,notice,trial,encoder,expect_device,camera_id,state,created_at,due)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'preparing',?,?) ON CONFLICT DO NOTHING`, b.Streamer, nullable(b.Workspace), nullable(b.Event), nullable(b.Band), b.Audience, b.Record, b.Chat, b.Session, b.Replay, b.Rights, b.Notice, b.Trial, b.Encoder, b.ExpectDevice, b.Camera, b.Created, b.Created+60)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrAlreadyLive
		}
		b.ID, err = res.LastInsertId()
		return err
	})
}

func (s *Store) LiveStream(ctx context.Context, id int64) (b LiveStream, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT l.id,l.streamer,coalesce(l.workspace_id,0),coalesce(l.event_id,0),coalesce(l.audience_band,0),l.audience,l.record,l.chat,l.session,l.replay,l.rights,l.notice,l.trial,l.encoder,l.state,l.created_at,l.started_at,l.seen_at,l.stopped_at,l.replay_until,l.playback,l.camera_id,
 coalesce(f.id,0),coalesce(f.remote_id,''),coalesce(f.remote_name,''),coalesce(f.state,'')
 FROM live_streams l LEFT JOIN fw_objects f ON l.object_id=f.id WHERE l.id=?`, id).Scan(&b.ID, &b.Streamer, &b.Workspace, &b.Event, &b.Band, &b.Audience, &b.Record, &b.Chat, &b.Session, &b.Replay, &b.Rights, &b.Notice, &b.Trial, &b.Encoder, &b.State, &b.Created, &b.Started, &b.Seen, &b.Stopped, &b.ReplayUntil, &b.Playback, &b.Camera,
		&b.Object.ID, &b.Object.Remote, &b.Object.Name, &b.Object.State)
	b.Object.Kind = "stream"
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

func (s *Store) NextBroadcast(ctx context.Context) (LiveStream, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM live_streams WHERE state<>'ended' AND due<=? ORDER BY due,id LIMIT 1`, s.clock()).Scan(&id)
	if err != nil {
		return LiveStream{}, err
	}
	return s.LiveStream(ctx, id)
}

// A fixed encoder belongs to the account only. Browser keys and event keys
// are never reusable, even when the same person hosts the next event.
func (s *Store) HomeEncoder(ctx context.Context, acct int64) (o FWObject, err error) {
	err = s.DB.QueryRowContext(ctx, `SELECT f.id,f.remote_id,f.remote_name FROM fw_objects f JOIN live_streams l ON f.id=l.object_id WHERE f.owner_account=? AND f.state='ready' AND l.event_id IS NULL AND l.encoder AND l.state='ended' ORDER BY l.id DESC LIMIT 1`, acct).Scan(&o.ID, &o.Remote, &o.Name)
	o.Kind = "stream"
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return
}

func (s *Store) BindBroadcast(ctx context.Context, b LiveStream) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE fw_objects SET remote_name=?,state='ready' WHERE id=? AND state IN ('pending','ready')`, b.Object.Name, b.Object.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		res, err = tx.ExecContext(ctx, `UPDATE live_streams SET object_id=?,playback=?,state='preview',due=? WHERE id=? AND state='preparing'`, b.Object.ID, b.Playback, s.clock()+15, b.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		return nil
	})
}

func (s *Store) TransitionBroadcast(ctx context.Context, b LiveStream, to string) error {
	now := s.clock()
	if to == "starting" && b.Started == 0 {
		b.Started = now
	}
	firstSignal := to == "live" && b.Seen == 0 && !b.Trial
	lastSignal := (to == "stopping" || to == "ended") && b.State != "stopping" && b.Seen != 0 && !b.Trial
	if to == "live" {
		b.Seen = now
	}
	if to == "ended" || to == "stopping" {
		if b.Stopped == 0 {
			b.Stopped = now
		}
		if b.Record && b.Replay == "30d" {
			b.ReplayUntil = b.Stopped + 30*86400
		}
	}
	var recipients []int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE live_streams SET state=?,started_at=?,seen_at=?,stopped_at=?,replay_until=?,due=? WHERE id=? AND state=?`, to, b.Started, b.Seen, b.Stopped, b.ReplayUntil, now+10, b.ID, b.State)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		if firstSignal {
			if err = takeHomeKijk(ctx, tx, b, now); err != nil {
				return err
			}
		}
		if b.Object.ID == 0 {
			return nil
		}
		state := "ready"
		if to == "ended" && (!b.Record || b.Started == 0) && (!b.Encoder || b.Event != 0) {
			state = "deleting"
		}
		seconds := int64(0)
		if b.Started != 0 {
			seconds = max(0, min(now, coalesceEnd(b.Stopped, now))-b.Started)
		}
		_, err = tx.ExecContext(ctx, `UPDATE fw_objects SET state=?,seconds=?,remote_name=?,due=0 WHERE id=? AND state='ready'`, state, seconds, b.Object.Name, b.Object.ID)
		if err == nil && (firstSignal || lastSignal) {
			recipients, err = changeLiveNotices(ctx, tx, b.ID, firstSignal)
		}
		return err
	})
	if err == nil {
		s.liveNoticeChanged(recipients, firstSignal)
	}
	return err
}

// PromoteBroadcast opens a trial and its notices together. Reset the
// playback clock while keeping the original live_time charge intact.
func (s *Store) PromoteBroadcast(ctx context.Context, b LiveStream) error {
	var recipients []int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE live_streams SET trial=0,started_at=?,seen_at=?,audience_band=?,audience=?,record=?,chat=?,session=?,replay=?,rights=?,notice=?,expect_device=?,due=0
 WHERE id=? AND streamer=? AND trial AND NOT encoder AND state='live' AND object_id=?`,
			b.Started, b.Seen, nullable(b.Band), b.Audience, b.Record, b.Chat, b.Session, b.Replay, b.Rights, b.Notice, b.ExpectDevice, b.ID, b.Streamer, b.Object.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrStale
		}
		b.Trial = false
		if err = takeHomeKijk(ctx, tx, b, s.clock()); err != nil {
			return err
		}
		recipients, err = changeLiveNotices(ctx, tx, b.ID, true)
		return err
	})
	if err == nil {
		s.liveNoticeChanged(recipients, true)
	}
	return err
}

func (s *Store) liveNoticeChanged(recipients []int64, firstSignal bool) {
	for _, acct := range recipients {
		if firstSignal {
			s.noticed(acct, 0, 0)
		}
		if s.BroadcastChanged != nil {
			s.BroadcastChanged(acct)
		}
	}
}

func coalesceEnd(stop, now int64) int64 {
	if stop > 0 {
		return stop
	}
	return now
}

func (s *Store) PublicLiveEvent(ctx context.Context, event int64) bool {
	evs, err := s.publicEvents(ctx, `e.id=? AND e.state='bevestigd' AND `+s.openbaar(), event)
	return err == nil && len(evs) == 1
}

// Attach a DVR only to the same owner as its parent. A fixed encoder may
// list recordings of older broadcasts. Never move an existing recording.
func (s *Store) AttachRecording(ctx context.Context, b LiveStream, o FWObject, play string, at int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `INSERT INTO fw_objects(workspace_id,owner_account,event_id,kind,remote_id,remote_name,state,bytes,created_at,changed_at)
 SELECT workspace_id,owner_account,event_id,'dvr',?,?,'pending',?,?,? FROM fw_objects WHERE id=? AND state='ready'
 ON CONFLICT(kind,remote_id) DO NOTHING`, o.Remote, o.Name, o.Bytes, at, s.clock(), b.Object.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			if _, err = tx.ExecContext(ctx, `UPDATE fw_objects SET bytes=max(bytes,?) WHERE kind='dvr' AND remote_id=? AND id IN (SELECT object_id FROM live_recordings WHERE stream_id=?)`, o.Bytes, o.Remote, b.ID); err != nil {
				return err
			}
			_, err = tx.ExecContext(ctx, `UPDATE live_recordings SET playback=? WHERE stream_id=? AND object_id=(SELECT id FROM fw_objects WHERE kind='dvr' AND remote_id=?)`, play, b.ID, o.Remote)
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO live_recordings(object_id,stream_id,playback,recorded_at) VALUES(?,?,?,?)`, id, b.ID, play, at)
		return err
	})
}

type BroadcastPart struct {
	ID       int64  `json:"id"`
	At       int64  `json:"at"`
	Playback string `json:"-"`
	FWObject `json:"-"`
}

func (s *Store) BroadcastParts(ctx context.Context, id int64) ([]BroadcastPart, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.object_id,p.recorded_at,p.playback,f.remote_id,f.remote_name,f.state FROM live_recordings p JOIN fw_objects f ON p.object_id=f.id WHERE p.stream_id=? AND f.state IN ('pending','ready') ORDER BY p.recorded_at,p.object_id`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []BroadcastPart
	for rows.Next() {
		var p BroadcastPart
		if err = rows.Scan(&p.ID, &p.At, &p.Playback, &p.Remote, &p.Name, &p.State); err != nil {
			return nil, err
		}
		p.Kind = "dvr"
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) KnownRecording(ctx context.Context, remote string) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, "SELECT stream_id FROM live_recordings p JOIN fw_objects f ON f.id=p.object_id WHERE f.kind='dvr' AND f.remote_id=?", remote).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return id, err
}

func (s *Store) OpenBroadcasts(ctx context.Context) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, "SELECT id FROM live_streams WHERE state IN ('live','interrupted') ORDER BY id DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
