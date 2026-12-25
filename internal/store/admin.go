package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// Server admin tooling (DESIGN §6.4): the admin flag, server switches,
// plans and the allowlist, band pauses and badges, and the audit log. The
// web (/beheer, server/admin.go) and the CLI (`akkoord admin …`) call the
// same functions, so every action is logged the same way.

var (
	ErrLastAdmin = errors.New("the last admin cannot be removed")
	ErrPlan      = errors.New("unknown plan")
	ErrPlanInUse = errors.New("plan in use")
	ErrBadge     = errors.New("unknown badge")
	ErrWaitTier  = errors.New("not approved in any band")
	ErrLimit     = errors.New("limit reached")
)

// Actor is who did an admin action: an account, or the CLI (Account 0).
type Actor struct {
	Account int64
	Name    string
}

// CLI is the actor of `akkoord admin …` on the server.
var CLI = Actor{Name: "CLI"}

// ---------- settings ----------

// Setting keys.
const (
	PauseInvites  = "invites"  // new band invites (all bands)
	PauseJoin     = "join"     // joining with an existing band invite link
	PauseBands    = "bands"    // starting a new band from the band menu
	PauseRequests = "requests" // accepting "Band aanvragen" requests

	AccessOpen      = "open"
	AccessAllowlist = "allowlist"

	keyAccess       = "access"
	keyBandsPerWeek = "bands_per_week"
	keyPowBits      = "pow_bits"
	keyAdminSetup   = "admin_setup"
	keyAdminOffer   = "admin_offer"
	keySecret       = "request_secret"
)

// Pauses are the switches, in the order /beheer shows them. Device sign-in,
// passkeys, passwords and reclaim are never among them.
var Pauses = []string{PauseInvites, PauseJoin, PauseBands, PauseRequests}

const (
	DefaultBandsPerWeek = 3
	DefaultPowBits      = 16
)

func (s *Store) Setting(ctx context.Context, key string) string {
	var v string
	s.DB.QueryRowContext(ctx, `SELECT value FROM server_settings WHERE key = ?`, key).Scan(&v)
	return v
}

func (s *Store) setSetting(ctx context.Context, q queryer, key, value string) error {
	if q == nil {
		q = s.DB
	}
	_, err := q.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}

func (s *Store) intSetting(ctx context.Context, key string, def int) int {
	v := s.Setting(ctx, key)
	if n, err := strconv.Atoi(v); err == nil {
		return n
	}
	return def
}

// Pause is one switch with the message people see while it is on.
type Pause struct {
	On      bool   `json:"on"`
	Message string `json:"message"`
}

// Config is the server's switches and numbers.
type Config struct {
	Pauses         map[string]Pause `json:"pauses"`
	Access         string           `json:"access"`
	BandsPerWeek   int              `json:"bands_per_week"`
	PowBits        int              `json:"pow_bits"`
	Push           bool             `json:"push"` // Web Push on (push.go); off: only notifications in an open tab
	PublicDiscover bool             `json:"public_discover"`
	PublicAgenda   bool             `json:"public_agenda"`  // the public agenda /uitagenda and its feeds (publicagenda.go)
	ReleaseCovers  bool             `json:"release_covers"` // covers may reach beyond the band's aanhang (releases.go)
	DefaultPlan    string           `json:"default_plan"`   // the plan new bands get (plans.go)
	GraceDays      int              `json:"plan_grace_days"`
	SecretCaps     SecretCaps       `json:"secret_caps"`
	// Months without use before an account is listed under Lang niet
	// gebruikt (inactive.go).
	InactiveMonths int `json:"inactive_months"`
}

func (s *Store) Config(ctx context.Context) Config {
	c := Config{SecretCaps: s.SecretCaps(ctx), Pauses: map[string]Pause{}, Access: s.Access(ctx), BandsPerWeek: s.BandsPerWeek(ctx), PowBits: s.PowBits(ctx), Push: !s.PushOff(ctx), PublicAgenda: !s.PublicAgendaOff(ctx), PublicDiscover: s.PublicDiscoverOn(ctx), ReleaseCovers: s.ReleaseCoversOn(ctx),
		DefaultPlan: s.DefaultPlan(ctx), GraceDays: s.PlanGraceDays(ctx), InactiveMonths: s.InactiveMonths(ctx)}
	for _, p := range Pauses {
		on, msg := s.switchOn(ctx, p)
		c.Pauses[p] = Pause{On: on, Message: msg}
	}
	return c
}

// Paused: is this switch on, and its message. While a shutdown is planned
// (shutdown.go) starting a band and Band aanvragen are closed with its notice.
func (s *Store) Paused(ctx context.Context, what string) (bool, string) {
	if what == PauseBands || what == PauseRequests {
		if sd := s.ShutdownPlan(ctx); sd != nil {
			return true, sd.Notice
		}
	}
	return s.switchOn(ctx, what)
}

// switchOn is the admin's own switch (Beheer shows it as set).
func (s *Store) switchOn(ctx context.Context, what string) (bool, string) {
	return s.Setting(ctx, "pause_"+what) == "1", s.Setting(ctx, "pause_"+what+"_msg")
}

func (s *Store) Access(ctx context.Context) string {
	if s.Setting(ctx, keyAccess) == AccessAllowlist {
		return AccessAllowlist
	}
	return AccessOpen
}

func (s *Store) BandsPerWeek(ctx context.Context) int {
	return s.intSetting(ctx, keyBandsPerWeek, DefaultBandsPerWeek)
}

