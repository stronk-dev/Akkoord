package store

import (
	"context"
	"database/sql"
)

// Only the uploader may offer the video. Check the source a second time
// inside the transaction so a concurrent move cannot cross publishers.
func checkReleaseVideo(ctx context.Context, tx *sql.Tx, id, ws, account, member int64) error {
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM media v WHERE v.id=?1 AND v.kind='video' AND v.state='ready' AND v.warn='' AND v.duration>0
 AND ((v.workspace_id=?2 AND NOT v.card_video AND v.uploader_id=?4 AND EXISTS(SELECT 1 FROM members m WHERE m.id=?4 AND m.workspace_id=?2 AND m.account_id=?3 AND m.tier='lid' AND m.removed_at IS NULL))
 OR (?2=0 AND v.workspace_id IS NULL AND v.owner_account=?3 AND v.card_video AND EXISTS(SELECT 1 FROM card_recordings c WHERE c.kind='video' AND c.account_id=?3 AND c.media_id=v.id)
 AND EXISTS(SELECT 1 FROM musician_cards mc WHERE mc.account_id=?3 AND mc.shown AND NOT EXISTS(SELECT 1 FROM mod_hidden h WHERE h.kind='card' AND h.target_id=mc.id)))))`, id, ws, account, member).Scan(&ok)
	if err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	return nil
}

// ReleaseVideo resolves only the source. Callers must also check the
// release audience. No access to other files in the tray is implied.
func (s *Store) ReleaseVideo(ctx context.Context, x Release) (Media, error) {
	var v Media
	var err error
	if x.MediaID <= 0 || x.Recording != 0 || x.CardRecording != 0 {
		return v, ErrNotFound
	}
	if x.Account != 0 && x.Band == 0 {
		v, err = s.OwnMediaOf(ctx, x.Account, x.MediaID)
		if !v.CardVideo {
			return Media{}, ErrNotFound
		}
	} else if x.Band != 0 && x.Account == 0 {
		v, err = s.MediaByID(ctx, x.Band, x.MediaID)
		if v.CardVideo || v.Uploader == 0 || v.Uploader != x.CreatedBy {
			return Media{}, ErrNotFound
		}
	}
	if err != nil || v.Kind != "video" || v.State != "ready" || v.Warn != "" || v.Duration <= 0 {
		return Media{}, ErrNotFound
	}
	return v, nil
}

func (s *Store) cardReleaseReady(ctx context.Context, x Release) bool {
	if x.MediaID != 0 {
		_, err := s.ReleaseVideo(ctx, x)
		return err == nil
	}
	r, err := s.CardRecording(ctx, x.CardRecording)
	return err == nil && r.Account == x.Account && r.Shareable()
}

func (s *Store) LiveVideoRelease(ctx context.Context, id int64) int64 {
	var x int64
	s.DB.QueryRowContext(ctx, `SELECT id FROM releases WHERE media_id=? AND state='live'`, id).Scan(&x)
	return x
}

func (s *Store) ReleaseVideoKey(ctx context.Context, id int64) string {
	var key string
	s.DB.QueryRowContext(ctx, `SELECT video_key FROM released_videos WHERE id=? AND published`, id).Scan(&key)
	return key
}

func (s *Store) VideoReleaseByKey(ctx context.Context, key string) (Release, error) {
	return scanRelease(s.DB.QueryRowContext(ctx, `SELECT `+releaseCols+` FROM releases x WHERE x.video_key=?`, key))
}
