package store

import (
	"context"
	"database/sql"
	"strconv"
)

// Frameworks gone for good (band leader's decision, 25 Dec 2026, R2-9:
// "Beheerder geeft op"). Disconnecting brings video home first, which
// needs a working tenant. When the tenant is gone for good (deleted, the
// token dead for weeks), the video that lived only there cannot come home.
// The admin then sees it per band and gives it up: the items are removed,
// recordings of livestreams still at Frameworks are given up, the video
// placement no longer points at Frameworks, each band's lids get one
// notice, and the connector is forgotten without any request to the
// tenant. Video kept here as well stays and plays from here.

// FWLost is the video one band (or, without a band, one musician) would
// lose: items whose only original is at Frameworks, and livestream
// recordings not yet fetched. No titles: the admin sees counts and size.
type FWLost struct {
	Band    int64  `json:"band,omitempty"`
	Name    string `json:"name"`
	Owner   int64  `json:"-"` // a musician's own items (no band)
	Videos  int    `json:"videos"`
	Streams int    `json:"streams"`
	Bytes   int64  `json:"bytes"`
}

// fwLostMedia: items whose only original is the Frameworks copy.
const fwLostMedia = `SELECT m.id FROM media_copies c JOIN media m ON m.id=c.media_id WHERE c.target='frameworks' AND NOT c.local_ok`

// fwLostStreams: livestream recordings still to be fetched from Frameworks.
const fwLostStreams = `archive_state IN ('fetch','placing') OR (record AND NOT trial AND seen_at>0 AND state!='ended')`

// FWLostVideo lists, per band and per musician, what giving up would lose.
func (s *Store) FWLostVideo(ctx context.Context) ([]FWLost, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT band, owner, sum(videos), sum(streams), sum(bytes) FROM (
 SELECT coalesce(m.workspace_id,0) AS band, CASE WHEN m.workspace_id IS NULL THEN coalesce(m.owner_account,m.uploader_id,0) ELSE 0 END AS owner, 1 AS videos, 0 AS streams, c.size AS bytes
  FROM media_copies c JOIN media m ON m.id=c.media_id WHERE c.target='frameworks' AND NOT c.local_ok
 UNION ALL
 SELECT coalesce(workspace_id,0), CASE WHEN workspace_id IS NULL THEN streamer ELSE 0 END, 0, 1, 0 FROM live_streams WHERE `+fwLostStreams+`
) GROUP BY band, owner ORDER BY band=0, band, owner`)
	if err != nil {
		return nil, err
	}
	var out []FWLost
	for rows.Next() {
		var l FWLost
		if err := rows.Scan(&l.Band, &l.Owner, &l.Videos, &l.Streams, &l.Bytes); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, l)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		l := &out[i]
		if l.Band != 0 {
			s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id=?`, l.Band).Scan(&l.Name)
		} else {
			// The musician's card name, else the sign-in name (accounts has no display name).
			s.DB.QueryRowContext(ctx, `SELECT coalesce((SELECT nullif(name,'') FROM musician_cards WHERE account_id=a.id), a.username) FROM accounts a WHERE a.id=?`, l.Owner).Scan(&l.Name)
		}
	}
	return out, nil
}

// FWLostItems are the items to remove before FWGiveUp (the server removes
// their files and jobs, then their rows).
func (s *Store) FWLostItems(ctx context.Context) ([]Media, error) {
	return s.mediaWhere(ctx, `m.id IN (`+fwLostMedia+`)`)
}