func (s *Store) PowBits(ctx context.Context) int {
	return s.intSetting(ctx, keyPowBits, DefaultPowBits)
}

func validPause(what string) bool {
	for _, p := range Pauses {
		if p == what {
			return true
		}
	}
	return false
}

// SetPause turns a switch on or off (with its message).
func (s *Store) SetPause(ctx context.Context, a Actor, what string, on bool, msg string) error {
	if !validPause(what) {
		return fmt.Errorf("unknown pause %q (want %s)", what, strings.Join(Pauses, ", "))
	}
	v := "0"
	if on {
		v = "1"
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, "pause_"+what, v); err != nil {
			return err
		}
		if err := s.setSetting(ctx, tx, "pause_"+what+"_msg", msg); err != nil {
			return err
		}
		action := "pause"
		if !on {
			action = "unpause"
		}
		return s.logTx(ctx, tx, a, action, what, msg)
	})
}

// SetAccess sets the access mode (open | allowlist).
func (s *Store) SetAccess(ctx context.Context, a Actor, mode string) error {
	if mode != AccessOpen && mode != AccessAllowlist {
		return fmt.Errorf("access mode must be open or allowlist")
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, keyAccess, mode); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "access", mode, "")
	})
}

// SetNumber sets bands_per_week (0–100) or pow_bits (8–28).
func (s *Store) SetNumber(ctx context.Context, a Actor, key string, n int) error {
	switch {
	case key == keyBandsPerWeek && n >= 0 && n <= 100:
	case key == keyPowBits && n >= 8 && n <= 28:
	case key == CardQuotaSetting && n >= 1 && n <= 100000:
	default:
		return fmt.Errorf("bands_per_week 0–100, pow_bits 8–28 or card_quota_mb 1–100000")
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, key, strconv.Itoa(n)); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "set", key, strconv.Itoa(n))
	})
}

func (s *Store) tx(ctx context.Context, f func(*sql.Tx) error) error {
	return s.transaction(ctx, nil, f)
}

// snapshot keeps read-only views concurrent with the encoder's writes.
func (s *Store) snapshot(ctx context.Context, f func(*sql.Tx) error) error {
	return s.transaction(ctx, &sql.TxOptions{ReadOnly: true}, f)
}

func (s *Store) transaction(ctx context.Context, opts *sql.TxOptions, f func(*sql.Tx) error) error {
	tx, err := s.DB.BeginTx(ctx, opts)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := f(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// ---------- the audit log ----------

// LogEntry is one admin action.
type LogEntry struct {
	Category string `json:"category,omitempty"`
	ID       int64  `json:"id"`
	At       int64  `json:"at"`
	Actor    string `json:"actor"`
	Action   string `json:"action"`
	Target   string `json:"target"`
	Detail   string `json:"detail,omitempty"`
}

func (s *Store) logTx(ctx context.Context, q queryer, a Actor, action, target, detail string) error {
	if q == nil {
		q = s.DB
	}
	_, err := q.ExecContext(ctx, `INSERT INTO admin_log(at, actor, actor_name, action, target, detail) VALUES (?,?,?,?,?,?)`,
		s.clock(), nullable(a.Account), a.Name, action, target, detail)
	return err
}

// AdminLog lists the newest entries.
func (s *Store) AdminLog(ctx context.Context, limit int) ([]LogEntry, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, at, actor_name, action, target, detail FROM admin_log ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LogEntry{}
	for rows.Next() {
		var e LogEntry
		if err := rows.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.Detail); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// ---------- admins ----------

func (s *Store) IsAdmin(ctx context.Context, acct int64) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT admin_at IS NOT NULL FROM accounts WHERE id = ?`, acct).Scan(&ok)
	return ok
}

func (s *Store) AnyAdmin(ctx context.Context) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM accounts WHERE admin_at IS NOT NULL)`).Scan(&ok)
	return ok
}

// Admins lists the admin account ids.
func (s *Store) Admins(ctx context.Context) []int64 {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM accounts WHERE admin_at IS NOT NULL ORDER BY id`)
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

// AccountName is how an account is known: its first band name ("Anna").
func (s *Store) AccountName(ctx context.Context, acct int64) string {
	var n string
	s.DB.QueryRowContext(ctx, `SELECT display_name FROM members WHERE account_id = ? AND removed_at IS NULL ORDER BY id LIMIT 1`, acct).Scan(&n)
	if n == "" {
		n = fmt.Sprintf("account %d", acct)
	}
	return n
}

// SetAdmin grants or revokes admin. The last admin stays. Both the account
// and every admin get a notice (account_alerts: admin_granted,
// admin_revoked, admin_changed).
func (s *Store) SetAdmin(ctx context.Context, a Actor, acct int64, on bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		// Reserve the writer before reading the current and last-admin state.
		// A background job can otherwise invalidate the read snapshot before
		// the UPDATE, bypassing SQLite's busy timeout on promotion to a writer.
		if _, err := tx.ExecContext(ctx, `UPDATE accounts SET admin_at=admin_at WHERE 0`); err != nil {
			return err
		}
		var was sql.NullInt64
		if err := tx.QueryRowContext(ctx, `SELECT admin_at FROM accounts WHERE id = ?`, acct).Scan(&was); err != nil {
			return ErrNotFound
		}
		if was.Valid == on {
			return nil
		}
		if !on {
			var n int
			tx.QueryRowContext(ctx, `SELECT count(*) FROM accounts WHERE admin_at IS NOT NULL`).Scan(&n)
			if n <= 1 {
				return ErrLastAdmin
			}
			if err := s.revokeUpdater(ctx, tx, a, acct); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE accounts SET admin_at = NULL WHERE id = ?`, acct); err != nil {
				return err
			}
		} else if _, err := tx.ExecContext(ctx, `UPDATE accounts SET admin_at = ? WHERE id = ?`, s.clock(), acct); err != nil {
			return err
		}
		name := s.AccountName(ctx, acct)
		action, kind := "admin_grant", "admin_granted"
		if !on {
			action, kind = "admin_revoke", "admin_revoked"
		}
		if err := s.logTx(ctx, tx, a, action, fmt.Sprintf("%s (account %d)", name, acct), ""); err != nil {
			return err
		}
		if err := s.AddAlert(ctx, tx, acct, kind, a.Name, 0, ""); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, `SELECT id FROM accounts WHERE admin_at IS NOT NULL AND id <> ?`, acct)
		if err != nil {
			return err
		}
		var others []int64
		for rows.Next() {
			var id int64
			rows.Scan(&id)
			others = append(others, id)
		}
		rows.Close()
		verb := "beheerder gemaakt"
		if !on {
			verb = "geen beheerder meer"
		}
		for _, id := range others {
			if err := s.AddAlert(ctx, tx, id, "admin_changed", fmt.Sprintf("%s: %s (door %s)", name, verb, a.Name), 0, ""); err != nil {
				return err
			}
		}
		return nil
	})
}

