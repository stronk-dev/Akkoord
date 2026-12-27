package server

// E-mail (DESIGN §10.15; band leader's decision of 18 Dec 2026): an optional
// module and a server-side exception to "no external runtime requests"
// (AGENTS.md rule 5), like Web Push. Off until the operator configures one
// SMTP relay (Beheer → Server → E-mail, or -smtp on the server); Akkoord
// connects only to that host, with TLS required (internal/mail).
//
// Opt-in per person with a confirmed address (Ik → Instellingen → Account → E-mailadres):
//   - notices by kind, the same kinds and the same text as Web Push, never
//     lyrics or the text of a message; only when the notice is still unread
//     after a while, at most one mail per person per gap, never at night;
//   - the Monday overview (Weekoverzicht);
//   - security notices (credential changes, a sign-in by mail) always;
//   - recovery: a single-use link valid 30 minutes signs the person in.
//
// Logs carry the kind, the account id and an outcome class only: never the
// address, a subject, a token or the relay's answer. The relay password is
// write-only: never in a response, an export or the audit log.

import (
	"context"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/store"
	"github.com/stronk-dev/akkoord/web"
)

const (
	mailWait      = 15 * time.Minute // a notice waits this long unread before it is mailed
	mailGap       = 15 * time.Minute // at most one notice mail per person per gap
	mailStale     = 12 * time.Hour   // older notices are never mailed (after a night, an outage)
	mailRetry     = 10 * time.Minute // after a temporary failure
	mailVerifyTTL = 24 * time.Hour
	mailRecoverTT = 30 * time.Minute
	keyMailRelay  = "mail_relay"
	// mailPasswordAAD binds the sealed relay password to its use.
	mailPasswordAAD = "mail_relay:password"
)

// mailSettings: the relay and the uses (server_settings "mail_relay").
type mailSettings struct {
	Rev  int64  `json:"rev"`
	Host string `json:"host"`
	Port int    `json:"port"`
	Mode string `json:"mode"`
	User string `json:"user"`
	// Password is never stored in plain text: it is sealed under
	// provider.key (PasswordSealed), like the other provider secrets. A
	// plain value from before is sealed in place at start (sealMailPassword).
	Password       string `json:"password,omitempty"`
	PasswordSealed []byte `json:"password_sealed,omitempty"`
	From           string `json:"from"`
	FromName       string `json:"from_name"`
	Notices        bool   `json:"notices"`
	Organisers     bool   `json:"organisers"`
	Digest         bool   `json:"digest"`
	Recovery       bool   `json:"recovery"`
	Fans           bool   `json:"fans"` // Volgen per e-mail (mailfollow.go)
	Hourly         int    `json:"hourly"`
	Daily          int    `json:"daily"`
	TestAt         int64  `json:"test_at"`
	TestOK         bool   `json:"test_ok"`
	TestClass      string `json:"test_class"`
	// The address people use, remembered from the admin's page when the
	// server has no -public-url: links in mail need it.
	Origin string `json:"origin"`
	Env    bool   `json:"-"` // the relay comes from the server's environment
}

// MailEnv configures the relay on the server instead of in Beheer, and the
// test-only file sink.
type MailEnv struct {
	URL          string // smtps://user@host:465, smtp+starttls://user@host:587 or smtp://localhost:25, with ?from=…&name=…
	PasswordFile string
	CAFile       string
	FakeDir      string // TEST INSTANCES ONLY: write .eml files here instead of sending
}

// ParseMailURL reads the relay from a URL (the -smtp flag).
func ParseMailURL(raw string) (mailSettings, error) {
	var st mailSettings
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" {
		return st, errors.New("-smtp: not a relay address")
	}
	switch u.Scheme {
	case "smtps":
		st.Mode, st.Port = mail.ModeTLS, 465
	case "smtp+starttls":
		st.Mode, st.Port = mail.ModeStartTLS, 587
	case "smtp":
		st.Mode, st.Port = mail.ModeLocal, 25
	default:
		return st, errors.New("-smtp: use smtps://, smtp+starttls:// or smtp:// (a relay on this machine)")
	}
	st.Host = u.Hostname()
	if p := u.Port(); p != "" {
		st.Port, _ = strconv.Atoi(p)
	}
	if u.User != nil {
		st.User = u.User.Username()
		if _, set := u.User.Password(); set {
			return st, errors.New("-smtp: put the password in a file (-smtp-password-file), not in the address")
		}
	}
	st.From, st.FromName = u.Query().Get("from"), u.Query().Get("name")
	if st.FromName == "" {
		st.FromName = "Akkoord"
	}
	return st, mail.Config{Host: st.Host, Port: st.Port, Mode: st.Mode, From: st.From}.Check()
}