// FWGiveUp forgets the connector after the admin gave up the video that
// lived only at Frameworks (the items themselves are already removed). It
// refuses while Frameworks still works (a tenant that answers brings its
// video home: Loskoppelen) or the connector changed (rev). Each band in
// lost gets a notice for its lids, and each musician whose own video was
// lost one in their own bell. Returns the lids told.
func (s *Store) FWGiveUp(ctx context.Context, rev int64, lost []FWLost, a Actor) ([]int64, error) {
	var told, musicians []int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var endpoint string
		var failures int
		var cur int64
		if err := tx.QueryRowContext(ctx, `SELECT rev,endpoint,failures FROM fw_connector WHERE id=1`).Scan(&cur, &endpoint, &failures); err != nil {
			return err
		}
		if cur != rev {
			return ErrStale
		}
		if endpoint == "" || failures < 3 {
			return ErrBadChoice
		}
		var left bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(`+fwLostMedia+`)`).Scan(&left); err != nil {
			return err
		}
		if left {
			return ErrBusy
		}
		now := s.clock()
		// Recordings of livestreams still at Frameworks: given up.
		if _, err := tx.ExecContext(ctx, `UPDATE live_streams SET state='ended',stopped_at=CASE WHEN stopped_at=0 THEN ? ELSE stopped_at END WHERE state!='ended'`, now); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE live_streams SET archive_state='done',archive_error='frameworks_gone' WHERE archive_state IN ('fetch','placing')`); err != nil {
			return err
		}
		// Copies at Frameworks of items also kept here: the one here stays.
		if _, err := tx.ExecContext(ctx, `DELETE FROM media_copies WHERE target='frameworks'`); err != nil {
			return err
		}
		// Video placement no longer points at Frameworks: bands that chose
		// it follow the server again, the server follows the recordings.
		if _, err := tx.ExecContext(ctx, `DELETE FROM video_policies WHERE workspace_id<>0 AND (policy LIKE 'frameworks%' OR delivery)`); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE video_policies SET policy=CASE WHEN policy LIKE 'frameworks%' THEN 'follow' ELSE policy END, delivery=0 WHERE workspace_id=0`); err != nil {
			return err
		}
		// Nothing is left to delete at a tenant that is gone.
		if _, err := tx.ExecContext(ctx, `UPDATE fw_objects SET state='gone',due=0,issue='',changed_at=? WHERE state<>'gone'`, now); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE fw_connector SET rev=rev+1,enabled=0,disconnecting=0,endpoint='',prefix='',secret=NULL,verified=0,tier='',video_days=0,dvr_days=0,orphan_count=0,orphan_bytes=0,checked_at=0,rotated_at=0,failures=0,issue='' WHERE id=1`); err != nil {
			return err
		}
		videos, streams := 0, 0
		for _, l := range lost {
			videos += l.Videos
			streams += l.Streams
			if l.Videos+l.Streams == 0 {
				continue
			}
			what := strconv.Itoa(l.Videos) + ":" + strconv.Itoa(l.Streams)
			if l.Band == 0 {
				// A musician's own video or stream recording: their bell.
				if l.Owner == 0 {
					continue
				}
				if _, err := tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, what, count, created_at) SELECT id, 'videoweg', ?, ?, ? FROM accounts WHERE id=?`, what, l.Videos+l.Streams, nowMS(), l.Owner); err != nil {
					return err
				}
				musicians = append(musicians, l.Owner)
				continue
			}
			rows, err := tx.QueryContext(ctx, `SELECT id FROM members WHERE workspace_id=? AND removed_at IS NULL AND tier='lid'`, l.Band)
			if err != nil {
				return err
			}
			var ids []int64
			for rows.Next() {
				var id int64
				rows.Scan(&id)
				ids = append(ids, id)
			}
			rows.Close()
			for _, id := range ids {
				if _, err := tx.ExecContext(ctx, `INSERT INTO notices(member_id, kind, what, created_at) VALUES (?, 'videoweg', ?, ?)`, id, what, nowMS()); err != nil {
					return err
				}
				told = append(told, id)
			}
		}
		return s.logTx(ctx, tx, a, "frameworks", "gave up", strconv.Itoa(videos)+" videos, "+strconv.Itoa(streams)+" stream recordings")
	})
	if err == nil {
		for _, id := range told {
			s.noticed(0, id, 0)
		}
		for _, acct := range musicians {
			s.noticed(acct, 0, 0)
		}
	}
	return told, err
}
