package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"fmt"
	"strconv"
)

// SecretCaps are ceilings. Lowering them shortens existing grants too.
// Raising them never restores spent plays or expired links.
type SecretCaps struct {
	Days  int `json:"days"`
	Plays int `json:"plays"`
}

func secretCaps(ctx context.Context, q queryer) (SecretCaps, error) {
	var c SecretCaps
	err := q.QueryRowContext(ctx, `SELECT coalesce((SELECT value FROM server_settings WHERE key='release_secret_days'),30),
 coalesce((SELECT value FROM server_settings WHERE key='release_secret_plays'),100)`).Scan(&c.Days, &c.Plays)
	return c, err
}

func (s *Store) SecretCaps(ctx context.Context) SecretCaps {
	c, _ := secretCaps(ctx, s.DB)
	return c
}

func (s *Store) SetSecretCaps(ctx context.Context, a Actor, old, c SecretCaps) error {
	if c.Days < 1 || c.Days > 90 || c.Plays < 1 || c.Plays > 500 {
		return ErrBadChoice
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		base, err := secretCaps(ctx, tx)
		if err != nil {
			return err
		}
		if base != old {
			return ErrStale
		}
		if err = s.setSetting(ctx, tx, "release_secret_days", strconv.Itoa(c.Days)); err != nil {
			return err
		}
		if err = s.setSetting(ctx, tx, "release_secret_plays", strconv.Itoa(c.Plays)); err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE release_links_secret SET expires_at=min(expires_at,created_at+?),plays_left=min(plays_left,max(0,?-plays_used))
      WHERE NOT revoked AND expires_at>?`, c.Days*86400, c.Plays, s.clock()); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "release_secret_caps", fmt.Sprintf("%d days, %d plays", c.Days, c.Plays), "")
	})
}

type ReleaseSecret struct {
	ID        int64  `json:"id"`
	Release   int64  `json:"-"`
	CreatedBy int64  `json:"-"`
	Created   int64  `json:"created"`
	Expires   int64  `json:"expires"`
	Left      int    `json:"left"`
	ReportRef string `json:"-"`
}

func secretDigest(token string) []byte {
	hash := sha256.Sum256([]byte(token))
	return hash[:]
}

func (s *Store) CreateReleaseSecret(ctx context.Context, release, account int64, days, plays int) (ReleaseSecret, string, error) {
	x := ReleaseSecret{Release: release, CreatedBy: account, Created: s.clock(), ReportRef: rand.Text()}
	raw := make([]byte, 32)
	rand.Read(raw)
	token := base64.RawURLEncoding.EncodeToString(raw)
	err := s.tx(ctx, func(tx *sql.Tx) error {
		c, err := secretCaps(ctx, tx)
		if err != nil {
			return err
		}
		if days == 0 {
			days = min(14, c.Days)
		}
		if plays == 0 {
			plays = min(20, c.Plays)
		}
		if days < 1 || days > c.Days || plays < 1 || plays > c.Plays {
			return ErrBadChoice
		}
		x.Expires, x.Left = x.Created+int64(days*86400), plays
		return tx.QueryRowContext(ctx, `INSERT INTO release_links_secret(release_id,token_hash,report_ref,created_by,created_at,expires_at,plays_left)
     SELECT id,?,?,?,?,?,? FROM releases WHERE id=? AND state='live' AND NOT mod_hidden RETURNING id`,
			secretDigest(token), x.ReportRef, account, x.Created, x.Expires, x.Left, release).Scan(&x.ID)
	})
	return x, token, err
}

const secretFields = `id,release_id,created_by,created_at,expires_at,plays_left,report_ref`

func readSecret(row interface{ Scan(...any) error }) (x ReleaseSecret, err error) {
	err = row.Scan(&x.ID, &x.Release, &x.CreatedBy, &x.Created, &x.Expires, &x.Left, &x.ReportRef)
	return
}

func (s *Store) ReleaseSecrets(ctx context.Context, release int64) ([]ReleaseSecret, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+secretFields+` FROM release_links_secret WHERE release_id=? AND NOT revoked AND expires_at>? ORDER BY id DESC`, release, s.clock())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []ReleaseSecret{}
	for rows.Next() {
		x, err := readSecret(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, x)
	}
	return list, rows.Err()
}

func (s *Store) ReleaseSecret(ctx context.Context, token string) (ReleaseSecret, error) {
	return readSecret(s.DB.QueryRowContext(ctx, `SELECT `+secretFields+` FROM release_links_secret WHERE token_hash=? AND NOT revoked AND expires_at>?`, secretDigest(token), s.clock()))
}

func (s *Store) SecretReport(ctx context.Context, ref string) (ReleaseSecret, error) {
	return readSecret(s.DB.QueryRowContext(ctx, `SELECT `+secretFields+` FROM release_links_secret WHERE report_ref=? AND NOT revoked AND expires_at>?`, ref, s.clock()))
}

func (s *Store) RevokeReleaseSecret(ctx context.Context, release, id int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE release_links_secret SET revoked=1 WHERE release_id=? AND id=?`, release, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// StartSecretStream atomically spends a play on the first audio request.
// A seek in the last play must still work when the counter reaches zero.
func (s *Store) StartSecretStream(ctx context.Context, id int64, ticket string, duration int64, seek bool) error {
	now, hash := s.clock(), secretDigest(ticket)
	return s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM release_secret_streams WHERE until_at<=?`, now); err != nil {
			return err
		}
		if seek {
			var granted bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM release_secret_streams t JOIN release_links_secret l ON l.id=t.link_id
      WHERE t.link_id=? AND ticket_hash=? AND NOT revoked AND expires_at>?)`, id, hash, now).Scan(&granted); err != nil || granted {
				return err
			}
		}
		res, err := tx.ExecContext(ctx, `UPDATE release_links_secret SET plays_left=plays_left-1,plays_used=plays_used+1
     WHERE id=? AND NOT revoked AND expires_at>? AND plays_left>0`, id, now)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return ErrNotFound
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO release_secret_streams(link_id,ticket_hash,until_at) VALUES (?,?,?)
     ON CONFLICT(link_id,ticket_hash) DO UPDATE SET until_at=excluded.until_at`, id, hash, now+max(duration, 60)+300)
		return err
	})
}
