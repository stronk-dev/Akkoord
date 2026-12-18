package mail_test

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/mail"
	"github.com/stronk-dev/akkoord/internal/mail/mailtest"
)

func cfg(s *mailtest.Server, mode string) mail.Config {
	return mail.Config{Host: s.Host, Port: s.PortN(), Mode: mode, User: "relay-user", Password: "relay-secret-pw",
		From: "akkoord@example.org", FromName: "Akkoord", Roots: s.Roots, Timeout: 5 * time.Second}
}

var msg = mail.Message{To: "sam@example.org", Subject: "Test", Body: "Hallo\nwereld"}

func TestMailRequiresTLS(t *testing.T) {
	ctx := context.Background()
	// STARTTLS offered: sent over TLS, authenticated.
	s := mailtest.New(t, func(s *mailtest.Server) { s.User, s.Pass = "relay-user", "relay-secret-pw" })
	if err := mail.Send(ctx, cfg(s, mail.ModeStartTLS), msg); err != nil {
		t.Fatalf("starttls: %v", err)
	}
	if m := s.Messages(); len(m) != 1 || !m[0].TLS || m[0].User != "relay-user" || m[0].To != "sam@example.org" {
		t.Fatalf("starttls message: %+v", m)
	}
	for _, l := range s.Plain() {
		if strings.HasPrefix(strings.ToUpper(l), "AUTH") || strings.HasPrefix(strings.ToUpper(l), "MAIL") {
			t.Fatalf("sent before TLS: %q", l)
		}
	}
	// No STARTTLS: never a downgrade, nothing after EHLO.
	n := mailtest.New(t, func(s *mailtest.Server) { s.NoStartTLS = true })
	if err := mail.Send(ctx, cfg(n, mail.ModeStartTLS), msg); mail.Class(err) != mail.TLSFailed {
		t.Fatalf("no starttls: %v", err)
	}
	for _, l := range n.Plain() {
		if v := strings.ToUpper(l); strings.HasPrefix(v, "AUTH") || strings.HasPrefix(v, "MAIL") || strings.HasPrefix(v, "RCPT") {
			t.Fatalf("no starttls: %q was sent in the clear", l)
		}
	}
	// A certificate the system does not trust: refused.
	bad := cfg(s, mail.ModeStartTLS)
	bad.Roots = nil
	if err := mail.Send(ctx, bad, msg); mail.Class(err) != mail.TLSFailed {
		t.Fatalf("untrusted certificate: %v", err)
	}
	// Implicit TLS.
	i := mailtest.New(t, func(s *mailtest.Server) { s.Implicit = true })
	if err := mail.Send(ctx, cfg(i, mail.ModeTLS), msg); err != nil || !i.Messages()[0].TLS {
		t.Fatalf("implicit tls: %v", err)
	}
	ib := cfg(i, mail.ModeTLS)
	ib.Roots = nil
	if err := mail.Send(ctx, ib, msg); mail.Class(err) != mail.TLSFailed {
		t.Fatalf("implicit tls, untrusted: %v", err)
	}
	// Plain only to a loopback relay.
	p := mailtest.New(t, func(s *mailtest.Server) { s.NoStartTLS = true })
	local := cfg(p, mail.ModeLocal)
	local.User = ""
	if err := mail.Send(ctx, local, msg); err != nil {
		t.Fatalf("local relay: %v", err)
	}
	for _, h := range []string{"192.0.2.1", "relay.example.org", "10.0.0.1"} {
		c := local
		c.Host = h
		if err := mail.Send(ctx, c, msg); mail.Class(err) != mail.Invalid {
			t.Fatalf("plain to %s: %v", h, err)
		}
	}
}

