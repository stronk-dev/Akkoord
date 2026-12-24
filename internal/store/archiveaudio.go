package store

import (
	"context"
	"database/sql"
	"errors"
)

// Bind the browser's own capture in the same transaction that registers
// its resumable upload. A delayed offline draft can arrive after the video.
func bindStreamCapture(ctx context.Context, tx *sql.Tx, m Member, rec Recording, id, stream int64) error {
	res, err := tx.ExecContext(ctx, `UPDATE live_streams SET device_recording=coalesce(device_recording,?1)
  WHERE id=?2 AND streamer=?3 AND workspace_id=?4 AND event_id=?5 AND record AND NOT trial AND NOT encoder AND expect_device
  AND EXISTS(SELECT 1 FROM members WHERE id=?6 AND account_id=?3 AND workspace_id=?4 AND removed_at IS NULL AND tier IN ('lid','invaller'))`, id, stream, m.Account, m.Workspace.ID, rec.Event, m.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrConflict
	}
	return nil
}

// Each item owns its request. A clip has its own sound, never the entire
// broadcast. All chapters of a split archive can use one device capture.
type SessionAudio struct {
	Media
	Status  string
	Device  int64
	Waiting bool
}

func (s *Store) SessionAudio(ctx context.Context, it Media) (a SessionAudio, err error) {
	a.Media = it
	var expect bool
	var state string
	err = s.DB.QueryRowContext(ctx, `SELECT v.session_audio,
  l.expect_device AND l.workspace_id=v.workspace_id AND l.event_id=v.event_id AND v.source_moment IS NULL AND l.streamer=v.owner_account,
  coalesce(d.id,0),coalesce(d.state,'')
  FROM media v JOIN live_streams l ON l.id=v.source_stream
  JOIN members m ON m.workspace_id=v.workspace_id AND m.id=v.uploader_id AND m.account_id=v.owner_account
  LEFT JOIN recordings d ON d.id=l.device_recording AND d.workspace_id=v.workspace_id AND d.uploaded_by=v.uploader_id
    AND d.event_id=v.event_id AND d.day=v.day AND d.part=v.part AND d.kind='session'
  WHERE v.id=? AND v.workspace_id=? AND v.uploader_id=? AND v.source_stream=? AND v.day=? AND v.part=? AND v.event_id=?
    AND v.kind='video' AND v.state='ready' AND m.removed_at IS NULL AND m.tier IN ('lid','invaller')`,
		it.ID, it.Workspace, it.Uploader, it.SourceStream, it.Night.Day, it.Night.Part, it.Night.Event).Scan(&a.Status, &expect, &a.Device, &state)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	if !expect {
		a.Device = 0
	}
	a.Waiting = expect && (a.Device == 0 || state == "uploading")
	if it.SessionRecording != 0 {
		a.Status = "ready"
	} else if a.Status == "done" {
		a.Status = ""
	}
	return
}

func (s *Store) NextSessionAudio(ctx context.Context) (SessionAudio, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT v.id FROM media v JOIN members m ON m.id=v.uploader_id AND m.workspace_id=v.workspace_id AND m.account_id=v.owner_account
 WHERE v.session_audio='pending' AND v.session_due<=? AND v.state='ready' AND v.source_stream IS NOT NULL AND v.session_recording IS NULL
 AND m.removed_at IS NULL AND m.tier IN ('lid','invaller') ORDER BY v.session_due,v.id LIMIT 1`, s.clock()).Scan(&id)
	if err != nil {
		return SessionAudio{}, err
	}
	it, err := s.MediaByIDAny(ctx, id)
	if err != nil {
		return SessionAudio{}, err
	}
	return s.SessionAudio(ctx, it)
}

func (s *Store) DeferSessionAudio(ctx context.Context, a SessionAudio, retry bool) {
	status := "failed"
	if retry {
		status = "pending"
	}
	_, _ = s.DB.ExecContext(ctx, `UPDATE media SET session_audio=?,session_due=? WHERE id=? AND workspace_id=? AND uploader_id=? AND day=? AND part=? AND event_id=?
  AND session_audio='pending' AND session_recording IS NULL`, status, s.clock()+10, a.ID, a.Workspace, a.Uploader, a.Night.Day, a.Night.Part, a.Night.Event)
}

// Link the exact local draft or install an extracted file and private draft
// atomically. The media row and active ownership are rechecked after ffmpeg.
// The callback only links an already verified local file into place.
func (s *Store) FinishSessionAudio(ctx context.Context, a SessionAudio, size int64, duration float64, install func(int64) error) (int64, error) {
	id := a.Device
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE media SET session_audio='done' WHERE id=?1 AND workspace_id=?2 AND uploader_id=?3
  AND day=?4 AND part=?5 AND event_id=?6 AND source_stream=?7 AND source_moment IS ?8 AND state='ready' AND (warn='' OR ?9!=0) AND session_audio='pending' AND session_recording IS NULL
  AND EXISTS(SELECT 1 FROM members WHERE id=?3 AND workspace_id=?2 AND account_id=media.owner_account AND removed_at IS NULL AND tier IN ('lid','invaller'))`,
			a.ID, a.Workspace, a.Uploader, a.Night.Day, a.Night.Part, a.Night.Event, a.SourceStream, nullable(a.SourceMoment), a.Device)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrStale
		}
		var kind string
		if a.Night.Event != 0 {
			if err = tx.QueryRowContext(ctx, `SELECT kind FROM events WHERE id=? AND workspace_id=? AND day=? AND part=?`, a.Night.Event, a.Workspace, a.Night.Day, a.Night.Part).Scan(&kind); err != nil {
				return err
			}
		}
		if id != 0 {
			var ok bool
			err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM recordings r JOIN live_streams l ON l.device_recording=r.id
    WHERE l.id=?1 AND r.id=?2 AND r.workspace_id=?3 AND r.uploaded_by=?4 AND `+recAtNight("?5", "?6", "?7")+` AND r.state!='uploading' AND r.kind='session')`,
				a.SourceStream, id, a.Workspace, a.Uploader, a.Night.Day, a.Night.Part, a.Night.Event).Scan(&ok)
			if err != nil {
				return err
			}
			if !ok {
				return ErrStale
			}
		} else {
			if a.Waiting || size <= 0 || duration <= 0 || install == nil {
				return ErrBadChoice
			}
			res, err = tx.ExecContext(ctx, `INSERT INTO recordings(id,workspace_id,name,day,part,event_id,uploaded_by,size,received,duration,visibility,kind,origin,ext,mime,state)
   VALUES((SELECT last_id+1 FROM recording_id_clock),?1,?2,?3,?4,?5,?6,?7,?7,?8,'private','session',?9,'m4a','audio/mp4','draft')`,
				a.Workspace, a.Name, a.Night.Day, nullable(a.Night.Part), nullable(a.Night.Event), a.Uploader, size, duration, DefaultOrigin(KindSession, false, kind))
			if err != nil {
				return err
			}
			if id, err = res.LastInsertId(); err != nil {
				return err
			}
			if err = syncNights(ctx, tx, a.Workspace, a.Uploader, nightRecordings.name); err != nil {
				return err
			}
			if err = install(id); err != nil {
				return err
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE media SET session_recording=? WHERE id=?`, id, a.ID)
		return err
	})
	return id, err
}

func queueSessionAudio(ctx context.Context, tx *sql.Tx, it Media) error {
	res, err := tx.ExecContext(ctx, `UPDATE media SET session_audio='pending',session_due=0 WHERE id=? AND source_stream=? AND session_recording IS NULL`, it.ID, it.SourceStream)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrConflict
	}
	return nil
}