// WithMail sets the relay from the environment and the test-only sink.
func WithMail(env MailEnv) (Option, error) {
	var relay *mailSettings
	if env.FakeDir != "" {
		if err := os.MkdirAll(env.FakeDir, 0o700); err != nil {
			return nil, fmt.Errorf("-fake-smtp-dir: %w", err)
		}
	}
	if env.URL != "" {
		st, err := ParseMailURL(env.URL)
		if err != nil {
			return nil, err
		}
		if env.PasswordFile != "" {
			b, err := os.ReadFile(env.PasswordFile)
			if err != nil {
				return nil, errors.New("-smtp-password-file: cannot read it")
			}
			st.Password = strings.TrimRight(string(b), "\r\n")
		}
		st.Env = true
		relay = &st
	}
	var roots *x509.CertPool
	if env.CAFile != "" {
		b, err := os.ReadFile(env.CAFile)
		if err != nil {
			return nil, errors.New("-smtp-ca: cannot read it")
		}
		roots = x509.NewCertPool()
		if !roots.AppendCertsFromPEM(b) {
			return nil, errors.New("-smtp-ca: no certificate in it")
		}
	}
	return func(s *server) {
		s.mailEnv, s.mailRoots = relay, roots
		if env.FakeDir != "" {
			s.mailSend, s.mailFast, s.mailDNS = mail.Dir(env.FakeDir), true, fakeDNS
		}
	}, nil
}

// withMailTest is for tests: the sender, extra roots and the clock (the
// waits stay as in production; tests move the clock).
func withMailTest(send func(context.Context, mail.Config, mail.Message) error, roots *x509.CertPool, now func() time.Time) Option {
	return func(s *server) { s.mailSend, s.mailRoots, s.mailNow = send, roots, now }
}

type mailer struct {
	s     *server
	env   *mailSettings
	roots *x509.CertPool
	send  func(context.Context, mail.Config, mail.Message) error
	now   func() time.Time
	wait  time.Duration
	gap   time.Duration
	tick  time.Duration
	quiet bool
	zone  *time.Location
	mu    sync.Mutex
	retry map[int64]time.Time
	wg    sync.WaitGroup
	once  sync.Mutex // one round at a time: a mark is read and moved by one sender
}

func newMailer(s *server) *mailer {
	m := &mailer{s: s, env: s.mailEnv, roots: s.mailRoots, send: mail.Send, now: time.Now, wait: mailWait, gap: mailGap, tick: time.Minute,
		quiet: true, retry: map[int64]time.Time{}}
	m.zone, _ = time.LoadLocation("Europe/Amsterdam")
	if m.zone == nil {
		m.zone = time.Local
	}
	if s.mailSend != nil {
		m.send = s.mailSend
	}
	if s.mailNow != nil {
		m.now = s.mailNow
	}
	if s.mailFast { // test instances: seconds, not minutes, and no quiet hours
		m.wait, m.gap, m.tick, m.quiet = 2*time.Second, 2*time.Second, time.Second, false
	}
	s.loop(m.run)
	return m
}

// settings: the stored ones, with the environment's relay over them.
func (m *mailer) settings(ctx context.Context) mailSettings {
	var st mailSettings
	if raw := m.s.st.Setting(ctx, keyMailRelay); raw != "" {
		json.Unmarshal([]byte(raw), &st)
	}
	if len(st.PasswordSealed) > 0 && m.s.box != nil {
		// Another or a lost provider.key leaves the password empty (the
		// relay then refuses the login); the sealed value stays, so putting
		// the old key back brings it back (providerkey.go).
		if plain, err := m.s.box.Open(st.PasswordSealed, mailPasswordAAD); err == nil {
			st.Password, st.PasswordSealed = string(plain), nil
		}
	}
	if e := m.env; e != nil {
		st.Host, st.Port, st.Mode, st.User, st.Password, st.From, st.FromName, st.Env = e.Host, e.Port, e.Mode, e.User, e.Password, e.From, e.FromName, true
	}
	if st.Hourly <= 0 {
		st.Hourly = 120
	}
	if st.Daily <= 0 {
		st.Daily = 12
	}
	return st
}

func (m *mailer) config(st mailSettings) mail.Config {
	return mail.Config{Host: st.Host, Port: st.Port, Mode: st.Mode, User: st.User, Password: st.Password, From: st.From, FromName: st.FromName, Roots: m.roots}
}

func (st mailSettings) configured() bool {
	return st.Host != "" && mail.Config{Host: st.Host, Port: st.Port, Mode: st.Mode, From: st.From}.Check() == nil
}

