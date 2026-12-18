// Package mail hands messages to one operator-configured SMTP relay
// (DESIGN §10.15). It never looks up MX records and never delivers
// directly: the only host it connects to is the relay in Config.
//
// Encryption in transit is required. Port 465 style implicit TLS, or
// STARTTLS that must succeed before AUTH and MAIL FROM (a relay that does not
// offer it is a failed send, never a downgrade). TLS 1.2 or newer, the
// certificate checked against the system roots and the host name. Plain SMTP
// only to a relay on this machine (a local Postfix): Mode "local" refuses
// any host that is not a loopback address.
//
// Errors carry an outcome class (Class) for logs and Beheer. Never the
// relay's response text: it can echo addresses.
package mail

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Modes of the connection to the relay.
const (
	ModeTLS      = "tls"      // implicit TLS (port 465)
	ModeStartTLS = "starttls" // STARTTLS required (port 587)
	ModeLocal    = "local"    // plain, only to a loopback relay
)

// Config is the relay. Password is never logged or returned by the app.
type Config struct {
	Host     string
	Port     int
	Mode     string
	User     string
	Password string
	From     string // the sender address
	FromName string
	Roots    *x509.CertPool // nil: the system roots
	Timeout  time.Duration  // per connection (0: 30 s)
}

// Message is one mail to one recipient.
type Message struct {
	To      string
	Subject string
	Body    string // plain text
	// Unsubscribe: a one-click URL (RFC 8058) for a mail someone chose to
	// get; "" for security mail and links someone asked for.
	Unsubscribe string
}

// Outcome classes.
const (
	Sent      = "sent"
	Connect   = "connect"   // the relay cannot be reached
	TLSFailed = "tls"       // no TLS, or the certificate is not valid
	Auth      = "auth"      // the relay refused the login
	Sender    = "sender"    // the relay refused the sender
	Recipient = "recipient" // the relay refused the recipient (permanently)
	Temporary = "temporary" // a 4xx answer: try again later
	Timeout   = "timeout"
	Invalid   = "invalid" // the configuration or the message is not valid
)

// Error is a failed send with its class.
type Error struct {
	Class string
	err   error
}

func (e *Error) Error() string { return "mail: " + e.Class + ": " + e.err.Error() }
func (e *Error) Unwrap() error { return e.err }

// Class of a send's result (Sent for nil).
func Class(err error) string {
	if err == nil {
		return Sent
	}
	var e *Error
	if errors.As(err, &e) {
		return e.Class
	}
	return Connect
}

// Permanent: retrying the same message will not help.
func Permanent(err error) bool {
	switch Class(err) {
	case Recipient, Invalid:
		return true
	}
	return false
}

func fail(class string, err error) error { return &Error{Class: class, err: err} }

// step classifies an SMTP step's error: 4xx is temporary, 5xx is class.
func step(class string, err error) error {
	if err == nil {
		return nil
	}
	var tp *textproto.Error
	if errors.As(err, &tp) {
		if tp.Code >= 400 && tp.Code < 500 {
			return fail(Temporary, errors.New("relay answered "+strconv.Itoa(tp.Code)))
		}
		return fail(class, errors.New("relay answered "+strconv.Itoa(tp.Code)))
	}
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		return fail(Timeout, errors.New("timed out"))
	}
	return fail(class, errors.New("connection failed"))
}

// Address checks and returns a bare address as typed (trimmed): one
// address, no display name, no line breaks, at most 254 characters.
func Address(s string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" || len(s) > 254 || strings.ContainsAny(s, "\r\n<>,;\" ") {
		return "", errors.New("not an e-mail address")
	}
	a, err := mail.ParseAddress(s)
	if err != nil || a.Name != "" || a.Address != s {
		return "", errors.New("not an e-mail address")
	}
	at := strings.LastIndexByte(s, '@')
	if at < 1 || !strings.Contains(s[at+1:], ".") && s[at+1:] != "localhost" {
		return "", errors.New("not an e-mail address")
	}
	return s, nil
}

// Domain of an address ("" when none).
func Domain(addr string) string {
	if at := strings.LastIndexByte(addr, '@'); at >= 0 {
		return strings.ToLower(addr[at+1:])
	}
	return ""
}

