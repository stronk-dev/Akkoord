package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Stopping the server and handing it over (DESIGN §6.4, Server stoppen and
// Overdragen). Everything lives in server_settings; no migration.
//
// A shutdown has two dates, both whole days in the server's time zone:
//   - from the start of Readonly every band is read-only (BandStatusOf and
//     BandLimits report state readonly, reason "shutdown"): reads, playback
//     and exports keep working, as for a band the admin paused;
//   - after Final has ended the server is closed: sign-ins and the API are
//     refused and every page shows a closing page (server/shutdown.go).
//
// From the moment it is set every band sees the notice, nobody can start a
// band or ask for one, and every account gets a reminder to download its
// things (announced, read-only from today, a week before the end). Until
// Final has ended the admin can cancel it; everything then works as before
// and whoever was told hears so. Each reminder is an account notice; the
// server also sends it by push and, when e-mail is on, to every confirmed
// address (server/shutdown.go), like a security notice.

const (
	keyShutdownNotice   = "shutdown_notice"
	keyShutdownReadonly = "shutdown_readonly" // YYYY-MM-DD
	keyShutdownFinal    = "shutdown_final"    // YYYY-MM-DD, the last day
	keyShutdownSent     = "shutdown_sent"     // the reminder stages already sent
	keyShutdownSetAt    = "shutdown_set_at"
	keyShutdownCancel   = "shutdown_cancel" // "1": cancelled after a reminder; the next sweep says so

	ReasonShutdown = "shutdown" // the band is read-only because the server stops

	ShutdownAnnounced = "announced"
	ShutdownReadonly  = "readonly"
	ShutdownClosed    = "closed"

	// ShutdownAlert is the account_alerts kind of the reminders; the text is
	// in the detail.
	ShutdownAlert = "server_shutdown"

	// ShutdownNoticeMax: the notice every band sees, in characters.
	ShutdownNoticeMax = 600
	// ShutdownPromiseDays: the default Als het stopt text promises this much
	// notice; Beheer warns below it (it does not refuse).
	ShutdownPromiseDays = 90
)

var (
	// ErrShutdownDates: dates that cannot be a plan (also 400 in the web).
	ErrShutdownDates = errors.New("the read-only date must be today or later, and the last day must be on or after it")
	// ErrShutdownNotice: an empty or too long notice.
	ErrShutdownNotice = errors.New("the notice must be 1–600 characters")
	// ErrShutdownOver: the last day has passed; it can no longer be changed
	// from the web (the CLI can with -force).
	ErrShutdownOver = errors.New("the last day has passed: the server is closed")
	// ErrNoShutdown: nothing to cancel.
	ErrNoShutdown = errors.New("no shutdown is planned")
)

// Shutdown is the planned stop as everyone sees it.
type Shutdown struct {
	Notice   string `json:"notice"`
	Readonly string `json:"readonly"` // YYYY-MM-DD: read-only from the start of this day
	Final    string `json:"final"`    // YYYY-MM-DD: the last day; closed after it
	// Unix seconds of those moments, for clocks and countdowns.
	ReadonlyAt int64  `json:"readonly_at"`
	ClosedAt   int64  `json:"closed_at"`
	Phase      string `json:"phase"` // announced | readonly | closed
	SetAt      int64  `json:"set_at,omitempty"`
}

// dayStart: the start of a YYYY-MM-DD day in the server's time zone.
func dayStart(d string) (time.Time, bool) {
	t, err := time.ParseInLocation(time.DateOnly, d, time.Local)
	return t, err == nil && t.Format(time.DateOnly) == d
}

// ShutdownPlan is the planned shutdown, nil when there is none. One read
// when there is none (the closed gate asks on every request).
func (s *Store) ShutdownPlan(ctx context.Context) *Shutdown {
	final := s.Setting(ctx, keyShutdownFinal)
	if final == "" {
		return nil
	}
	ro, ok1 := dayStart(s.Setting(ctx, keyShutdownReadonly))
	fin, ok2 := dayStart(final)
	if !ok1 || !ok2 {
		return nil
	}
	sd := &Shutdown{Notice: s.Setting(ctx, keyShutdownNotice), Readonly: ro.Format(time.DateOnly), Final: final,
		ReadonlyAt: ro.Unix(), ClosedAt: fin.AddDate(0, 0, 1).Unix()}
	sd.SetAt, _ = strconv.ParseInt(s.Setting(ctx, keyShutdownSetAt), 10, 64)
	now := s.clock()
	switch {
	case now >= sd.ClosedAt:
		sd.Phase = ShutdownClosed
	case now >= sd.ReadonlyAt:
		sd.Phase = ShutdownReadonly
	default:
		sd.Phase = ShutdownAnnounced
	}
	return sd
}

// ShutdownClosed: the last day has passed.
func (s *Store) ShutdownClosed(ctx context.Context) bool {
	sd := s.ShutdownPlan(ctx)
	return sd != nil && sd.Phase == ShutdownClosed
}

// shutdownOverlay: from the read-only date every band reads as read-only
// with reason "shutdown" and the notice, whatever its own state. The band's
// own state is untouched, so cancelling brings it back as it was.
func (s *Store) shutdownOverlay(ctx context.Context, st *BandStatus) {
	sd := s.ShutdownPlan(ctx)
	if sd == nil || sd.Phase == ShutdownAnnounced {
		return
	}
	*st = BandStatus{State: BandReadonly, Reason: ReasonShutdown, Note: sd.Notice, Since: sd.ReadonlyAt, Closes: st.Closes}
}

// SetShutdown plans (or changes) the shutdown. The reminders start over, so
// everyone hears about new dates.
func (s *Store) SetShutdown(ctx context.Context, a Actor, notice, readonly, final string) error {
	notice = strings.TrimSpace(notice)
	if notice == "" || len([]rune(notice)) > ShutdownNoticeMax {
		return ErrShutdownNotice
	}
	if s.ShutdownClosed(ctx) {
		return ErrShutdownOver
	}
	ro, ok1 := dayStart(readonly)
	fin, ok2 := dayStart(final)
	today := time.Unix(s.clock(), 0).In(time.Local).Format(time.DateOnly)
	if !ok1 || !ok2 || readonly < today || fin.Before(ro) {
		return ErrShutdownDates
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		for k, v := range map[string]string{keyShutdownNotice: notice, keyShutdownReadonly: readonly, keyShutdownFinal: final,
			keyShutdownSent: "", keyShutdownCancel: "", keyShutdownSetAt: strconv.FormatInt(s.clock(), 10)} {
			if err := s.setSetting(ctx, tx, k, v); err != nil {
				return err
			}
		}
		return s.logTx(ctx, tx, a, "shutdown", "", fmt.Sprintf("alleen-lezen vanaf %s, laatste dag %s: %s", readonly, final, notice))
	})
}