// ready: a relay, the main switch on and a test mail that went through.
func (m *mailer) ready(ctx context.Context) (mailSettings, bool) {
	st := m.settings(ctx)
	return st, st.configured() && st.TestOK && !m.s.st.MailOff(ctx)
}

// use: is this use (notices, digest, recovery) on?
func (m *mailer) use(ctx context.Context, which string) bool {
	st, ok := m.ready(ctx)
	return ok && map[string]bool{"notices": st.Notices, "organisers": st.Organisers, "digest": st.Digest, "recovery": st.Recovery, "fans": st.Fans}[which]
}

// origin: the address in links.
func (m *mailer) origin(st mailSettings) string {
	if m.s.rp != nil {
		return m.s.rp.Origin
	}
	return strings.TrimRight(st.Origin, "/")
}

var errMailOff = errors.New("mail is off")
var errMailLimit = errors.New("mail limit reached")

// publicMailHourly: the budget of mail a stranger can cause without proof
// of work, apart from the shared hourly cap (M50); workedMailHourly: the
// follow confirmations whose gate work was done (followgate.go). These are
// the defaults: the admin may change both in Beheer → Bewaken → Afgeweerd
// (store.MailCaps, within sane bounds), the last fuse behind the limits per
// client (abuse.go).
const (
	publicMailHourly = store.MailPublicHourly
	workedMailHourly = store.MailWorkedHourly
)

// publicMail: the kinds a stranger can cause from a public page without
// proof of work (the follow form without script, a report's receipt and
// decision). They count against publicMailHourly only, so a wave of them
// never holds back the bands' notices, and the bands' mail never shuts the
// public form. A follow confirmation with the work done (follow_confirm)
// has its own budget; none of these count toward the shared cap.
var (
	publicMail = []string{"follow_slow", "melden"}
	outsideCap = []string{"follow_slow", "melden", "follow_confirm"}
)

// deliver sends one mail of kind to acct's address (to), within the limits,
// and logs the outcome class. Security mail and links someone asked for
// skip the per-person limit; security and recovery skip the hourly cap,
// and public mail has its own budgets apart from it.
func (m *mailer) deliver(ctx context.Context, st mailSettings, acct int64, kind, to string, msg mail.Message) error {
	t := m.now().Unix()
	var over bool
	publicCap, workedCap := m.s.st.MailCaps(ctx)
	switch {
	case kind == "security" || kind == "recover":
	case kind == "follow_confirm":
		over = m.s.st.MailKindCount(ctx, t-3600, []string{kind}, false) >= workedCap
	case slices.Contains(publicMail, kind):
		over = m.s.st.MailKindCount(ctx, t-3600, publicMail, false) >= publicCap
	default:
		over = m.s.st.MailKindCount(ctx, t-3600, outsideCap, true) >= st.Hourly
	}
	if over || (kind == "notices" || kind == "digest") && m.s.st.MailChosenCount(ctx, acct, t-86400) >= st.Daily {
		m.s.st.MailSent(ctx, acct, kind, "limit")
		slog.Info("mail", "kind", kind, "account", acct, "outcome", "limit")
		return errMailLimit
	}
	msg.To = to
	start := time.Now()
	err := m.send(ctx, m.config(st), msg)
	class := mail.Class(err)
	m.s.st.MailSent(ctx, acct, kind, class)
	if acct != 0 && (class == mail.Recipient || class == mail.Sent) {
		m.s.st.MailDelivered(ctx, acct, class == mail.Recipient)
	}
	slog.Info("mail", "kind", kind, "account", acct, "outcome", class, "ms", time.Since(start).Milliseconds())
	return err
}

// ---------- the loop: notice mails and the weekly overview ----------

func (m *mailer) run() {
	t := time.NewTicker(m.tick)
	defer t.Stop()
	sweep := time.Time{}
	for {
		select {
		case <-m.s.life.Done():
			return
		case <-t.C:
		}
		ctx := context.Background()
		if time.Since(sweep) > time.Hour {
			m.s.st.SweepMail(ctx)
			sweep = time.Now()
		}
		m.round(ctx)
	}
}

// round: one pass over everyone with mail on.
func (m *mailer) round(ctx context.Context) {
	m.once.Lock()
	defer m.once.Unlock()
	st, ok := m.ready(ctx)
	if !ok {
		return
	}
	m.movedFollows(ctx, st) // a band that moved: each follower's last mail (mailfollow.go)
	if st.Fans {
		m.follows(ctx, st)
	}
	if !st.Notices && !st.Digest {
		return
	}
	people, err := m.s.st.MailRecipients(ctx)
	if err != nil {
		return
	}
	for _, a := range people {
		if a.Failures >= 3 {
			continue // "Mail naar dit adres komt niet aan": the person tries again in the app
		}
		if st.Notices {
			m.notices(ctx, st, a)
		}
		if st.Digest {
			m.digest(ctx, st, a)
		}
	}
}

