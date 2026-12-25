package store

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

// E-mail (DESIGN §10.15): one address per person, verified by a link,
// opt-in per use. The relay settings are the server's (server/mail.go);
// here are the addresses, single-use links, watermarks and the send log.

// keyMail is the main switch ("off": nothing is sent), keyMailSecret the
// key of the address lookups.
const keyMail, keyMailSecret = "mail", "mail_secret"

// ErrMailTaken: the address is verified on another account.
var ErrMailTaken = errors.New("address belongs to another account")

// MailAddr is a person's address as the server uses it.
type MailAddr struct {
	Account  int64
	Address  string
	Lookup   []byte
	Verified int64 // unix s, 0: waiting for the link
	Added    int64
	Kinds    []string
	Digest   bool
	Failures int
}

// MailOff: the admin switched mail off for the server.
func (s *Store) MailOff(ctx context.Context) bool { return s.Setting(ctx, keyMail) == "off" }

// SetMail switches server-wide mail on or off (audit log "mail"). Off keeps
// the addresses and choices; nothing is sent and recovery mails stop.
func (s *Store) SetMail(ctx context.Context, a Actor, on bool) error {
	v := map[bool]string{true: "on", false: "off"}[on]
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyMail, v); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "mail", v, "")
	})
}

// MailSecret is the server's key for address lookups (made on first use).
func (s *Store) MailSecret(ctx context.Context) []byte {
	if v := s.Setting(ctx, keyMailSecret); v != "" {
		if b, err := hex.DecodeString(v); err == nil {
			return b
		}
	}
	b := make([]byte, 32)
	rand.Read(b)
	s.DB.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`, keyMailSecret, hex.EncodeToString(b))
	out, _ := hex.DecodeString(s.Setting(ctx, keyMailSecret))
	return out
}

// MailLookup: the HMAC of the lower-cased address.
func (s *Store) MailLookup(ctx context.Context, address string) []byte {
	m := hmac.New(sha256.New, s.MailSecret(ctx))
	m.Write([]byte("address:" + strings.ToLower(strings.TrimSpace(address))))
	return m.Sum(nil)
}

// MailMAC signs a value with the mail secret (stateless unsubscribe links).
func (s *Store) MailMAC(ctx context.Context, v string) []byte {
	m := hmac.New(sha256.New, s.MailSecret(ctx))
	m.Write([]byte(v))
	return m.Sum(nil)
}

func scanMailAddr(sc interface{ Scan(...any) error }) (MailAddr, error) {
	var a MailAddr
	var kinds string
	var ver sql.NullInt64
	err := sc.Scan(&a.Account, &a.Address, &a.Lookup, &ver, &a.Added, &kinds, &a.Digest, &a.Failures)
	a.Verified = ver.Int64
	a.Kinds = CleanKinds(strings.Split(kinds, ","))
	return a, err
}

const mailCols = `account_id, address, lookup, verified_at, added_at, kinds, digest, failures`

// MailAddress: the person's address (ok false: none).
func (s *Store) MailAddress(ctx context.Context, acct int64) (MailAddr, bool) {
	a, err := scanMailAddr(s.DB.QueryRowContext(ctx, `SELECT `+mailCols+` FROM mail_addresses WHERE account_id = ?`, acct))
	return a, err == nil
}

// MailAccount: the account whose verified address has this lookup (0: none).
func (s *Store) MailAccount(ctx context.Context, lookup []byte) int64 {
	var acct int64
	s.DB.QueryRowContext(ctx, `SELECT m.account_id FROM mail_addresses m JOIN accounts a ON a.id = m.account_id
		WHERE m.lookup = ? AND m.verified_at IS NOT NULL AND a.deleted_at IS NULL`, lookup).Scan(&acct)
	return acct
}

// SetMailAddress stores a new, unverified address for acct (replacing any
// other) and drops its pending links. taken: the address is verified on
// another account; the caller answers the same either way.
func (s *Store) SetMailAddress(ctx context.Context, acct int64, address string) (lookup []byte, taken bool, err error) {
	lookup = s.MailLookup(ctx, address)
	other := s.MailAccount(ctx, lookup)
	taken = other != 0 && other != acct
	err = s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM mail_tokens WHERE account_id = ?`, acct); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO mail_addresses(account_id, address, lookup, verified_at, added_at, kinds) VALUES (?,?,?,NULL,?,'requests,events,datum')
			ON CONFLICT(account_id) DO UPDATE SET address = excluded.address, lookup = excluded.lookup, verified_at = NULL, added_at = excluded.added_at, failures = 0`,
			acct, address, lookup, now())
		return err
	})
	return lookup, taken, err
}

// RemoveMailAddress deletes the person's address and its links.
func (s *Store) RemoveMailAddress(ctx context.Context, acct int64) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		for _, q := range []string{`DELETE FROM mail_tokens WHERE account_id = ?`, `DELETE FROM mail_addresses WHERE account_id = ?`, `DELETE FROM mail_marks WHERE account_id = ?`} {
			if _, err := tx.ExecContext(ctx, q, acct); err != nil {
				return err
			}
		}
		return nil
	})
}

// NewMailToken makes a single-use link token for purpose (verify, recover).
func (s *Store) NewMailToken(ctx context.Context, purpose string, acct int64, lookup []byte, ttl time.Duration) (string, error) {
	tok, _ := NewToken()
	at := now()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO mail_tokens(hash, purpose, account_id, lookup, created_at, expires_at) VALUES (?,?,?,?,?,?)`,
		mailTokenHash(purpose, tok), purpose, acct, lookup, at, at+int64(ttl/time.Second))
	return tok, err
}