// AccountInfo is an account as /beheer and `admin list` show it.
type AccountInfo struct {
	HasPassword bool     `json:"has_password"`
	Passkeys    int      `json:"passkeys"`
	LastActive  int64    `json:"last_active,omitempty"`
	ID          int64    `json:"id"`
	Name        string   `json:"name"`
	Names       []string `json:"names"`
	Bands       []string `json:"bands"`
	Username    string   `json:"username,omitempty"`
	Admin       bool     `json:"admin"`
	Created     int64    `json:"created"`
	Trust       *Trust   `json:"trust,omitempty"`    // filled for /beheer (trust.go)
	Mediator    bool     `json:"mediator,omitempty"` // the Bemiddelaar role (mediation.go), filled for /beheer
	Deleted     bool     `json:"deleted,omitempty"`  // Account verwijderen ran (filled by AdminAccountsPage)
	// The confirmed e-mail address, for sign-in support (band leader's
	// decision, 18 Dec 2026); only in the paged Beheer list.
	Email string `json:"email,omitempty"`
	// Bands where this is the last lid, only in the Lang niet gebruikt
	// list: deleting the account makes them read-only (inactive.go).
	LastLid []string `json:"last_lid,omitempty"`
}

// Accounts finds accounts by a member name, band name or username (all
// when q is empty), at most 100.
func (s *Store) Accounts(ctx context.Context, q string) ([]AccountInfo, error) {
	like := "%" + strings.ToLower(strings.TrimSpace(q)) + "%"
	rows, err := s.DB.QueryContext(ctx, `SELECT a.id, coalesce(a.username, ''), a.admin_at IS NOT NULL, a.created_at FROM accounts a
		WHERE ?1 = '%%' OR lower(coalesce(a.username, '')) LIKE ?1
			OR EXISTS (SELECT 1 FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = a.id AND m.removed_at IS NULL
				AND (lower(m.display_name) LIKE ?1 OR lower(w.name) LIKE ?1))
			OR CAST(a.id AS TEXT) = ?2
		ORDER BY a.admin_at IS NULL, a.id LIMIT 100`, like, strings.TrimSpace(q))
	if err != nil {
		return nil, err
	}
	out := []AccountInfo{}
	for rows.Next() {
		var x AccountInfo
		if err := rows.Scan(&x.ID, &x.Username, &x.Admin, &x.Created); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, x)
	}
	rows.Close()
	for i := range out {
		x := &out[i]
		x.Names, x.Bands = []string{}, []string{}
		r, err := s.DB.QueryContext(ctx, `SELECT m.display_name, w.name FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ? AND m.removed_at IS NULL ORDER BY m.id`, x.ID)
		if err != nil {
			return nil, err
		}
		for r.Next() {
			var n, b string
			r.Scan(&n, &b)
			if !slices.Contains(x.Names, n) {
				x.Names = append(x.Names, n)
			}
			x.Bands = append(x.Bands, b)
		}
		r.Close()
		x.Name = fmt.Sprintf("account %d", x.ID)
		if len(x.Names) > 0 {
			x.Name = x.Names[0]
		}
	}
	return out, nil
}

// ---------- becoming admin ----------

// AdminClaimTTL: a code from `akkoord admin claim` lives 10 minutes.
const AdminClaimTTL = 600

// AdminClaimCode makes a one-time code (12 symbols, stored hashed).
func (s *Store) AdminClaimCode(ctx context.Context) (string, error) {
	code := invite.Reclaim()
	return code, s.tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM admin_claims WHERE expires_at <= ?`, s.clock()); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO admin_claims(hash, expires_at) VALUES (?, ?)`, HashToken("admin:"+code), s.clock()+AdminClaimTTL); err != nil {
			return err
		}
		return s.logTx(ctx, tx, CLI, "admin_claim_code", "", "")
	})
}