func (l noticeLanguage) mailKindLabel(kind string) string {
	switch kind {
	case "wbw":
		return l.line("wbw")
	case "events", "requests", "reminders", "datum", "talk", "mededeling", "volgen", "beheer", "digest":
		return l.line("topic." + kind)
	}
	return ""
}

// notices mails a's notices that are still unread after the wait, in one mail.
func (m *mailer) notices(ctx context.Context, st mailSettings, a store.MailAddr) {
	if len(a.Kinds) == 0 {
		return
	}
	now := m.now()
	if m.quiet && !store.QuietUntil(m.s.st.PleinPrefsOf(ctx, a.Account), now).IsZero() {
		return
	}
	mk := m.s.st.MailMarks(ctx, a.Account)
	if now.Unix()-mk.LastSent < int64(m.gap/time.Second) {
		return
	}
	m.mu.Lock()
	later := m.retry[a.Account].After(now)
	m.mu.Unlock()
	if later {
		return
	}
	ns, err := m.s.st.AccountNotices(ctx, a.Account) // the audience rules, as for the bell
	if err != nil {
		return
	}
	cutoff, stale := now.Add(-m.wait).UnixMilli(), now.Add(-mailStale).UnixMilli()
	nb, nsc := mk.Band, mk.Scene
	var alerts []*Alert
	l := m.s.noticeLanguage(ctx, a.Account)
	all := l.alertsOf(ns)
	for i, n := range ns {
		// A run of date asks waits for its last one (askbundle.go): one mail for the run.
		if al := all[i]; al != nil && al.newest > cutoff {
			continue
		}
		if !(n.ID > 0 && n.ID > mk.Band || n.ID < 0 && -n.ID > mk.Scene) || n.At > cutoff {
			continue // seen before, or still young: the tab and push come first
		}
		if n.ID > nb {
			nb = n.ID
		}
		if -n.ID > nsc {
			nsc = -n.ID
		}
		if n.Read || n.At < stale {
			continue
		}
		if n.Kind == "scene-server" && n.What == "mail" {
			continue // a failing relay is told by push and the bell, never by mail
		}
		if al := all[i]; al != nil && has(a.Kinds, al.Kind) {
			alerts = append(alerts, al)
		}
	}
	alerts = uniqueAlerts(alerts)
	if len(alerts) == 0 {
		if nb != mk.Band || nsc != mk.Scene {
			m.s.st.SetMailMarks(ctx, a.Account, nb, nsc, false)
		}
		return
	}
	err = m.deliver(ctx, st, a.Account, "notices", a.Address, m.noticeMail(ctx, st, a, alerts, l))
	if err != nil && !mail.Permanent(err) && !errors.Is(err, errMailLimit) {
		m.mu.Lock()
		m.retry[a.Account] = now.Add(mailRetry)
		m.mu.Unlock()
		return
	}
	m.s.st.SetMailMarks(ctx, a.Account, nb, nsc, err == nil)
}

// unsubLink: a link that can only switch mail off (/m/u/…), bound to the
// account and its current address; a new address makes old links invalid.
func (m *mailer) unsubLink(ctx context.Context, st mailSettings, a store.MailAddr, kind string) string {
	id := strconv.FormatInt(a.Account, 36)
	mac := m.s.st.MailMAC(ctx, fmt.Sprintf("unsub|%d|%x", a.Account, a.Lookup))
	return m.origin(st) + "/m/u/" + id + "." + b64(mac[:16]) + "?soort=" + kind
}

const mailChoseReason = "Je krijgt deze mail omdat je in Akkoord koos voor mail hierover."

// footer: the reason, the preferences link and the unsubscribe links, as
// text and as the HTML footer (the same links).
func (m *mailer) footer(ctx context.Context, st mailSettings, a store.MailAddr, kinds []string, p *mail.Page, l noticeLanguage) string {
	var b strings.Builder
	prefs := m.origin(st) + "/ik/instellingen#meldingen"
	p.Reason = l.line("reason")
	b.WriteString("\n-- \n" + p.Reason + " ")
	add := func(label, u string) {
		b.WriteString(label + ": " + u + "\n")
		p.Links = append(p.Links, mail.Link{Label: label, URL: u})
	}
	add(l.line("prefs"), prefs)
	for _, k := range kinds {
		add(l.line("stop", l.mailKindLabel(k)), m.unsubLink(ctx, st, a, k))
	}
	add(l.line("stopAll"), m.unsubLink(ctx, st, a, "alles"))
	return b.String()
}

