package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"
)

// GigAnnouncement lives alongside the gig's private details. Only the server
// writes it. Earlier choices are history, never permission to publish another gig.
type GigAnnouncement struct {
	Support         int64   `json:"support,omitempty"`
	SupportDay      string  `json:"support_day,omitempty"`
	NewSupport      *PostIn `json:"-"`
	WithdrawSupport bool    `json:"-"`
	Scene           bool    `json:"scene"`
	Public          bool    `json:"public"`
	Followers       bool    `json:"followers"`
	Plein           int64   `json:"plein"`
	At              int64   `json:"at"`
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
		if current.Support != 0 {
			post, perr := s.postByID(ctx, current.Support)
			if perr != nil || post.Band != e.Band || post.Kind != "support" || !post.Live(s.clock()) {
				current.Support = 0
			}
		}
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
		if choice.WithdrawSupport {
			if err := closeSupport(ctx, tx, e.Band, choice.Support, at/1000); err != nil {
				return err
			}
			choice.Support = 0
		}
		if choice.NewSupport != nil {
			day, err := time.ParseInLocation(time.DateOnly, e.Day, time.Local)
			if err != nil {
				return err
			}
			expiry := min(at/1000+PostDays*86400, day.AddDate(0, 0, 1).Unix())
			id, err := insertPost(ctx, tx, m, *choice.NewSupport, at/1000, expiry)
			if err != nil {
				return err
			}
			choice.Support, choice.SupportDay = id, e.Day
		}
		b, err := json.Marshal(choice)
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE events SET details=json_set(details,'$.announcement',json(?)) WHERE workspace_id=? AND id=?`, string(b), e.Band, e.ID); err != nil {
			return err
		}
		// Retire even a dormant legacy mark, so switching the page back
		// on cannot undo a narrower audience or expose the planner place.
		if _, err = tx.ExecContext(ctx, `DELETE FROM band_page_gigs WHERE event_id=? AND workspace_id=?`, e.ID, e.Band); err != nil {
			return err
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
		if choice.NewSupport != nil {
			if p, err := s.postByID(ctx, choice.Support); err == nil {
				s.matchSearches(ctx, p)
			}
		}
		for _, acct := range followers {
			s.noticed(acct, 0, 0)
		}
		if conv != 0 {
			s.MarkRead(ctx, m, conv)
		}
	}
	return after, err
}

func closeSupport(ctx context.Context, db queryer, band, id, now int64) error {
	if id == 0 {
		return nil
	}
	_, err := db.ExecContext(ctx, `UPDATE prikbord_posts SET closed_at=?,outcome='niet-nodig' WHERE workspace_id=? AND kind='support' AND id=? AND closed_at IS NULL`, now, band, id)
	return err
}

// A date change withdraws the request. A new date must be shared explicitly.
func checkGigSupport(ctx context.Context, db queryer, band, event, now int64) error {
	_, err := db.ExecContext(ctx, `UPDATE prikbord_posts SET closed_at=?,outcome='niet-nodig' WHERE kind='support' AND closed_at IS NULL AND workspace_id=? AND id=(
        SELECT json_extract(e.details,'$.announcement.support') FROM events e LEFT JOIN social_events se ON se.event_id=e.id
        WHERE e.workspace_id=?2 AND e.id=? AND (e.day!=json_extract(e.details,'$.announcement.support_day') OR e.kind!='optreden' OR e.state!='bevestigd' OR se.hub_kind!='gig'))`, now, band, event)
	return err
}
