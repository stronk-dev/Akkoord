package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Getting the account back (DESIGN §6.3). A band only ever moves its own
// seat (reclaim.go): two lids with a made-up account must never be able to
// take a person's account. The account itself comes back only with
// something the person has:
//
//   - a second passkey (synced, or on another device), a password, or a
//     confirmed e-mail address (signing in as usual);
//   - the 12 words (Recover, or ReturnWithPhrase from a fresh account);
//   - from a fresh account, "Ik had al een account": once the earlier
//     account is proved, the fresh one folds into it (ReturnTo), so a seat
//     taken tonight with a new invite joins the old seat;
//   - last resort, a single-use return code from the server admin
//     (MakeRecovery): redeemed from a new account, then a 72-hour wait with a
//     notice on every device and confirmed address of the old account, which
//     only a credential can stop (a thief with an unlocked phone cannot).
//     After the wait the new account folds into the old one, and the old
//     account's devices, passkeys, password, phrase, push devices and Spotify
//     tokens are wiped first, as with the phrase. Every step is in the audit
//     log; the admin never sees band content.

const (
	RecoverWait    = 72 * 3600 // seconds between redeeming a return code and the fold
	RecoverCodeTTL = 24 * 3600 // how long a return code may be redeemed
	// ViaRecover: an admin return code (the accounts_linked notice's detail).
	ViaRecover = "terugzetcode"
	// ViaPasskey, ViaPassword, ViaMail: "Ik had al een account" with that credential.
	ViaPasskey  = "passkey"
	ViaPassword = "wachtwoord"
	ViaMail     = "e-mail"
)

// ErrRecoverNote: a return code needs a note (1–300 characters) on how the admin checked.
var ErrRecoverNote = errors.New("write how you checked it is this person")

// system is the audit log's actor for steps nobody took by hand (the wait ran out).
var system = Actor{Name: "Akkoord"}

// RecoveryInfo is a return code's state as one reader may see it.
type RecoveryInfo struct {
	ID          int64  `json:"id"`
	State       string `json:"state"` // code | waiting | done | cancelled | expired
	Side        string `json:"side"`  // admin | old | new
	Account     int64  `json:"account,omitempty"`
	AccountName string `json:"account_name,omitempty"`
	MadeBy      string `json:"made_by,omitempty"`
	Note        string `json:"note,omitempty"` // admins only
	Created     int64  `json:"created"`
	CodeUntil   int64  `json:"code_until,omitempty"`
	Redeemed    int64  `json:"redeemed,omitempty"`
	Due         int64  `json:"due,omitempty"`
	Ended       int64  `json:"ended,omitempty"`
	EndedBy     string `json:"ended_by,omitempty"`
	EndedHow    string `json:"ended_how,omitempty"`
	CanStop     bool   `json:"can_stop,omitempty"`
	// Credential: the old account has a passkey, password or phrase to stop it with.
	Credential bool   `json:"credential,omitempty"`
	Code       string `json:"code,omitempty"` // only in the answer that made it
}

// RecoverNotice says who must hear about a change.
type RecoverNotice struct {
	ID       int64
	Old, New int64
	Members  []int64 // members of the new account folded away (their pages close)
}

type recoveryRow struct {
	id, acct, newAcct                        int64
	name, state, note, madeBy, endedBy, how  string
	created, codeUntil, redeemed, due, ended int64
}

func (s *Store) recoveryRow(ctx context.Context, q queryer, id int64) (recoveryRow, error) {
	var r recoveryRow
	var a, n, cu, rd, due, end sql.NullInt64
	err := q.QueryRowContext(ctx, `SELECT id, account_id, account_name, new_account, state, note, made_by_name, code_until, redeemed_at, due_at, created_at, ended_at, ended_by, ended_how
		FROM account_recoveries WHERE id = ?`, id).Scan(&r.id, &a, &r.name, &n, &r.state, &r.note, &r.madeBy, &cu, &rd, &due, &r.created, &end, &r.endedBy, &r.how)
	if errors.Is(err, sql.ErrNoRows) {
		return r, ErrNotFound
	}
	r.acct, r.newAcct, r.codeUntil, r.redeemed, r.due, r.ended = a.Int64, n.Int64, cu.Int64, rd.Int64, due.Int64, end.Int64
	return r, err
}