// page starts a mail's HTML alternative: the server's name and the logo.
func (m *mailer) page(st mailSettings, heading, preheader string) *mail.Page {
	host := m.origin(st)
	if u, err := url.Parse(host); err == nil && u.Host != "" {
		host = u.Host
	}
	return &mail.Page{Heading: heading, Preheader: preheader, Server: host, Logo: mailLogo()}
}

var mailLogoOnce = sync.OnceValue(func() []byte {
	b, _ := fs.ReadFile(web.Files, "brand/akkoord-logo-mail.png")
	return b
})

// mailLogo: the brand logo for mail (web/brand, 96 px), sent inline.
func mailLogo() []byte { return mailLogoOnce() }

// securityPage: a security or account mail's HTML; never an unsubscribe link.
func (m *mailer) securityPage(st mailSettings, heading, reason string, l noticeLanguage) *mail.Page {
	p := m.page(st, heading, heading)
	p.Security, p.Reason, p.Lang = true, reason, noticeCodes[l]
	return p
}

// noticeMail: the notices as push shows them (band, line, link).
func (m *mailer) noticeMail(ctx context.Context, st mailSettings, a store.MailAddr, alerts []*Alert, l noticeLanguage) mail.Message {
	var b strings.Builder
	var kinds []string
	subject := alerts[0].Title + ": " + clip(alerts[0].Body, 90)
	p := m.page(st, l.line("news"), subject)
	p.Lang = noticeCodes[l]
	if len(alerts) > 1 {
		p.Heading = l.line("many", len(alerts))
		subject = "Akkoord: " + p.Heading
	}
	for _, al := range alerts {
		// A date ask answers from the mail (E13): Kan and Kan niet, each a
		// single-use link for this person; the day in the app for the rest.
		answers := m.askLinks(ctx, st, a.Account, al, l)
		b.WriteString(al.Title + ": " + al.Body + "\n")
		for _, x := range answers {
			b.WriteString(x.Label + ": " + x.URL + "\n")
		}
		// A run of new dates (askbundle.go): every date with its own Kan and Kan niet.
		var asks []mail.Ask
		var dates []*Alert
		if al.asks != nil {
			dates = al.asks.dates
		}
		for _, d := range dates {
			links := m.askLinks(ctx, st, a.Account, d, l)
			b.WriteString("  " + d.Body + "\n")
			for _, x := range links {
				b.WriteString("    " + x.Label + ": " + x.URL + "\n")
			}
			asks = append(asks, mail.Ask{Line: d.Body, Answers: links})
		}
		if len(asks) > 0 {
			b.WriteString(l.line("ans.more") + ": ")
		}
		if len(answers) > 0 {
			b.WriteString(l.line("ans.more") + ": ")
		}
		b.WriteString(m.origin(st) + al.Path + "\n\n")
		p.Items = append(p.Items, mail.Item{Title: al.Title, Line: al.Body, URL: m.origin(st) + al.Path, Answers: answers, Asks: asks})
		if !has(kinds, al.Kind) {
			kinds = append(kinds, al.Kind)
		}
	}
	if len(alerts) == 1 { // one notice: the button is its link
		p.Action, p.Items[0].URL = &mail.Link{Label: l.line("view"), URL: p.Items[0].URL}, ""
	} else {
		p.Action = &mail.Link{Label: l.line("open"), URL: m.origin(st) + "/vandaag"}
		b.WriteString(p.Action.Label + ": " + p.Action.URL + "\n") // the text says what the button does
	}
	return mail.Message{Subject: subject, Body: b.String() + m.footer(ctx, st, a, kinds, p, l), Unsubscribe: m.unsubLink(ctx, st, a, "alles"), Page: p}
}

// digest: the Monday overview from 08:00, once per ISO week, only when
// there is something in it.
func (m *mailer) digest(ctx context.Context, st mailSettings, a store.MailAddr) {
	if !a.Digest {
		return
	}
	prefs := m.s.st.PleinPrefsOf(ctx, a.Account)
	now := m.now().In(prefs.Location())
	monday := now.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
	due := time.Date(monday.Year(), monday.Month(), monday.Day(), 8, 0, 0, 0, now.Location())
	// A rest that covers Monday morning can end after midnight.
	if m.quiet {
		if end := store.QuietUntil(prefs, due); !end.IsZero() {
			due = end
		}
		if !store.QuietUntil(prefs, now).IsZero() {
			return
		}
	}
	if now.Before(due) || now.YearDay() != due.YearDay() {
		return
	}
	y, w := now.ISOWeek()
	week := fmt.Sprintf("%d-W%02d", y, w)
	if m.s.st.MailMarks(ctx, a.Account).DigestWeek == week {
		return
	}
	msg, ok := m.digestMail(ctx, st, a, now)
	if ok {
		err := m.deliver(ctx, st, a.Account, "digest", a.Address, msg)
		if err != nil && !mail.Permanent(err) && !errors.Is(err, errMailLimit) {
			return // try again on a later round
		}
	}
	m.s.st.SetMailDigestWeek(ctx, a.Account, week)
}

