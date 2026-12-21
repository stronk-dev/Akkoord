package store

import (
	"context"
	"encoding/json"
	"strconv"
	"time"
)

// RecOwner identifies a public facing band or musician by its visible id.
// Account numbers and the member who clicked Aanraden stay on the server.
type RecOwner struct {
	Band int64  `json:"band,omitempty"`
	Card int64  `json:"card,omitempty"`
	Name string `json:"name"`
}
type Rec struct {
	RecOwner
	ID           int64  `json:"id"`
	Note         string `json:"note,omitempty"`
	Mine         bool   `json:"mine,omitempty"`
	Owner, Actor int64  `json:"-"`
}

// Only the account holder or a current lid can sign a recommendation.
// The release must belong to someone else, including across linked bands.
func (s *Store) RecOwners(ctx context.Context, acct int64) []RecOwner {
	if s.ProbationUntil(ctx, acct) != 0 || s.FrozenUntil(ctx, acct) != 0 {
		return nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id,w.name FROM workspaces w JOIN members m ON w.id=m.workspace_id
 WHERE m.account_id=? AND m.removed_at IS NULL AND m.tier='lid' AND w.status!='readonly' AND NOT EXISTS(SELECT 1 FROM mod_hidden WHERE kind='band' AND target_id=w.id) ORDER BY w.name,w.id`, acct)
	if err != nil {
		return nil
	}
	var out []RecOwner
	for rows.Next() {
		var o RecOwner
		if rows.Scan(&o.Band, &o.Name) == nil {
			out = append(out, o)
		}
	}
	rows.Close()
	if c, err := s.Card(ctx, acct); err == nil && c.On && s.CardChannelVisible(ctx, acct, acct) {
		out = append(out, RecOwner{Card: c.ID, Name: c.Name})
	}
	return out
}

func (s *Store) Recommend(ctx context.Context, acct, release int64, o RecOwner, note string) (int64, error) {
	// Recheck identity and publication in the write itself. Retrying a
	// successful submission never changes its note or sends another alert.
	result, err := s.DB.ExecContext(ctx, `INSERT INTO release_recs(release_id,workspace_id,account_id,actor_account,note,created_at)
 SELECT x.id,nullif(?2,0),CASE WHEN ?3!=0 THEN ?4 END,?4,?5,?6 FROM releases x
 WHERE x.id=?1 AND x.release_at IS NULL AND x.state='live' AND x.mod_hidden=0 AND x.account_id IS NOT ?4
 AND EXISTS(SELECT 1 FROM accounts WHERE id=?4 AND (admin_at IS NOT NULL OR probation_off IS NOT NULL OR created_at<=?7)
 AND coalesce(frozen_until,0)<=?8)
 AND NOT EXISTS(SELECT 1 FROM members WHERE workspace_id=x.workspace_id AND account_id=?4 AND tier='lid' AND removed_at IS NULL)
 AND ((?2!=0 AND ?3=0 AND EXISTS(SELECT 1 FROM workspaces WHERE id=?2 AND status!='readonly')
 AND EXISTS(SELECT 1 FROM members WHERE workspace_id=?2 AND account_id=?4 AND tier='lid' AND removed_at IS NULL))
 OR (?2=0 AND ?3!=0 AND EXISTS(SELECT 1 FROM musician_cards WHERE id=?3 AND account_id=?4 AND shown)))
 ON CONFLICT DO NOTHING`, release, o.Band, o.Card, acct, note, nowMS(), s.clock()-ProbationDays*86400, s.clock())
	if err != nil {
		return 0, err
	}
	if n, _ := result.RowsAffected(); n == 0 {
		return 0, ErrConflict
	}
	return result.LastInsertId()
}

// Withdrawal still works after a change of audience or posting privileges.
func (s *Store) WithdrawRec(ctx context.Context, acct, release, id int64) error {
	r, err := s.DB.ExecContext(ctx, `DELETE FROM release_recs WHERE id=?1 AND release_id=?2 AND
 (account_id=?3 OR workspace_id IN (SELECT workspace_id FROM members WHERE account_id=?3 AND tier='lid' AND removed_at IS NULL))`, id, release, acct)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Recs for a visible release. Only the publisher, the recommender and
// their followers can read one. Recheck blocks even on an old follow.
func (s *Store) Recs(ctx context.Context, acct, release int64, artist, feed bool) []Rec {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id,coalesce(r.workspace_id,0),coalesce(c.id,0),coalesce(w.name,c.name,''),coalesce(r.account_id,0),coalesce(r.actor_account,0),r.note,
 r.account_id IS ?1 OR EXISTS(SELECT 1 FROM members m WHERE m.account_id=?1 AND m.workspace_id=r.workspace_id AND m.tier='lid' AND m.removed_at IS NULL) AS own_tip
 FROM release_recs r LEFT JOIN workspaces w ON w.id=r.workspace_id LEFT JOIN musician_cards c ON c.account_id=r.account_id
 LEFT JOIN band_follows f ON f.workspace_id=r.workspace_id AND f.account_id=?1
 LEFT JOIN card_follows cf ON cf.card_account_id=r.account_id AND cf.account_id=?1
 WHERE r.release_id=?2 AND (f.account_id IS NOT NULL OR cf.account_id IS NOT NULL OR
 (?3 AND (?4 OR own_tip)))
 ORDER BY r.created_at DESC,r.id DESC`, acct, release, !feed, artist)
	if err != nil {
		return nil
	}
	var recs []Rec
	for rows.Next() {
		var r Rec
		if rows.Scan(&r.ID, &r.Band, &r.Card, &r.Name, &r.Owner, &r.Actor, &r.Note, &r.Mine) != nil {
			continue
		}
		recs = append(recs, r)
	}
	rows.Close()
	out := recs[:0]
	for _, r := range recs {
		if r.Owner != 0 {
			if r.Card == 0 || !s.CardChannelVisible(ctx, acct, r.Owner) {
				continue
			}
		} else if s.ReleaseBlocked(ctx, r.Band, acct) || s.ModHidden(ctx, "band", r.Band) {
			continue
		}
		out = append(out, r)
	}
	return out
}