func recoveryOpen(state string) bool { return state == "code" || state == "waiting" }

// hasCredential: acct has a passkey, a password or a phrase.
func hasCredential(ctx context.Context, q queryer, acct int64) bool {
	var ok bool
	q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM passkeys WHERE account_id = ?1) OR EXISTS(SELECT 1 FROM accounts WHERE id = ?1 AND (password_hash IS NOT NULL OR recovery_hash IS NOT NULL))`, acct).Scan(&ok)
	return ok
}

func (s *Store) recoveryInfo(ctx context.Context, r recoveryRow, side string) RecoveryInfo {
	info := RecoveryInfo{ID: r.id, State: r.state, Side: side, Created: r.created, Redeemed: r.redeemed, Due: r.due, Ended: r.ended, EndedHow: r.how}
	switch side {
	case "admin":
		info.Account, info.AccountName, info.MadeBy, info.Note, info.CodeUntil, info.EndedBy = r.acct, r.name, r.madeBy, r.note, r.codeUntil, r.endedBy
		info.CanStop = recoveryOpen(r.state)
	case "old":
		info.EndedBy = r.endedBy
		info.Credential = hasCredential(ctx, s.DB, r.acct)
		info.CanStop = r.state == "waiting" && info.Credential
	case "new":
		info.AccountName = r.name
		if r.how != "old_account" {
			info.EndedBy = r.endedBy
		}
	}
	return info
}

// recoverName: how the admin and the person know the account (its first
// band name, else its Muzikantkaart's name).
func (s *Store) recoverName(ctx context.Context, q queryer, acct int64) string {
	var n string
	q.QueryRowContext(ctx, `SELECT coalesce((SELECT display_name FROM members WHERE account_id = ?1 AND removed_at IS NULL ORDER BY id LIMIT 1),
		(SELECT nullif(name, '') FROM musician_cards WHERE account_id = ?1), '')`, acct).Scan(&n)
	if n == "" {
		n = fmt.Sprintf("account %d", acct)
	}
	return n
}

// MakeRecovery: admin a makes a single-use return code (24 hours) for
// account acct. note says how the admin checked it is that person (the audit
// log; no contact details). The other admins get a notice.
func (s *Store) MakeRecovery(ctx context.Context, a Actor, acct int64, note string) (RecoveryInfo, error) {
	note = strings.TrimSpace(note)
	if note == "" || len([]rune(note)) > 300 {
		return RecoveryInfo{}, ErrRecoverNote
	}
	if acct == a.Account && a.Account != 0 {
		return RecoveryInfo{}, ErrSelf // signed in: nothing to get back
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return RecoveryInfo{}, err
	}
	defer tx.Rollback()
	var ok bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ? AND deleted_at IS NULL)`, acct).Scan(&ok)
	if !ok {
		return RecoveryInfo{}, ErrNotFound
	}
	name := s.recoverName(ctx, tx, acct)
	var id int64
	var code string
	now := s.clock()
	for range 4 {
		code = invite.Reclaim()
		err = tx.QueryRowContext(ctx, `INSERT INTO account_recoveries(account_id, account_name, state, note, made_by, made_by_name, code_hash, code_until, created_at)
			VALUES (?,?, 'code', ?,?,?,?,?,?) RETURNING id`, acct, name, note, nullable(a.Account), a.Name, HashToken("recover:"+code), now+RecoverCodeTTL, now).Scan(&id)
		if err == nil || !isUnique(err) {
			break
		}
		var open bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM account_recoveries WHERE account_id = ? AND state IN ('code', 'waiting'))`, acct).Scan(&open)
		if open {
			return RecoveryInfo{}, ErrPending // one open return code per account
		}
	}
	if err != nil {
		return RecoveryInfo{}, err
	}
	// Both timestamps have second precision. Invalidate any existing proof
	// that would otherwise compare as new enough to stop this recovery.
	// A fresh confirmation after commit can still count in this same second.
	if _, err := tx.ExecContext(ctx, `UPDATE sessions SET auth_at=NULL WHERE account_id=? AND auth_at>=?`, acct, now); err != nil {
		return RecoveryInfo{}, err
	}
	if err := s.logTx(ctx, tx, a, "account_recover", fmt.Sprintf("account %d", acct),
		fmt.Sprintf("terugzetcode gemaakt voor %s (24 uur geldig). Controle: %s", name, note)); err != nil {
		return RecoveryInfo{}, err
	}
	for _, adm := range s.adminsTx(ctx, tx) {
		if adm == a.Account || adm == acct {
			continue
		}
		if err := s.AddAlert(ctx, tx, adm, "recover_admin", fmt.Sprintf("%s maakte een terugzetcode voor %s.", a.Name, name), 0, ""); err != nil {
			return RecoveryInfo{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return RecoveryInfo{}, err
	}
	r, err := s.recoveryRow(ctx, s.DB, id)
	info := s.recoveryInfo(ctx, r, "admin")
	info.Code = invite.GroupReclaim(code)
	return info, err
}

func (s *Store) adminsTx(ctx context.Context, q queryer) []int64 {
	rows, err := q.QueryContext(ctx, `SELECT id FROM accounts WHERE admin_at IS NOT NULL AND deleted_at IS NULL ORDER BY id`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		out = append(out, id)
	}
	return out
}

// IsRecoverCode: does typed (a 12-symbol code) belong to an open return code?
// The sign-in field takes band reclaim codes and return codes alike.
func (s *Store) IsRecoverCode(ctx context.Context, typed string) bool {
	code, ok := invite.CanonReclaim(typed)
	if !ok {
		return false
	}
	var yes bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM account_recoveries WHERE code_hash = ?)`, HashToken("recover:"+code)).Scan(&yes)
	return yes
}

