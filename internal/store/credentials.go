package store

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/crypto/argon2"
)

// Credentials of an account besides devices and the recovery phrase
// (DESIGN §6.3): passkeys (verified in internal/webauthn), one username with
// an argon2id password, and security notices on every device of the person.
// Changing a credential needs a fresh session: one that proved a credential
// in the last 10 minutes (sessions.auth_at). An account without any
// password or passkey may add its first one with the session it has.

// FreshFor is how long a sign-in or re-auth allows credential changes.
const FreshFor = 10 * 60

var (
	ErrUsernameTaken = errors.New("username taken")
	ErrUsername      = errors.New("invalid username")
	ErrPassword      = errors.New("invalid password")
	ErrNotFresh      = errors.New("confirm it is you first")
	ErrNoMember      = errors.New("account has no band")
	ErrDuplicate     = errors.New("already registered")
)

// ---------- passwords (argon2id) ----------

// Argon2id parameters (OWASP's minimum: 19 MiB, 2 passes, 1 lane). They are
// stored with each hash, so raising them later only affects new hashes.
const (
	argonTime   = 2
	argonMemory = 19 * 1024 // KiB
	argonLanes  = 1
	argonKeyLen = 32
)

// hashing bounds parallel argon2 runs (each takes ~19 MiB) so a burst of
// sign-ins cannot exhaust the server's memory.
var hashing = make(chan struct{}, 4)

// HashPassword makes a PHC string: $argon2id$v=19$m=…,t=…,p=…$salt$hash.
func HashPassword(pw string) string {
	salt := make([]byte, 16)
	rand.Read(salt)
	hashing <- struct{}{}
	key := argon2.IDKey([]byte(pw), salt, argonTime, argonMemory, argonLanes, argonKeyLen)
	<-hashing
	enc := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, argonMemory, argonTime, argonLanes, enc.EncodeToString(salt), enc.EncodeToString(key))
}

// CheckPassword compares pw with a PHC string made by HashPassword (with
// whatever parameters it records).
func CheckPassword(phc, pw string) bool {
	parts := strings.Split(phc, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var v int
	var m uint32
	var t uint32
	var p uint8
	if _, err := fmt.Sscanf(parts[2], "v=%d", &v); err != nil || v != argon2.Version {
		return false
	}
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil || m == 0 || m > 1<<20 || t == 0 || t > 16 || p == 0 {
		return false
	}
	enc := base64.RawStdEncoding
	salt, err1 := enc.DecodeString(parts[4])
	want, err2 := enc.DecodeString(parts[5])
	if err1 != nil || err2 != nil || len(want) == 0 || len(want) > 128 {
		return false
	}
	hashing <- struct{}{}
	got := argon2.IDKey([]byte(pw), salt, t, m, p, uint32(len(want)))
	<-hashing
	return subtle.ConstantTimeCompare(got, want) == 1
}

// dummyHash makes a sign-in with an unknown username cost the same time.
var dummyHash = sync.OnceValue(func() string { return HashPassword("not a password of anyone") })

// UsernameKey is the unique form of a username ("" when invalid): 3 to 32
// letters, digits, dot, dash or underscore, compared without case.
func UsernameKey(u string) string {
	u = strings.TrimSpace(u)
	if n := len([]rune(u)); n < 3 || n > 32 {
		return ""
	}
	for _, c := range u {
		if !(unicode.IsLetter(c) || unicode.IsDigit(c) || c == '.' || c == '-' || c == '_') {
			return ""
		}
	}
	return strings.ToLower(u)
}

// ValidPassword: 10 to 256 characters, not the username.
func ValidPassword(pw, username string) bool {
	n := len([]rune(pw))
	return n >= 10 && n <= 256 && !strings.EqualFold(strings.TrimSpace(pw), strings.TrimSpace(username))
}

// SetPassword sets (or replaces) the account's username and password.
func (s *Store) SetPassword(ctx context.Context, acct int64, username, pw string) error {
	key := UsernameKey(username)
	if key == "" {
		return ErrUsername
	}
	if !ValidPassword(pw, username) {
		return ErrPassword
	}
	var other bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE username_key = ? AND id <> ?)`, key, acct).Scan(&other)
	if other {
		return ErrUsernameTaken
	}
	h := HashPassword(pw)
	_, err := s.DB.ExecContext(ctx, `UPDATE accounts SET username = ?, username_key = ?, password_hash = ?, password_at = unixepoch() WHERE id = ?`,
		strings.TrimSpace(username), key, h, acct)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return ErrUsernameTaken
	}
	return err
}

// RemovePassword drops the username and password.
func (s *Store) RemovePassword(ctx context.Context, acct int64) error {
	return affected(s.DB.ExecContext(ctx, `UPDATE accounts SET username = NULL, username_key = NULL, password_hash = NULL, password_at = NULL
		WHERE id = ? AND password_hash IS NOT NULL`, acct))
}

// PasswordAccount checks username and password: the account, or ErrNotFound
// (unknown name and wrong password look the same, and take as long).
func (s *Store) PasswordAccount(ctx context.Context, username, pw string) (int64, error) {
	key := UsernameKey(username)
	var acct int64
	var h string
	err := s.DB.QueryRowContext(ctx, `SELECT id, password_hash FROM accounts WHERE username_key = ? AND password_hash IS NOT NULL`, key).Scan(&acct, &h)
	if key == "" || errors.Is(err, sql.ErrNoRows) {
		CheckPassword(dummyHash(), pw)
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	if !CheckPassword(h, pw) {
		return 0, ErrNotFound
	}
	return acct, nil
}

// CheckAccountPassword: is pw the password of acct? (re-auth)
func (s *Store) CheckAccountPassword(ctx context.Context, acct int64, pw string) bool {
	var h sql.NullString
	s.DB.QueryRowContext(ctx, `SELECT password_hash FROM accounts WHERE id = ?`, acct).Scan(&h)
	if !h.Valid {
		CheckPassword(dummyHash(), pw)
		return false
	}
	return CheckPassword(h.String, pw)
}

// CheckAccountPhrase: is phrase the account's active recovery phrase? (re-auth;
// unlike Recover it does not use the phrase up)
func (s *Store) CheckAccountPhrase(ctx context.Context, acct int64, phrase string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ? AND recovery_hash = ?)`, acct, recoveryHash(phrase)).Scan(&ok)
	return ok
}