func (s *Store) RecRelease(ctx context.Context, id int64) int64 {
	var release int64
	s.DB.QueryRowContext(ctx, `SELECT release_id FROM release_recs WHERE id=?`, id).Scan(&release)
	return release
}

// The day's notice points to the newest recommendation that remains
// available to this listener. Never put the note or a total in a notice.
func (s *Store) recNotice(ctx context.Context, acct int64, n *Notice) bool {
	if !n.Following {
		return false
	}
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return false
	}
	var ids []int64
	json.Unmarshal([]byte(n.detail), &ids)
	for i := len(ids) - 1; i >= 0; i-- {
		rid := s.RecRelease(ctx, ids[i])
		if rid == 0 {
			continue
		}
		x, err := s.ReleaseByID(ctx, rid)
		if err != nil || !s.ReleaseShownTo(ctx, acct, tiers[x.Band], x) {
			continue
		}
		for _, o := range s.Recs(ctx, acct, rid, false, true) {
			if o.ID != ids[i] || o.Band != n.FollowBand || o.Card != n.FollowCard {
				continue
			}
			n.Count = 0
			n.What = x.Title
			n.Band = o.Name
			n.Page = "/scene/bands/" + strconv.FormatInt(x.Band, 10)
			if x.Account != 0 {
				card, err := s.Card(ctx, x.Account)
				if err != nil {
					continue
				}
				n.Page = "/scene/muzikanten/" + strconv.FormatInt(card.ID, 10)
			}
			n.Page += "/r/" + strconv.FormatInt(x.ID, 10)
			return true
		}
	}
	return false
}

// A single upsert keeps concurrent tips from the same band in one bell
// entry. Store recommendation ids, so undo cannot revive an earlier tip.
func (s *Store) TellRec(ctx context.Context, acct int64, o FollowOwner, id int64, now time.Time) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,day,workspace_id,owner_account,detail,created_at)
 VALUES(?,'rec',?,?,?,json_array(?),?)
 ON CONFLICT DO UPDATE SET detail=json_insert(detail,'$[#]',?),created_at=excluded.created_at,read_at=NULL`,
		acct, now.Format(time.DateOnly), nullable(o.Band), nullable(o.Card), id, now.UnixMilli(), id)
	if err == nil {
		s.noticed(acct, 0, 0)
	}
	return err
}
