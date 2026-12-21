package store

import (
	"context"
	"database/sql"
)

func (x Release) PremiereLive(at int64) bool {
	return x.Premiere && x.ReleaseAt == 0 && x.CreatedAt <= at && at < x.PremiereUntil
}

func (x Release) NoticeKind(at int64) string {
	if x.PremiereLive(at) {
		return "live"
	}
	return "release"
}

func (s *Store) DueReleases(ctx context.Context, at int64) ([]Release, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+releaseCols+` FROM releases x WHERE release_at<=? AND state='live' AND x.mod_hidden=0 AND NOT EXISTS (SELECT 1 FROM mod_hidden h WHERE h.kind='release' AND h.target_id=x.id) ORDER BY release_at,id LIMIT 200`, at)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Release
	for rows.Next() {
		x, err := scanRelease(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// PremiereDue is an indexed probe. Ordinary releases keep the minute sweep.
func (s *Store) PremiereDue(ctx context.Context, at int64) bool {
	var due bool
	return s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM releases WHERE premiere=1 AND release_at<=? AND state='live' AND mod_hidden=0)`, at).Scan(&due) == nil && due
}

// PublishDue moves the release to the top of the feed and creates its
// announcement and credit requests together. A concurrent edit or withdrawal
// loses nothing, and a second tick cannot announce the same release twice.
func (s *Store) PublishDue(ctx context.Context, x Release, m Member, aud string, at int64) (bool, error) {
	var notify []int64
	var published bool
	start := at
	if x.Premiere {
		start = x.ReleaseAt
	}
	err := s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `UPDATE releases SET created_at=?,updated_at=?,release_at=NULL,scheduled_post='',premiere_until=?
 WHERE id=? AND release_at=? AND release_at<=? AND updated_at=? AND state='live' AND mod_hidden=0
 AND NOT EXISTS(SELECT 1 FROM mod_hidden WHERE kind='release' AND target_id=releases.id)`, start, at, x.PremiereUntil, x.ID, x.ReleaseAt, at, x.UpdatedAt)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil || n == 0 {
			return err
		}
		published = true
		if x.ScheduledPost != "" {
			p := ChannelPostIn{Body: x.ScheduledPost, Audience: aud, Replies: x.Replies, Release: x.ID, AsBand: true}
			if x.Account != 0 {
				_, err = writeSaveCardPost(ctx, tx, x.Account, 0, p)
			} else {
				_, err = writeCreateChannelPost(ctx, tx, m, p)
			}
			if err != nil {
				return err
			}
		}
		rows, err := tx.QueryContext(ctx, `SELECT coalesce(c.id,0),coalesce(m.id,0),coalesce(c.account_id,m.account_id)
 FROM release_credits r LEFT JOIN musician_cards c ON c.id=r.card_id LEFT JOIN members m ON m.id=r.member_id
 WHERE r.release_id=? AND r.notice_id IS NULL AND r.consent_at IS NULL AND r.declined_at IS NULL
 AND (c.shown OR (m.id IS NOT NULL AND m.removed_at IS NULL))`, x.ID)
		if err != nil {
			return err
		}
		var credits []ReleaseCredit
		for rows.Next() {
			var c ReleaseCredit
			if err := rows.Scan(&c.Card, &c.Member, &c.Account); err != nil {
				rows.Close()
				return err
			}
			credits = append(credits, c)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, c := range credits {
			if err := requestCredit(ctx, tx, x.ID, c, &notify); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return false, err
	}
	for _, acct := range notify {
		s.noticed(acct, 0, 0)
	}
	return published, nil
}