// RedeemRecovery: the person types the return code. acct is the account
// signed in there (0: a new, empty account is made, with the old account's
// "16 of ouder"). Starts the 72-hour wait; returns the ticket the device
// keeps to collect its session afterwards.
func (s *Store) RedeemRecovery(ctx context.Context, typed string, acct int64) (string, RecoveryInfo, RecoverNotice, error) {
	code, ok := invite.CanonReclaim(typed)
	if !ok {
		return "", RecoveryInfo{}, RecoverNotice{}, ErrNotFound
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRowContext(ctx, `SELECT id FROM account_recoveries WHERE code_hash = ? AND state = 'code' AND code_until > ?`, HashToken("recover:"+code), s.clock()).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", RecoveryInfo{}, RecoverNotice{}, ErrNotFound
	}
	if err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	r, err := s.recoveryRow(ctx, tx, id)
	if err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	if acct == r.acct {
		return "", RecoveryInfo{}, RecoverNotice{}, ErrSelf
	}
	if acct == 0 {
		res, err := tx.ExecContext(ctx, `INSERT INTO accounts(age16_at) VALUES ((SELECT age16_at FROM accounts WHERE id = ?))`, r.acct)
		if err != nil {
			return "", RecoveryInfo{}, RecoverNotice{}, err
		}
		acct, _ = res.LastInsertId()
	}
	ticket, th := NewToken()
	at := s.clock()
	if _, err := tx.ExecContext(ctx, `UPDATE account_recoveries SET state = 'waiting', code_hash = NULL, new_account = ?, ticket_hash = ?, redeemed_at = ?, due_at = ? WHERE id = ?`,
		acct, th, at, at+RecoverWait, id); err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	detail := fmt.Sprint(id)
	if err := s.AddAlert(ctx, tx, r.acct, "recover_target", detail, 0, ""); err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	if err := s.AddAlert(ctx, tx, acct, "recover_new", detail, 0, ""); err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	if err := s.logTx(ctx, tx, system, "account_recover_redeemed", fmt.Sprintf("account %d", r.acct),
		fmt.Sprintf("terugzetcode voor %s gebruikt vanaf account %d; samenvoegen na 72 uur, tenzij het account het stopt", r.name, acct)); err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	if err := tx.Commit(); err != nil {
		return "", RecoveryInfo{}, RecoverNotice{}, err
	}
	r, err = s.recoveryRow(ctx, s.DB, id)
	return ticket, s.recoveryInfo(ctx, r, "new"), RecoverNotice{ID: id, Old: r.acct, New: acct}, err
}

