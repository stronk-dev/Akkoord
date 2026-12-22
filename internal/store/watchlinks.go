package store

import (
	"context"
	"database/sql"
	"errors"
)

// WatchLink is the one shareable watch link of a night (Event) or of a
// musician card (Account, the card's owner). The key locates; it never
// grants playback on its own.
type WatchLink struct {
	Key            string
	Event, Account int64
}

func (s *Store) WatchLinkByKey(ctx context.Context, key string) (WatchLink, error) {
	v := WatchLink{Key: key}
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(event_id,0),coalesce(account_id,0) FROM watch_links WHERE key=?`, key).Scan(&v.Event, &v.Account)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return v, err
}

// NightWatchKey is the night's watch key, or "" while Live was never
// switched on for it.
func (s *Store) NightWatchKey(ctx context.Context, event int64) string {
	var key string
	_ = s.DB.QueryRowContext(ctx, `SELECT key FROM watch_links WHERE event_id=?`, event).Scan(&key)
	return key
}

// CardWatchKey is the watch key of the account's musician card, or "".
func (s *Store) CardWatchKey(ctx context.Context, account int64) string {
	var key string
	_ = s.DB.QueryRowContext(ctx, `SELECT key FROM watch_links WHERE account_id=?`, account).Scan(&key)
	return key
}

// WatchStreams lists the started, non-trial streams of a night (event) or of
// a card's home streams (account), newest first, at most a few. The caller
// repeats the audience and publication checks for each.
func (s *Store) WatchStreams(ctx context.Context, l WatchLink) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM live_streams
 WHERE NOT trial AND started_at>0 AND (?1<>0 AND event_id=?1 OR ?1=0 AND ?2<>0 AND streamer=?2 AND event_id IS NULL AND workspace_id IS NULL)
 ORDER BY id DESC LIMIT 8`, l.Event, l.Account)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// StreamPublicKey is the stream's own public key ("" when it has none).
func (s *Store) StreamPublicKey(ctx context.Context, id int64) string {
	var key sql.NullString
	_ = s.DB.QueryRowContext(ctx, `SELECT public_key FROM live_streams WHERE id=?`, id).Scan(&key)
	return key.String
}
