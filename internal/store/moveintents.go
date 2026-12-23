package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// After a move (V15, product/V09/design.md §7.1, §10): the new server's
// band holds what the old server's band had shared (V13 share_intents:
// kind, object, audience, settings, never a token). A lid makes each link
// again with one tap (Opnieuw delen) or drops it.

// ShareIntentDetail is what a lid picks again for a link of that kind.
type ShareIntentDetail struct {
	Times  string   `json:"times,omitempty"`
	Place  string   `json:"place,omitempty"`
	Scat   bool     `json:"scat,omitempty"`
	Show   []string `json:"show,omitempty"`
	Person int64    `json:"person,omitempty"`
	Role   string   `json:"role,omitempty"`
	Label  string   `json:"label,omitempty"`
	Term   string   `json:"term,omitempty"`
}

// ShareIntent is one link to make again.
type ShareIntent struct {
	ID       int64             `json:"id"`
	Kind     string            `json:"kind"` // song, grips, setlist, lesbrief, gigbrief, podiumplan, kijklink
	Song     int64             `json:"song,omitempty"`
	Version  int64             `json:"version,omitempty"`
	Setlist  int64             `json:"setlist,omitempty"`
	Sheet    int64             `json:"sheet,omitempty"`
	Event    int64             `json:"event,omitempty"`
	Title    string            `json:"title"` // what it is about: the song, set, grips or the night's day
	Day      string            `json:"day,omitempty"`
	For      string            `json:"for,omitempty"` // a gig brief for a member: their name
	Audience string            `json:"audience,omitempty"`
	Until    int64             `json:"until,omitempty"`
	At       int64             `json:"at"`
	Detail   ShareIntentDetail `json:"detail"`
}

const intentCols = `i.id, i.kind, coalesce(i.song_id, 0), coalesce(i.version_id, 0), coalesce(i.setlist_id, 0), coalesce(i.sheet_id, 0), coalesce(i.event_id, 0),
	coalesce(sg.title, sl.name, vs.name, ''), coalesce(ev.day, ''), i.audience, coalesce(i.until_at, 0), i.made_at, i.detail
	FROM share_intents i LEFT JOIN songs sg ON sg.id = i.song_id LEFT JOIN setlists sl ON sl.id = i.setlist_id
	LEFT JOIN voicing_sheets vs ON vs.id = i.sheet_id LEFT JOIN events ev ON ev.id = i.event_id`

func (s *Store) scanIntent(ctx context.Context, sc interface{ Scan(...any) error }) (ShareIntent, error) {
	var x ShareIntent
	var detail string
	err := sc.Scan(&x.ID, &x.Kind, &x.Song, &x.Version, &x.Setlist, &x.Sheet, &x.Event, &x.Title, &x.Day, &x.Audience, &x.Until, &x.At, &detail)
	if errors.Is(err, sql.ErrNoRows) {
		return x, ErrNotFound
	}
	if err != nil {
		return x, err
	}
	json.Unmarshal([]byte(detail), &x.Detail)
	if x.Detail.Person != 0 {
		s.DB.QueryRowContext(ctx, `SELECT display_name FROM members WHERE id = ?`, x.Detail.Person).Scan(&x.For)
	}
	return x, nil
}

// ShareIntents lists the band's links to make again (not past their end).
func (s *Store) ShareIntents(ctx context.Context, ws int64) ([]ShareIntent, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+intentCols+` WHERE i.workspace_id = ? AND (i.until_at IS NULL OR i.until_at > ?) ORDER BY i.made_at, i.id`, ws, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ShareIntent{}
	var list []ShareIntent
	for rows.Next() {
		x, err := s.scanIntent(ctx, rows)
		if err != nil {
			return nil, err
		}
		list = append(list, x)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return append(out, list...), nil
}

// ShareIntentCount: how many links wait to be made again.
func (s *Store) ShareIntentCount(ctx context.Context, ws int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM share_intents WHERE workspace_id = ? AND (until_at IS NULL OR until_at > ?)`, ws, s.clock()).Scan(&n)
	return n
}

// ShareIntent is one of the band's intents.
func (s *Store) ShareIntent(ctx context.Context, ws, id int64) (ShareIntent, error) {
	return s.scanIntent(ctx, s.DB.QueryRowContext(ctx, `SELECT `+intentCols+` WHERE i.workspace_id = ? AND i.id = ? AND (i.until_at IS NULL OR i.until_at > ?)`, ws, id, s.clock()))
}

// DropShareIntent: made again, or not needed any more.
func (s *Store) DropShareIntent(ctx context.Context, ws, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM share_intents WHERE workspace_id = ? AND id = ?`, ws, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// LatestBandMove is the band's newest move on this server (either role).
func (s *Store) LatestBandMove(ctx context.Context, ws int64) (BandMoveRec, error) {
	return scanBandMove(s.DB.QueryRowContext(ctx, `SELECT `+bandMoveCols+` FROM band_moves WHERE workspace_id = ? ORDER BY id DESC LIMIT 1`, ws))
}

// LogMove writes a move step to the audit log.
func (s *Store) LogMove(ctx context.Context, a Actor, action, target, detail string) {
	s.logTx(ctx, nil, a, action, target, detail)
}

// CarryOn counts the band's members who take their own things along (V14).
func (s *Store) CarryOn(ctx context.Context, ws int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM members WHERE workspace_id = ? AND removed_at IS NULL AND carry_own_at IS NOT NULL`, ws).Scan(&n)
	return n
}

// MovedOwn: for a former member's Verhuisd page, how many of their own
// private recordings stay on this server and until when (0, 0 once the
// band's rows are gone).
func (s *Store) MovedOwn(ctx context.Context, move string, account int64) (own int, until int64) {
	var ws, released int64
	var wipeNow bool
	if s.DB.QueryRowContext(ctx, `SELECT coalesce(workspace_id, 0), coalesce(released_at, 0), wipe_now FROM band_moves WHERE move = ? AND role = 'source' AND state = 'released'`, move).
		Scan(&ws, &released, &wipeNow) != nil || ws == 0 || wipeNow {
		return 0, 0
	}
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM recordings r JOIN members m ON m.id = r.uploaded_by
		WHERE r.workspace_id = ? AND m.account_id = ? AND r.visibility = 'private' AND r.parent_id IS NULL AND r.state != 'uploading'`, ws, account).Scan(&own)
	return own, released + int64(MoveWipeAfter/time.Second)
}