// StopRecovery: the old account stops a return code in its wait. Only with
// a credential proved after the code was made (the session re-authenticated
// with a passkey, password or phrase in the last 10 minutes): an unlocked
// phone alone cannot stop it.
func (s *Store) StopRecovery(ctx context.Context, acct int64, token string, id int64) (RecoverNotice, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return RecoverNotice{}, err
	}
	defer tx.Rollback()
	r, err := s.recoveryRow(ctx, tx, id)
	if err != nil || r.acct != acct || acct == 0 {
		return RecoverNotice{}, ErrNotFound
	}
	if !recoveryOpen(r.state) {
		return RecoverNotice{}, ErrPending
	}
	var proved bool
	tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash = ? AND account_id = ? AND auth_at > unixepoch() - ? AND auth_at >= ?)`,
		HashToken(token), acct, FreshFor, r.created).Scan(&proved)
	if !proved || !hasCredential(ctx, tx, acct) {
		return RecoverNotice{}, ErrNotFresh
	}
	return s.endRecovery(ctx, tx, r, "cancelled", "het account zelf", "old_account")
}

// AdminStopRecovery: an admin stops an open return code (theirs or another admin's).
func (s *Store) AdminStopRecovery(ctx context.Context, a Actor, id int64) (RecoverNotice, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return RecoverNotice{}, err
	}
	defer tx.Rollback()
	r, err := s.recoveryRow(ctx, tx, id)
	if err != nil {
		return RecoverNotice{}, err
	}
	if !recoveryOpen(r.state) {
		return RecoverNotice{}, ErrPending
	}
	return s.endRecovery(ctx, tx, r, "cancelled", a.Name, "admin")
}

// endRecovery closes r (cancelled or expired), logs it and tells both accounts.
func (s *Store) endRecovery(ctx context.Context, tx *sql.Tx, r recoveryRow, state, by, how string) (RecoverNotice, error) {
	if _, err := tx.ExecContext(ctx, `UPDATE account_recoveries SET state = ?, code_hash = NULL, ticket_hash = NULL, ended_at = ?, ended_by = ?, ended_how = ? WHERE id = ?`,
		state, s.clock(), by, how, r.id); err != nil {
		return RecoverNotice{}, err
	}
	what := map[string]string{"old_account": "gestopt door het account zelf (met een inlogmanier)", "admin": "gestopt door " + by, "expired": "verlopen: de code is niet gebruikt", "moved": "gestopt: een van de accounts bestaat niet meer"}[how]
	a := system
	if how == "admin" {
		a = Actor{Name: by}
	}
	if err := s.logTx(ctx, tx, a, "account_recover_"+state, fmt.Sprintf("account %d", r.acct), fmt.Sprintf("terugzetcode voor %s %s", r.name, what)); err != nil {
		return RecoverNotice{}, err
	}
	n := RecoverNotice{ID: r.id, Old: r.acct, New: r.newAcct}
	if r.state == "waiting" { // the accounts heard of it: they hear the end too
		for _, acct := range []int64{r.acct, r.newAcct} {
			if acct == 0 {
				continue
			}
			if err := s.AddAlert(ctx, tx, acct, "recover_stopped", fmt.Sprint(r.id), 0, ""); err != nil {
				return RecoverNotice{}, err
			}
		}
	}
	return n, tx.Commit()
}

// SettleRecoveries folds the accounts whose wait is over and lets unused
// codes expire. Returns what changed.
func (s *Store) SettleRecoveries(ctx context.Context) ([]RecoverNotice, error) {
	now := s.clock()
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM account_recoveries WHERE state = 'waiting' AND due_at <= ?1 OR state = 'code' AND code_until <= ?1`, now)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	var out []RecoverNotice
	for _, id := range ids {
		n, err := s.settleRecovery(ctx, id, now)
		if err != nil {
			return out, err
		}
		if n.ID != 0 {
			out = append(out, n)
		}
	}
	return out, nil
}