func mailTokenHash(purpose, tok string) []byte { return HashToken("mail-" + purpose + ":" + tok) }

// MailTokenValid: is the token unused and unexpired (a page before the POST)?
func (s *Store) MailTokenValid(ctx context.Context, purpose, tok string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM mail_tokens WHERE hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?)`,
		mailTokenHash(purpose, tok), purpose, now()).Scan(&ok)
	return ok
}

// TakeMailToken uses a token up: once, before it expires.
func (s *Store) TakeMailToken(ctx context.Context, purpose, tok string) (acct int64, lookup []byte, err error) {
	err = s.DB.QueryRowContext(ctx, `UPDATE mail_tokens SET used_at = ? WHERE hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?
		RETURNING account_id, lookup`, now(), mailTokenHash(purpose, tok), purpose, now()).Scan(&acct, &lookup)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// MailTokensSince counts acct's links of purpose made since (unix s).
func (s *Store) MailTokensSince(ctx context.Context, acct int64, purpose string, since int64) (n int, last int64) {
	s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(max(created_at), 0) FROM mail_tokens WHERE account_id = ? AND purpose = ? AND created_at >= ?`,
		acct, purpose, since).Scan(&n, &last)
	return
}

// VerifyMailAddress confirms acct's address when it is still the one the
// link went to. Nothing old is mailed: the watermark starts at the newest notices.
func (s *Store) VerifyMailAddress(ctx context.Context, acct int64, lookup []byte) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var taken bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM mail_addresses WHERE lookup = ? AND verified_at IS NOT NULL AND account_id != ?)`, lookup, acct).Scan(&taken)
		if taken {
			return ErrMailTaken
		}
		if err := affected(tx.ExecContext(ctx, `UPDATE mail_addresses SET verified_at = coalesce(verified_at, ?) WHERE account_id = ? AND lookup = ?`, now(), acct, lookup)); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO mail_marks(account_id, band_mark, scene_mark) VALUES (?,
			coalesce((SELECT max(id) FROM notices WHERE member_id IN (SELECT id FROM members WHERE account_id = ?)), 0),
			coalesce((SELECT max(id) FROM scene_notices WHERE account_id = ?), 0))
			ON CONFLICT(account_id) DO UPDATE SET band_mark = max(band_mark, excluded.band_mark), scene_mark = max(scene_mark, excluded.scene_mark)`, acct, acct, acct)
		return err
	})
}

