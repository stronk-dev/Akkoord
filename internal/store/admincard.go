package store

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The second admin's card (DESIGN §6.4, "Beheerderskaart"): what lives
// outside the database, for whoever takes the server over. The server's own
// facts are derived on every read (server/admincard.go); this file keeps
// what only a person knows, who wrote each value and when, and the checks.
//
// When nobody maintains it: a value is never shown as a fact on its own.
// The card is "checked" only while the last check is younger than
// CardCheckDays and the admins and active machines are the ones it saw;
// otherwise it is "new" (never checked), "changed" (a new admin or machine,
// or a value edited after the check) or "stale" (too old), and the
// hand-over check `card` fails until an admin checks it again.

// CardFields are the typed fields, in the order the card shows them.
var CardFields = []string{"host", "host_payer", "domain_payer", "config", "keys", "backups", "management_host"}

// cardOptional: not needed for a complete card (only with managed updates).
const cardOptional = "management_host"

// CardCheckDays: a check older than this is no longer a fact.
const CardCheckDays = 180

// CardValueMax is the longest value, in characters.
const CardValueMax = 400

var (
	ErrCardStale  = errors.New("stale")
	ErrCardSecret = errors.New("secret")
	ErrCardField  = errors.New("unknown field")
	ErrCardLong   = errors.New("too long")
)

// CardFieldError names the field a save was refused for.
type CardFieldError struct {
	Field string
	Err   error
}

func (e *CardFieldError) Error() string { return e.Err.Error() + ": " + e.Field }
func (e *CardFieldError) Unwrap() error { return e.Err }

// CardValue is one typed value with who wrote it.
type CardValue struct {
	Key   string `json:"key"`
	Value string `json:"value"`
	At    int64  `json:"at,omitempty"`
	By    string `json:"by,omitempty"`
}

// CardMachine is an active machine with its owner and host access.
type CardMachine struct {
	ID     string    `json:"id"`
	Name   string    `json:"name"`
	Seen   int64     `json:"seen"`
	Paused bool      `json:"paused,omitempty"`
	Duties int       `json:"duties"`
	New    bool      `json:"new,omitempty"` // linked after the last check
	Owner  CardValue `json:"owner"`
	Access CardValue `json:"access"`
}

// CardCheck is the last "Klopt, gecontroleerd".
type CardCheck struct {
	At int64  `json:"at"`
	By string `json:"by"`
}

// AdminCard is what the database knows of the card.
type AdminCard struct {
	State     string        `json:"state"` // new, checked, changed, stale
	Changed   []string      `json:"changed"`
	Missing   []string      `json:"missing"`
	Checked   *CardCheck    `json:"checked"`
	CheckDays int           `json:"check_days"`
	Fields    []CardValue   `json:"fields"`
	Machines  []CardMachine `json:"machines"`
	Managed   bool          `json:"-"`
}

// CardEdit is one changed value and the value the page showed (was).
type CardEdit struct {
	Value string `json:"value"`
	Was   string `json:"was"`
}

var (
	secretWord  = regexp.MustCompile(`(?i)(wachtwoord|password|passwort|mot de passe|passwd|pwd|wifi-?code|token|secret|geheim|api[ _-]?key|apisleutel|pin)\s*[:=]\s*\S`)
	secretGroup = regexp.MustCompile(`(?i)\b[0-9a-z]{4}([- ][0-9a-z]{4}){5,}\b`)
	secretRun   = regexp.MustCompile(`[A-Za-z0-9+/=_-]{24,}`)
	hasLetter   = regexp.MustCompile(`[A-Za-z]`)
	hasUpper    = regexp.MustCompile(`[A-Z]`)
	hasLower    = regexp.MustCompile(`[a-z]`)
	hasDigit    = regexp.MustCompile(`[0-9]`)
)