// wipeTx removes what proves or keeps a device on account acct: its
// sessions, passkeys, password, phrase, device links it made, push devices
// and Spotify tokens (the phrase's rule, DESIGN §6.3: whatever a thief added
// goes too).
func wipeTx(ctx context.Context, tx *sql.Tx, acct int64) error {
	for _, q := range []string{
		"DELETE FROM push_subscriptions WHERE account_id=?",
		"DELETE FROM sessions WHERE account_id=?",
		"DELETE FROM passkeys WHERE account_id=?",
		"UPDATE accounts SET username=NULL, username_key=NULL, password_hash=NULL, password_at=NULL, recovery_hash=NULL WHERE id=?",
		"DELETE FROM invites WHERE member_id IN (SELECT id FROM members WHERE account_id=?)",
		"DELETE FROM join_requests WHERE approved_by IN (SELECT id FROM members WHERE account_id=?)",
		`DELETE FROM spotify_slots WHERE account_id = ?`,
		`DELETE FROM server_settings WHERE key = 'spotify_refused:' || ?`,
		"DELETE FROM provider_links WHERE account_id=?",
		"DELETE FROM provider_playlists WHERE account_id=?",
		"DELETE FROM mail_tokens WHERE account_id=?",
	} {
		if _, err := tx.ExecContext(ctx, q, acct); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) settleRecovery(ctx context.Context, id, now int64) (RecoverNotice, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return RecoverNotice{}, err
	}
	defer tx.Rollback()
	r, err := s.recoveryRow(ctx, tx, id)
	if err != nil {
		return RecoverNotice{}, err
	}
	switch {
	case r.state == "code" && r.codeUntil <= now:
		return s.endRecovery(ctx, tx, r, "expired", "", "expired")
	case r.state != "waiting" || r.due > now:
		return RecoverNotice{}, nil
	}
	var alive int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM accounts WHERE id IN (?, ?) AND deleted_at IS NULL`, r.acct, r.newAcct).Scan(&alive)
	if r.newAcct == 0 || r.acct == 0 || alive != 2 {
		return s.endRecovery(ctx, tx, r, "cancelled", "", "moved")
	}
	// The old account's devices and credentials go first, then the new
	// account (with this device) folds into it: nothing of either is lost.
	if err := wipeTx(ctx, tx, r.acct); err != nil {
		return RecoverNotice{}, err
	}
	merged, err := linkTx(ctx, tx, r.acct, r.newAcct, ViaRecover, "")
	if err != nil {
		return RecoverNotice{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE account_recoveries SET state = 'done', ended_at = ?, ended_how = 'folded' WHERE id = ?`, now, id); err != nil {
		return RecoverNotice{}, err
	}
	if err := s.logTx(ctx, tx, system, "account_recovered", fmt.Sprintf("account %d", r.acct),
		fmt.Sprintf("account %d samengevoegd met %s na de wachttijd; de apparaten, passkeys, het wachtwoord, de herstelcode en Spotify-koppeling van het oude account zijn gewist", r.newAcct, r.name)); err != nil {
		return RecoverNotice{}, err
	}
	if err := s.AddAlert(ctx, tx, r.acct, "recover_done", fmt.Sprint(id), 0, ""); err != nil {
		return RecoverNotice{}, err
	}
	return RecoverNotice{ID: id, Old: r.acct, New: r.newAcct, Members: merged}, tx.Commit()
}

// RecoveryStatus is what the waiting device sees (its ticket); it settles first.
func (s *Store) RecoveryStatus(ctx context.Context, ticket string) (RecoveryInfo, RecoverNotice, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT id FROM account_recoveries WHERE ticket_hash = ?`, HashToken(ticket)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return RecoveryInfo{}, RecoverNotice{}, ErrNotFound
	}
	if err != nil {
		return RecoveryInfo{}, RecoverNotice{}, err
	}
	n, err := s.settleRecovery(ctx, id, s.clock())
	if err != nil {
		return RecoveryInfo{}, n, err
	}
	r, err := s.recoveryRow(ctx, s.DB, id)
	return s.recoveryInfo(ctx, r, "new"), n, err
}

// ClaimRecovery: after the fold, the waiting device exchanges its ticket
// (once) for a session of the account it got back. old: its cookie.
func (s *Store) ClaimRecovery(ctx context.Context, ticket, old string) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var acct int64
	err = tx.QueryRowContext(ctx, `UPDATE account_recoveries SET ticket_hash = NULL WHERE ticket_hash = ? AND state = 'done' RETURNING account_id`, HashToken(ticket)).Scan(&acct)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if old != "" {
		var same bool
		tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash = ? AND account_id = ?)`, HashToken(old), acct).Scan(&same)
		if same { // a signed-in device came along with the fold: keep its session
			return old, tx.Commit()
		}
	}
	var ws int64
	tx.QueryRowContext(ctx, `SELECT coalesce((SELECT workspace_id FROM members WHERE account_id = ? AND removed_at IS NULL ORDER BY id LIMIT 1), 0)`, acct).Scan(&ws)
	// Not fresh: the person proved no credential. With none left, they may
	// add their first one with this session (Fresh).
	tok, err := newSession(ctx, tx, acct, ws, false)
	if err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

