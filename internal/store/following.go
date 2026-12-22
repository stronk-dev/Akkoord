package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"time"
)

// Following tells you (DESIGN §7.0.5, "Following and telling"; migration
// 0113). A person follows a band (band_follows) or a Muzikantkaart
// (card_follows). Following is private: nobody sees who follows; an owner
// will only ever see a total. A new release an account may see, from an
// owner it follows, makes one scene notice (kind release) per follower per
// owner per day, and a line in the weekly digest.

// Follow changes the subscription without changing membership. Opting out
// applies across later invitations, even in a different browser.
func (s *Store) Follow(ctx context.Context, acct, ws int64, on bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		if !on {
			if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO band_follow_off(account_id,workspace_id,at)
    SELECT account_id,workspace_id,? FROM band_follows WHERE account_id=? AND workspace_id=?`, nowMS(), acct, ws); err != nil {
				return err
			}
			_, err := tx.ExecContext(ctx, `DELETE FROM band_follows WHERE account_id=? AND workspace_id=?`, acct, ws)
			return err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO band_follows(account_id,workspace_id,created_at,via)
    SELECT ?,id,?,'self' FROM workspaces WHERE id=?
    ON CONFLICT(account_id,workspace_id) DO UPDATE SET via='self'`, acct, nowMS(), ws)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrNotFound
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM band_follow_off WHERE account_id=? AND workspace_id=?`, acct, ws)
		return err
	})
}

// AanhangFollow belongs only to its recipient. Notice uses the bell's
// negative scene ID and disappears on acknowledgement or opt-out.
type AanhangFollow struct {
	Band      int64  `json:"band"`
	Name      string `json:"name"`
	Following bool   `json:"following"`
	Notice    int64  `json:"notice,omitempty"`
}

func (s *Store) AanhangFollows(ctx context.Context, acct int64) ([]AanhangFollow, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id,w.name,f.account_id IS NOT NULL,coalesce(-n.id,0)
 FROM members m JOIN workspaces w ON w.id=m.workspace_id
 LEFT JOIN band_follows f ON f.workspace_id=m.workspace_id AND f.account_id=m.account_id
 LEFT JOIN scene_notices n ON n.workspace_id=m.workspace_id AND n.account_id=m.account_id
  AND n.kind='aanhang' AND n.read_at IS NULL AND f.via='aanhang'
 WHERE m.account_id=? AND m.tier='aanhang' AND m.removed_at IS NULL ORDER BY w.name,w.id`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AanhangFollow
	for rows.Next() {
		var item AanhangFollow
		if err := rows.Scan(&item.Band, &item.Name, &item.Following, &item.Notice); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// FollowOwner is who a follow notice is about: a band or a musician.
type FollowOwner struct {
	Band int64  // the band (workspace id), or 0
	Card int64  // the musician's account, or 0
	Name string // the band's or the card's name
}

// CardFollow: acct follows (or stops following) Muzikantkaart id. A card
// that is off or gone is ErrNotFound; following yourself is ErrConflict.
func (s *Store) CardFollow(ctx context.Context, acct, id int64, on bool) error {
	owner, err := s.CardAccount(ctx, id)
	if !on {
		if err != nil {
			s.DB.QueryRowContext(ctx, `SELECT account_id FROM musician_cards WHERE id = ?`, id).Scan(&owner)
		}
		_, err := s.DB.ExecContext(ctx, `DELETE FROM card_follows WHERE account_id = ? AND card_account_id = ?`, acct, owner)
		return err
	}
	if err != nil {
		return err
	}
	if owner == acct {
		return ErrConflict
	}
	_, err = s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO card_follows(account_id, card_account_id, created_at) VALUES (?, ?, ?)`, acct, owner, nowMS())
	return err
}

// CardFollows: the musicians (accounts) acct follows.
func (s *Store) CardFollows(ctx context.Context, acct int64) (map[int64]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT card_account_id FROM card_follows WHERE account_id = ?`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out[a] = true
	}
	return out, rows.Err()
}

// Followers: the accounts that follow owner. For telling them only; never
// shown to anyone.
func (s *Store) Followers(ctx context.Context, o FollowOwner) []int64 {
	q, id := `SELECT account_id FROM band_follows WHERE workspace_id = ?`, o.Band
	if o.Card != 0 {
		q, id = `SELECT account_id FROM card_follows WHERE card_account_id = ?`, o.Card
	}
	rows, err := s.DB.QueryContext(ctx, q, id)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var a int64
		rows.Scan(&a)
		out = append(out, a)
	}
	return out
}

// ReleaseShownTo: may account acct (tier: its tier in the release's band,
// "" for none) see live release x now? The rule of the release page
// with a source that is still available and the song declaration
// checked at playback.
func (s *Store) ReleaseShownTo(ctx context.Context, acct int64, tier string, x Release) bool {
	if x.ReleaseAt != 0 && !(x.Account != 0 && x.Account == acct || x.Band != 0 && tier == TierLid) {
		return false
	}
	if x.Account != 0 {
		return s.cardReleaseReady(ctx, x) && x.State == "live" && !x.ModHidden &&
			(x.OwnWork || x.Audience == AudScene && s.ReleaseCoversOn(ctx)) && s.CardChannelVisible(ctx, acct, x.Account)
	}
	if x.State != "live" || x.ModHidden || x.Recording == 0 && x.MediaID == 0 {
		return false
	}
	if x.MediaID != 0 {
		_, err := s.ReleaseVideo(ctx, x)
		return err == nil && s.ReleaseInAudience(ctx, acct, tier, x, x.OwnWork)
	}
	rec, err := s.Recording(ctx, x.Band, x.Recording)
	if err != nil || !rec.ReleaseSource() {
		return false
	}
	return s.ReleaseInAudience(ctx, acct, tier, x, s.ReleaseOwnWork(ctx, x, rec))
}

