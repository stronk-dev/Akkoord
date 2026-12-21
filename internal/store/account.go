package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/stronk-dev/akkoord/internal/invite"
)

type Device struct {
	Ref     string `json:"ref"`
	Label   string `json:"label"`
	Created int64  `json:"created"`
	Seen    int64  `json:"seen"`
	Current bool   `json:"current"`
	Push    int64  `json:"push,omitempty"`
	Service string `json:"service,omitempty"`
	Kinds   string `json:"kinds,omitempty"`
}
type Account struct {
	Recovery bool      `json:"recovery"`
	Devices  []Device  `json:"devices"`
	Username string    `json:"username,omitempty"` // set with a password
	Password int64     `json:"password,omitempty"` // when the password was set (unix s), 0: none
	Passkeys []Passkey `json:"passkeys"`
	Fresh    int64     `json:"fresh,omitempty"` // this session may change credentials until (unix s)
	// First: no password and no passkey yet: the first may be added without re-auth.
	First bool `json:"first,omitempty"`
	// SecondWay: how the person gets in when this device is lost (the server fills it).
	SecondWay SecondWay `json:"second_way"`
	// Recovering: an admin return code for this account is open: no new credential meanwhile.
	Recovering bool `json:"recovering,omitempty"`
}

// Account lists the devices of account acct (token marks this one) and
// whether it has a recovery phrase.
func (s *Store) Account(ctx context.Context, acct int64, token string) (Account, error) {
	a := Account{Devices: []Device{}}
	var user sql.NullString
	var pwAt sql.NullInt64
	if err := s.DB.QueryRowContext(ctx, `SELECT recovery_hash IS NOT NULL, username, CASE WHEN password_hash IS NOT NULL THEN coalesce(password_at, 1) END FROM accounts WHERE id = ?`, acct).
		Scan(&a.Recovery, &user, &pwAt); err != nil {
		return a, err
	}
	a.Username, a.Password = user.String, pwAt.Int64
	var err error
	if a.Passkeys, err = s.Passkeys(ctx, acct); err != nil {
		return a, err
	}
	a.Fresh = s.FreshUntil(ctx, token)
	a.First = a.Password == 0 && len(a.Passkeys) == 0
	rows, err := s.DB.QueryContext(ctx, `SELECT s.ref,s.device,s.created_at,coalesce(s.seen,s.last_seen_at),s.token_hash=?,
 coalesce(p.id,0),coalesce(p.endpoint,''),coalesce(p.kinds,'')
 FROM sessions s LEFT JOIN push_subscriptions p ON p.session_hash=s.token_hash AND p.account_id=s.account_id
 WHERE s.account_id=? ORDER BY 5 DESC,4 DESC`, HashToken(token), acct)
	if err != nil {
		return a, err
	}
	defer rows.Close()
	for rows.Next() {
		var d Device
		var endpoint string
		if err := rows.Scan(&d.Ref, &d.Label, &d.Created, &d.Seen, &d.Current, &d.Push, &endpoint, &d.Kinds); err != nil {
			return a, err
		}
		if d.Push != 0 {
			d.Service = PushService(endpoint)
		}
		a.Devices = append(a.Devices, d)
	}
	return a, rows.Err()
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrNotFound
	}
	return err
}