// SetMailKinds leaves the independent one-click weekly unsubscribe untouched.
func (s *Store) SetMailKinds(ctx context.Context, acct int64, kinds []string) error {
	return affected(s.DB.ExecContext(ctx, `UPDATE mail_addresses SET kinds=? WHERE account_id=? AND verified_at IS NOT NULL`, strings.Join(CleanKinds(kinds), ","), acct))
}

// SetMailPrefs stores which kinds come by mail and the digest.
func (s *Store) SetMailPrefs(ctx context.Context, acct int64, kinds []string, digest bool) error {
	return affected(s.DB.ExecContext(ctx, `UPDATE mail_addresses SET kinds = ?, digest = ? WHERE account_id = ?`, strings.Join(CleanKinds(kinds), ","), digest, acct))
}

// MailRecipients: verified addresses with any notice kind or the digest on.
func (s *Store) MailRecipients(ctx context.Context) ([]MailAddr, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+mailCols+` FROM mail_addresses m WHERE verified_at IS NOT NULL AND (kinds != '' OR digest)
		AND EXISTS(SELECT 1 FROM accounts a WHERE a.id = m.account_id AND a.deleted_at IS NULL) ORDER BY account_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MailAddr
	for rows.Next() {
		a, err := scanMailAddr(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// MailMark is the person's mail watermark.
type MailMark struct {
	Band, Scene, LastSent int64
	DigestWeek            string
}

func (s *Store) MailMarks(ctx context.Context, acct int64) MailMark {
	var m MailMark
	s.DB.QueryRowContext(ctx, `SELECT band_mark, scene_mark, last_sent, digest_week FROM mail_marks WHERE account_id = ?`, acct).Scan(&m.Band, &m.Scene, &m.LastSent, &m.DigestWeek)
	return m
}

// SetMailMarks moves the watermarks forward (never back); sent: a notice mail went now.
func (s *Store) SetMailMarks(ctx context.Context, acct, band, scene int64, sent bool) {
	last := int64(0)
	if sent {
		last = now()
	}
	s.DB.ExecContext(ctx, `INSERT INTO mail_marks(account_id, band_mark, scene_mark, last_sent) VALUES (?,?,?,?)
		ON CONFLICT(account_id) DO UPDATE SET band_mark = max(band_mark, excluded.band_mark), scene_mark = max(scene_mark, excluded.scene_mark),
		last_sent = max(last_sent, excluded.last_sent)`, acct, band, scene, last)
}

// SetMailDigestWeek records that the digest of week was handled.
func (s *Store) SetMailDigestWeek(ctx context.Context, acct int64, week string) {
	s.DB.ExecContext(ctx, `INSERT INTO mail_marks(account_id, digest_week) VALUES (?,?) ON CONFLICT(account_id) DO UPDATE SET digest_week = excluded.digest_week`, acct, week)
}

// MailSent logs one send (kind and outcome class; never the address).
func (s *Store) MailSent(ctx context.Context, acct int64, kind, outcome string) {
	s.DB.ExecContext(ctx, `INSERT INTO mail_sent(account_id, kind, outcome, at) VALUES (?,?,?,?)`, nullable(acct), kind, outcome, now())
}

// MailCount counts sends since (unix s): for acct, or all when acct is 0.
func (s *Store) MailCount(ctx context.Context, acct, since int64, outcome string) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM mail_sent WHERE at >= ? AND (?2 = 0 OR account_id = ?2) AND (?3 = '' OR outcome = ?3)`, since, acct, outcome).Scan(&n)
	return n
}

// MailKindCount counts the mails sent since (unix s) of the given kinds,
// or of every other kind with exclude.
func (s *Store) MailKindCount(ctx context.Context, since int64, kinds []string, exclude bool) int {
	q, args := `SELECT count(*) FROM mail_sent WHERE at >= ? AND outcome = 'sent' AND kind `, []any{since}
	if exclude {
		q += "NOT "
	}
	q += "IN (" + strings.TrimSuffix(strings.Repeat("?,", len(kinds)), ",") + ")"
	for _, k := range kinds {
		args = append(args, k)
	}
	var n int
	s.DB.QueryRowContext(ctx, q, args...).Scan(&n)
	return n
}

