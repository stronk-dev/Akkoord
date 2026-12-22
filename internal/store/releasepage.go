package store

import (
	"context"
	"database/sql"
	"strconv"
)

func (s *Store) ProposedBandSlug(ctx context.Context, ws int64) (string, error) {
	return proposedBandSlug(ctx, s.DB, ws)
}

func proposedBandSlug(ctx context.Context, q queryer, ws int64) (string, error) {
	var base string
	if err := q.QueryRowContext(ctx, `SELECT coalesce(slug,'band') FROM workspaces WHERE id=?`, ws).Scan(&base); err != nil {
		return "", err
	}
	if base == "" {
		base = "band"
	}
	candidate := base
	for i := 2; ; i++ {
		var used bool
		if err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_pages WHERE public_slug=? AND workspace_id<>?)`, candidate, ws).Scan(&used); err != nil {
			return "", err
		}
		if !used {
			return candidate, nil
		}
		candidate = base + "-" + strconv.Itoa(i)
	}
}

// Enable only the page the publisher saw. An existing page keeps all of
// its display choices. A brand new band page publishes no other band data.
func enableReleasePage(ctx context.Context, tx *sql.Tx, x Release) error {
	if !x.EnablePage {
		return nil
	}
	if x.Audience != AudPublic || !x.OwnWork || x.PageSlug == "" {
		return ErrBadChoice
	}
	var result sql.Result
	var err error
	if x.Account != 0 {
		result, err = tx.ExecContext(ctx, `UPDATE musician_cards SET public_on=1,public_slug=?1
   WHERE account_id=?2 AND shown AND (public_slug IS NULL OR public_slug=?1)
   AND NOT EXISTS(SELECT 1 FROM server_settings WHERE key='musician_pages' AND value='off')
   AND NOT EXISTS(SELECT 1 FROM mod_hidden WHERE kind='card' AND target_id=musician_cards.id)
   AND NOT EXISTS(SELECT 1 FROM musician_cards WHERE public_slug=?1 AND account_id<>?2)`, x.PageSlug, x.Account)
	} else {
		result, err = tx.ExecContext(ctx, `INSERT INTO band_pages(workspace_id,public_slug,public_on,public_by,public_at,updated_at,show_bio,show_links,show_logo,show_gigs,show_takes,indexable)
    SELECT w.id,?2,1,m.id,?4,?4,0,0,0,0,0,0 FROM workspaces w JOIN members m ON m.workspace_id=w.id
    LEFT JOIN plans p ON p.key=w.plan
    WHERE w.id=?1 AND m.id=?3 AND m.tier='lid' AND m.removed_at IS NULL AND coalesce(p.may_public,1)
    AND NOT EXISTS(SELECT 1 FROM mod_hidden WHERE kind='band' AND target_id=w.id)
    AND NOT EXISTS(SELECT 1 FROM band_pages WHERE public_slug=?2 AND workspace_id<>?1)
    ON CONFLICT(workspace_id) DO UPDATE SET public_slug=excluded.public_slug,public_on=1,
      public_by=CASE WHEN public_on THEN public_by ELSE excluded.public_by END,
      public_at=CASE WHEN public_on THEN public_at ELSE excluded.public_at END,updated_at=excluded.updated_at
    WHERE band_pages.public_slug IS NULL OR band_pages.public_slug=excluded.public_slug`, x.Band, x.PageSlug, x.PageMember, nowMS())
	}
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n == 0 {
		return ErrConflict
	}
	return nil
}