// digestMail: per band the week's gigs and rehearsals (day, kind, start;
// never the place or notes), then what waits for the person, as counts.
func (m *mailer) digestMail(ctx context.Context, st mailSettings, a store.MailAddr, now time.Time) (mail.Message, bool) {
	week, err := m.s.st.Week(ctx, a.Account, now, now.Add(-7*24*time.Hour).UnixMilli(), true)
	if err != nil {
		return mail.Message{}, false
	}
	evs := week.Events
	var b strings.Builder
	_, w := now.ISOWeek()
	l := m.s.noticeLanguage(ctx, a.Account)
	p := m.page(st, l.line("weekHeading", w), l.line("weekIntro", w))
	p.Lang = noticeCodes[l]
	band := ""
	for _, e := range evs {
		if e.Band != band {
			if band == "" {
				b.WriteString(l.line("week") + "\n")
				p.Paras = append(p.Paras, l.line("week"))
			}
			band = e.Band
			b.WriteString("\n" + e.Band + "\n")
			p.Sections = append(p.Sections, mail.Section{Title: e.Band})
		}
		day, _ := time.Parse(time.DateOnly, e.Day)
		line := noticeWeekdays[l][day.Weekday()] + " " + l.day(e.Day) + " · " + l.eventKind(e.Kind)
		if e.Start != "" {
			line += " · " + e.Start
		}
		b.WriteString("  " + line + "\n")
		sec := &p.Sections[len(p.Sections)-1]
		sec.Lines = append(sec.Lines, line)
	}
	count := map[string]int{}
	var ns []store.BandNotice
	if week.Band {
		ns, _ = m.s.st.AccountNotices(ctx, a.Account)
	}
	for _, n := range ns {
		if al := l.alertOf(n); al != nil && !n.Read && n.ID > 0 {
			count[al.Kind]++
		}
	}
	waits := []string{}
	for _, k := range []string{"requests", "talk", "wbw", "events", "reminders"} {
		if n := count[k]; n > 0 {
			waits = append(waits, l.pending("waiting."+k, n))
		}
	}
	// Do not put titles, messages, profiles or even the names of pleinen in mail.
	add := func(title, line, path string) {
		b.WriteString("\n" + title + "\n  " + line + "\n  " + m.origin(st) + path + "\n")
		p.Sections = append(p.Sections, mail.Section{Title: title, Lines: []string{line}})
		p.Links = append(p.Links, mail.Link{Label: title, URL: m.origin(st) + path})
	}
	if week.Upcoming+week.Matches+week.Releases > 0 {
		add(l.line("scene"), l.line("updates", week.Upcoming, week.Matches, week.Releases), "/scene")
	}
	if week.ActivePleinen > 0 {
		add(l.line("forums"), l.line("forumNews"), "/scene/pleinen")
	}
	if len(p.Sections) == 0 && len(waits) == 0 {
		return mail.Message{}, false
	}
	if len(waits) > 0 {
		b.WriteString("\n" + l.line("waiting") + "\n  " + strings.Join(waits, "\n  ") + "\n")
		p.Sections = append(p.Sections, mail.Section{Title: l.line("waiting"), Lines: waits})
	}
	b.WriteString("\n" + l.line("open") + ": " + m.origin(st) + "/vandaag\n")
	p.Action = &mail.Link{Label: l.line("open"), URL: m.origin(st) + "/vandaag"}
	return mail.Message{Subject: l.line("weekTitle", w), Body: b.String() + m.footer(ctx, st, a, []string{"digest"}, p, l),
		Unsubscribe: m.unsubLink(ctx, st, a, "digest"), Page: p}, true
}

// ---------- security mail ----------