// MailChosenCount counts the notice mails and digests sent to acct since (unix s).
func (s *Store) MailChosenCount(ctx context.Context, acct, since int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM mail_sent WHERE account_id = ? AND at >= ? AND outcome = 'sent' AND kind IN ('notices', 'digest')`, acct, since).Scan(&n)
	return n
}

// MailDelivered records a delivery's result for the address: a refusal
// counts, three in a row mark it as not working; a success clears it.
func (s *Store) MailDelivered(ctx context.Context, acct int64, refused bool) {
	if refused {
		s.DB.ExecContext(ctx, `UPDATE mail_addresses SET failures = failures + 1 WHERE account_id = ?`, acct)
		return
	}
	s.DB.ExecContext(ctx, `UPDATE mail_addresses SET failures = 0 WHERE account_id = ? AND failures != 0`, acct)
}

// MailStats for Beheer: verified addresses and those that do not work.
func (s *Store) MailStats(ctx context.Context) (verified, failing int) {
	s.DB.QueryRowContext(ctx, `SELECT count(*), coalesce(sum(failures >= 3), 0) FROM mail_addresses WHERE verified_at IS NOT NULL`).Scan(&verified, &failing)
	return
}

// SweepMail drops unverified addresses and unconfirmed follows after a day,
// used or expired links after a day, and the send log after 30 days.
func (s *Store) SweepMail(ctx context.Context) {
	t := now()
	s.DB.ExecContext(ctx, `DELETE FROM mail_addresses WHERE verified_at IS NULL AND added_at < ?`, t-86400)
	s.DB.ExecContext(ctx, `DELETE FROM mail_tokens WHERE expires_at < ?`, t-86400)
	s.DB.ExecContext(ctx, `DELETE FROM mail_sent WHERE at < ?`, t-30*86400)
	s.sweepAnswerLinks(ctx)
	s.DB.ExecContext(ctx, `DELETE FROM mail_follows WHERE verified_at IS NULL AND asked_at < ?`, t-86400)      // Volgen per e-mail, never confirmed
	s.DB.ExecContext(ctx, `DELETE FROM card_mail_follows WHERE verified_at IS NULL AND asked_at < ?`, t-86400) // a musician's, the same
}

// WeekEvents: the band's optie and bevestigd events from day from to to (inclusive).
type WeekEvent struct {
	Band  string `json:"band"`
	Day   string `json:"day"`
	Kind  string `json:"kind"`
	Start string `json:"start"`
}

// AccountWeek lists the events of acct's bands between from and to (YYYY-MM-DD).
func (s *Store) AccountWeek(ctx context.Context, acct int64, from, to string) ([]WeekEvent, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.name, e.day, e.kind, coalesce(e.start, '') FROM events e JOIN workspaces w ON w.id = e.workspace_id
		JOIN members m ON m.workspace_id = e.workspace_id AND m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
		WHERE e.day BETWEEN ? AND ? AND e.state IN ('optie', 'bevestigd') ORDER BY w.name, e.day, e.start`, acct, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []WeekEvent
	for rows.Next() {
		var e WeekEvent
		if err := rows.Scan(&e.Band, &e.Day, &e.Kind, &e.Start); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// MailRelayFailing is the class of the newest send since (unix s) that says
// something about the relay itself (it cannot be reached, refuses TLS, the
// login or the sender, or times out), or "" when the newest such send went
// through or there was none. A refused recipient, a limit or a temporary
// answer says nothing about the relay.
func (s *Store) MailRelayFailing(ctx context.Context, since int64) string {
	var o string
	s.DB.QueryRowContext(ctx, `SELECT outcome FROM mail_sent WHERE at >= ? AND outcome IN ('sent','connect','tls','auth','sender','timeout') ORDER BY at DESC, id DESC LIMIT 1`, since).Scan(&o)
	if o == "sent" {
		return ""
	}
	return o
}