// ---------- sessions: signing in with a credential, freshness ----------

// SignIn opens a fresh session for acct (a password or passkey was just
// proved). The device starts in the band the person used last. old: the
// session cookie this device had (it is replaced, never reused: no fixation).
func (s *Store) SignIn(ctx context.Context, acct int64, old string) (string, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var ws int64
	tx.QueryRowContext(ctx, `SELECT coalesce((SELECT s.last_ws FROM sessions s JOIN members m ON m.workspace_id = s.last_ws AND m.account_id = s.account_id AND m.removed_at IS NULL
		WHERE s.account_id = ?1 ORDER BY s.last_seen_at DESC LIMIT 1), (SELECT workspace_id FROM members WHERE account_id = ?1 AND removed_at IS NULL ORDER BY id LIMIT 1), 0)`, acct).Scan(&ws)
	// An account in no band that was ever let in (its Muzikantkaart, own
	// recordings: HasHome) signs in to an empty home: the account itself is
	// what the person gets back. One that only ever waited has nothing.
	if ws == 0 && !s.HasHome(ctx, acct) {
		return "", ErrNoMember
	}
	if old != "" {
		if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, HashToken(old)); err != nil {
			return "", err
		}
	}
	tok, err := newSession(ctx, tx, acct, ws, true)
	if err != nil {
		return "", err
	}
	return tok, tx.Commit()
}

// MarkFresh records a re-auth on this session.
func (s *Store) MarkFresh(ctx context.Context, acct int64, token string) error {
	return affected(s.DB.ExecContext(ctx, `UPDATE sessions SET auth_at = unixepoch() WHERE token_hash = ? AND account_id = ?`, HashToken(token), acct))
}