func (s *Store) RevokeDevice(ctx context.Context, acct int64, token, ref string) error {
	return affected(s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE account_id=? AND ref=? AND token_hash<>?
 AND EXISTS(SELECT 1 FROM sessions WHERE account_id=? AND token_hash=?)`, acct, ref, HashToken(token), acct, HashToken(token)))
}

// recoveryHash is over the phrase's words as invite.PhraseWords reads them.
// For a phrase as issued (lower-case words, spaces or dashes) that is the
// original lower/dash/space normalisation, so stored hashes stay valid.
func recoveryHash(phrase string) []byte {
	return HashToken("recovery:" + invite.NormalPhrase(phrase))
}

// A preview is scoped to the generating session. Closing the preview or
// losing the HTTP response never destroys the previous working credential.
// lang picks the word list (invite.RecoveryIn).
func (s *Store) DraftRecovery(ctx context.Context, acct int64, token, lang string) (string, error) {
	phrase := invite.RecoveryIn(lang)
	err := affected(s.DB.ExecContext(ctx, `UPDATE sessions SET draft_hash=?,draft_until=unixepoch()+900 WHERE account_id=? AND token_hash=?`, recoveryHash(phrase), acct, HashToken(token)))
	return phrase, err
}

func (s *Store) ActivateRecovery(ctx context.Context, acct int64, token, phrase string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	h := recoveryHash(phrase)
	err = affected(tx.ExecContext(ctx, `UPDATE accounts SET recovery_hash=? WHERE id=? AND EXISTS(
 SELECT 1 FROM sessions WHERE account_id=? AND token_hash=? AND draft_hash=? AND draft_until>unixepoch())`, h, acct, acct, HashToken(token), h))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "UPDATE sessions SET draft_hash=NULL,draft_until=NULL WHERE account_id=?", acct); err != nil {
		return err
	}
	return tx.Commit()
}

// Recover consumes a phrase, revokes previous devices and pairing grants,
// and creates exactly one new session for the same account (every band) in
// one transaction. It returns the session and the account.
func (s *Store) Recover(ctx context.Context, phrase string) (string, int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback()
	var id int64
	// Also an account in no band that was ever let in (its Muzikantkaart,
	// own recordings: HasHome): the account itself comes back.
	err = tx.QueryRowContext(ctx, `UPDATE accounts SET recovery_hash=NULL WHERE recovery_hash=? AND deleted_at IS NULL
 AND (let_in_at IS NOT NULL OR EXISTS(SELECT 1 FROM members WHERE account_id = accounts.id AND removed_at IS NULL)) RETURNING id`, recoveryHash(phrase)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", 0, ErrNotFound
	}
	if err != nil {
		return "", 0, err
	}
	// The phrase is the root credential: whatever a thief added with a stolen
	// device (passkeys, a password) goes with the old sessions (DESIGN §6.3).
	// Push devices and Spotify tokens go too (wipeTx).
	if err = wipeTx(ctx, tx, id); err != nil {
		return "", 0, err
	}
	var ws int64
	tx.QueryRowContext(ctx, `SELECT coalesce((SELECT workspace_id FROM members WHERE account_id = ? AND removed_at IS NULL ORDER BY id LIMIT 1), 0)`, id).Scan(&ws)
	token, err := newSession(ctx, tx, id, ws, true)
	if err != nil {
		return "", 0, err
	}
	return token, id, tx.Commit()
}

// newSession signs a device in as account acct; ws (0: none yet) is the band
// a bare /api request means. fresh: the device just proved a credential
// (password, passkey, phrase) or made the account; credential changes are
// allowed for 10 minutes after (DESIGN §6.3).
func newSession(ctx context.Context, tx *sql.Tx, acct, ws int64, fresh bool) (string, error) {
	tok, h := NewToken()
	// A deleted account (Account verwijderen) never gets a session again,
	// whichever flow asks.
	res, err := tx.ExecContext(ctx, `INSERT INTO sessions(token_hash,account_id,last_ws,ref,auth_at)
		SELECT ?,?,nullif(?,0),lower(hex(randomblob(12))),CASE WHEN ? THEN unixepoch() END
		WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE id = ? AND deleted_at IS NOT NULL)`, h, acct, ws, fresh, acct)
	if err != nil {
		return "", err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return "", ErrNotFound
	}
	return tok, nil
}

// Merge proof is issued by the departing account and can only be used
// by the selected surviving member, while the issuing session is active.
func (s *Store) MergeProof(ctx context.Context, m Member, token string, into int64) (string, error) {
	code, h := NewToken()
	err := affected(s.DB.ExecContext(ctx, `UPDATE sessions SET merge_hash=?,merge_into=?,merge_until=unixepoch()+300
 WHERE token_hash=? AND account_id=? AND ?<>? AND EXISTS(
 SELECT 1 FROM members WHERE id=? AND workspace_id=? AND removed_at IS NULL)`, h, into, HashToken(token), m.Account, m.ID, into, into, m.Workspace.ID))
	return code, err
}