// CancelShutdown takes the plan away: every band is as it was before. After
// the last day only force (the CLI) may, to reopen a server closed by
// mistake. Whoever was told it stops hears that it does not.
func (s *Store) CancelShutdown(ctx context.Context, a Actor, force bool) error {
	sd := s.ShutdownPlan(ctx)
	if sd == nil {
		return ErrNoShutdown
	}
	if sd.Phase == ShutdownClosed && !force {
		return ErrShutdownOver
	}
	told := s.Setting(ctx, keyShutdownSent) != ""
	return s.tx(ctx, func(tx *sql.Tx) error {
		for _, k := range []string{keyShutdownNotice, keyShutdownReadonly, keyShutdownFinal, keyShutdownSent, keyShutdownSetAt} {
			if err := s.setSetting(ctx, tx, k, ""); err != nil {
				return err
			}
		}
		if told { // the next sweep tells everyone, on every channel
			if err := s.setSetting(ctx, tx, keyShutdownCancel, "1"); err != nil {
				return err
			}
		}
		detail := ""
		if sd.Phase == ShutdownClosed {
			detail = "na de laatste dag heropend"
		}
		return s.logTx(ctx, tx, a, "shutdown_cancel", "", detail)
	})
}

// Reminder stages, in order. Each goes once per plan; when several are due
// at once (read-only from today) only the latest goes.
var shutdownStages = []string{"announce", "readonly", "week"}

// ShutdownCancelled is the notice after a cancel.
const ShutdownCancelled = "De server stopt toch niet. Alles werkt weer zoals eerst."