// security mails a security notice to the person's confirmed address
// (to: a given address instead, e.g. the one just removed). Never a choice:
// that is when the other channels may be in someone else's hands.
func (m *mailer) security(acct int64, kind, to string) {
	switch kind {
	case "passkey_added", "passkey_removed", "password_set", "password_changed", "password_removed", "mail_recovered", "mail_removed", "mail_added", "accounts_linked", "recover_target", "recover_done":
	default:
		return
	}
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		st, ok := m.ready(ctx)
		if !ok {
			return
		}
		if to == "" {
			a, found := m.s.st.MailAddress(ctx, acct)
			if !found || a.Verified == 0 {
				return
			}
			to = a.Address
		}
		l := m.s.noticeLanguage(ctx, acct)
		line, other := l.line(kind), l.line("other")
		p := m.securityPage(st, l.line("security"), l.line("securityReason"), l)
		p.Preheader, p.Paras, p.Notes = line, []string{line}, []string{strings.TrimSpace(strings.TrimSuffix(other, ":")) + "."}
		p.Action = &mail.Link{Label: l.line("devices"), URL: m.origin(st) + "/ik/instellingen#apparaten"}
		m.deliver(ctx, st, acct, "security", to, mail.Message{Subject: l.line("securityTitle"),
			Body: line + "\n\n" + other + "\n" + m.origin(st) + "/ik/instellingen#apparaten\n", Page: p})
	}()
}

// ---------- the server stops (shutdown.go) ----------

func (l noticeLanguage) shutdownText(sd *store.Shutdown, stage, original string) (subject, body string) {
	key := "endSubject"
	switch stage {
	case "cancel":
		return l.line("cancelSubject"), l.line("cancel")
	case "readonly":
		key = "readSubject"
	case "week":
		key = "weekSubject"
	}
	subject = l.line(key)
	// Preserve the exact announcement if the plan changed since the sweep.
	if l == noticeNL || sd == nil || store.ShutdownReminder(sd, stage) != original {
		return subject, original
	}
	fin := l.date(sd.Final)
	switch stage {
	case "readonly":
		body = l.line("shutdownRead", fin)
	case "week":
		body = l.line("shutdownWeek", fin)
	default:
		body = l.line("shutdown", l.date(sd.Readonly), fin)
	}
	return subject, body + " " + l.line("downloadHow") + " " + l.line("adminMessage", sd.Notice)
}

// shutdown mails a shutdown notice to every confirmed address of accts,
// whatever the person chose for notice mail: like a security notice, it
// skips the per-person and hourly limits. One mail after another.
func (m *mailer) shutdown(accts []int64, stage, text string, sd *store.Shutdown) {
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		st, ok := m.ready(ctx)
		if !ok {
			return
		}
		link := m.origin(st) + "/ik/account"
		for _, acct := range accts {
			a, found := m.s.st.MailAddress(ctx, acct)
			if !found || a.Verified == 0 {
				continue
			}
			l := m.s.noticeLanguage(ctx, acct)
			subject, announcement := l.shutdownText(sd, stage, text)
			_, heading, _ := strings.Cut(subject, ": ")
			if r := []rune(heading); len(r) > 0 {
				heading = strings.ToUpper(string(r[0])) + string(r[1:])
			}
			p := m.securityPage(st, heading, l.line("shutdownReason"), l)
			p.Preheader, p.Paras = announcement, []string{announcement}
			body := announcement + "\n"
			if stage != "cancel" {
				p.Action = &mail.Link{Label: l.line("download"), URL: link}
				body += "\n" + l.line("download") + ": " + link + "\n"
			}
			m.deliver(ctx, st, acct, "security", a.Address, mail.Message{Subject: subject, Body: body + "\n-- \n" + p.Reason + "\n", Page: p})
		}
	}()
}

// ---------- links someone asked for ----------

// verifyMail sends the confirmation link for acct's new address, or, when
// the address belongs to another account, a mail that says so (the app
// answers the same either way: only the mailbox owner learns it).
func (m *mailer) verifyMail(acct int64, address string, lookup []byte, taken bool) {
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		st, ok := m.ready(ctx)
		if !ok {
			return
		}
		recipient := acct
		if taken {
			recipient = m.s.st.MailAccount(ctx, lookup)
		}
		l := m.s.noticeLanguage(ctx, recipient)
		if taken {
			paras := []string{l.line("taken", m.origin(st)), l.line("takenHow")}
			note := l.line("takenNote")
			p := m.securityPage(st, l.line("takenTitle"), l.line("askedReason"), l)
			p.Paras, p.Notes = paras, []string{note}
			m.deliver(ctx, st, acct, "verify", address, mail.Message{Subject: p.Heading,
				Body: strings.Join(paras, "\n\n") + "\n\n" + note + "\n", Page: p})
			return
		}
		tok, err := m.s.st.NewMailToken(ctx, "verify", acct, lookup, mailVerifyTTL)
		if err != nil {
			return
		}
		link, note := m.origin(st)+"/m/v/"+tok, l.line("verifyNote")
		p := m.securityPage(st, l.line("verify"), l.line("askedReason"), l)
		p.Preheader = l.line("verifyHow") + "."
		p.Paras, p.Notes = []string{p.Preheader}, []string{note}
		p.Action = &mail.Link{Label: l.line("verifyButton"), URL: link}
		m.deliver(ctx, st, acct, "verify", address, mail.Message{Subject: l.line("verifyTitle"),
			Body: l.line("verifyHow") + ":\n" + link + "\n\n" + note + "\n", Page: p})
	}()
}