// RedeemAdminClaim: the signed-in account typed a claim code. Single use.
func (s *Store) RedeemAdminClaim(ctx context.Context, acct int64, name, typed string) error {
	code, ok := invite.CanonReclaim(typed)
	if !ok {
		return ErrNotFound
	}
	res, err := s.DB.ExecContext(ctx, `DELETE FROM admin_claims WHERE hash = ? AND expires_at > ?`, HashToken("admin:"+code), s.clock())
	if err := affected(res, err); err != nil {
		return err
	}
	return s.SetAdmin(ctx, Actor{Account: acct, Name: name + " (beheerderscode)"}, acct, true)
}

// MarkAdminSetup: the CLI made the first setup link of a server without an
// admin; whoever joins with it is offered admin once.
func (s *Store) MarkAdminSetup(ctx context.Context, token string) error {
	if s.AnyAdmin(ctx) {
		return nil
	}
	return s.setSetting(ctx, nil, keyAdminSetup, hex.EncodeToString(HashToken(token)))
}

// NoteSetupJoin: acct joined with token; if it was the marked setup link,
// the account gets the offer.
func (s *Store) NoteSetupJoin(ctx context.Context, token string, acct int64) {
	mark := s.Setting(ctx, keyAdminSetup)
	if mark == "" || acct == 0 || s.AnyAdmin(ctx) {
		return
	}
	tok, _ := invite.Canon(token)
	if mark != hex.EncodeToString(HashToken(tok)) && mark != hex.EncodeToString(HashToken(token)) {
		return
	}
	s.tx(ctx, func(tx *sql.Tx) error {
		s.setSetting(ctx, tx, keyAdminSetup, "")
		return s.setSetting(ctx, tx, keyAdminOffer, strconv.FormatInt(acct, 10))
	})
}

// AdminOffer: is "Maak mij beheerder" offered to acct (no admin yet)?
func (s *Store) AdminOffer(ctx context.Context, acct int64) bool {
	return s.Setting(ctx, keyAdminOffer) == strconv.FormatInt(acct, 10) && !s.AnyAdmin(ctx)
}

// TakeAdminOffer answers the offer (once: either way it is gone).
func (s *Store) TakeAdminOffer(ctx context.Context, acct int64, name string, accept bool) error {
	if !s.AdminOffer(ctx, acct) {
		return ErrNotFound
	}
	if err := s.setSetting(ctx, nil, keyAdminOffer, ""); err != nil {
		return err
	}
	if !accept {
		return nil
	}
	return s.SetAdmin(ctx, Actor{Account: acct, Name: name + " (eerste lid)"}, acct, true)
}

// ---------- plans ----------

// Plan is a set of limits (0: none). No payments.
type Plan struct {
	Rank         int    `json:"rank"`
	LiveHours    int64  `json:"live_hours"`
	FrameworksGB int64  `json:"frameworks_gb"`
	Rev          int64  `json:"rev"`
	MaxFileMB    int64  `json:"max_file_mb"`
	Parts        string `json:"parts"`
	Video        bool   `json:"video"`
	Alignment    bool   `json:"alignment"`
	Live         bool   `json:"live"`
	Key          string `json:"key"`
	Label        string `json:"label"`
	MaxMembers   int    `json:"max_members"`
	StorageMB    int64  `json:"storage_mb"`
	MediaMB      int64  `json:"media_mb"`
	MayInvite    bool   `json:"may_invite"`
	MayPublic    bool   `json:"may_public"` // a public band page (migration 0033)
	// Band-facing text (≤600 characters). The operator may name terms or a
	// price here; Akkoord itself stores no price.
	Description string `json:"description"`
	Offered     bool   `json:"offered"` // bands may ask for this plan
	Bands       int    `json:"bands"`
}