// Fresh: may this session change credentials now? Yes within FreshFor of a
// sign-in or re-auth, or when the account has no password and no passkey
// yet (adding the first one: the session is all it has).
func (s *Store) Fresh(ctx context.Context, acct int64, token string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash = ? AND account_id = ? AND auth_at > unixepoch() - ?)
		OR NOT EXISTS(SELECT 1 FROM passkeys WHERE account_id = ?) AND (SELECT password_hash IS NULL FROM accounts WHERE id = ?)`,
		HashToken(token), acct, FreshFor, acct, acct).Scan(&ok)
	return ok
}

// FreshUntil: until when this session counts as fresh (unix s, 0: not).
func (s *Store) FreshUntil(ctx context.Context, token string) int64 {
	var at sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT auth_at FROM sessions WHERE token_hash = ?`, HashToken(token)).Scan(&at)
	if !at.Valid || at.Int64+FreshFor <= now() {
		return 0
	}
	return at.Int64 + FreshFor
}

// SessionRef is the device reference of a session ("" when unknown).
func (s *Store) SessionRef(ctx context.Context, token string) string {
	var ref sql.NullString
	s.DB.QueryRowContext(ctx, `SELECT ref FROM sessions WHERE token_hash = ?`, HashToken(token)).Scan(&ref)
	return ref.String
}

// ---------- passkeys ----------

// Passkey is one registered passkey, as its owner sees it.
type Passkey struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Synced   bool   `json:"synced"`
	Created  int64  `json:"created"`
	LastUsed int64  `json:"last_used,omitempty"`
}

// StoredPasskey is what verification needs.
type StoredPasskey struct {
	ID         int64
	Account    int64
	CredID     []byte
	PublicKey  []byte
	UserHandle []byte
	Alg        int
	SignCount  uint32
	Name       string
}

// WebAuthnHandle is the account's random WebAuthn user.id (made on first use).
func (s *Store) WebAuthnHandle(ctx context.Context, acct int64) ([]byte, error) {
	var h []byte
	if err := s.DB.QueryRowContext(ctx, `SELECT webauthn_handle FROM accounts WHERE id = ?`, acct).Scan(&h); err != nil {
		return nil, err
	}
	if len(h) > 0 {
		return h, nil
	}
	h = make([]byte, 16)
	rand.Read(h)
	if _, err := s.DB.ExecContext(ctx, `UPDATE accounts SET webauthn_handle = ? WHERE id = ? AND webauthn_handle IS NULL`, h, acct); err != nil {
		return nil, err
	}
	err := s.DB.QueryRowContext(ctx, `SELECT webauthn_handle FROM accounts WHERE id = ?`, acct).Scan(&h)
	return h, err
}

// Passkeys lists the account's passkeys, newest first.
func (s *Store) Passkeys(ctx context.Context, acct int64) ([]Passkey, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, synced, created_at, coalesce(last_used_at, 0) FROM passkeys WHERE account_id = ? ORDER BY id DESC`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Passkey{}
	for rows.Next() {
		var p Passkey
		if err := rows.Scan(&p.ID, &p.Name, &p.Synced, &p.Created, &p.LastUsed); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// PasskeyCredIDs: the credential ids of the account (excludeCredentials,
// allowCredentials).
func (s *Store) PasskeyCredIDs(ctx context.Context, acct int64) ([][]byte, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT cred_id FROM passkeys WHERE account_id = ?`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out [][]byte
	for rows.Next() {
		var b []byte
		if err := rows.Scan(&b); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// AddPasskey stores a verified credential for acct (at most 20 per account).
func (s *Store) AddPasskey(ctx context.Context, acct int64, p StoredPasskey, synced bool) (int64, error) {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM passkeys WHERE account_id = ?`, acct).Scan(&n)
	if n >= 20 {
		return 0, ErrBusy
	}
	var id int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO passkeys(account_id, cred_id, public_key, user_handle, alg, sign_count, name, synced, created_at)
		VALUES (?,?,?,?,?,?,?,?,unixepoch()) RETURNING id`, acct, p.CredID, p.PublicKey, p.UserHandle, p.Alg, p.SignCount, p.Name, synced).Scan(&id)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return 0, ErrDuplicate // the same authenticator credential twice
	}
	return id, err
}

