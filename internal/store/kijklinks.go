package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
)

// A Kijklink is an unlisted audience for one night (Event) or one home
// stream (Stream): whoever has the link watches as a viewer without an
// account (I12). The token is shown once; only its hash is kept.
type Kijklink struct {
	ID, Event, Stream, MadeBy int64
	Label, Term, Day, By      string
	Until, Created, Revoked   int64
}

// Active: not revoked and before its date.
func (k Kijklink) Active(now int64) bool { return k.Revoked == 0 && now < k.Until }

// KijkTerms are the three choices: after the night, 7 days, 30 days.
var KijkTerms = map[string]bool{"night": true, "7d": true, "30d": true}

func kijkHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// MakeKijklink stores a new link for a night (day from the event) or a
// home stream (day: today, local) and returns its token, shown only once.
func (s *Store) MakeKijklink(ctx context.Context, k Kijklink) (Kijklink, string, error) {
	if !KijkTerms[k.Term] || k.Label == "" || (k.Event == 0) == (k.Stream == 0) {
		return k, "", ErrBadChoice
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return k, "", err
	}
	token := hex.EncodeToString(raw)
	k.Created = s.clock()
	day := `(SELECT day FROM events WHERE id=?1)`
	if k.Stream != 0 {
		day = `date(?5,'unixepoch','localtime')`
	}
	err := s.DB.QueryRowContext(ctx, `INSERT INTO kijklinks(event_id,stream_id,made_by,label,term,token_hash,day,until_at,created_at)
 SELECT `+nullIf("?1")+`,`+nullIf("?2")+`,?6,?7,?3,?8,d,`+kijkUntilOf("d")+`,?5 FROM (SELECT `+day+` d) WHERE d IS NOT NULL
 RETURNING id,day,until_at`, k.Event, k.Stream, k.Term, nil, k.Created, nullable(k.MadeBy), k.Label, kijkHash(token)).Scan(&k.ID, &k.Day, &k.Until)
	if errors.Is(err, sql.ErrNoRows) {
		return k, "", ErrNotFound
	}
	return k, token, err
}

func nullIf(p string) string { return "CASE WHEN " + p + "=0 THEN NULL ELSE " + p + " END" }

func kijkUntilOf(day string) string {
	return `CASE ?3 WHEN 'night' THEN unixepoch(` + day + `,'+1 day','+6 hours','utc')
 WHEN '7d' THEN unixepoch(` + day + `,'+8 days','utc') ELSE unixepoch(` + day + `,'+31 days','utc') END`
}

const kijkCols = `k.id,coalesce(k.event_id,0),coalesce(k.stream_id,0),coalesce(k.made_by,0),k.label,k.term,k.day,k.until_at,k.created_at,coalesce(k.revoked_at,0),
 coalesce((SELECT m.display_name FROM members m JOIN events e ON e.id=k.event_id
  WHERE m.account_id=k.made_by AND m.workspace_id=e.workspace_id ORDER BY m.removed_at IS NULL DESC,m.id LIMIT 1),'')`

func scanKijk(row interface{ Scan(...any) error }) (Kijklink, error) {
	var k Kijklink
	err := row.Scan(&k.ID, &k.Event, &k.Stream, &k.MadeBy, &k.Label, &k.Term, &k.Day, &k.Until, &k.Created, &k.Revoked, &k.By)
	return k, err
}

// KijklinkByToken: the link behind a token, revoked or expired included
// (the page then says it no longer works).
func (s *Store) KijklinkByToken(ctx context.Context, token string) (Kijklink, error) {
	if len(token) != 32 {
		return Kijklink{}, ErrNotFound
	}
	if _, err := hex.DecodeString(token); err != nil {
		return Kijklink{}, ErrNotFound
	}
	k, err := scanKijk(s.DB.QueryRowContext(ctx, `SELECT `+kijkCols+` FROM kijklinks k WHERE k.token_hash=?`, kijkHash(token)))
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return k, err
}

// Kijklinks lists a night's (event) or a home stream's links that still
// work, oldest first. Revoked and expired links drop out of the list.
func (s *Store) Kijklinks(ctx context.Context, event, stream int64) ([]Kijklink, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+kijkCols+` FROM kijklinks k
 WHERE (?1<>0 AND k.event_id=?1 OR ?2<>0 AND k.stream_id=?2) AND k.revoked_at IS NULL AND k.until_at>?3 ORDER BY k.id`, event, stream, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Kijklink{}
	for rows.Next() {
		k, err := scanKijk(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

// RevokeKijklink ends one link of this night or home stream at once.
func (s *Store) RevokeKijklink(ctx context.Context, event, stream, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE kijklinks SET revoked_at=?4 WHERE id=?3 AND revoked_at IS NULL
 AND (?1<>0 AND event_id=?1 OR ?2<>0 AND stream_id=?2)`, event, stream, id, s.clock())
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return ErrNotFound
	}
	return nil
}

// KijkHold: the latest end of a link of this stream (by its night or by
// itself) that lets its holders watch back, or 0. A link "na de avond"
// never holds a recording.
func (s *Store) KijkHold(ctx context.Context, stream int64) int64 {
	var until int64
	_ = s.DB.QueryRowContext(ctx, `SELECT coalesce(max(k.until_at),0) FROM kijklinks k JOIN live_streams l ON l.id=?1
 WHERE (k.event_id=l.event_id OR k.stream_id=l.id) AND k.revoked_at IS NULL AND k.term<>'night' AND k.until_at>?2`, stream, s.clock()).Scan(&until)
	return until
}

// kijkHeld is the SQL test that a stream's recording is still held for a
// kijklink (?n: the stream id, ?m: now).
func kijkHeld(stream, now string) string {
	return `EXISTS(SELECT 1 FROM kijklinks k JOIN live_streams kl ON kl.id=` + stream + ` WHERE (k.event_id=kl.event_id OR k.stream_id=kl.id)
 AND k.revoked_at IS NULL AND k.term<>'night' AND k.until_at>` + now + `)`
}

// ReleaseKijkHolds deletes the recordings that were kept only for kijklinks
// once none of those links works any more: the stream had no replay of its
// own and its archive is in place.
func (s *Store) ReleaseKijkHolds(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE fw_objects SET state='deleting',due=0 WHERE state='ready' AND kind='dvr'
 AND id IN (SELECT r.object_id FROM live_recordings r JOIN live_streams l ON l.id=r.stream_id
  WHERE l.replay='none' AND l.archive_state='done' AND l.state='ended'
  AND EXISTS(SELECT 1 FROM kijklinks k WHERE k.event_id=l.event_id OR k.stream_id=l.id)
  AND NOT `+kijkHeld("l.id", "?1")+`)`, s.clock())
	return err
}

// KijkCount: how many links of this night or home stream work now.
func (s *Store) KijkCount(ctx context.Context, event, stream int64) int {
	var n int
	_ = s.DB.QueryRowContext(ctx, `SELECT count(*) FROM kijklinks WHERE (?1<>0 AND event_id=?1 OR ?2<>0 AND stream_id=?2) AND revoked_at IS NULL AND until_at>?3`, event, stream, s.clock()).Scan(&n)
	return n
}