// ShutdownSweep sends the account notice that is due now, if any, and
// returns its stage ("" for none; "cancel" after a cancel) and text, for the
// server to send by push and e-mail too. Safe to call often: two settings
// reads when nothing is planned.
func (s *Store) ShutdownSweep(ctx context.Context) (string, string, error) {
	sd := s.ShutdownPlan(ctx)
	if sd == nil {
		if s.Setting(ctx, keyShutdownCancel) != "1" {
			return "", "", nil
		}
		err := s.tx(ctx, func(tx *sql.Tx) error {
			res, err := tx.ExecContext(ctx, `UPDATE server_settings SET value = '' WHERE key = ? AND value = '1'`, keyShutdownCancel)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return errSkip
			}
			return s.alertEveryone(ctx, tx, ShutdownCancelled)
		})
		if errors.Is(err, errSkip) {
			return "", "", nil
		}
		if err != nil {
			return "", "", err
		}
		return "cancel", ShutdownCancelled, nil
	}
	if sd.Phase == ShutdownClosed {
		return "", "", nil
	}
	now := s.clock()
	due := "announce"
	if sd.Phase == ShutdownReadonly {
		due = "readonly"
	}
	if now >= sd.ClosedAt-7*86400 {
		due = "week"
	}
	sent := s.Setting(ctx, keyShutdownSent)
	for _, st := range strings.Split(sent, ",") {
		if st == due {
			return "", "", nil
		}
	}
	// A later stage already went (the dates moved back): nothing older again.
	idx := func(st string) int {
		for i, x := range shutdownStages {
			if x == st {
				return i
			}
		}
		return -1
	}
	for _, st := range strings.Split(sent, ",") {
		if idx(st) > idx(due) {
			return "", "", nil
		}
	}
	text := ShutdownReminder(sd, due)
	err := s.tx(ctx, func(tx *sql.Tx) error {
		// Claim the stage first: two sweeps at once send it once.
		res, err := tx.ExecContext(ctx, `UPDATE server_settings SET value = ? WHERE key = ? AND value = ?`, strings.TrimPrefix(sent+","+due, ","), keyShutdownSent, sent)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return errSkip
		}
		return s.alertEveryone(ctx, tx, text)
	})
	if errors.Is(err, errSkip) {
		return "", "", nil
	}
	if err != nil {
		return "", "", err
	}
	return due, text, nil
}

var errSkip = errors.New("skip")

// ShutdownAccounts: every account still in a band, who hears about a shutdown.
func (s *Store) ShutdownAccounts(ctx context.Context) []int64 {
	rows, err := s.DB.QueryContext(ctx, shutdownAccounts)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	return ids
}

const shutdownAccounts = `SELECT DISTINCT a.id FROM accounts a JOIN members m ON m.account_id = a.id
		WHERE m.removed_at IS NULL AND a.deleted_at IS NULL ORDER BY a.id`

