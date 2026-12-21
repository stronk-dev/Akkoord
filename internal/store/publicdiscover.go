package store

import (
	"context"
	"database/sql"
	"encoding/json"
)

const keyPublicDiscover = "public_discover"

func (s *Store) PublicDiscoverOn(ctx context.Context) bool {
	return s.Setting(ctx, keyPublicDiscover) == "on"
}

func (s *Store) SetPublicDiscover(ctx context.Context, a Actor, on bool) error {
	v := map[bool]string{true: "on", false: "off"}[on]
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyPublicDiscover, v); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, keyPublicDiscover, v, "")
	})
}

type DiscoverCandidate struct {
	ID, Band, Account, At int64
	Slug, Region          string
	Genres                []string
}

// DiscoverCandidates supplies stable positions in publication order. The
// server still checks both public page and release before showing any item.
func (s *Store) DiscoverCandidates(ctx context.Context, kind string, before, id int64) ([]DiscoverCandidate, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT x.id,coalesce(x.workspace_id,0),coalesce(x.account_id,0),x.created_at,coalesce(p.public_slug,c.public_slug,''),
  coalesce(p.region,c.region,''),coalesce(p.genres_json,c.genres_json,'[]')
  FROM releases x
  LEFT JOIN band_pages p ON p.workspace_id=x.workspace_id
  LEFT JOIN musician_cards c ON c.account_id=x.account_id
  WHERE x.release_at IS NULL AND x.state='live' AND x.mod_hidden=0 AND x.audience='public'
  AND (p.public_on=1 OR (c.public_on=1 AND c.shown=1))
  AND (?1='' OR x.kind=?1) AND (?2=0 OR (x.created_at,x.id)<(?2,?3))
  ORDER BY x.created_at DESC,x.id DESC LIMIT ?4`, kind, before, id, FeedBatch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DiscoverCandidate
	for rows.Next() {
		var it DiscoverCandidate
		var genres string
		if err := rows.Scan(&it.ID, &it.Band, &it.Account, &it.At, &it.Slug, &it.Region, &genres); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(genres), &it.Genres)
		out = append(out, it)
	}
	return out, rows.Err()
}