func (s *Store) Plans(ctx context.Context) ([]Plan, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT p.key,p.plan_rank, p.label, p.max_members, p.storage_mb, p.media_mb, p.may_invite, p.may_public,p.max_file_mb,p.parts,p.video,p.alignment,p.live,p.live_hours,p.frameworks_gb,p.rev,p.description,p.offered, (SELECT count(*) FROM workspaces w WHERE w.plan = p.key)
		FROM plans p ORDER BY p.key = 'basis' DESC,p.plan_rank,p.key`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Plan{}
	for rows.Next() {
		var p Plan
		if err := rows.Scan(&p.Key, &p.Rank, &p.Label, &p.MaxMembers, &p.StorageMB, &p.MediaMB, &p.MayInvite, &p.MayPublic, &p.MaxFileMB, &p.Parts, &p.Video, &p.Alignment, &p.Live, &p.LiveHours, &p.FrameworksGB, &p.Rev, &p.Description, &p.Offered, &p.Bands); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// DeletePlan removes a plan no band uses (basis stays).
func (s *Store) DeletePlan(ctx context.Context, a Actor, key string) error {
	return s.DeletePlanAt(ctx, a, key, nil)
}

func (s *Store) DeletePlanAt(ctx context.Context, a Actor, key string, base *int64) error {
	if key == "basis" || key == s.DefaultPlan(ctx) {
		return ErrPlanInUse
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var rev int64
		err := tx.QueryRowContext(ctx, `DELETE FROM plans WHERE key=?1 AND NOT EXISTS(SELECT 1 FROM workspaces WHERE plan=?1) RETURNING rev`, key).Scan(&rev)
		if errors.Is(err, sql.ErrNoRows) {
			var inUse bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM workspaces WHERE plan=?)", key).Scan(&inUse); err != nil {
				return err
			}
			if inUse {
				return ErrPlanInUse
			}
			return ErrPlan
		}
		if err != nil {
			return err
		}
		if base != nil && rev != *base {
			return ErrStale
		}
		if _, err := capabilityRevision(ctx, tx, key, 0, rev, map[string]bool{"deleted": true}); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "plan_delete", key, "")
	})
}

// ---------- bands ----------

// Limits is what a band may do now.
type Limits struct {
	Plan    Plan       `json:"plan"`
	Allowed bool       `json:"allowed"`
	Status  BandStatus `json:"status"`
	Members int        `json:"members"`
}

func (s *Store) BandLimits(ctx context.Context, ws int64) (Limits, error) {
	var l Limits
	var since sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT w.plan, coalesce(p.label, w.plan), coalesce(p.max_members, 0), coalesce(p.storage_mb, 0), coalesce(p.media_mb, 0), p.may_invite,p.may_public,p.max_file_mb,p.parts,p.video,p.alignment,p.live,p.live_hours,p.frameworks_gb,p.rev,coalesce(p.description,''),
			w.allowed, w.status, w.status_reason, w.status_note, w.status_at, (SELECT count(*) FROM members m WHERE m.workspace_id = w.id AND m.removed_at IS NULL)
		FROM workspaces w LEFT JOIN plans p ON p.key = w.plan WHERE w.id = ?`, ws).Scan(
		&l.Plan.Key, &l.Plan.Label, &l.Plan.MaxMembers, &l.Plan.StorageMB, &l.Plan.MediaMB, &l.Plan.MayInvite, &l.Plan.MayPublic, &l.Plan.MaxFileMB, &l.Plan.Parts, &l.Plan.Video, &l.Plan.Alignment, &l.Plan.Live, &l.Plan.LiveHours, &l.Plan.FrameworksGB, &l.Plan.Rev, &l.Plan.Description, &l.Allowed, &l.Status.State, &l.Status.Reason, &l.Status.Note, &since, &l.Members)
	if errors.Is(err, sql.ErrNoRows) {
		return l, ErrNotFound
	}
	l.Status.Since = since.Int64
	if err == nil && l.Status.Reason == ReasonMove {
		l.Status.Move = s.bandMove(ctx, ws)
	}
	if err == nil {
		s.shutdownOverlay(ctx, &l.Status)
	}
	return l, err
}

// GrowthRefused says why a band may not take in someone new ("" when it may).
func (s *Store) GrowthRefused(ctx context.Context, ws int64) (reason string, err error) {
	l, err := s.BandLimits(ctx, ws)
	if err != nil {
		return "", err
	}
	switch {
	case l.Status.State == BandReadonly:
		return "readonly", nil
	case s.Draft(ctx, ws):
		return "draft", nil
	case s.Access(ctx) == AccessAllowlist && !l.Allowed:
		return "allowlist", nil
	case !l.Plan.MayInvite:
		return "plan", nil
	case l.Plan.MaxMembers > 0 && l.Members >= l.Plan.MaxMembers:
		return "members", nil
	}
	return "", nil
}

// BandStorage: the bytes a band's recordings and media (photos, videos and
// their derived files) take on disk: what the plan's storage limit counts.
func (s *Store) BandStorage(ctx context.Context, ws int64) int64 {
	var n int64
	s.DB.QueryRowContext(ctx, `SELECT coalesce(sum(size), 0) FROM recordings WHERE workspace_id = ?`, ws).Scan(&n)
	m, _ := s.BandMediaBytes(ctx, ws)
	return n + m + s.BandPartBytes(ctx, ws)
}

// MediaQuota applies the smaller positive plan and operator limit.
func (s *Store) MediaQuota(ctx context.Context, ws, def int64) int64 {
	if l, err := s.BandLimits(ctx, ws); err == nil && l.Plan.MediaMB > 0 {
		return Ceiling(l.Plan.MediaMB<<20, def)
	}
	return def
}

// UploadQuota compares both limits and reservations in one read. A failed
// read is an error, never an exemption from the plan.
type UploadQuota struct {
	Used, Limit, MediaUsed, MediaLimit int64
}

func (s *Store) UploadQuota(ctx context.Context, ws, mediaLimit int64) (UploadQuota, error) {
	var q UploadQuota
	err := s.DB.QueryRowContext(ctx, `SELECT p.storage_mb*1048576,p.media_mb*1048576,
 CASE WHEN p.storage_mb>0 THEN
 coalesce((SELECT sum(size) FROM recordings WHERE workspace_id=w.id),0)+
 coalesce((SELECT sum(bytes) FROM recording_parts WHERE workspace_id=w.id),0) ELSE 0 END,
 CASE WHEN p.storage_mb>0 OR p.media_mb>0 OR ?2>0 THEN
 coalesce((SELECT sum(max(bytes,size)) FROM media WHERE workspace_id=w.id),0) ELSE 0 END
 FROM workspaces w JOIN plans p ON p.key=w.plan WHERE w.id=?1`, ws, mediaLimit).Scan(&q.Limit, &q.MediaLimit, &q.Used, &q.MediaUsed)
	q.Used += q.MediaUsed
	q.MediaLimit = Ceiling(q.MediaLimit, mediaLimit)
	return q, err
}