// recoverMail sends a sign-in link when address is a confirmed address and
// recovery is on; otherwise nothing. The caller has already answered.
func (m *mailer) recoverMail(address string) {
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		if !m.use(ctx, "recovery") {
			return
		}
		st := m.settings(ctx)
		lookup := m.s.st.MailLookup(ctx, address)
		acct := m.s.st.MailAccount(ctx, lookup)
		if acct == 0 {
			return
		}
		// One link per 15 minutes and three a day per address.
		t := m.now().Unix()
		if n, last := m.s.st.MailTokensSince(ctx, acct, "recover", t-86400); n >= 3 || last > t-900 {
			slog.Info("mail", "kind", "recover", "account", acct, "outcome", "limit")
			return
		}
		tok, err := m.s.st.NewMailToken(ctx, "recover", acct, lookup, mailRecoverTT)
		if err != nil {
			return
		}
		a, ok := m.s.st.MailAddress(ctx, acct)
		if !ok {
			return
		}
		l := m.s.noticeLanguage(ctx, acct)
		asked, how := l.line("recoverAsk"), l.line("recoverHow")
		link, note := m.origin(st)+"/m/h/"+tok, l.line("recoverNote")
		p := m.securityPage(st, l.line("recover"), l.line("recoverReason"), l)
		p.Preheader, p.Paras, p.Notes = asked, []string{asked, strings.TrimSpace(strings.TrimSuffix(how, ":")) + "."}, []string{note}
		p.Action = &mail.Link{Label: l.line("recoverButton"), URL: link}
		m.deliver(ctx, st, acct, "recover", a.Address, mail.Message{Subject: p.Heading,
			Body: asked + "\n\n" + how + "\n" + link + "\n\n" + note + "\n", Page: p})
	}()
}

// ---------- the admin's relay settings ----------

// sealMail puts the password under provider.key: the stored JSON never
// holds it in plain text (a database copy or replica yields nothing).
func (s *server) sealMail(st *mailSettings) error {
	if st.Password == "" {
		return nil
	}
	if s.box == nil {
		return errors.New("no provider key")
	}
	ct, err := s.box.Seal([]byte(st.Password), mailPasswordAAD)
	if err != nil {
		return err
	}
	st.Password, st.PasswordSealed = "", ct
	return nil
}

// sealMailPassword: a relay password saved in plain text before it was
// sealed is sealed in place at start; a concurrent save wins.
func (s *server) sealMailPassword(ctx context.Context) {
	raw := s.st.Setting(ctx, keyMailRelay)
	if raw == "" {
		return
	}
	var st mailSettings
	if json.Unmarshal([]byte(raw), &st) != nil || st.Password == "" {
		return
	}
	if err := s.sealMail(&st); err != nil {
		slog.Error("mail: sealing the relay password", "err", err)
		return
	}
	b, _ := json.Marshal(st)
	if _, err := s.st.DB.ExecContext(ctx, `UPDATE server_settings SET value = ? WHERE key = ? AND value = ?`, string(b), keyMailRelay, raw); err != nil {
		slog.Error("mail: sealing the relay password", "err", err)
	}
}

func (m *mailer) save(ctx context.Context, a store.Actor, raw string, st mailSettings, action, detail string) error {
	env := st.Env
	if env { // never store what came from the environment
		st.Host, st.Port, st.Mode, st.User, st.Password, st.From, st.FromName = "", 0, "", "", "", "", ""
		st.PasswordSealed = nil
	}
	if err := m.s.sealMail(&st); err != nil {
		return err
	}
	b, _ := json.Marshal(st)
	tx, err := m.s.st.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var res sql.Result
	if raw == "" {
		res, err = tx.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`, keyMailRelay, string(b))
	} else {
		res, err = tx.ExecContext(ctx, `UPDATE server_settings SET value = ? WHERE key = ? AND value = ?`, string(b), keyMailRelay, raw)
	}
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return store.ErrStale
	}
	if action != "" {
		if _, err := tx.ExecContext(ctx, `INSERT INTO admin_log(at, actor, actor_name, action, target, detail) VALUES (?,?,?,?,?,?)`,
			time.Now().Unix(), a.Account, a.Name, action, "", detail); err != nil {
			return err
		}
	}
	return tx.Commit()
}