// Check validates a configuration without connecting.
func (c Config) Check() error {
	if c.Host == "" || strings.ContainsAny(c.Host, " /\\@\r\n") || len(c.Host) > 253 {
		return fail(Invalid, errors.New("no relay host"))
	}
	if c.Port < 1 || c.Port > 65535 {
		return fail(Invalid, errors.New("no relay port"))
	}
	if c.Mode != ModeTLS && c.Mode != ModeStartTLS && c.Mode != ModeLocal {
		return fail(Invalid, errors.New("unknown mode"))
	}
	if c.Mode == ModeLocal && !loopbackName(c.Host) {
		return fail(Invalid, errors.New("plain SMTP only to a relay on this machine"))
	}
	if _, err := Address(c.From); err != nil {
		return fail(Invalid, errors.New("no sender address"))
	}
	if strings.ContainsAny(c.User+c.Password, "\r\n") {
		return fail(Invalid, errors.New("bad credentials"))
	}
	return nil
}

func loopbackName(h string) bool {
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(strings.Trim(h, "[]"))
	return ip != nil && ip.IsLoopback()
}

// clean keeps a header value on one line.
func clean(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '\r' || r == '\n' || r == 0 {
			return ' '
		}
		return r
	}, s)
}

var msgSeq atomic.Uint64

// Build renders the message (RFC 5322, text/plain, quoted-printable).
func Build(c Config, m Message, now time.Time) ([]byte, error) {
	to, err := Address(m.To)
	if err != nil {
		return nil, fail(Invalid, err)
	}
	from, err := Address(c.From)
	if err != nil {
		return nil, fail(Invalid, err)
	}
	var id [12]byte
	rand.Read(id[:])
	var b strings.Builder
	h := func(k, v string) { b.WriteString(k + ": " + clean(v) + "\r\n") }
	h("From", (&mail.Address{Name: strings.TrimSpace(clean(c.FromName)), Address: from}).String())
	h("To", "<"+to+">")
	h("Subject", mime.QEncoding.Encode("utf-8", strings.TrimSpace(clean(m.Subject))))
	h("Date", now.Format(time.RFC1123Z))
	h("Message-ID", "<"+hex.EncodeToString(id[:])+"."+strconv.FormatUint(msgSeq.Add(1), 36)+"@"+Domain(from)+">")
	h("MIME-Version", "1.0")
	h("Content-Type", "text/plain; charset=utf-8")
	h("Content-Transfer-Encoding", "quoted-printable")
	h("Auto-Submitted", "auto-generated")
	h("X-Auto-Response-Suppress", "All")
	if u := m.Unsubscribe; u != "" {
		if !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://") || strings.ContainsAny(u, "<> \r\n") {
			return nil, fail(Invalid, errors.New("bad unsubscribe link"))
		}
		h("List-Unsubscribe", "<"+u+">")
		h("List-Unsubscribe-Post", "List-Unsubscribe=One-Click")
	}
	b.WriteString("\r\n")
	w := quotedprintable.NewWriter(&lineWriter{&b})
	w.Write([]byte(strings.ReplaceAll(m.Body, "\r\n", "\n")))
	w.Close()
	if !strings.HasSuffix(b.String(), "\r\n") {
		b.WriteString("\r\n")
	}
	return []byte(b.String()), nil
}

// lineWriter turns the body's LF into CRLF.
type lineWriter struct{ b *strings.Builder }

func (l *lineWriter) Write(p []byte) (int, error) {
	l.b.WriteString(strings.ReplaceAll(strings.ReplaceAll(string(p), "\r\n", "\n"), "\n", "\r\n"))
	return len(p), nil
}