// AdminBand is a band as /beheer lists it.
type AdminBand struct {
	Rev        int64        `json:"rev"`
	Effective  Capabilities `json:"effective"`
	Overrides  Overrides    `json:"overrides"`
	Recordings int64        `json:"recordings"`
	Media      int64        `json:"media"`
	ID         int64        `json:"id"`
	Name       string       `json:"name"`
	Slug       string       `json:"slug"`
	Members    int          `json:"members"`
	Storage    int64        `json:"storage"`
	PartsBytes int64        `json:"parts_bytes"`
	Plan       string       `json:"plan"`
	Allowed    bool         `json:"allowed"`
	Status     BandStatus   `json:"status"`
	Created    int64        `json:"created"`
	LastActive int64        `json:"last_active,omitempty"`
	Badges     []Badge      `json:"badges"`
	PlanUntil  int64        `json:"plan_until,omitempty"`    // end of the plan period (unix s), 0: none
	Review     bool         `json:"invite_review,omitempty"` // new invites wait for an admin (trust.go)
}

func (s *Store) AdminBands(ctx context.Context) ([]AdminBand, error) {
	v, err := s.AdminBandsPage(ctx, AdminQuery{})
	return v.Items, err
}

func (s *Store) bandName(ctx context.Context, q queryer, ws int64) (string, error) {
	var n string
	if err := q.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, ws).Scan(&n); err != nil {
		return "", ErrNotFound
	}
	return fmt.Sprintf("%s (band %d)", n, ws), nil
}

// SetBandPlan assigns a plan.
func (s *Store) SetBandPlan(ctx context.Context, a Actor, ws int64, plan string) error {
	return s.SetBandFeatures(ctx, a, ws, &plan, nil, nil)
}

// SetBandAllowed puts a band on the allowlist or takes it off.
func (s *Store) SetBandAllowed(ctx context.Context, a Actor, ws int64, on bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		name, err := s.bandName(ctx, tx, ws)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET allowed = ? WHERE id = ?`, on, ws); err != nil {
			return err
		}
		action := "band_allow"
		if !on {
			action = "band_disallow"
		}
		return s.logTx(ctx, tx, a, action, name, "")
	})
}

// Band states (DESIGN §6.4): one state with a reason, for both a pause by
// the admin and a plan that ran out (no payments yet: an admin sets it).
const (
	BandActive   = "active"   // normal
	BandGrace    = "grace"    // the plan is running out: works, the band is told
	BandReadonly = "readonly" // the whole band is read-only; nothing is deleted
	BandDraft    = "draft"    // the band's request waits for the admin (A2 M36): works inside, reaches nobody outside

	ReasonAdmin = "admin" // paused by the server admin
	ReasonPlan  = "plan"  // the plan expired
	// ReasonRest ("rustend", lineup.go): the lids put the band to rest; only
	// Wekken (or the admin) lifts it.
)

// ErrBandStatus: an unknown state or reason.
var ErrBandStatus = errors.New("unknown band status")

// BandStatus is a band's state, why, and the note it sees.
type BandStatus struct {
	Fallback string    `json:"fallback,omitempty"`
	State    string    `json:"state"`
	Reason   string    `json:"reason,omitempty"`
	Note     string    `json:"note,omitempty"`
	Since    int64     `json:"since,omitempty"`
	Closes   int64     `json:"closes,omitempty"` // unix ms: the band is being closed and is deleted then (bandclose.go)
	Move     *BandMove `json:"move,omitempty"`   // reason move: which side and the other server (moves.go)
}

// SetBandStatus sets a band's state. Active clears the reason and note;
// grace defaults to the plan reason, read-only to the admin.
func (s *Store) SetBandStatus(ctx context.Context, a Actor, ws int64, st BandStatus) error {
	switch st.State {
	case BandActive:
		st.Reason, st.Note = "", ""
	case BandGrace:
		if st.Reason == "" {
			st.Reason = ReasonPlan
		}
	case BandReadonly:
		if st.Reason == "" {
			st.Reason = ReasonAdmin
		}
	default:
		return ErrBandStatus
	}
	if st.Reason != "" && st.Reason != ReasonAdmin && st.Reason != ReasonPlan {
		return ErrBandStatus
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		name, err := s.bandName(ctx, tx, ws)
		if err != nil {
			return err
		}
		// A moving band's state belongs to the move (moves.go): one writable home.
		if _, err := openBandMove(ctx, tx, ws); err == nil {
			return ErrMoving
		}
		var at any
		if st.State != BandActive {
			at = s.clock()
		}
		if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status = ?, status_reason = ?, status_note = ?, status_at = ? WHERE id = ?`,
			st.State, st.Reason, st.Note, at, ws); err != nil {
			return err
		}
		// The admin's state replaces a rest (lineup.go): Wekken has nothing left
		// to lift. It also undoes a closure (bandclose.go): the operator's way back.
		for _, q := range []string{`DELETE FROM band_rest WHERE workspace_id = ?`, `DELETE FROM rest_votes WHERE workspace_id = ?`,
			`DELETE FROM band_closures WHERE workspace_id = ?`, `DELETE FROM band_closure_votes WHERE workspace_id = ?`,
			`DELETE FROM notices WHERE kind = 'opheffen' AND member_id IN (SELECT id FROM members WHERE workspace_id = ?)`} {
			if _, err := tx.ExecContext(ctx, q, ws); err != nil {
				return err
			}
		}
		detail := st.State
		if st.Reason != "" {
			detail += " (" + st.Reason + ")"
		}
		if st.Note != "" {
			detail += ": " + st.Note
		}
		return s.logTx(ctx, tx, a, "band_status", name, detail)
	})
}

