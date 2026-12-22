package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
)

// Web Push subscriptions (DESIGN §10.8): a browser on one device of a person
// asked to get some kinds of notices while Akkoord is closed. Off by default;
// the admin can switch push off for the whole server ("push" = "off" in
// server_settings), after which only notifications in an open tab remain.

// PushKinds are the categories a device can switch on. Never moment cards,
// digests or anything promotional: no notice kind maps to those.
// "beheer" is the operator's notices (opsnotices.go): only admins get any.
// "mededeling" is a Mededeling for the band (announce.go).
// "datum" is a date ask, Kun je? (E13): on by default, the rest of the
// reminders (votes) stay off.
var PushKinds = []string{"talk", "mededeling", "requests", "events", "datum", "wbw", "reminders", "volgen", "beheer"}

const keyPush, keyVAPID = "push", "vapid_key"

// PushSub is one device's subscription.
type PushSub struct {
	ID       int64    `json:"id"`
	Device   string   `json:"device"`  // the session's coarse label ("Firefox op Android")
	Service  string   `json:"service"` // the push service, by its maker
	Kinds    []string `json:"kinds"`
	Created  int64    `json:"created_at"` // unix ms
	LastOK   int64    `json:"last_ok_at,omitempty"`
	This     bool     `json:"this,omitempty"` // the device asking
	Endpoint string   `json:"-"`
	P256dh   []byte   `json:"-"`
	Auth     []byte   `json:"-"`
	Session  []byte   `json:"-"` // the session's token hash
	Account  int64    `json:"-"`
	Resume   bool     `json:"-"` // the person explicitly switched notifications on
}

// PushService names a push endpoint's service for people ("Google").
func PushService(endpoint string) string {
	h := endpoint
	if i := strings.Index(h, "://"); i >= 0 {
		h = h[i+3:]
	}
	if i := strings.IndexAny(h, "/:"); i >= 0 {
		h = h[:i]
	}
	switch {
	case h == "fcm.googleapis.com" || strings.HasSuffix(h, ".googleapis.com"):
		return "Google"
	case strings.HasSuffix(h, "mozilla.com"):
		return "Mozilla"
	case strings.HasSuffix(h, "push.apple.com"):
		return "Apple"
	case strings.HasSuffix(h, "notify.windows.com"):
		return "Microsoft"
	}
	return h
}

// CleanKinds keeps the known kinds, in order, without repeats.
func CleanKinds(in []string) []string {
	want := map[string]bool{}
	for _, k := range in {
		want[k] = true
	}
	out := []string{}
	for _, k := range PushKinds {
		if want[k] {
			out = append(out, k)
		}
	}
	return out
}

// PushOff: the admin switched push off for the server.
func (s *Store) PushOff(ctx context.Context) bool { return s.Setting(ctx, keyPush) == "off" }

// SetPush switches server-wide push on or off (audit log "push"). Off also
// drops every subscription: nothing would be sent to them any more.
func (s *Store) SetPush(ctx context.Context, a Actor, on bool) error {
	v := map[bool]string{true: "on", false: "off"}[on]
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyPush, v); err != nil {
			return err
		}
		if !on {
			if _, err := tx.ExecContext(ctx, `DELETE FROM push_subscriptions`); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "push", v, "")
	})
}

