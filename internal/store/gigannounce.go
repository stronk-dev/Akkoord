package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

// GigAnnouncement lives alongside the gig's private details. Only the server
// writes it. The last choice across the band seeds the next sheet, never a save.
type GigAnnouncement struct {
	Scene     bool  `json:"scene"`
	ClearPage bool  `json:"-"`
	Public    bool  `json:"public"`
	Followers bool  `json:"followers"`
	Plein     int64 `json:"plein"`
	At        int64 `json:"at"`
}

func (s *Store) GigAnnouncements(ctx context.Context, e SceneEvent) (current, last GigAnnouncement, err error) {
	var own, prev string
	err = s.DB.QueryRowContext(ctx, `SELECT coalesce(json_extract(details,'$.announcement'),'{}'),
 coalesce((SELECT json_extract(details,'$.announcement') FROM events WHERE workspace_id=?1 AND json_type(details,'$.announcement')='object'
 ORDER BY json_extract(details,'$.announcement.at') DESC,id DESC LIMIT 1),'{}') FROM events WHERE workspace_id=?1 AND id=?2`, e.Band, e.ID).Scan(&own, &prev)
	if err == nil {
		err = json.Unmarshal([]byte(own), &current)
	}
	if err == nil {
		err = json.Unmarshal([]byte(prev), &last)
	}
	return
}

// AnnounceGig commits the visibility, notices and optional public card together.
// The scene and planner revisions are checked under the same write lock.
func (s *Store) AnnounceGig(ctx context.Context, m Member, e SceneEvent, in SceneSettings, choice GigAnnouncement, followers []int64, conv int64, card []byte, cutoff int64) (SceneEvent, error) {
	if e.State != "bevestigd" || e.PlanKind != "optreden" || e.Kind != "gig" || m.Tier != TierLid {
		return e, ErrForbidden
	}
	if choice.Plein != 0 && (!choice.Public || conv == 0 || len(card) == 0) {
		return e, ErrConflict
	}
	after, err := s.saveScene(ctx, m, e, in, e.Day, e.Part, e.Start, func(tx *sql.Tx, at int64) error {
		choice.At = at
		b, err := json.Marshal(choice)
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE events SET details=json_set(details,'$.announcement',json(?)) WHERE workspace_id=? AND id=?`, string(b), e.Band, e.ID); err != nil {
			return err
		}
		if !choice.Public && choice.ClearPage {
			if _, err = tx.ExecContext(ctx, `DELETE FROM band_page_gigs WHERE event_id=? AND workspace_id=? AND public=1`, e.ID, e.Band); err != nil {
				return err
			}
		}
		for _, acct := range followers {
			if _, err = tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,event_id,band_name,day,what,created_at)
            SELECT ?1,'event',?2,?3,?4,'announced',?5 WHERE EXISTS(SELECT 1 FROM band_follows WHERE account_id=?1 AND workspace_id=?6)
            AND NOT EXISTS(SELECT 1 FROM scene_notices WHERE account_id=?1 AND event_id=?2 AND kind='event' AND what='announced')`, acct, e.ID, e.BandName, e.Day, at, e.Band); err != nil {
				return err
			}
		}
		if conv == 0 {
			return nil
		}
		var sent bool
		if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM messages x JOIN conversations c ON c.id=x.conversation_id
      JOIN pleinen p ON p.space_id=c.space_id WHERE p.id=? AND x.workspace_id=? AND x.deleted=0 AND x.created_at>?
      AND x.card_json!='' AND json_extract(x.card_json,'$.promo')=1)`, choice.Plein, e.Band, cutoff).Scan(&sent); err != nil {
			return err
		}
		if sent {
			return ErrLimit
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO messages(conversation_id,workspace_id,author_id,author_account,author_label,body,card_json,created_at,updated_at,as_band)
     SELECT c.id,?,?,?,?, ?,?,?,?,1 FROM conversations c JOIN pleinen p ON p.space_id=c.space_id
     WHERE c.id=? AND p.id=? AND p.state='open' AND c.archived_at IS NULL AND c.kind='channel'`, e.Band, m.ID, m.Account, m.DisplayName, in.Blurb, string(card), at, at, conv, choice.Plein)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrConflict
		}
		_, err = tx.ExecContext(ctx, "UPDATE conversations SET last_at=max(last_at,?) WHERE id=?", at, conv)
		return err
	})
	if err == nil {
		for _, acct := range followers {
			s.noticed(acct, 0, 0)
		}
		if conv != 0 {
			s.MarkRead(ctx, m, conv)
		}
	}
	return after, err
}