// LooksSecret: a value that looks like a password, key, token or recovery
// code rather than where one is kept. The card refuses it.
func LooksSecret(v string) bool {
	if strings.Contains(v, "-----BEGIN") || secretWord.MatchString(v) {
		return true
	}
	// A recovery code: six or more groups of four, with digits in them.
	for _, g := range secretGroup.FindAllString(v, -1) {
		if hasDigit.MatchString(g) {
			return true
		}
	}
	// A key or token: a long run with mixed case and digits (base64), or
	// without slashes, letters and digits (hex, tokens). A path is
	// split by its slashes and mostly lower case.
	for _, run := range secretRun.FindAllString(v, -1) {
		mixed := hasUpper.MatchString(run) && hasLower.MatchString(run) && hasDigit.MatchString(run)
		if mixed || !strings.Contains(run, "/") && len(run) >= 32 && hasLetter.MatchString(run) && hasDigit.MatchString(run) {
			return true
		}
	}
	return false
}

func cardMachineKey(id, part string) string { return "machine:" + id + ":" + part }

func validCardKey(k string, machines map[string]bool) bool {
	if slices.Contains(CardFields, k) {
		return true
	}
	if rest, ok := strings.CutPrefix(k, "machine:"); ok {
		id, part, ok := strings.Cut(rest, ":")
		return ok && machines[id] && (part == "owner" || part == "access")
	}
	return false
}

// cardActive: the linked machines (not revoked, not this server).
func (s *Store) cardActive(ctx context.Context) ([]Machine, error) {
	ms, err := s.Machines(ctx)
	if err != nil {
		return nil, err
	}
	out := ms[:0]
	for _, m := range ms {
		if m.State != "revoked" && m.Transport != "builtin" {
			out = append(out, m)
		}
	}
	return out, nil
}

func idList[T any](xs []T, id func(T) string) string {
	ids := make([]string, 0, len(xs))
	for _, x := range xs {
		ids = append(ids, id(x))
	}
	slices.Sort(ids)
	return strings.Join(ids, ",")
}

func (s *Store) cardAdmins(ctx context.Context) string {
	return idList(s.Admins(ctx), func(i int64) string { return strconv.FormatInt(i, 10) })
}

// UpdateFacts: whether a management host offers updates (deploy/UPDATES.md),
// the admin it designated and the targets of the last offer.
func (s *Store) UpdateFacts(ctx context.Context) (managed bool, operator int64, targets []string) {
	u, err := readUpdate(ctx, s.DB)
	if err != nil {
		return false, 0, nil
	}
	targets = append([]string{}, u.Offer.Targets...)
	for _, r := range u.Results {
		if !slices.Contains(targets, r.Target) {
			targets = append(targets, r.Target)
		}
	}
	return u.Operator != 0 || u.Plan != "" || len(targets) > 0, u.Operator, targets
}

// AdminCard reads the card and works out its state.
func (s *Store) AdminCard(ctx context.Context) (AdminCard, error) {
	c := AdminCard{Changed: []string{}, Missing: []string{}, Fields: []CardValue{}, Machines: []CardMachine{}, CheckDays: CardCheckDays}
	vals := map[string]CardValue{}
	rows, err := s.DB.QueryContext(ctx, `SELECT field, value, updated_at, updated_name FROM admin_card`)
	if err != nil {
		return c, err
	}
	for rows.Next() {
		var v CardValue
		if err := rows.Scan(&v.Key, &v.Value, &v.At, &v.By); err != nil {
			rows.Close()
			return c, err
		}
		vals[v.Key] = v
	}
	rows.Close()
	var chk struct {
		at               int64
		by               string
		admins, machines string
	}
	err = s.DB.QueryRowContext(ctx, `SELECT checked_at, checked_name, admins, machines FROM admin_card_checks ORDER BY id DESC LIMIT 1`).Scan(&chk.at, &chk.by, &chk.admins, &chk.machines)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return c, err
	}
	c.Managed, _, _ = s.UpdateFacts(ctx)
	var lastEdit int64
	for _, k := range CardFields {
		v, ok := vals[k]
		if !ok {
			v = CardValue{Key: k}
		}
		lastEdit = max(lastEdit, v.At)
		if strings.TrimSpace(v.Value) == "" && (k != cardOptional || c.Managed) {
			c.Missing = append(c.Missing, k)
		}
		c.Fields = append(c.Fields, v)
	}
	ms, err := s.cardActive(ctx)
	if err != nil {
		return c, err
	}
	duties, _ := s.Duties(ctx)
	seen := map[string]bool{}
	for _, id := range strings.Split(chk.machines, ",") {
		seen[id] = true
	}
	newMachine := false
	for _, m := range ms {
		cm := CardMachine{ID: m.ID, Name: m.Name, Seen: m.Seen, Paused: m.Paused > 0, Duties: len(duties[m.ID]), New: chk.at > 0 && !seen[m.ID]}
		newMachine = newMachine || cm.New
		for part, dst := range map[string]*CardValue{"owner": &cm.Owner, "access": &cm.Access} {
			k := cardMachineKey(m.ID, part)
			v, ok := vals[k]
			if !ok {
				v = CardValue{Key: k}
			}
			*dst = v
			lastEdit = max(lastEdit, v.At)
			if strings.TrimSpace(v.Value) == "" {
				c.Missing = append(c.Missing, k)
			}
		}
		c.Machines = append(c.Machines, cm)
	}
	switch {
	case chk.at == 0:
		c.State = "new"
		return c, nil
	default:
		c.Checked = &CardCheck{At: chk.at, By: chk.by}
	}
	if chk.admins != s.cardAdmins(ctx) {
		c.Changed = append(c.Changed, "admins")
	}
	if newMachine {
		c.Changed = append(c.Changed, "machines")
	}
	if lastEdit > chk.at {
		c.Changed = append(c.Changed, "fields")
	}
	switch {
	case s.clock()-chk.at > CardCheckDays*86400:
		c.State = "stale"
	case len(c.Changed) > 0:
		c.State = "changed"
	default:
		c.State = "checked"
	}
	return c, nil
}

