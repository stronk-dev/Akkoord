package store

import (
	"context"
	"database/sql"
	"errors"
)

// MediaForJob is deliberately separate from MediaByID: workspace zero
// must never grant access to personal files through a band endpoint.
func (s *Store) MediaForJob(ctx context.Context, ws, id int64) (Media, error) {
	if ws != 0 {
		return s.MediaByID(ctx, ws, id)
	}
	m, err := scanMedia(s.DB.QueryRowContext(ctx, `SELECT `+mediaCols+` WHERE m.id=? AND m.workspace_id IS NULL AND m.card_video
 AND EXISTS(SELECT 1 FROM card_recordings c WHERE c.media_id=m.id AND c.account_id=m.owner_account AND c.kind='video')`, id))
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return m, err
}

func (s *Store) BandVideos(ctx context.Context, ws, song int64, all bool) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id=? AND m.kind='video' AND m.state!='uploading' AND m.conversation_id IS NULL
 AND (? OR CASE WHEN ?=0 THEN m.day='' ELSE m.song_id=? END) ORDER BY m.created_at DESC,m.id DESC`, ws, all, song, song)
}
func (s *Store) CardVideos(ctx context.Context, acct, card int64) ([]Media, error) {
	return s.mediaWhere(ctx, `m.workspace_id IS NULL AND m.card_video AND m.owner_account=? AND m.state!='uploading'
 AND (?=0 OR (m.state='ready' AND m.warn='' AND EXISTS(SELECT 1 FROM card_recordings c JOIN musician_cards mc ON mc.id=c.shown_on
 WHERE c.media_id=m.id AND c.account_id=m.owner_account AND mc.account_id=c.account_id AND mc.id=? AND mc.shown)))
 ORDER BY m.created_at DESC,m.id DESC`, acct, card, card)
}
func (s *Store) CardVideoDuplicate(ctx context.Context, acct int64, key, sha string, except int64) (Media, bool) {
	m, err := scanMedia(s.DB.QueryRowContext(ctx, `SELECT `+mediaCols+` WHERE m.workspace_id IS NULL AND m.card_video AND m.owner_account=? AND m.id!=?
 AND ((? != '' AND m.client_key=?) OR (? != '' AND m.sha256=? AND m.state!='uploading')) LIMIT 1`, acct, except, key, key, sha, sha))
	return m, err == nil
}

func linkCardVideo(ctx context.Context, tx *sql.Tx, acct, id, quota int64) error {
	res, err := tx.ExecContext(ctx, `INSERT INTO card_recordings(kind,account_id,media_id,name,size,received,state,duration,ext,mime,derived,created_at,updated_at)
 SELECT 'video',owner_account,id,name,size,received,CASE WHEN state='uploading' THEN 'uploading' ELSE 'ready' END,duration,ext,mime,1,created_at,updated_at
 FROM media WHERE id=? AND card_video AND owner_account=? AND size<=?-(SELECT coalesce(sum(size),0) FROM card_recordings WHERE account_id=?)`, id, acct, quota, acct)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrCardQuota
	}
	return nil
}

func (s *Store) CreateCardVideo(ctx context.Context, acct int64, m Media) (Media, error) {
	quota := s.CardQuota(ctx)
	err := s.tx(ctx, func(tx *sql.Tx) error {
		at := nowMS()
		if err := tx.QueryRowContext(ctx, `INSERT INTO media(owner_account,card_video,day,kind,name,size,client_key,taken_at,taken_src,created_at,updated_at)
 VALUES (?,1,'','video',?,?,?,?,?,?,?) RETURNING id`, acct, m.Name, m.Size, m.ClientKey, m.TakenAt, m.TakenSrc, at, at).Scan(&m.ID); err != nil {
			return err
		}
		return linkCardVideo(ctx, tx, acct, m.ID, quota)
	})
	if err != nil {
		return Media{}, err
	}
	return s.OwnMediaOf(ctx, acct, m.ID)
}

func (s *Store) ShowCardVideo(ctx context.Context, acct, id, card int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE card_recordings SET shown_on=?1 WHERE kind='video' AND account_id=?2 AND media_id=?3 AND
 (?1 IS NULL OR (EXISTS(SELECT 1 FROM musician_cards WHERE id=?1 AND account_id=?2) AND
 EXISTS(SELECT 1 FROM media WHERE id=?3 AND card_video AND owner_account=?2 AND state='ready' AND warn='')))`, nullable(card), acct, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) VideoSong(ctx context.Context, ws, id int64) bool {
	var yes bool
	_ = s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM songs WHERE id=? AND workspace_id=? AND deleted_at IS NULL AND version_of IS NULL)`, id, ws).Scan(&yes)
	return yes
}

// A user may attach a visible, shared video to a song. Only the uploader
// can replace a link or change where a video lives.
func (s *Store) SetVideoSong(ctx context.Context, m Member, id, song, previous int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE media SET song_id=?1,updated_at=?2 WHERE workspace_id=?3 AND id=?4 AND kind='video' AND state='ready' AND warn=''
 AND song_id IS ?5 AND (uploader_id=?6 OR (song_id IS NULL AND shared_at IS NOT NULL AND ?1 IS NOT NULL))
 AND (?1 IS NULL OR EXISTS(SELECT 1 FROM songs WHERE id=?1 AND workspace_id=?3 AND deleted_at IS NULL AND version_of IS NULL))`, nullable(song), nowMS(), m.Workspace.ID, id, nullable(previous), m.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}