func TestMailOutcomes(t *testing.T) {
	ctx := context.Background()
	s := mailtest.New(t, func(s *mailtest.Server) { s.User, s.Pass = "other", "x" })
	if err := mail.Send(ctx, cfg(s, mail.ModeStartTLS), msg); mail.Class(err) != mail.Auth {
		t.Fatalf("auth: %v", err)
	}
	r := mailtest.New(t, func(s *mailtest.Server) { s.RefuseRcpt = 550 })
	if err := mail.Send(ctx, cfg(r, mail.ModeStartTLS), msg); mail.Class(err) != mail.Recipient || !mail.Permanent(err) {
		t.Fatalf("recipient: %v", err)
	}
	q := mailtest.New(t, func(s *mailtest.Server) { s.RefuseRcpt = 451 })
	if err := mail.Send(ctx, cfg(q, mail.ModeStartTLS), msg); mail.Class(err) != mail.Temporary || mail.Permanent(err) {
		t.Fatalf("temporary: %v", err)
	}
	f := mailtest.New(t, func(s *mailtest.Server) { s.RefuseMail = 553 })
	err := mail.Send(ctx, cfg(f, mail.ModeStartTLS), msg)
	if mail.Class(err) != mail.Sender || strings.Contains(err.Error(), "sam@") || strings.Contains(err.Error(), "relay-secret-pw") {
		t.Fatalf("sender: %v", err)
	}
	c := cfg(s, mail.ModeStartTLS)
	c.Port = 1
	if err := mail.Send(ctx, c, msg); mail.Class(err) != mail.Connect && mail.Class(err) != mail.Timeout {
		t.Fatalf("connect: %v", err)
	}
}

func TestMailOnlyConfiguredHost(t *testing.T) {
	// The only host: the relay. A recipient's domain is never dialled.
	s := mailtest.New(t)
	m := msg
	m.To = "sam@127.0.0.2.example"
	if err := mail.Send(context.Background(), cfg(s, mail.ModeStartTLS), m); err != nil {
		t.Fatal(err)
	}
	if len(s.Messages()) != 1 {
		t.Fatal("the relay got nothing")
	}
}

func TestMailHeaders(t *testing.T) {
	c := mail.Config{From: "akkoord@example.org", FromName: "Akkoord\r\nBcc: evil@example.org"}
	b, err := mail.Build(c, mail.Message{To: "sam@example.org", Subject: "De Wolven\r\nBcc: evil@example.org: nieuw", Body: "regel\nlang " + strings.Repeat("x", 200),
		Unsubscribe: "https://akkoord.example/m/u/abc?soort=talk"}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	head, body, _ := strings.Cut(string(b), "\r\n\r\n")
	for _, l := range strings.Split(head, "\r\n") {
		if strings.HasPrefix(strings.ToLower(l), "bcc:") || strings.HasPrefix(strings.ToLower(l), "cc:") {
			t.Fatalf("injected header: %q", l)
		}
	}
	for _, want := range []string{"To: <sam@example.org>", "List-Unsubscribe: <https://akkoord.example/m/u/abc?soort=talk>",
		"List-Unsubscribe-Post: List-Unsubscribe=One-Click", "Auto-Submitted: auto-generated", "Content-Transfer-Encoding: quoted-printable", "Message-ID: <"} {
		if !strings.Contains(head, want) {
			t.Fatalf("missing %q in\n%s", want, head)
		}
	}
	for _, l := range strings.Split(head, "\r\n") {
		if strings.HasPrefix(l, "To:") && strings.Count(l, "@") != 1 {
			t.Fatalf("one recipient only: %q", l)
		}
		if strings.HasPrefix(l, "From:") && !strings.HasPrefix(l, `From: "Akkoord  Bcc: evil@example.org" <akkoord@example.org>`) {
			t.Fatalf("from: %q", l)
		}
	}
	for _, l := range strings.Split(body, "\r\n") {
		if len(l) > 78 {
			t.Fatalf("long body line: %d", len(l))
		}
	}
	sec, _ := mail.Build(c, mail.Message{To: "sam@example.org", Subject: "Beveiliging", Body: "x"}, time.Now())
	if strings.Contains(string(sec), "List-Unsubscribe") {
		t.Fatal("security mail has no unsubscribe header")
	}
	for _, bad := range []string{"", "a", "a@b", "Sam <sam@example.org>", "sam@example.org, x@example.org", "sam@example.org\r\nBcc: x@y.z", "sam @example.org"} {
		if _, err := mail.Address(bad); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
}

func TestMailDir(t *testing.T) {
	dir := t.TempDir()
	send := mail.Dir(dir)
	if err := send(context.Background(), mail.Config{From: "akkoord@example.org"}, msg); err != nil {
		t.Fatal(err)
	}
	es, _ := os.ReadDir(dir)
	if len(es) != 1 || !strings.HasSuffix(es[0].Name(), ".eml") {
		t.Fatalf("files: %v", es)
	}
	b, _ := os.ReadFile(filepath.Join(dir, es[0].Name()))
	if !strings.Contains(string(b), "To: <sam@example.org>") {
		t.Fatal(string(b))
	}
}