// TellFollower records that owner released something follower acct may
// see: one notice per owner per day. A second item that day updates the
// row (count, the latest title and release) and makes it unread again; it
// keeps its id, so a push or mail already sent for it is not sent again.
// A live première gets one independent row per release, including when
// the same author published something earlier that day.
// kind: release | post | live. Returns whether a notice was delivered,
// including a release added to an earlier notice on the same day.
func (s *Store) TellFollower(ctx context.Context, acct int64, o FollowOwner, kind string, release int64, title string, now time.Time) bool {
	day := now.Format(time.DateOnly)
	if kind == "live" {
		if release == 0 {
			return false
		}
		res, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id,kind,band_name,day,what,count,created_at,workspace_id,owner_account,release_id)
        VALUES (?,'live',?,?,?,1,?,?,?,?) ON CONFLICT DO NOTHING`, acct, o.Name, day, title, now.UnixMilli(), nullable(o.Band), nullable(o.Card), release)
		if err != nil {
			return false
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return false
		}
		s.noticed(acct, 0, 0)
		return true
	}
	owner := `workspace_id = ?`
	ref := o.Band
	if o.Card != 0 {
		owner, ref = `owner_account = ?`, o.Card
	}
	var id int64
	var detail string
	err := s.DB.QueryRowContext(ctx, `SELECT id, detail FROM scene_notices WHERE account_id = ? AND kind = ? AND day = ? AND `+owner, acct, kind, day, ref).Scan(&id, &detail)
	var items []int64 // the releases the row tells of (detail), so a withdrawn one drops out
	json.Unmarshal([]byte(detail), &items)
	if release != 0 {
		if slices.Contains(items, release) {
			return false
		}
		items = append(items, release)
	}
	b, _ := json.Marshal(items)
	if err == nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE scene_notices SET count = count + 1, what = ?, band_name = ?, release_id = ?, detail = ?, created_at = ?, read_at = NULL WHERE id = ?`,
			title, o.Name, nullable(release), string(b), now.UnixMilli(), id); err == nil {
			s.noticed(acct, 0, 0)
			return true
		}
		return false
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return false
	}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, band_name, day, what, count, created_at, workspace_id, owner_account, release_id, detail) VALUES (?,?,?,?,?,1,?,?,?,?,?)`,
		acct, kind, o.Name, day, title, now.UnixMilli(), nullable(o.Band), nullable(o.Card), nullable(release), string(b)); err != nil {
		return false
	}
	s.noticed(acct, 0, 0)
	return true
}

// FollowLine is one line of "Nieuw van wie je volgt" in the weekly digest:
// the owner and the title, nothing else (no numbers).
type FollowLine struct {
	Owner string `json:"owner"`
	Title string `json:"title"`
	Page  string `json:"page"`
}

// digestMax: at most this many lines of "Nieuw van wie je volgt".
const digestMax = 5

// followedSince: what the bands and musicians acct follows released since
// `since` (unix ms) that acct may see, newest first: at most digestMax
// lines and the total.
func (s *Store) followedSince(ctx context.Context, acct int64, since int64) ([]FollowLine, int) {
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return nil, 0
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+releaseCols+`, coalesce(w.name,c.name),coalesce(c.id,0) FROM releases x
    LEFT JOIN workspaces w ON w.id=x.workspace_id LEFT JOIN musician_cards c ON c.account_id=x.account_id
    WHERE (x.workspace_id IN (SELECT workspace_id FROM band_follows WHERE account_id=? AND (via='self' OR created_at<=x.created_at)) OR
    x.account_id IN (SELECT card_account_id FROM card_follows WHERE account_id=?))
    AND x.release_at IS NULL AND x.state = 'live' AND x.created_at > ? ORDER BY x.created_at DESC, x.id DESC LIMIT 200`, acct, acct, since)
	if err != nil {
		return nil, 0
	}
	type item struct {
		x    Release
		name string
		card int64
	}
	var items []item
	for rows.Next() {
		var it item
		x, err := scanRelease(rows, &it.name, &it.card)
		if err != nil {
			break
		}
		it.x = x
		items = append(items, it)
	}
	rows.Close()
	var out []FollowLine
	n := 0
	for _, it := range items {
		tier := tiers[it.x.Band]
		if Full(tier) || !s.ReleaseShownTo(ctx, acct, tier, it.x) { // your own band's releases are not news to you
			continue
		}
		n++
		if len(out) < digestMax {
			page := "/scene/bands/" + strconv.FormatInt(it.x.Band, 10)
			if it.card != 0 {
				page = "/scene/muzikanten/" + strconv.FormatInt(it.card, 10)
			}
			out = append(out, FollowLine{Owner: it.name, Title: it.x.Title,
				Page: page + "/r/" + strconv.FormatInt(it.x.ID, 10)})
		}
	}
	return out, n
}

// liveReleases: of the releases ids (a follow notice's detail), the live
// ones a moderator did not hide, newest first: their count and the latest
// one's id and title.
func (s *Store) liveReleases(ctx context.Context, acct, band int64, detail string) (n int, latest int64, title string) {
	var ids []int64
	if json.Unmarshal([]byte(detail), &ids) != nil {
		return
	}
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return
	}
	for _, id := range ids {
		x, err := s.ReleaseByID(ctx, id)
		if err == nil && x.Band == band && s.ReleaseShownTo(ctx, acct, tiers[band], x) {
			latest, title = x.ID, x.Title
			n++
		}
	}
	return
}

func digestDetail(lines []FollowLine) string {
	if len(lines) == 0 {
		return ""
	}
	b, _ := json.Marshal(lines)
	return string(b)
}