// BandStatusOf is a band's state ("active" for an unknown band).
func (s *Store) BandStatusOf(ctx context.Context, ws int64) BandStatus {
	st := BandStatus{State: BandActive}
	var since sql.NullInt64
	var closes sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT status, status_reason, status_note, status_at, (SELECT wipe_at FROM band_closures c WHERE c.workspace_id = w.id) FROM workspaces w WHERE id = ?`, ws).Scan(&st.State, &st.Reason, &st.Note, &since, &closes)
	st.Since = since.Int64
	if closes.Valid {
		st.Closes = closes.Int64 * 1000
	}
	if st.State == BandGrace && st.Reason == ReasonPlan {
		var key string
		if s.DB.QueryRowContext(ctx, "SELECT plan FROM workspaces WHERE id=?", ws).Scan(&key) == nil {
			_, st.Fallback, _ = planBelow(ctx, s.DB, key)
		}
	}
	if st.Reason == ReasonMove {
		st.Move = s.bandMove(ctx, ws) // which side of the move, and the other server (moves.go)
	}
	s.shutdownOverlay(ctx, &st) // the server stops: every band read-only (shutdown.go)
	var draft int
	s.DB.QueryRowContext(ctx, `SELECT draft FROM workspaces WHERE id = ?`, ws).Scan(&draft)
	switch {
	case draft == 1 && st.State == BandActive:
		st.State = BandDraft
	case draft == 2 && st.Reason != ReasonShutdown: // a refused or lapsed draft (M36)
		st.State, st.Reason, st.Since = BandReadonly, ReasonRefused, since.Int64
		s.DB.QueryRowContext(ctx, `SELECT decision_note FROM band_requests WHERE workspace_id = ?`, ws).Scan(&st.Note)
	}
	return st
}

// LiveAt: when the admin approved band ws after it waited as a draft (unix
// s; 0 for a band that never waited).
func (s *Store) LiveAt(ctx context.Context, ws int64) int64 {
	var at sql.NullInt64
	s.DB.QueryRowContext(ctx, `SELECT live_at FROM workspaces WHERE id = ?`, ws).Scan(&at)
	return at.Int64
}

// Draft: band ws was set up while its request waits (A2 M36), and was not
// approved: waiting (it works inside, songs, sets, dates, talk) or refused
// (read-only). Every way out stays closed (server draftGate, GrowthRefused,
// MayPublic, Invite).
func (s *Store) Draft(ctx context.Context, ws int64) bool {
	var d int
	s.DB.QueryRowContext(ctx, `SELECT draft FROM workspaces WHERE id = ?`, ws).Scan(&d)
	return d != 0
}

// ---------- badges ----------

// Badge is a mark an admin gives a band.
type Badge struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Icon  string `json:"icon"`
}

// Built-in badges (in this order first). "beheer" is the server's own band:
// it shows in the directory as "Contact met beheer".
var BuiltinBadges = []Badge{
	{"beheer", "Beheer", "key"},
	{"officieel", "Officieel", "star"},
	{"geverifieerd", "Geverifieerd", "check"},
}

// BadgeIcons are the line icons a custom badge may use (icons.ts).
var BadgeIcons = []string{"star", "check", "flag", "heart", "globe", "note", "mic", "people", "bell", "key", "lock", "users", "calendar", "chat"}

// CleanBadge checks a badge: a built-in by key, or a custom one (label
// 1–24 characters, an icon from BadgeIcons).
func CleanBadge(b Badge) (Badge, error) {
	for _, x := range BuiltinBadges {
		if b.Key == x.Key {
			return x, nil
		}
	}
	label := strings.TrimSpace(b.Label)
	if label == "" || len([]rune(label)) > 24 || strings.ContainsAny(label, "<>\n\r\t") {
		return Badge{}, ErrBadge
	}
	ok := false
	for _, ic := range BadgeIcons {
		ok = ok || ic == b.Icon
	}
	if !ok {
		return Badge{}, ErrBadge
	}
	key := "x-" + invite.Slug(label)
	if key == "x-" {
		return Badge{}, ErrBadge
	}
	return Badge{Key: key, Label: label, Icon: b.Icon}, nil
}

// SetBadges replaces a band's badges.
func (s *Store) SetBadges(ctx context.Context, a Actor, ws int64, badges []Badge) error {
	clean := []Badge{}
	for _, b := range badges {
		c, err := CleanBadge(b)
		if err != nil {
			return err
		}
		dup := false
		for _, x := range clean {
			dup = dup || x.Key == c.Key
		}
		if !dup {
			clean = append(clean, c)
		}
	}
	if len(clean) > 6 {
		return ErrBadge
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		name, err := s.bandName(ctx, tx, ws)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM band_badges WHERE workspace_id = ?`, ws); err != nil {
			return err
		}
		var labels []string
		for _, b := range clean {
			if _, err := tx.ExecContext(ctx, `INSERT INTO band_badges(workspace_id, key, label, icon) VALUES (?,?,?,?)`, ws, b.Key, b.Label, b.Icon); err != nil {
				return err
			}
			labels = append(labels, b.Label)
		}
		return s.logTx(ctx, tx, a, "band_badges", name, strings.Join(labels, ", "))
	})
}