// Recoveries lists the open return codes, then the last 20 that ended (Beheer → Accounts).
func (s *Store) Recoveries(ctx context.Context) ([]RecoveryInfo, error) {
	s.SettleRecoveries(ctx)
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM account_recoveries ORDER BY state IN ('code', 'waiting') DESC, id DESC LIMIT 20`)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	out := []RecoveryInfo{}
	for _, id := range ids {
		r, err := s.recoveryRow(ctx, s.DB, id)
		if err != nil {
			return nil, err
		}
		out = append(out, s.recoveryInfo(ctx, r, "admin"))
	}
	return out, nil
}

// recoveryFor shapes recovery id for account acct (an alert's reader).
func (s *Store) recoveryFor(ctx context.Context, acct, id int64) (RecoveryInfo, bool) {
	r, err := s.recoveryRow(ctx, s.DB, id)
	if err != nil {
		return RecoveryInfo{}, false
	}
	switch {
	case acct == r.acct && r.state == "done":
		return s.recoveryInfo(ctx, r, "new"), true // the person, back on their account
	case acct == r.acct:
		return s.recoveryInfo(ctx, r, "old"), true
	case acct == r.newAcct:
		return s.recoveryInfo(ctx, r, "new"), true
	}
	return RecoveryInfo{}, false
}

// Recovering: account acct has an open return code. While it is open, no
// new credential may be added to it: a thief must not add one to stop it.
func (s *Store) Recovering(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM account_recoveries WHERE account_id = ? AND state IN ('code', 'waiting'))`, acct).Scan(&ok)
	return ok
}

// ---------- "Ik had al een account": a fresh account folds into the earlier one ----------

// ReturnTo folds account acct (signed in on this device, the fresh one) into
// account into, which this device just proved with a passkey, password or
// e-mail link (via). Everything of both stays; the seats of one band become
// one (mergeMemberTx). Returns the members merged away.
func (s *Store) ReturnTo(ctx context.Context, acct, into int64, via, ref string) ([]int64, error) {
	if acct == into {
		return nil, ErrSelf
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var n int
	tx.QueryRowContext(ctx, `SELECT count(*) FROM accounts WHERE id IN (?, ?) AND deleted_at IS NULL`, acct, into).Scan(&n)
	if n != 2 {
		return nil, ErrNotFound
	}
	merged, err := linkTx(ctx, tx, into, acct, via, ref)
	if err != nil {
		return nil, err
	}
	if err := returnLog(ctx, s, tx, into, acct, via, len(merged)); err != nil {
		return nil, err
	}
	return merged, tx.Commit()
}

// ReturnWithPhrase: the same with the earlier account's 12 words. As with
// signing in with them (Recover), the phrase is used up and the earlier
// account's devices, passkeys and password go first: a thief's device or
// credential does not come along. Returns the account and the merged members.
func (s *Store) ReturnWithPhrase(ctx context.Context, acct int64, phrase, ref string) (int64, []int64, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback()
	var into int64
	err = tx.QueryRowContext(ctx, `SELECT id FROM accounts WHERE recovery_hash = ? AND deleted_at IS NULL`, recoveryHash(phrase)).Scan(&into)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil, ErrNotFound
	}
	if err != nil {
		return 0, nil, err
	}
	if into == acct {
		return 0, nil, ErrSelf
	}
	if err := wipeTx(ctx, tx, into); err != nil {
		return 0, nil, err
	}
	merged, err := linkTx(ctx, tx, into, acct, ViaPhrase, ref)
	if err != nil {
		return 0, nil, err
	}
	if err := returnLog(ctx, s, tx, into, acct, ViaPhrase, len(merged)); err != nil {
		return 0, nil, err
	}
	return into, merged, tx.Commit()
}