// alertEveryone: an account notice to every account still in a band.
func (s *Store) alertEveryone(ctx context.Context, tx *sql.Tx, text string) error {
	rows, err := tx.QueryContext(ctx, shutdownAccounts)
	if err != nil {
		return err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	for _, id := range ids {
		if err := s.AddAlert(ctx, tx, id, ShutdownAlert, text, 0, ""); err != nil {
			return err
		}
	}
	return nil
}

var nlMonthNames = [...]string{"januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"}

// NLDate: "1 maart 2027".
func NLDate(d string) string {
	t, ok := dayStart(d)
	if !ok {
		return d
	}
	return fmt.Sprintf("%d %s %d", t.Day(), nlMonthNames[t.Month()-1], t.Year())
}

const downloadHow = "Ik → Instellingen → Je gegevens en hulp → Mijn gegevens downloaden, en als lid ook Band → Bandinstellingen → Exporteren."

// ShutdownReminder is the text of one reminder stage.
func ShutdownReminder(sd *Shutdown, stage string) string {
	ro, fin := NLDate(sd.Readonly), NLDate(sd.Final)
	var t string
	switch stage {
	case "readonly":
		t = fmt.Sprintf("Deze server is nu alleen-lezen. Lezen, afspelen en downloaden kan nog tot en met %s; daarna stopt de server. Download wat je wilt bewaren: %s", fin, downloadHow)
	case "week":
		t = fmt.Sprintf("Nog een week: na %s stopt deze server en kun je niet meer inloggen. Download nu wat je wilt bewaren: %s", fin, downloadHow)
	default:
		t = fmt.Sprintf("Deze server stopt. Vanaf %s is alles alleen-lezen, %s is de laatste dag. Download vóór het einde wat je wilt bewaren: %s", ro, fin, downloadHow)
	}
	return t + " Bericht van de beheerder: “" + sd.Notice + "”"
}

// ---------- hand-over ----------

// HandOver gives admin to another account and takes it from another (the
// one handing over). The new admin is granted first, so the server is never
// without one.
func (s *Store) HandOver(ctx context.Context, a Actor, to, from int64) error {
	if to == from || to <= 0 || from <= 0 {
		return fmt.Errorf("the new admin must be another account")
	}
	if !s.IsAdmin(ctx, from) {
		return ErrNotFound
	}
	if s.AccountDeleted(ctx, to) {
		return ErrNotFound
	}
	if err := s.SetAdmin(ctx, a, to, true); err != nil {
		return err
	}
	// Who decides on updates moves with the server (S86): an update the
	// one handing over was designated for is the successor's to decide now.
	// Before the revoke, which would clear it (revokeUpdater).
	if err := s.passDesignation(ctx, a, from, to); err != nil {
		return err
	}
	if err := s.SetAdmin(ctx, a, from, false); err != nil {
		return err
	}
	return s.logTx(ctx, s.DB, a, "admin_handover", fmt.Sprintf("%s (account %d)", s.AccountName(ctx, to), to), fmt.Sprintf("van %s (account %d)", s.AccountName(ctx, from), from))
}

// SettingsExport is the server's settings for the next operator, with no
// secrets: only values read through their own accessors, plus the names of
// every other stored setting so nothing is silently missing.
type SettingsExport struct {
	Format   string            `json:"format"` // akkoord-settings/1
	Exported int64             `json:"exported"`
	Config   Config            `json:"config"`
	About    About             `json:"about"`
	Notice   *Broadcast        `json:"notice"`
	Shutdown *Shutdown         `json:"shutdown"`
	Policies map[string]string `json:"policies"` // the operator's own texts ("" = the template)
	Plans    []Plan            `json:"plans"`
	Admins   []AdminRef        `json:"admins"`
	// Settings that are kept out: secrets (keys, passwords, tokens) and the
	// server's own state. A new operator enters the secrets again.
	NotExported []string `json:"not_exported"`
}

// AdminRef names an admin account.
type AdminRef struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// exportedKeys are the server_settings keys whose values the export carries
// (through Config, About, Notice, Shutdown and Policies).
func exportedKeys() map[string]bool {
	m := map[string]bool{keyAccess: true, keyBandsPerWeek: true, keyPowBits: true, keyPush: true, keyPublicAgenda: true, keyPublicDiscover: true, keyDefaultPlan: true,
		keyPlanGrace: true, keyInactiveMonths: true, keyOperatorName: true, keyOperatorContact: true, keySupportMode: true, keySupportLinks: true,
		keyShutdownTerms: true, keyNoticeMsg: true, keyNoticeUntil: true, keyShutdownNotice: true, keyShutdownReadonly: true,
		keyShutdownFinal: true, keyShutdownSetAt: true}
	for _, p := range Pauses {
		m["pause_"+p], m["pause_"+p+"_msg"] = true, true
	}
	for _, p := range Policies {
		m["policy_"+p], m["policy_"+p+"_at"] = true, true
	}
	return m
}

// ExportSettings builds the export.
func (s *Store) ExportSettings(ctx context.Context) (SettingsExport, error) {
	e := SettingsExport{Format: "akkoord-settings/1", Exported: s.clock(), Config: s.Config(ctx), About: s.About(ctx),
		Notice: s.Broadcast(ctx), Shutdown: s.ShutdownPlan(ctx), Policies: map[string]string{}, NotExported: []string{}}
	for _, p := range Policies {
		e.Policies[p], _ = s.PolicyText(ctx, p)
	}
	plans, err := s.Plans(ctx)
	if err != nil {
		return e, err
	}
	e.Plans = plans
	for _, id := range s.Admins(ctx) {
		e.Admins = append(e.Admins, AdminRef{ID: id, Name: s.AccountName(ctx, id)})
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT key FROM server_settings WHERE value <> '' ORDER BY key`)
	if err != nil {
		return e, err
	}
	defer rows.Close()
	keep := exportedKeys()
	for rows.Next() {
		var k string
		rows.Scan(&k)
		if !keep[k] {
			e.NotExported = append(e.NotExported, k)
		}
	}
	return e, rows.Err()
}

// HandoverCheck is one item of the hand-over checklist (Beheer and the CLI).
type HandoverCheck struct {
	Key string `json:"key"`
	OK  bool   `json:"ok"`
}

// HandoverChecks are the checks the database can answer: a second admin,
// who runs the server, the privacy text and the admin card (checked,
// recent and complete, admincard.go). The server adds the backup and the
// public address (server/shutdown.go).
func (s *Store) HandoverChecks(ctx context.Context) []HandoverCheck {
	a := s.About(ctx)
	privacy, _ := s.PolicyText(ctx, "privacy")
	card, err := s.AdminCard(ctx)
	return []HandoverCheck{
		{Key: "second_admin", OK: len(s.Admins(ctx)) >= 2},
		{Key: "operator", OK: strings.TrimSpace(a.OperatorName) != "" && strings.TrimSpace(a.OperatorContact) != ""},
		{Key: "privacy", OK: strings.TrimSpace(privacy) != ""},
		{Key: "card", OK: err == nil && card.CardOK()},
	}
}