// BadgesOf: the badges of these bands, built-ins first.
func (s *Store) BadgesOf(ctx context.Context, ws ...int64) map[int64][]Badge {
	out := map[int64][]Badge{}
	if len(ws) == 0 {
		return out
	}
	args := make([]any, len(ws))
	for i, id := range ws {
		args[i] = id
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT workspace_id, key, label, icon FROM band_badges WHERE workspace_id IN (`+strings.Repeat("?,", len(ws)-1)+`?)
		ORDER BY CASE key WHEN 'beheer' THEN 0 WHEN 'officieel' THEN 1 WHEN 'geverifieerd' THEN 2 ELSE 3 END, label`, args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var b Badge
		if rows.Scan(&id, &b.Key, &b.Label, &b.Icon) == nil {
			out[id] = append(out[id], b)
		}
	}
	return out
}

func (s *Store) hasBadge(ctx context.Context, ws int64, key string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM band_badges WHERE workspace_id = ? AND key = ?)`, ws, key).Scan(&ok)
	return ok
}

// ---------- starting a band ----------

// CanStartBand: may this account start a band now? Approved (any tier but
// wacht) in some band; not paused; in allowlist mode, approved in an allowed
// band; at most BandsPerWeek in 7 days. allowed: the new band joins the
// allowlist (its starter is in an allowed band).
func (s *Store) CanStartBand(ctx context.Context, acct int64) (allowed bool, err error) {
	var approved, inAllowed bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members WHERE account_id = ? AND removed_at IS NULL AND tier <> 'wacht')`, acct).Scan(&approved)
	if !approved {
		return false, ErrWaitTier
	}
	if on, _ := s.Paused(ctx, PauseBands); on {
		return false, ErrPaused{PauseBands}
	}
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier <> 'wacht' AND w.allowed = 1 AND w.status <> 'readonly')`, acct).Scan(&inAllowed)
	if s.Access(ctx) == AccessAllowlist && !inAllowed {
		return false, ErrAllowlist
	}
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM workspaces WHERE created_by_account = ? AND created_at > ?`, acct, s.clock()-7*86400).Scan(&n)
	if n >= s.BandsPerWeek(ctx) {
		return false, ErrLimit
	}
	return inAllowed && s.Access(ctx) == AccessAllowlist, nil
}

// ErrPaused: a server switch is on.
type ErrPaused struct{ What string }

func (e ErrPaused) Error() string { return "paused: " + e.What }

// ErrAllowlist: the server lets only allowed bands grow.
var ErrAllowlist = errors.New("only allowed bands")

// FreshStrict: this session proved a credential in the last FreshFor
// seconds (admin routes; no exception for accounts without credentials).
func (s *Store) FreshStrict(ctx context.Context, acct int64, token string) bool {
	var ok bool
	s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash = ? AND account_id = ? AND auth_at > unixepoch() - ?)`,
		HashToken(token), acct, FreshFor).Scan(&ok)
	return ok
}

// TicketBand: the band of a pending band-invite join (0 for a device
// request or an unknown ticket).
func (s *Store) TicketBand(ctx context.Context, ticket string) int64 {
	var ws int64
	s.DB.QueryRowContext(ctx, `SELECT i.workspace_id FROM join_requests r JOIN invites i ON i.token_hash = r.invite_hash
		WHERE r.ticket_hash = ? AND i.member_id IS NULL`, HashToken(ticket)).Scan(&ws)
	return ws
}

// RequestSecret is the server's key for signing proof-of-work challenges
// (made on first use).
func (s *Store) RequestSecret(ctx context.Context) []byte {
	v := s.Setting(ctx, keySecret)
	if b, err := hex.DecodeString(v); err == nil && len(b) == 32 {
		return b
	}
	tok, h := NewToken()
	_ = tok
	s.DB.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`, keySecret, hex.EncodeToString(h))
	b, _ := hex.DecodeString(s.Setting(ctx, keySecret))
	return b
}

// LogRestored records a restore into place in the audit log (E21).
func (s *Store) LogRestored(ctx context.Context, detail string) error {
	return s.logTx(ctx, nil, CLI, "restored into place", "server", detail)
}

// RestoredPauseKey holds the restore that paused this server's backups:
// after a restore into place the old host may still be running and write
// to the same folder or machine, so nothing is written until an admin says
// this is now the server (E21).
const RestoredPauseKey = "backups_restored_pause"

// RestoredPause is the restore the backups wait on.
type RestoredPause struct {
	At       int64  `json:"at"`
	Snapshot string `json:"snapshot"`
	Taken    int64  `json:"taken"`
}

// PauseAfterRestore stops backups until ConfirmRestored.
func (s *Store) PauseAfterRestore(ctx context.Context, p RestoredPause) error {
	b, _ := json.Marshal(p)
	return s.setSetting(ctx, nil, RestoredPauseKey, string(b))
}

// RestoredPaused is the pending restore, or nil.
func (s *Store) RestoredPaused(ctx context.Context) *RestoredPause {
	raw := s.Setting(ctx, RestoredPauseKey)
	if raw == "" {
		return nil
	}
	var p RestoredPause
	if json.Unmarshal([]byte(raw), &p) != nil {
		p = RestoredPause{}
	}
	return &p
}

// ConfirmRestored resumes backups and logs who confirmed.
func (s *Store) ConfirmRestored(ctx context.Context, a Actor) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `DELETE FROM server_settings WHERE key = ?`, RestoredPauseKey)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		return s.logTx(ctx, tx, a, "backups resumed after restore", "server", "this is now the server")
	})
}
