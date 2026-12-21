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
)

// mailSettings: the relay and the uses (server_settings "mail_relay").
type mailSettings struct {
	Rev        int64  `json:"rev"`
	Host       string `json:"host"`
	Port       int    `json:"port"`
	Mode       string `json:"mode"`
	User       string `json:"user"`
	Password   string `json:"password"`
	From       string `json:"from"`
	FromName   string `json:"from_name"`
	Notices    bool   `json:"notices"`
	Organisers bool   `json:"organisers"`
	Digest     bool   `json:"digest"`
	Recovery   bool   `json:"recovery"`
	Hourly     int    `json:"hourly"`
	Daily      int    `json:"daily"`
	TestAt     int64  `json:"test_at"`
	TestOK     bool   `json:"test_ok"`
	TestClass  string `json:"test_class"`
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
	go m.run()
	return m
}

// settings: the stored ones, with the environment's relay over them.
func (m *mailer) settings(ctx context.Context) mailSettings {
	var st mailSettings
	if raw := m.s.st.Setting(ctx, keyMailRelay); raw != "" {
		json.Unmarshal([]byte(raw), &st)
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
	return ok && map[string]bool{"notices": st.Notices, "organisers": st.Organisers, "digest": st.Digest, "recovery": st.Recovery}[which]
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

// deliver sends one mail of kind to acct's address (to), within the limits,
// and logs the outcome class. Security mail and links someone asked for
// skip the per-person limit; nothing skips the hourly cap except security.
func (m *mailer) deliver(ctx context.Context, st mailSettings, acct int64, kind, to string, msg mail.Message) error {
	t := m.now().Unix()
	if kind != "security" && m.s.st.MailCount(ctx, 0, t-3600, mail.Sent) >= st.Hourly ||
		(kind == "notices" || kind == "digest") && m.s.st.MailChosenCount(ctx, acct, t-86400) >= st.Daily {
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
		case <-m.s.streams.closing:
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
	if !ok || !st.Notices && !st.Digest {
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

var mailKindLabel = map[string]string{"events": "Optredens en repetities", "requests": "Vragen aan jou", "reminders": "Herinneringen",
	"talk": "Gesprekken", "mededeling": "Mededelingen van je band", "wbw": "Wie betaalde wat", "volgen": "Nieuw van wie je volgt", "beheer": "Serverpunten (beheer)", "digest": "Weekoverzicht"}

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
	for _, n := range ns {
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
		if al := alertOf(n); al != nil && has(a.Kinds, al.Kind) {
			alerts = append(alerts, al)
		}
	}
	if len(alerts) == 0 {
		if nb != mk.Band || nsc != mk.Scene {
			m.s.st.SetMailMarks(ctx, a.Account, nb, nsc, false)
		}
		return
	}
	err = m.deliver(ctx, st, a.Account, "notices", a.Address, m.noticeMail(ctx, st, a, alerts))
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
func (m *mailer) footer(ctx context.Context, st mailSettings, a store.MailAddr, kinds []string, p *mail.Page) string {
	var b strings.Builder
	prefs := m.origin(st) + "/ik/instellingen#meldingen"
	b.WriteString("\n-- \n" + mailChoseReason + " Kiezen wat je krijgt: " + prefs + "\n")
	p.Reason = mailChoseReason
	p.Links = append(p.Links, mail.Link{Label: "Kiezen wat je krijgt", URL: prefs})
	for _, k := range kinds {
		u := m.unsubLink(ctx, st, a, k)
		b.WriteString("Geen mail meer over " + mailKindLabel[k] + ": " + u + "\n")
		p.Links = append(p.Links, mail.Link{Label: "Geen mail meer over " + mailKindLabel[k], URL: u})
	}
	u := m.unsubLink(ctx, st, a, "alles")
	b.WriteString("Helemaal geen meldingen en overzichten meer per mail: " + u + "\n")
	p.Links = append(p.Links, mail.Link{Label: "Helemaal geen meldingen en overzichten meer per mail", URL: u})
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
func (m *mailer) securityPage(st mailSettings, heading, reason string) *mail.Page {
	p := m.page(st, heading, heading)
	p.Security, p.Reason = true, reason
	return p
}

// noticeMail: the notices as push shows them (band, line, link).
func (m *mailer) noticeMail(ctx context.Context, st mailSettings, a store.MailAddr, alerts []*Alert) mail.Message {
	var b strings.Builder
	var kinds []string
	subject := alerts[0].Title + ": " + clip(alerts[0].Body, 90)
	p := m.page(st, "Nieuw in Akkoord", subject)
	if len(alerts) > 1 {
		subject = "Akkoord: " + strconv.Itoa(len(alerts)) + " nieuwe meldingen"
		p.Heading = strconv.Itoa(len(alerts)) + " nieuwe meldingen"
	}
	for _, al := range alerts {
		b.WriteString(al.Title + ": " + al.Body + "\n" + m.origin(st) + al.Path + "\n\n")
		p.Items = append(p.Items, mail.Item{Title: al.Title, Line: al.Body, URL: m.origin(st) + al.Path})
		if !has(kinds, al.Kind) {
			kinds = append(kinds, al.Kind)
		}
	}
	if len(alerts) == 1 { // one notice: the button is its link
		p.Action, p.Items[0].URL = &mail.Link{Label: "Bekijken in Akkoord", URL: p.Items[0].URL}, ""
	} else {
		p.Action = &mail.Link{Label: "Open Akkoord", URL: m.origin(st) + "/vandaag"}
	}
	return mail.Message{Subject: subject, Body: b.String() + m.footer(ctx, st, a, kinds, p), Unsubscribe: m.unsubLink(ctx, st, a, "alles"), Page: p}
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

var nlWeekdays = [...]string{"zo", "ma", "di", "wo", "do", "vr", "za"}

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
	p := m.page(st, "Je week in Akkoord", "Week "+strconv.Itoa(w)+": wat er deze week staat en wat op je wacht")
	band := ""
	for _, e := range evs {
		if e.Band != band {
			if band == "" {
				b.WriteString("Deze week\n")
				p.Paras = append(p.Paras, "Deze week")
			}
			band = e.Band
			b.WriteString("\n" + e.Band + "\n")
			p.Sections = append(p.Sections, mail.Section{Title: e.Band})
		}
		day, _ := time.Parse(time.DateOnly, e.Day)
		line := nlWeekdays[day.Weekday()] + " " + nlDay(e.Day) + " · " + e.Kind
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
		if al := alertOf(n); al != nil && !n.Read && n.ID > 0 {
			count[al.Kind]++
		}
	}
	waits := []string{}
	for _, k := range []struct {
		kind, one, many string
	}{{"requests", "1 vraag wacht op je antwoord", "%d vragen wachten op je antwoord"}, {"talk", "1 bericht voor jou", "%d berichten voor jou"},
		{"wbw", "1 melding bij Wie betaalde wat", "%d meldingen bij Wie betaalde wat"}, {"events", "1 wijziging in de planning", "%d wijzigingen in de planning"},
		{"reminders", "1 herinnering", "%d herinneringen"}} {
		switch n := count[k.kind]; {
		case n == 1:
			waits = append(waits, k.one)
		case n > 1:
			waits = append(waits, fmt.Sprintf(k.many, n))
		}
	}
	// Do not put titles, messages, profiles or even the names of pleinen in mail.
	add := func(title, line, path string) {
		b.WriteString("\n" + title + "\n  " + line + "\n  " + m.origin(st) + path + "\n")
		p.Sections = append(p.Sections, mail.Section{Title: title, Lines: []string{line}})
		p.Links = append(p.Links, mail.Link{Label: title, URL: m.origin(st) + path})
	}
	if week.Upcoming+week.Matches+week.Releases > 0 {
		add("Scene", fmt.Sprintf("Nieuwe evenementen: %d · Prikbord: %d · Uitgaven: %d", week.Upcoming, week.Matches, week.Releases), "/scene")
	}
	if week.ActivePleinen > 0 {
		add("Pleinen", "Er is iets nieuws in je pleinen.", "/scene/pleinen")
	}
	if len(p.Sections) == 0 && len(waits) == 0 {
		return mail.Message{}, false
	}
	if len(waits) > 0 {
		b.WriteString("\nWacht op jou\n  " + strings.Join(waits, "\n  ") + "\n")
		p.Sections = append(p.Sections, mail.Section{Title: "Wacht op jou", Lines: waits})
	}
	b.WriteString("\nOpen Akkoord: " + m.origin(st) + "/vandaag\n")
	p.Action = &mail.Link{Label: "Open Akkoord", URL: m.origin(st) + "/vandaag"}
	p.Heading = "Je week in Akkoord (week " + strconv.Itoa(w) + ")"
	return mail.Message{Subject: "Akkoord: je week (week " + strconv.Itoa(w) + ")", Body: b.String() + m.footer(ctx, st, a, []string{"digest"}, p),
		Unsubscribe: m.unsubLink(ctx, st, a, "digest"), Page: p}, true
}

// ---------- security mail ----------

var securityLines = map[string]string{
	"passkey_added":    "Er is een passkey toegevoegd aan je Akkoord-account.",
	"passkey_removed":  "Er is een passkey van je Akkoord-account verwijderd.",
	"password_set":     "Er is een gebruikersnaam en wachtwoord ingesteld voor je Akkoord-account.",
	"password_changed": "Het wachtwoord van je Akkoord-account is gewijzigd.",
	"password_removed": "De gebruikersnaam en het wachtwoord van je Akkoord-account zijn verwijderd.",
	"mail_recovered":   "Iemand is ingelogd op je Akkoord-account met een herstellink uit deze mailbox.",
	"mail_removed":     "Dit e-mailadres is uit je Akkoord-account verwijderd. Je krijgt hier geen mail meer van Akkoord.",
	"mail_added":       "Dit e-mailadres hoort nu bij je Akkoord-account.",
	"accounts_linked":  "Een ander Akkoord-account is met je Akkoord-account samengevoegd.",
	"recover_target":   "Iemand heeft via de beheerder een terugzetcode gebruikt voor je Akkoord-account. Na 72 uur wordt dat nieuwe account met het jouwe samengevoegd en worden je apparaten en inloggegevens gewist. Was jij dit niet? Open Akkoord en stop het met je passkey, wachtwoord of herstelcode.",
	"recover_done":     "Je Akkoord-account is teruggezet met een terugzetcode van de beheerder. Je oude apparaten zijn uitgelogd en je oude passkeys, wachtwoord en herstelcode werken niet meer.",
}

const mailSecurityReason = "Je krijgt deze mail omdat dit adres bij een Akkoord-account hoort of hoorde. Over de beveiliging van je account krijg je altijd bericht; daar kun je je niet voor afmelden."

// security mails a security notice to the person's confirmed address
// (to: a given address instead, e.g. the one just removed). Never a choice:
// that is when the other channels may be in someone else's hands.
func (m *mailer) security(acct int64, kind, to string) {
	line := securityLines[kind]
	if line == "" {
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
		const other = "Was jij dit niet? Log onbekende apparaten uit en controleer je inloggegevens onder Ik → Instellingen → Apparaten en Account:"
		p := m.securityPage(st, "Beveiliging van je account", mailSecurityReason)
		p.Preheader, p.Paras, p.Notes = line, []string{line}, []string{strings.TrimSuffix(other, ":") + "."}
		p.Action = &mail.Link{Label: "Naar Ik → Instellingen → Apparaten", URL: m.origin(st) + "/ik/instellingen#apparaten"}
		m.deliver(ctx, st, acct, "security", to, mail.Message{Subject: "Akkoord: beveiliging van je account",
			Body: line + "\n\n" + other + "\n" + m.origin(st) + "/ik/instellingen#apparaten\n", Page: p})
	}()
}

// ---------- the server stops (shutdown.go) ----------

const mailShutdownReason = "Je krijgt deze mail omdat dit adres bij een Akkoord-account op deze server hoort. Dat de server stopt, hoort iedereen; daar kun je je niet voor afmelden."

var shutdownSubjects = map[string]string{
	"announce": "Akkoord: deze server stopt",
	"readonly": "Akkoord: deze server is nu alleen-lezen",
	"week":     "Akkoord: nog een week, download je gegevens",
	"cancel":   "Akkoord: de server stopt toch niet",
}

// shutdown mails a shutdown notice to every confirmed address of accts,
// whatever the person chose for notice mail: like a security notice, it
// skips the per-person and hourly limits. One mail after another.
func (m *mailer) shutdown(accts []int64, stage, text string) {
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		ctx := context.Background()
		st, ok := m.ready(ctx)
		if !ok {
			return
		}
		subject := shutdownSubjects[stage]
		if subject == "" {
			subject = shutdownSubjects["announce"]
		}
		heading := strings.TrimPrefix(subject, "Akkoord: ")
		heading = strings.ToUpper(heading[:1]) + heading[1:]
		link := m.origin(st) + "/ik/account"
		for _, acct := range accts {
			a, found := m.s.st.MailAddress(ctx, acct)
			if !found || a.Verified == 0 {
				continue
			}
			p := m.securityPage(st, heading, mailShutdownReason)
			p.Preheader, p.Paras = text, []string{text}
			body := text + "\n"
			if stage != "cancel" {
				p.Action = &mail.Link{Label: "Mijn gegevens downloaden", URL: link}
				body += "\nMijn gegevens downloaden: " + link + "\n"
			}
			m.deliver(ctx, st, acct, "security", a.Address, mail.Message{Subject: subject, Body: body + "\n-- \n" + mailShutdownReason + "\n", Page: p})
		}
	}()
}

// ---------- links someone asked for ----------

const mailAskedReason = "Je krijgt deze mail omdat iemand dit adres in Akkoord invulde. Je krijgt geen andere mail tenzij je daar zelf om vraagt."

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
		if taken {
			paras := []string{"Iemand wilde dit adres toevoegen aan een Akkoord-account op " + m.origin(st) + ".",
				"Dit adres hoort al bij een ander Akkoord-account op deze server. Wil je het bij een ander account gebruiken? Verwijder het daar eerst onder Ik → Instellingen → Account."}
			note := "Was jij dit niet? Dan hoef je niets te doen."
			p := m.securityPage(st, "Je e-mailadres voor Akkoord", mailAskedReason)
			p.Paras, p.Notes = paras, []string{note}
			m.deliver(ctx, st, acct, "verify", address, mail.Message{Subject: "Je e-mailadres voor Akkoord",
				Body: strings.Join(paras, "\n\n") + "\n\n" + note + "\n", Page: p})
			return
		}
		tok, err := m.s.st.NewMailToken(ctx, "verify", acct, lookup, mailVerifyTTL)
		if err != nil {
			return
		}
		link, note := m.origin(st)+"/m/v/"+tok, "Was jij dit niet? Dan hoef je niets te doen: zonder bevestiging sturen we niets."
		p := m.securityPage(st, "Bevestig je e-mailadres", mailAskedReason)
		p.Preheader = "Bevestig dat dit adres van jou is (24 uur geldig)."
		p.Paras, p.Notes = []string{p.Preheader}, []string{note}
		p.Action = &mail.Link{Label: "E-mailadres bevestigen", URL: link}
		m.deliver(ctx, st, acct, "verify", address, mail.Message{Subject: "Bevestig je e-mailadres voor Akkoord",
			Body: "Bevestig dat dit adres van jou is (24 uur geldig):\n" + link + "\n\n" + note + "\n", Page: p})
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
		const asked, how = "Iemand vroeg om in te loggen op je Akkoord-account met dit e-mailadres.", "Inloggen op het apparaat waar je deze link opent (30 minuten geldig, één keer):"
		link, note := m.origin(st)+"/m/h/"+tok, "Heb je dit niet zelf gevraagd? Doe dan niets: zonder deze link komt niemand binnen."
		p := m.securityPage(st, "Inloggen op je Akkoord-account", "Je krijgt deze mail omdat iemand met dit adres vroeg om in te loggen op Akkoord.")
		p.Preheader, p.Paras, p.Notes = asked, []string{asked, strings.TrimSuffix(how, ":") + "."}, []string{note}
		p.Action = &mail.Link{Label: "Inloggen", URL: link}
		m.deliver(ctx, st, acct, "recover", a.Address, mail.Message{Subject: "Inloggen op je Akkoord-account",
			Body: asked + "\n\n" + how + "\n" + link + "\n\n" + note + "\n", Page: p})
	}()
}

// ---------- the admin's relay settings ----------

func (m *mailer) save(ctx context.Context, a store.Actor, raw string, st mailSettings, action, detail string) error {
	env := st.Env
	if env { // never store what came from the environment
		st.Host, st.Port, st.Mode, st.User, st.Password, st.From, st.FromName = "", 0, "", "", "", "", ""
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
