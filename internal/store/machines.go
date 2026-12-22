package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base32"
	"encoding/json"
	"errors"
	"net/netip"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The machine registry (DESIGN §9, TOPOLOGY §11). The link itself lives in
// internal/machine and server/machines.go; this is what the app remembers.

// MachinesListenKey is the server setting where the running app records
// the machine listener's addresses, so `akkoord admin machine code` can put
// them in a join code.
const MachinesListenKey = "machines_listen"

var (
	ErrMachineName    = errors.New("machine name must be 1–40 letters, digits, spaces, dots, dashes or underscores")
	ErrMachineTaken   = errors.New("a machine with this name is already linked")
	ErrMachineRefused = errors.New("machine refused")
	// ErrBuiltin: Deze server is a machine in the registry, but it cannot be
	// revoked, paused, retired or moved to another source.
	ErrBuiltin = errors.New("this server is built in: it cannot be revoked, paused or retired")
)

// AppMachine is the registry id of this server (migration 0111). Its
// transport is "builtin"; it is always connected.
const AppMachine = "app"

// Machine is one row of the registry. Offers is the last capability report
// as the app re-encoded it.
type Machine struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	State        string          `json:"state"`
	Transport    string          `json:"transport"`
	Fingerprint  string          `json:"fingerprint"`
	CertNotAfter int64           `json:"cert_not_after"`
	AllowFrom    string          `json:"allow_from"`
	Created      int64           `json:"created"`
	CreatedBy    string          `json:"created_by"`
	Seen         int64           `json:"seen"`
	Version      string          `json:"version"`
	Offers       json.RawMessage `json:"offers"`
	Revoked      int64           `json:"revoked,omitempty"`
	// Paused: when an admin paused it (0: working). It keeps its duties.
	Paused int64 `json:"paused,omitempty"`
	Rev    int64 `json:"rev"`
}

const machineCols = `id, name, state, transport, cert_fpr, cert_not_after, allow_from, created_at, created_by, seen_at, version, offers_json, revoked_at, paused_at, rev`

func scanMachine(r interface{ Scan(...any) error }) (Machine, error) {
	var m Machine
	var offers string
	err := r.Scan(&m.ID, &m.Name, &m.State, &m.Transport, &m.Fingerprint, &m.CertNotAfter, &m.AllowFrom, &m.Created, &m.CreatedBy, &m.Seen, &m.Version, &offers, &m.Revoked, &m.Paused, &m.Rev)
	m.Offers = json.RawMessage(offers)
	return m, err
}

// CleanMachineName trims a proposed name and checks it.
func CleanMachineName(name string) (string, error) {
	name = strings.Join(strings.Fields(name), " ")
	if name == "" || utf8.RuneCountInString(name) > 40 {
		return "", ErrMachineName
	}
	for _, r := range name {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !strings.ContainsRune(" .-_", r) {
			return "", ErrMachineName
		}
	}
	return name, nil
}

// MachineCA returns the app's machine CA, making it once with mk.
func (s *Store) MachineCA(ctx context.Context, mk func() (certPEM, keyPEM []byte, err error)) (certPEM, keyPEM []byte, err error) {
	var c, k string
	err = s.DB.QueryRowContext(ctx, `SELECT cert_pem, key_pem FROM machine_ca WHERE id = 1`).Scan(&c, &k)
	if err == nil {
		return []byte(c), []byte(k), nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, nil, err
	}
	nc, nk, err := mk()
	if err != nil {
		return nil, nil, err
	}
	// Two processes may race (the app and the CLI): the first one wins.
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO machine_ca(id, cert_pem, key_pem, created_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO NOTHING`, string(nc), string(nk), s.clock()); err != nil {
		return nil, nil, err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT cert_pem, key_pem FROM machine_ca WHERE id = 1`).Scan(&c, &k)
	return []byte(c), []byte(k), err
}

// MachinesListen: the addresses the running app listens on for machines.
func (s *Store) MachinesListen(ctx context.Context) []netip.AddrPort {
	var out []netip.AddrPort
	for _, f := range strings.Split(s.Setting(ctx, MachinesListenKey), ",") {
		if a, err := netip.ParseAddrPort(strings.TrimSpace(f)); err == nil {
			out = append(out, a)
		}
	}
	return out
}