// CardOK: checked, recent and complete (the hand-over check `card`).
func (c AdminCard) CardOK() bool { return c.State == "checked" && len(c.Missing) == 0 }

// SetAdminCard saves changed values. A value whose current text is not the
// one the page showed is refused as a whole (ErrCardStale), so two admins
// never overwrite each other silently.
func (s *Store) SetAdminCard(ctx context.Context, a Actor, edits map[string]CardEdit) error {
	ms, err := s.cardActive(ctx)
	if err != nil {
		return err
	}
	active := map[string]bool{}
	for _, m := range ms {
		active[m.ID] = true
	}
	keys := make([]string, 0, len(edits))
	for k, e := range edits {
		if !validCardKey(k, active) {
			return &CardFieldError{k, ErrCardField}
		}
		v := strings.TrimSpace(e.Value)
		if utf8.RuneCountInString(v) > CardValueMax || strings.ContainsAny(v, "\x00") {
			return &CardFieldError{k, ErrCardLong}
		}
		if LooksSecret(v) {
			return &CardFieldError{k, ErrCardSecret}
		}
		keys = append(keys, k)
	}
	slices.Sort(keys)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var changed []string
	for _, k := range keys {
		e := edits[k]
		var cur string
		if err := tx.QueryRowContext(ctx, `SELECT value FROM admin_card WHERE field = ?`, k).Scan(&cur); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		v := strings.TrimSpace(e.Value)
		if cur != strings.TrimSpace(e.Was) {
			return &CardFieldError{k, ErrCardStale}
		}
		if v == cur {
			continue
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO admin_card(field, value, updated_at, updated_by, updated_name) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(field) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by, updated_name = excluded.updated_name`,
			k, v, s.clock(), nullable(a.Account), a.Name); err != nil {
			return err
		}
		changed = append(changed, k)
	}
	if len(changed) == 0 {
		return tx.Commit()
	}
	// The field names only, never the values.
	if err := s.logTx(ctx, tx, a, "admin_card", strings.Join(changed, ", "), ""); err != nil {
		return err
	}
	return tx.Commit()
}

// CheckAdminCard records "Klopt, gecontroleerd" with the admins and
// machines it saw.
func (s *Store) CheckAdminCard(ctx context.Context, a Actor) error {
	ms, err := s.cardActive(ctx)
	if err != nil {
		return err
	}
	machines := idList(ms, func(m Machine) string { return m.ID })
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO admin_card_checks(checked_at, checked_by, checked_name, admins, machines) VALUES (?, ?, ?, ?, ?)`,
		s.clock(), nullable(a.Account), a.Name, s.cardAdmins(ctx), machines); err != nil {
		return err
	}
	if err := s.logTx(ctx, tx, a, "admin_card_check", "", ""); err != nil {
		return err
	}
	return tx.Commit()
}