// MoveVideo keeps the verified original and its opaque key. A transfer
// between an account and a band never publishes and cannot take a shared
// video away from a band. A queued transfer is reconciled at its new home.
func (s *Store) MoveVideo(ctx context.Context, m Member, it Media, n Night, toCard, allowGuests bool) error {
	return s.moveVideo(ctx, m, it, n, toCard, allowGuests, false)
}

// AssignArchive uses the same quota and move restrictions as an ordinary
// transfer. Moving the video and requesting private audio are one change.
func (s *Store) AssignArchive(ctx context.Context, m Member, it Media, n Night, allowGuests bool) error {
	if it.SourceStream == 0 || n.Day == "" {
		return ErrBadChoice
	}
	return s.moveVideo(ctx, m, it, n, false, allowGuests, true)
}
func (s *Store) moveVideo(ctx context.Context, m Member, it Media, n Night, toCard, allowGuests, session bool) error {
	quota := s.CardQuota(ctx)
	return s.tx(ctx, func(tx *sql.Tx) error {
		var same bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM media WHERE id=? AND workspace_id IS ? AND uploader_id IS ? AND owner_account=?
 AND kind='video' AND state='ready' AND warn='' AND card_video=? AND shared_at IS ? AND day=? AND part=? AND event_id=? AND song_id IS ?)
 AND EXISTS(SELECT 1 FROM members WHERE id=? AND workspace_id=? AND account_id=? AND removed_at IS NULL AND tier IN ('lid','invaller'))`,
			it.ID, nullable(it.Workspace), nullable(it.Uploader), m.Account, it.CardVideo, nullable(it.SharedAt), it.Night.Day, it.Night.Part, it.Night.Event, nullable(it.Song),
			m.ID, m.Workspace.ID, m.Account).Scan(&same); err != nil {
			return err
		}
		if !same || it.Workspace != 0 && (it.Workspace != m.Workspace.ID || it.Uploader != m.ID) || it.Workspace == 0 && !it.CardVideo || toCard && (it.CardVideo || it.SharedAt != 0 || n.Day != "") {
			return ErrConflict
		}
		if n.Event != 0 {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM events WHERE id=? AND workspace_id=? AND day=? AND part=?)`, n.Event, m.Workspace.ID, n.Day, n.Part).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return ErrConflict
			}
		}
		if session && it.Night == n && !it.CardVideo {
			if it.SessionRecording != 0 {
				return nil
			}
			return queueSessionAudio(ctx, tx, it)
		}
		if session && it.SessionRecording != 0 {
			return ErrConflict
		}
		if it.SharedAt != 0 && n.Day != "" && !allowGuests {
			var guests bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM media_nights WHERE workspace_id=? AND day=? AND part=? AND event_id=? AND aanhang)`, m.Workspace.ID, n.Day, n.Part, n.Event).Scan(&guests); err != nil {
				return err
			}
			if guests {
				return ErrConflict
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE media_nights SET cover_id=NULL,cover_by=NULL WHERE cover_id=?`, it.ID); err != nil {
			return err
		}
		ws, uploader, song := m.Workspace.ID, m.ID, it.Song
		if toCard {
			ws, uploader, song = 0, 0, 0
		}
		if it.CardVideo || toCard {
			var busy bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM jobs WHERE media_id=? AND state='leased')`, it.ID).Scan(&busy); err != nil {
				return err
			}
			if busy {
				return ErrRecordingBusy
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM jobs WHERE media_id=?`, it.ID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE media_copies SET workspace_id=? WHERE media_id=? OR retired_id=?`, ws, it.ID, it.ID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM card_recordings WHERE media_id=?`, it.ID); err != nil {
				return err
			}
		}
		_, err := tx.ExecContext(ctx, `UPDATE media SET workspace_id=?,uploader_id=?,card_video=?,day=?,part=?,event_id=?,song_id=?,client_key='',updated_at=? WHERE id=?`, nullable(ws), nullable(uploader), toCard, n.Day, n.Part, n.Event, nullable(song), nowMS(), it.ID)
		if err != nil {
			return err
		}
		// Moved to another night (or to the card): it gets that night, or none.
		if toCard {
			_, err = tx.ExecContext(ctx, `UPDATE media SET night_id=NULL WHERE id=?`, it.ID)
		} else if err = unpinNight(ctx, tx, nightMedia, it.ID); err == nil {
			err = syncNights(ctx, tx, ws, uploader, nightMedia.name)
		}
		if err != nil {
			return err
		}
		if toCard {
			return linkCardVideo(ctx, tx, m.Account, it.ID, quota)
		}
		if session {
			return queueSessionAudio(ctx, tx, it)
		}
		return nil
	})
}

func (s *Store) DropPersonalUpload(ctx context.Context, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM media WHERE card_video AND state='uploading' AND id=?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