// machinesKnownKey keeps the last listener addresses that were on, also
// while the listener is off; MachinesMovedKey records a move (E21).
const (
	machinesKnownKey = "machines_listen_known"
	MachinesMovedKey = "machines_moved"
)

// SetMachinesListen records the listener's addresses ("" when it is off).
// When it opens at other addresses than it last had (a restore onto another
// host, or a new -machines-listen), the move is recorded: machines that
// still dial the old address need a re-point code (MachinesMoved).
func (s *Store) SetMachinesListen(ctx context.Context, addrs []netip.AddrPort) error {
	var f []string
	for _, a := range addrs {
		f = append(f, a.String())
	}
	cur := strings.Join(f, ",")
	if cur != "" {
		known := s.Setting(ctx, machinesKnownKey)
		if known == "" {
			known = s.Setting(ctx, MachinesListenKey)
		}
		if known != "" && known != cur {
			b, _ := json.Marshal(machinesMove{From: strings.Split(known, ","), At: s.clock()})
			if err := s.setSetting(ctx, nil, MachinesMovedKey, string(b)); err != nil {
				return err
			}
		}
		if err := s.setSetting(ctx, nil, machinesKnownKey, cur); err != nil {
			return err
		}
	}
	return s.setSetting(ctx, nil, MachinesListenKey, cur)
}

type machinesMove struct {
	From []string `json:"from"`
	At   int64    `json:"at"`
}

// MachinesMove is a move of the machine listener that machines have not
// all followed yet.
type MachinesMove struct {
	From    []string  `json:"from"`
	At      int64     `json:"at"`
	Waiting []Machine `json:"-"`
}

// MachinesMoved reports the last move of the listener and the linked
// machines that have not reached the app since (derived from their last
// contact; nothing to keep up to date). ok is false once none is waiting.
func (s *Store) MachinesMoved(ctx context.Context) (MachinesMove, bool, error) {
	var mv MachinesMove
	raw := s.Setting(ctx, MachinesMovedKey)
	if raw == "" {
		return mv, false, nil
	}
	var m machinesMove
	if json.Unmarshal([]byte(raw), &m) != nil {
		return mv, false, nil
	}
	mv.From, mv.At = m.From, m.At
	rows, err := s.DB.QueryContext(ctx, `SELECT `+machineCols+` FROM machines WHERE state = 'active' AND transport <> 'builtin' AND seen_at <= ? ORDER BY name COLLATE NOCASE, id`, m.At)
	if err != nil {
		return mv, false, err
	}
	defer rows.Close()
	for rows.Next() {
		x, err := scanMachine(rows)
		if err != nil {
			return mv, false, err
		}
		mv.Waiting = append(mv.Waiting, x)
	}
	return mv, len(mv.Waiting) > 0, rows.Err()
}

// MachinesAdvertiseKey is the address for machines an admin set in Beheer;
// MachinesAdvertiseFixedKey the one the running app was started with
// (-machines-advertise), which wins. Either replaces the listener's own
// addresses in join codes (deploy/machine/README.md "Docker").
const (
	MachinesAdvertiseKey      = "machines_advertise"
	MachinesAdvertiseFixedKey = "machines_advertise_fixed"
)

func addrList(v string) []netip.AddrPort {
	var out []netip.AddrPort
	for _, f := range strings.Split(v, ",") {
		if a, err := netip.ParseAddrPort(strings.TrimSpace(f)); err == nil {
			out = append(out, a)
		}
	}
	return out
}

func addrText(addrs []netip.AddrPort) string {
	var f []string
	for _, a := range addrs {
		f = append(f, a.String())
	}
	return strings.Join(f, ",")
}

// MachinesAdvertise is the address for machines in force and whether the
// server's flag fixed it; none means the listener's own addresses.
func (s *Store) MachinesAdvertise(ctx context.Context) (addrs []netip.AddrPort, fixed bool) {
	if a := addrList(s.Setting(ctx, MachinesAdvertiseFixedKey)); len(a) > 0 {
		return a, true
	}
	return addrList(s.Setting(ctx, MachinesAdvertiseKey)), false
}

// SetMachinesAdvertise keeps the admin's address for machines (none clears it).
func (s *Store) SetMachinesAdvertise(ctx context.Context, a Actor, addrs []netip.AddrPort) error {
	v := addrText(addrs)
	return s.tx(ctx, func(tx *sql.Tx) error {
		if err := s.setSetting(ctx, tx, MachinesAdvertiseKey, v); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "machines_advertise", v, "")
	})
}