// VAPIDKey returns the server's VAPID private key (hex), making it with gen
// on first use. Kept in server_settings: whoever holds the database holds it.
func (s *Store) VAPIDKey(ctx context.Context, gen func() []byte) ([]byte, error) {
	if v := s.Setting(ctx, keyVAPID); v != "" {
		return hex.DecodeString(v)
	}
	s.DB.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`, keyVAPID, hex.EncodeToString(gen()))
	v := s.Setting(ctx, keyVAPID)
	if v == "" {
		return nil, errors.New("vapid key not stored")
	}
	return hex.DecodeString(v)
}

// SavePushSub stores (or updates, by endpoint) the subscription of the
// device with session token, for its account. The first subscription of a
// person starts their push watermark at their newest notices, so nothing
// old is sent.
func (s *Store) SavePushSub(ctx context.Context, acct int64, token, device string, p PushSub) (int64, error) {
	return s.savePushSub(ctx, acct, HashToken(token), device, p)
}

func (s *Store) savePushSub(ctx context.Context, acct int64, session []byte, device string, p PushSub) (int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if p.Resume {
		if _, err := tx.ExecContext(ctx, `UPDATE sessions SET push_paused=0 WHERE token_hash=? AND account_id=?`, session, acct); err != nil {
			return 0, err
		}
	} else {
		var paused bool
		if err := tx.QueryRowContext(ctx, `SELECT push_paused FROM sessions WHERE token_hash=? AND account_id=?`, session, acct).Scan(&paused); err != nil {
			return 0, err
		}
		if paused {
			return 0, ErrConflict
		}
	}
	var had bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE account_id = ?)`, acct).Scan(&had)
	// An endpoint belongs to one browser profile: whoever signs in there now owns it.
	var id int64
	err = tx.QueryRowContext(ctx, `INSERT INTO push_subscriptions(account_id, session_hash, endpoint, p256dh, auth, kinds, device, created_at)
		VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET account_id = excluded.account_id, session_hash = excluded.session_hash,
		p256dh = excluded.p256dh, auth = excluded.auth, kinds = excluded.kinds, device = excluded.device, fails = 0
		RETURNING id`, acct, session, p.Endpoint, p.P256dh, p.Auth, strings.Join(CleanKinds(p.Kinds), ","), device, nowMS()).Scan(&id)
	if err != nil {
		return 0, err
	}
	// One subscription per device session: an older one of this device goes.
	if _, err := tx.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE session_hash = ? AND id != ?`, session, id); err != nil {
		return 0, err
	}
	if !had {
		if _, err := tx.ExecContext(ctx, `INSERT INTO push_marks(account_id, band_mark, scene_mark) VALUES (?,
			coalesce((SELECT max(id) FROM notices WHERE member_id IN (SELECT id FROM members WHERE account_id = ?)), 0),
			coalesce((SELECT max(id) FROM scene_notices WHERE account_id = ?), 0))
			ON CONFLICT(account_id) DO UPDATE SET band_mark = excluded.band_mark, scene_mark = excluded.scene_mark`, acct, acct, acct); err != nil {
			return 0, err
		}
	}
	return id, tx.Commit()
}

// PushPaused distinguishes a remote stop from an expired subscription.
func (s *Store) PushPaused(ctx context.Context, acct int64, token string) bool {
	var paused bool
	s.DB.QueryRowContext(ctx, `SELECT push_paused FROM sessions WHERE account_id=? AND token_hash=?`, acct, HashToken(token)).Scan(&paused)
	return paused
}

// DeletePushSub removes one of acct's subscriptions: by id, or (id 0) the
// one of the device with session token.
func (s *Store) DeletePushSub(ctx context.Context, acct, id int64, token string) error {
	if id != 0 {
		return s.tx(ctx, func(tx *sql.Tx) error {
			if _, err := tx.ExecContext(ctx, `UPDATE sessions SET push_paused=1 WHERE account_id=? AND token_hash=(SELECT session_hash FROM push_subscriptions WHERE account_id=? AND id=?)`, acct, acct, id); err != nil {
				return err
			}
			return affected(tx.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE account_id = ? AND id = ?`, acct, id))
		})
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE account_id = ? AND session_hash = ?`, acct, HashToken(token))
	return err
}

// DropPushEndpoint removes a subscription the push service says is gone (404/410).
func (s *Store) DropPushEndpoint(ctx context.Context, endpoint string) {
	s.DB.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint = ?`, endpoint)
}

// PushDelivered records the push service's answer for a subscription.
func (s *Store) PushDelivered(ctx context.Context, id int64, ok bool) {
	if ok {
		s.DB.ExecContext(ctx, `UPDATE push_subscriptions SET last_ok_at = ?, fails = 0 WHERE id = ?`, nowMS(), id)
		return
	}
	// Twenty failures in a row and nothing since: the subscription is dead.
	s.DB.ExecContext(ctx, `UPDATE push_subscriptions SET fails = fails + 1 WHERE id = ?`, id)
	s.DB.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE id = ? AND fails >= 20`, id)
}

// PushSubs lists acct's subscriptions; token marks the asking device's.
func (s *Store) PushSubs(ctx context.Context, acct int64, token string) ([]PushSub, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, device, endpoint, kinds, created_at, coalesce(last_ok_at, 0), p256dh, auth, session_hash
		FROM push_subscriptions WHERE account_id = ? ORDER BY id`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	me := HashToken(token)
	out := []PushSub{}
	for rows.Next() {
		var p PushSub
		var kinds string
		if err := rows.Scan(&p.ID, &p.Device, &p.Endpoint, &kinds, &p.Created, &p.LastOK, &p.P256dh, &p.Auth, &p.Session); err != nil {
			return nil, err
		}
		p.Account = acct
		p.Service = PushService(p.Endpoint)
		p.Kinds = CleanKinds(strings.Split(kinds, ","))
		p.This = token != "" && string(p.Session) == string(me)
		out = append(out, p)
	}
	return out, rows.Err()
}

// PushMarks: the newest band and scene notice ids already considered for push.
func (s *Store) PushMarks(ctx context.Context, acct int64) (band, scene int64) {
	s.DB.QueryRowContext(ctx, `SELECT band_mark, scene_mark FROM push_marks WHERE account_id = ?`, acct).Scan(&band, &scene)
	return
}

// SetPushMarks moves the watermarks forward (never back).
func (s *Store) SetPushMarks(ctx context.Context, acct, band, scene int64) {
	s.DB.ExecContext(ctx, `INSERT INTO push_marks(account_id, band_mark, scene_mark) VALUES (?,?,?)
		ON CONFLICT(account_id) DO UPDATE SET band_mark = max(band_mark, excluded.band_mark), scene_mark = max(scene_mark, excluded.scene_mark)`, acct, band, scene)
}

// BandAccounts: the people of band ws (a notice to its lids: the dispatcher re-reads each list).
func (s *Store) BandAccounts(ctx context.Context, ws int64) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT account_id FROM members WHERE workspace_id = ? AND removed_at IS NULL AND account_id IS NOT NULL`, ws)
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

// MemberAccount: the person behind a member (0: none).
func (s *Store) MemberAccount(ctx context.Context, member int64) int64 {
	var a sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT account_id FROM members WHERE id = ?`, member).Scan(&a)
	return a.Int64
}
