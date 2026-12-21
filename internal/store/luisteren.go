package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

func ValidReleaseKind(kind string) bool {
	return kind == "" || kind == "demo" || kind == "live" || kind == "studio"
}

func (s *Store) ReleaseSaved(ctx context.Context, acct, id int64) bool {
	var yes bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM release_saves WHERE account_id=? AND release_id=?)`, acct, id).Scan(&yes)
	return yes
}

// Saving does not subscribe or notify anyone. A listener can always forget a
// release, even if the band has since changed the audience.
func (s *Store) SaveRelease(ctx context.Context, acct, id int64, on bool) error {
	if !on {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM release_saves WHERE account_id=? AND release_id=?`, acct, id)
		return err
	}
	x, err := s.ReleaseByID(ctx, id)
	if err != nil {
		return err
	}
	tiers, err := s.AccountTiers(ctx, acct)
	if err != nil {
		return err
	}
	if !s.ReleaseShownTo(ctx, acct, tiers[x.Band], x) {
		return ErrNotFound
	}
	_, err = s.DB.ExecContext(ctx, `INSERT OR IGNORE INTO release_saves(account_id,release_id,saved_at) SELECT ?,id,? FROM releases WHERE id=? AND state='live'`, acct, nowMS(), id)
	return err
}

// FeedCandidate never leaves the server. Candidate selection happens before
// checking the current take, audience and blocks, just as on the band's page.
type FeedCandidate struct {
	Release          Release
	Owner, Region    string
	Genres           []string
	At               int64
	Saved, Following bool
}

const FeedBatch = 48

func (s *Store) ListeningCandidates(ctx context.Context, acct int64, part, kind string, before, id int64) ([]FeedCandidate, error) {
	stamp, filter, join := "x.created_at", "", ""
	switch part {
	case "volg":
		// Merge repeated tips and direct follows into one queue entry. The
		// latest tip sorts the release, keeping the two-part cursor stable.
		join = ` LEFT JOIN (
          SELECT release_id,max(created_at) AS tip_at FROM release_recs
          WHERE workspace_id IN (SELECT workspace_id FROM band_follows WHERE account_id=?1)
             OR account_id IN (SELECT card_account_id FROM card_follows WHERE account_id=?1)
          GROUP BY release_id
        ) tips ON tips.release_id=x.id `
		stamp = "max(x.created_at,coalesce(tips.tip_at,0))"
		filter = " AND (f.workspace_id IS NOT NULL OR cf.card_account_id IS NOT NULL OR tips.release_id IS NOT NULL)"
	case "nieuw":
	case "offline":
		stamp = "l.saved_at"
		filter = " AND l.offline=1"
	case "lijst":
		stamp = "l.saved_at"
		filter = " AND l.release_id IS NOT NULL"
	case "eigen":
		filter = ` AND (x.account_id=?1 OR EXISTS(SELECT 1 FROM members m WHERE m.workspace_id=x.workspace_id AND m.account_id=?1 AND m.removed_at IS NULL AND m.tier='lid'))`
	default:
		return nil, ErrBadChoice
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+releaseCols+`,coalesce(w.name,c.name,''),coalesce(p.region,c.region,''),coalesce(p.genres_json,c.genres_json,'[]'),`+stamp+`,
  l.release_id IS NOT NULL, f.workspace_id IS NOT NULL OR cf.card_account_id IS NOT NULL
  FROM releases x
  LEFT JOIN workspaces w ON w.id=x.workspace_id
  LEFT JOIN band_pages p ON p.workspace_id=x.workspace_id
  LEFT JOIN musician_cards c ON c.account_id=x.account_id
  LEFT JOIN release_saves l ON l.release_id=x.id AND l.account_id=?1
  LEFT JOIN band_follows f ON f.workspace_id=x.workspace_id AND f.account_id=?1
  LEFT JOIN card_follows cf ON cf.card_account_id=x.account_id AND cf.account_id=?1
  `+join+` WHERE x.release_at IS NULL AND x.state='live' AND x.mod_hidden=0 AND (?2='' OR x.kind=?2)
  AND (?3=0 OR (`+stamp+`,x.id)<(?3,?4))`+filter+`
  ORDER BY `+stamp+` DESC,x.id DESC LIMIT ?5`, acct, kind, before, id, FeedBatch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FeedCandidate
	for rows.Next() {
		var it FeedCandidate
		var genres string
		x, err := scanRelease(rows, &it.Owner, &it.Region, &genres, &it.At, &it.Saved, &it.Following)
		if err != nil {
			return nil, err
		}
		it.Release = x
		json.Unmarshal([]byte(genres), &it.Genres)
		out = append(out, it)
	}
	return out, rows.Err()
}

func (s *Store) ListeningRegions(ctx context.Context, acct int64) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT region FROM musician_cards WHERE account_id=?1 AND region!=''
 UNION SELECT region FROM band_pages p JOIN members m ON m.workspace_id=p.workspace_id WHERE m.account_id=?1 AND m.tier IN ('lid','invaller') AND m.removed_at IS NULL AND p.region!=''`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		out = append(out, name)
	}
	return out, rows.Err()
}

// SetOfflineRelease updates an existing save. The caller verifies the current
// audience, including moderation and the underlying take, before enabling.
func (s *Store) SetOfflineRelease(ctx context.Context, acct, id int64, on bool) (int64, error) {
	var saved int64
	err := s.DB.QueryRowContext(ctx, `UPDATE release_saves SET offline=? WHERE account_id=? AND release_id=? RETURNING saved_at`, on, acct, id).Scan(&saved)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return saved, err
}

func (s *Store) OfflineRelease(ctx context.Context, acct, id int64) (int64, error) {
	var saved int64
	err := s.DB.QueryRowContext(ctx, `SELECT saved_at FROM release_saves WHERE account_id=? AND release_id=? AND offline=1`, acct, id).Scan(&saved)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return saved, err
}