// SetMachinesAdvertiseFixed records the running app's -machines-advertise.
func (s *Store) SetMachinesAdvertiseFixed(ctx context.Context, addrs []netip.AddrPort) error {
	return s.setSetting(ctx, nil, MachinesAdvertiseFixedKey, addrText(addrs))
}

// MachineCodeAddrs are the addresses a join code carries: the address for
// machines when one is set, else the listener's own.
func (s *Store) MachineCodeAddrs(ctx context.Context) []netip.AddrPort {
	if len(s.MachinesListen(ctx)) == 0 {
		return nil
	}
	if a, _ := s.MachinesAdvertise(ctx); len(a) > 0 {
		return a
	}
	return s.MachinesListen(ctx)
}

// CreateMachineCode keeps a new join code's hash for a proposed name. The
// code itself is never stored or logged.
func (s *Store) CreateMachineCode(ctx context.Context, a Actor, name, hash string, ttl time.Duration) (string, int64, error) {
	name, err := CleanMachineName(name)
	if err != nil {
		return "", 0, err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback()
	var taken bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machines WHERE name = ? AND state <> 'revoked')`, name).Scan(&taken); err != nil {
		return "", 0, err
	}
	if taken {
		return "", 0, ErrMachineTaken
	}
	now := s.clock()
	exp := now + int64(ttl/time.Second)
	// Expired and used codes are no use to anyone.
	if _, err := tx.ExecContext(ctx, `DELETE FROM machine_codes WHERE expires_at < ? - 86400`, now); err != nil {
		return "", 0, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO machine_codes(hash, name, created_at, expires_at, created_by) VALUES (?,?,?,?,?)`, hash, name, now, exp, a.Name); err != nil {
		return "", 0, err
	}
	if err := s.logTx(ctx, tx, a, "machine code", name, "valid until "+time.Unix(exp, 0).UTC().Format("2006-01-02 15:04 UTC")); err != nil {
		return "", 0, err
	}
	return name, exp, tx.Commit()
}

// MachineCodeState is a join code by its hash: the name it was made for,
// and whether it can still enroll (unused and unexpired). ok is false for
// an unknown hash.
func (s *Store) MachineCodeState(ctx context.Context, hash string) (name string, open, ok bool, err error) {
	var used, exp int64
	err = s.DB.QueryRowContext(ctx, `SELECT name, used_at, expires_at FROM machine_codes WHERE hash = ?`, hash).Scan(&name, &used, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, false, nil
	}
	if err != nil {
		return "", false, false, err
	}
	return name, used == 0 && exp > s.clock(), true, nil
}

// Enrollment is what the link hands the registry when a machine presents a
// code. Sign makes the certificate for the new id.
type Enrollment struct {
	Hash      string
	From      netip.Addr
	Version   string
	Offers    []byte
	Sign      func(id string) (fpr string, notAfter int64, err error)
	machineID string
}

func newMachineID() string {
	var b [10]byte
	rand.Read(b[:])
	return "m_" + strings.ToLower(base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b[:]))
}