// Send hands m to the relay in c.
func Send(ctx context.Context, c Config, m Message) error {
	if err := c.Check(); err != nil {
		return err
	}
	body, err := Build(c, m, time.Now())
	if err != nil {
		return err
	}
	timeout := c.Timeout
	if timeout == 0 {
		timeout = 30 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	addr := net.JoinHostPort(strings.Trim(c.Host, "[]"), strconv.Itoa(c.Port))
	d := &net.Dialer{Timeout: timeout}
	if c.Mode == ModeLocal {
		// Resolve here so the plain connection really stays on this machine.
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, strings.Trim(c.Host, "[]"))
		if err != nil || len(ips) == 0 {
			return fail(Connect, errors.New("relay not found"))
		}
		for _, ip := range ips {
			if !ip.IP.IsLoopback() {
				return fail(Invalid, errors.New("plain SMTP only to a relay on this machine"))
			}
		}
		addr = net.JoinHostPort(ips[0].IP.String(), strconv.Itoa(c.Port))
	}
	tc := &tls.Config{ServerName: strings.Trim(c.Host, "[]"), MinVersion: tls.VersionTLS12, RootCAs: c.Roots}
	var conn net.Conn
	if c.Mode == ModeTLS {
		conn, err = (&tls.Dialer{NetDialer: d, Config: tc}).DialContext(ctx, "tcp", addr)
		if err != nil {
			var ce *tls.CertificateVerificationError
			if errors.As(err, &ce) || strings.Contains(err.Error(), "tls:") {
				return fail(TLSFailed, errors.New("TLS handshake failed"))
			}
			return step(Connect, err)
		}
	} else {
		conn, err = d.DialContext(ctx, "tcp", addr)
		if err != nil {
			return step(Connect, err)
		}
	}
	defer conn.Close()
	if dl, ok := ctx.Deadline(); ok {
		conn.SetDeadline(dl)
	}
	cl, err := smtp.NewClient(conn, tc.ServerName)
	if err != nil {
		return step(Connect, err)
	}
	defer cl.Close()
	if err := cl.Hello(helloName(c.From)); err != nil {
		return step(Connect, err)
	}
	if c.Mode == ModeStartTLS {
		if ok, _ := cl.Extension("STARTTLS"); !ok {
			return fail(TLSFailed, errors.New("relay offers no STARTTLS"))
		}
		if err := cl.StartTLS(tc); err != nil {
			return fail(TLSFailed, errors.New("STARTTLS failed"))
		}
	}
	if c.User != "" {
		if err := cl.Auth(auth(cl, c)); err != nil {
			return step(Auth, err)
		}
	}
	from, _ := Address(c.From)
	if err := cl.Mail(from); err != nil {
		return step(Sender, err)
	}
	to, _ := Address(m.To)
	if err := cl.Rcpt(to); err != nil {
		return step(Recipient, err)
	}
	w, err := cl.Data()
	if err != nil {
		return step(Temporary, err)
	}
	if _, err := w.Write(body); err != nil {
		return step(Temporary, err)
	}
	if err := w.Close(); err != nil {
		return step(Recipient, err)
	}
	cl.Quit()
	return nil
}

func helloName(from string) string {
	if d := Domain(from); d != "" && !strings.ContainsAny(d, " \r\n") {
		return d
	}
	return "localhost"
}

// auth picks PLAIN, or LOGIN when the relay only offers that. net/smtp's
// PlainAuth itself refuses to send a password without TLS except to localhost.
func auth(cl *smtp.Client, c Config) smtp.Auth {
	if _, mechs := cl.Extension("AUTH"); !strings.Contains(" "+strings.ToUpper(mechs)+" ", " PLAIN ") && strings.Contains(strings.ToUpper(mechs), "LOGIN") {
		return &loginAuth{user: c.User, pass: c.Password, host: strings.Trim(c.Host, "[]")}
	}
	return smtp.PlainAuth("", c.User, c.Password, strings.Trim(c.Host, "[]"))
}

type loginAuth struct{ user, pass, host string }

func (a *loginAuth) Start(s *smtp.ServerInfo) (string, []byte, error) {
	if !s.TLS && !loopbackName(s.Name) {
		return "", nil, errors.New("unencrypted connection")
	}
	return "LOGIN", nil, nil
}

func (a *loginAuth) Next(from []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	switch strings.ToLower(strings.TrimSpace(string(from))) {
	case "username:":
		return []byte(a.user), nil
	case "password:":
		return []byte(a.pass), nil
	}
	return nil, fmt.Errorf("unexpected LOGIN challenge")
}

// Dir writes each message as an .eml file in dir instead of sending it:
// for test instances only (the -fake-smtp-dir flag).
func Dir(dir string) func(context.Context, Config, Message) error {
	var n atomic.Uint64
	return func(_ context.Context, c Config, m Message) error {
		if _, err := Address(c.From); err != nil {
			return fail(Invalid, err)
		}
		body, err := Build(c, m, time.Now())
		if err != nil {
			return err
		}
		name := fmt.Sprintf("%d-%04d.eml", time.Now().UnixMilli(), n.Add(1))
		tmp := filepath.Join(dir, "."+name)
		if err := os.WriteFile(tmp, body, 0o600); err != nil {
			return fail(Connect, err)
		}
		return os.Rename(tmp, filepath.Join(dir, name))
	}
}