// returnLog: "Ik had al een account" in the audit log (who proved what; no content).
func returnLog(ctx context.Context, s *Store, tx *sql.Tx, into, from int64, via string, seats int) error {
	return s.logTx(ctx, tx, system, "account_returned", fmt.Sprintf("account %d", into),
		fmt.Sprintf("account %d teruggebracht naar account %d met %s (%d plek(ken) in dezelfde band samengevoegd)", from, into, via, seats))
}

// ---------- a second way in (DESIGN §6.3) ----------

// SecondWay: how the person gets in when this device is lost. Only these
// count: a synced passkey (one on this device only goes with it), a
// password, a confirmed e-mail address (the server checks that recovery by
// e-mail is on), or another device seen in the last 60 days.
type SecondWay struct {
	OK       bool `json:"ok"`
	Synced   bool `json:"synced"`
	Password bool `json:"password"`
	Mail     bool `json:"mail"`
	Devices  int  `json:"devices"`
}

func (s *Store) SecondWay(ctx context.Context, acct int64, token string, mailOn bool) SecondWay {
	var w SecondWay
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM passkeys WHERE account_id = ?1 AND synced),
		EXISTS(SELECT 1 FROM accounts WHERE id = ?1 AND password_hash IS NOT NULL),
		EXISTS(SELECT 1 FROM mail_addresses WHERE account_id = ?1 AND verified_at IS NOT NULL),
		(SELECT count(*) FROM sessions WHERE account_id = ?1 AND token_hash <> ?2 AND coalesce(seen, last_seen_at) > unixepoch() - 60*86400)`,
		acct, HashToken(token)).Scan(&w.Synced, &w.Password, &w.Mail, &w.Devices)
	if token == "" && w.Devices > 0 { // no device of its own: one session is the device itself
		w.Devices--
	}
	w.Mail = w.Mail && mailOn
	w.OK = w.Synced || w.Password || w.Mail || w.Devices > 0
	return w
}

// FirstGig: the account's first gig in a band it plays in (lid or
// invaller) falls on day (YYYY-MM-DD): no earlier gig of that band since the
// person joined it. Returns the band's name.
func (s *Store) FirstGig(ctx context.Context, acct int64, day string) (string, bool) {
	var band string
	err := s.DB.QueryRowContext(ctx, `SELECT w.name FROM events e JOIN workspaces w ON w.id = e.workspace_id
		JOIN members m ON m.workspace_id = e.workspace_id AND m.account_id = ? AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
		WHERE e.kind = 'optreden' AND e.state <> 'geschrapt' AND e.day = ?
		AND NOT EXISTS(SELECT 1 FROM events p WHERE p.workspace_id = e.workspace_id AND p.kind = 'optreden' AND p.state <> 'geschrapt'
			AND p.day < e.day AND p.day >= date(m.created_at, 'unixepoch'))
		ORDER BY e.start LIMIT 1`, acct, day).Scan(&band)
	return band, err == nil
}

// GigEveCandidates: accounts whose first gig is tomorrow (by now), who have
// not been asked on a gig eve before. The caller checks their second way in.
func (s *Store) GigEveCandidates(ctx context.Context, now time.Time) ([]int64, error) {
	tomorrow := now.AddDate(0, 0, 1).Format("2006-01-02")
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT m.account_id FROM events e
		JOIN members m ON m.workspace_id = e.workspace_id AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller') AND m.account_id IS NOT NULL
		WHERE e.kind = 'optreden' AND e.state <> 'geschrapt' AND e.day = ?
		AND NOT EXISTS(SELECT 1 FROM account_alerts x WHERE x.account_id = m.account_id AND x.kind = 'second_way_gig')`, tomorrow)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	var out []int64
	for _, id := range ids {
		if _, ok := s.FirstGig(ctx, id, tomorrow); ok {
			out = append(out, id)
		}
	}
	return out, rows.Err()
}