// PasskeyByCred finds a passkey by its credential id.
func (s *Store) PasskeyByCred(ctx context.Context, cred []byte) (StoredPasskey, error) {
	var p StoredPasskey
	err := s.DB.QueryRowContext(ctx, `SELECT id, account_id, cred_id, public_key, user_handle, alg, sign_count, name FROM passkeys WHERE cred_id = ?`, cred).
		Scan(&p.ID, &p.Account, &p.CredID, &p.PublicKey, &p.UserHandle, &p.Alg, &p.SignCount, &p.Name)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

// UsePasskey records a successful sign-in: the new counter, only if it did
// not change meanwhile (two parallel uses of one assertion cannot both win).
func (s *Store) UsePasskey(ctx context.Context, p StoredPasskey, count uint32) error {
	return affected(s.DB.ExecContext(ctx, `UPDATE passkeys SET sign_count = ?, last_used_at = unixepoch() WHERE id = ? AND sign_count = ?`, count, p.ID, p.SignCount))
}

// RemovePasskey deletes one of the account's passkeys; its name for the notice.
func (s *Store) RemovePasskey(ctx context.Context, acct, id int64) (string, error) {
	var name string
	err := s.DB.QueryRowContext(ctx, `DELETE FROM passkeys WHERE id = ? AND account_id = ? RETURNING name`, id, acct).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return name, err
}

// ---------- WebAuthn challenges ----------

// ChallengeTTL: how long a challenge may be answered.
const ChallengeTTL = 5 * 60

// NewChallenge makes a 32-byte single-use challenge of kind (register |
// login | reauth). register and reauth are bound to the asking session.
// At most 2000 open at once (signed-out login challenges cost a row each).
func (s *Store) NewChallenge(ctx context.Context, kind string, acct int64, token string) ([]byte, error) {
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM webauthn_challenges WHERE expires_at <= unixepoch()`); err != nil {
		return nil, err
	}
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM webauthn_challenges`).Scan(&n)
	if n >= 2000 {
		return nil, ErrBusy
	}
	ch := make([]byte, 32)
	rand.Read(ch)
	var sess []byte
	if token != "" {
		sess = HashToken(token)
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO webauthn_challenges(hash, kind, account_id, session_hash, expires_at) VALUES (?,?,?,?,unixepoch()+?)`,
		HashToken("webauthn:"+string(ch)), kind, nullable(acct), sess, ChallengeTTL)
	return ch, err
}

// TakeChallenge consumes a challenge (as found in clientDataJSON) of kind.
// For register and reauth it must belong to acct and the session token.
// A second use, an expired one or another kind is ErrNotFound.
func (s *Store) TakeChallenge(ctx context.Context, ch []byte, kind string, acct int64, token string) error {
	var a sql.NullInt64
	var sess []byte
	err := s.DB.QueryRowContext(ctx, `DELETE FROM webauthn_challenges WHERE hash = ? AND kind = ? AND expires_at > unixepoch() RETURNING account_id, session_hash`,
		HashToken("webauthn:"+string(ch)), kind).Scan(&a, &sess)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if kind != "login" && (a.Int64 != acct || subtle.ConstantTimeCompare(sess, HashToken(token)) != 1) {
		return ErrNotFound
	}
	return nil
}

// ---------- security notices for the person (account_alerts) ----------

// Alert is a security notice on all of a person's devices.
type Alert struct {
	ID      int64        `json:"id"`
	Kind    string       `json:"kind"`
	Detail  string       `json:"detail,omitempty"`
	At      int64        `json:"at"`
	Seen    bool         `json:"seen"`
	Mine    bool         `json:"mine,omitempty"` // this device caused it
	Reclaim *ReclaimInfo `json:"reclaim,omitempty"`
	// recover_*: an admin return code for this account (recover.go).
	Recovery *RecoveryInfo `json:"recovery,omitempty"`
	// memoriam: two lids marked the person in memoriam (memoriam.go).
	Memoriam *MemoriamAlert `json:"memoriam,omitempty"`
}

// Alert kinds:
//   passkey_added, passkey_removed, password_set, password_removed  (detail: name / username)
//   accounts_linked  another account of the person was folded into this one (detail: ViaCode, ViaPhrase, ViaAdmin)
//   reclaim_target   a band wants to move your member there to a new account (can stop)
//   reclaim_peer     a member of your band is being reclaimed in another band (a lid there; can stop)
//   reclaim_ask      a lid of your band started a reclaim that needs your approval
//   reclaim_wait     a reclaim in your band is in its wait (a lid; can stop)
//   reclaim_done     the reclaim finished (old account: you lost that band; new: you got it)
//   reclaim_stopped  a reclaim that concerned you was stopped
//   memoriam         lids of a band marked you in memoriam (detail: the mark's id; can undo for 30 days)
//   recover_admin    (an admin) another admin made a return code (detail: the line)
//   recover_target   a return code for this account was redeemed; the fold follows the wait (can stop with a credential)
//   recover_new      you redeemed a return code; your account comes back after the wait
//   recover_done     the wait is over: the new account was folded into this one
//   recover_stopped  a return code that concerned you was stopped
//   second_way_gig   the evening before your first gig, without a second way in

// AddAlert records a notice for acct; ref is the causing device's session ref.
func (s *Store) AddAlert(ctx context.Context, q queryer, acct int64, kind, detail string, reclaim int64, ref string) error {
	if q == nil {
		q = s.DB
	}
	_, err := q.ExecContext(ctx, `INSERT INTO account_alerts(account_id, kind, detail, reclaim_id, session_ref, created_at) VALUES (?,?,?,?,?,?)`,
		acct, kind, detail, nullable(reclaim), nullable(ref), now())
	return err
}

// Alerts lists the person's notices of the last 30 days, newest first (at
// most 30), with the reclaim each is about as this account may see it.
func (s *Store) Alerts(ctx context.Context, acct int64, token string) ([]Alert, error) {
	ref := s.SessionRef(ctx, token)
	rows, err := s.DB.QueryContext(ctx, `SELECT id, kind, detail, created_at, seen_at IS NOT NULL, coalesce(session_ref, '') = ? AND ? <> '', coalesce(reclaim_id, 0)
		FROM account_alerts WHERE account_id = ? AND created_at > unixepoch() - 30*86400 ORDER BY id DESC LIMIT 30`, ref, ref, acct)
	if err != nil {
		return nil, err
	}
	type row struct {
		a  Alert
		rc int64
	}
	var rs []row
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.a.ID, &x.a.Kind, &x.a.Detail, &x.a.At, &x.a.Seen, &x.a.Mine, &x.rc); err != nil {
			rows.Close()
			return nil, err
		}
		rs = append(rs, x)
	}
	rows.Close()
	out := []Alert{}
	for _, x := range rs {
		if x.rc != 0 {
			if info, err := s.reclaimFor(ctx, acct, x.rc, x.a.Kind); err == nil {
				x.a.Reclaim = &info
			}
		}
		if strings.HasPrefix(x.a.Kind, "recover_") && x.a.Kind != "recover_admin" {
			var id int64
			fmt.Sscan(x.a.Detail, &id)
			if info, ok := s.recoveryFor(ctx, acct, id); ok {
				x.a.Recovery = &info
			}
			x.a.Detail = ""
		}
		if x.a.Kind == "memoriam" {
			x.a.Memoriam = s.memoriamAlert(ctx, acct, x.a.Detail)
			x.a.Detail = ""
		}
		out = append(out, x.a)
	}
	return out, rows.Err()
}

// SeenAlerts marks the person's notices seen (ids; all when empty).
func (s *Store) SeenAlerts(ctx context.Context, acct int64, ids []int64) error {
	if len(ids) == 0 {
		_, err := s.DB.ExecContext(ctx, `UPDATE account_alerts SET seen_at = unixepoch() WHERE account_id = ? AND seen_at IS NULL`, acct)
		return err
	}
	for _, id := range ids {
		if _, err := s.DB.ExecContext(ctx, `UPDATE account_alerts SET seen_at = unixepoch() WHERE account_id = ? AND id = ?`, acct, id); err != nil {
			return err
		}
	}
	return nil
}

// clock is the store's time for the reclaim wait (Store.Now; tests move it).
func (s *Store) clock() int64 {
	if s.Now != nil {
		return s.Now().Unix()
	}
	return time.Now().Unix()
}