// EnrollMachine consumes a code and creates the machine (active, no
// duties). Any problem with the code is ErrMachineRefused, never more.
func (s *Store) EnrollMachine(ctx context.Context, e Enrollment) (Machine, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Machine{}, err
	}
	defer tx.Rollback()
	now := s.clock()
	var name, by string
	err = tx.QueryRowContext(ctx, `SELECT name, created_by FROM machine_codes WHERE hash = ? AND used_at = 0 AND expires_at > ?`, e.Hash, now).Scan(&name, &by)
	if errors.Is(err, sql.ErrNoRows) {
		return Machine{}, ErrMachineRefused
	}
	if err != nil {
		return Machine{}, err
	}
	var taken bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM machines WHERE name = ? AND state <> 'revoked')`, name).Scan(&taken); err != nil {
		return Machine{}, err
	}
	if taken {
		return Machine{}, ErrMachineRefused
	}
	id := newMachineID()
	fpr, notAfter, err := e.Sign(id)
	if err != nil {
		return Machine{}, err
	}
	allow := ""
	if e.From.IsValid() {
		allow = e.From.Unmap().String()
	}
	offers := string(e.Offers)
	if offers == "" {
		offers = "{}"
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO machines(id, name, cert_fpr, cert_not_after, allow_from, created_at, created_by, seen_at, version, offers_json) VALUES (?,?,?,?,?,?,?,?,?,?)`,
		id, name, fpr, notAfter, allow, now, by, now, e.Version, offers); err != nil {
		return Machine{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE machine_codes SET used_at = ?, machine_id = ? WHERE hash = ?`, now, id, e.Hash); err != nil {
		return Machine{}, err
	}
	if err := s.logTx(ctx, tx, Actor{Name: name}, "machine enrolled", name, id+" from "+allow); err != nil {
		return Machine{}, err
	}
	if err := tx.Commit(); err != nil {
		return Machine{}, err
	}
	return s.MachineByID(ctx, id)
}

// Machines lists the registry: linked machines first, then by name.
func (s *Store) Machines(ctx context.Context) ([]Machine, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+machineCols+` FROM machines ORDER BY state = 'revoked', name COLLATE NOCASE, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Machine{}
	for rows.Next() {
		m, err := scanMachine(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// MachineByID returns one machine (any state).
func (s *Store) MachineByID(ctx context.Context, id string) (Machine, error) {
	m, err := scanMachine(s.DB.QueryRowContext(ctx, `SELECT `+machineCols+` FROM machines WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// MachineByName finds a machine that is not revoked by its name, or any
// machine by its id.
func (s *Store) MachineByName(ctx context.Context, ref string) (Machine, error) {
	m, err := scanMachine(s.DB.QueryRowContext(ctx, `SELECT `+machineCols+` FROM machines WHERE (name = ? AND state <> 'revoked') OR id = ? LIMIT 1`, ref, ref))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	return m, err
}

// LinkedMachine is the machine holding the certificate with this
// fingerprint, if it is still active and the certificate current.
func (s *Store) LinkedMachine(ctx context.Context, fpr string) (Machine, error) {
	m, err := scanMachine(s.DB.QueryRowContext(ctx, `SELECT `+machineCols+` FROM machines WHERE cert_fpr = ? AND state = 'active' AND cert_not_after > ?`, fpr, s.clock()))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrMachineRefused
	}
	return m, err
}

// MachineContact records a heartbeat: when, the release and the offers.
func (s *Store) MachineContact(ctx context.Context, id, version string, offers []byte) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE machines SET seen_at = ?, version = ?, offers_json = ? WHERE id = ? AND state = 'active'`, s.clock(), version, string(offers), id)
	return err
}

// RenewMachine swaps the certificate of an active machine. The old one
// stops working at once.
func (s *Store) RenewMachine(ctx context.Context, id, oldFpr, newFpr string, notAfter int64) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE machines SET cert_fpr = ?, cert_not_after = ? WHERE id = ? AND cert_fpr = ? AND state = 'active'`, newFpr, notAfter, id, oldFpr)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrMachineRefused
	}
	return nil
}

// RevokeMachine takes a machine's access away for good; a new code is the
// only way back. rev < 0 skips the revision check.
func (s *Store) RevokeMachine(ctx context.Context, a Actor, id string, rev int64) (Machine, error) {
	return s.disconnectMachine(ctx, a, id, rev, false)
}

// RetireMachine rechecks blockers in the write transaction. Emergency
// revocation remains available independently of a planned retirement.
func (s *Store) RetireMachine(ctx context.Context, a Actor, id string, rev int64) (Machine, error) {
	return s.disconnectMachine(ctx, a, id, rev, true)
}

func (s *Store) disconnectMachine(ctx context.Context, a Actor, id string, rev int64, planned bool) (Machine, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return Machine{}, err
	}
	defer tx.Rollback()
	m, err := scanMachine(tx.QueryRowContext(ctx, `SELECT `+machineCols+` FROM machines WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	if err != nil {
		return m, err
	}
	if m.Transport == "builtin" {
		return m, ErrBuiltin
	}
	if rev >= 0 && rev != m.Rev {
		return m, ErrStale
	}
	if m.State == "revoked" {
		return m, nil
	}
	if planned {
		var blocked bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(
          SELECT 1 FROM placement_machines WHERE machine_id=?1 AND
          ((subject='class:recordings' AND (
            EXISTS(SELECT 1 FROM server_settings WHERE key=?2 AND value!='local')
            OR EXISTS(SELECT 1 FROM recording_policies WHERE policy!='local')
            OR EXISTS(SELECT 1 FROM video_policies WHERE policy IN ('worker','worker+local'))
            OR EXISTS(SELECT 1 FROM media_copies WHERE target LIKE 'worker-%')
            OR EXISTS(SELECT 1 FROM card_recordings WHERE target LIKE 'worker-%' AND object_key<>'')
            OR EXISTS(SELECT 1 FROM server_settings WHERE key=?3 AND value=?1)))
          OR (subject='class:catalogue' AND EXISTS(SELECT 1 FROM server_settings WHERE key=?4 AND
             (json_extract(value,'$.where')='worker' OR json_extract(value,'$.pending')='worker')))))`,
			id, storageSetting, returnSetting, catalogueWhereKey).Scan(&blocked); err != nil {
			return m, err
		}
		if blocked {
			return m, ErrStale
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE machines SET state = 'revoked', revoked_at = ?, rev = rev + 1 WHERE id = ?`, s.clock(), id); err != nil {
		return m, err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM server_settings WHERE key=?", machineReader+id); err != nil {
		return m, err
	}
	if err := dropDuties(ctx, tx, id); err != nil {
		return m, err
	}
	if err := s.logTx(ctx, tx, a, "machine revoked", m.Name, m.ID); err != nil {
		return m, err
	}
	if err := tx.Commit(); err != nil {
		return m, err
	}
	return s.MachineByID(ctx, id)
}

// PauseMachine pauses (on) or resumes an active machine, fenced on its
// revision (rev < 0 skips the check); it returns the new revision. Duties
// stay as they are: the app simply gives a paused machine no new work.
func (s *Store) PauseMachine(ctx context.Context, a Actor, id string, on bool, rev int64) (int64, error) {
	var next int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var state, name, transport string
		var paused, mrev int64
		err := tx.QueryRowContext(ctx, `SELECT state, name, transport, paused_at, rev FROM machines WHERE id = ?`, id).Scan(&state, &name, &transport, &paused, &mrev)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if transport == "builtin" {
			return ErrBuiltin
		}
		if state != "active" || rev >= 0 && rev != mrev {
			return ErrStale
		}
		if (paused != 0) == on {
			next = mrev
			return nil
		}
		at := int64(0)
		if on {
			at = max(s.clock(), 1)
		}
		if err := tx.QueryRowContext(ctx, `UPDATE machines SET paused_at = ?, rev = rev + 1 WHERE id = ? RETURNING rev`, at, id).Scan(&next); err != nil {
			return err
		}
		what := "machine resumed"
		if on {
			what = "machine paused"
		}
		return s.logTx(ctx, tx, a, what, name, id)
	})
	return next, err
}

// PausedMachines lists the active machines that are paused.
func (s *Store) PausedMachines(ctx context.Context) (map[string]bool, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM machines WHERE state = 'active' AND paused_at != 0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// SetMachineSource changes where a machine may dial from: an address, a
// prefix, or "" for any private source.
func (s *Store) SetMachineSource(ctx context.Context, a Actor, id, from string) error {
	if from != "" {
		if p, err := netip.ParsePrefix(from); err == nil {
			from = p.Masked().String()
		} else if ip, err := netip.ParseAddr(from); err == nil {
			from = ip.Unmap().String()
		} else {
			return errors.New("source must be an address or prefix")
		}
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE machines SET allow_from = ?, rev = rev + 1 WHERE id = ? AND state = 'active' AND transport <> 'builtin'`, from, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return s.logTx(ctx, nil, a, "machine source", id, from)
}

// MachineRevokedAmong returns which of these ids are no longer active (the
// link closes their open lanes, also after a revocation from the CLI).
func (s *Store) MachineRevokedAmong(ctx context.Context, ids []string) []string {
	var out []string
	for _, id := range ids {
		var st string
		if s.DB.QueryRowContext(ctx, `SELECT state FROM machines WHERE id = ?`, id).Scan(&st) == nil && st == "active" {
			continue
		}
		out = append(out, id)
	}
	return out
}

// AllowedSource: whether a machine may dial from this address.
func AllowedSource(allow string, from netip.Addr) bool {
	if allow == "" {
		return true
	}
	from = from.Unmap()
	if p, err := netip.ParsePrefix(allow); err == nil {
		return p.Contains(from)
	}
	ip, err := netip.ParseAddr(allow)
	return err == nil && ip == from
}
