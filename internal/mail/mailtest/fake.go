// Package mailtest is an in-process SMTP relay for tests: EHLO, STARTTLS
// or implicit TLS with a generated certificate, AUTH PLAIN and LOGIN, MAIL,
// RCPT, DATA, QUIT. It can leave STARTTLS out, refuse a step or answer 4xx,
// and records every message it accepted.
package mailtest

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"math/big"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// Msg is one accepted message.
type Msg struct {
	From, To string
	Data     string
	TLS      bool
	User     string // who authenticated ("" none)
}

// Server is a fake relay. Set the fields before the first connection.
type Server struct {
	Implicit    bool   // TLS from the first byte (port 465 style)
	NoStartTLS  bool   // do not offer STARTTLS
	User, Pass  string // AUTH accepts only these ("" accepts any)
	RefuseRcpt  int    // answer RCPT with this code (0: 250)
	RefuseMail  int    // answer MAIL FROM with this code
	Addr        string // host:port
	Host, Port  string
	Roots       *x509.CertPool // trusts the server's certificate
	Cert        tls.Certificate
	mu          sync.Mutex
	msgs        []Msg
	authedPlain []string // what came before TLS: must stay empty of passwords
	ln          net.Listener
}

// New starts a relay on 127.0.0.1; it stops when the test ends.
func New(t testing.TB, setup ...func(*Server)) *Server {
	t.Helper()
	s := &Server{}
	for _, f := range setup {
		f(s)
	}
	cert, pool := selfSigned(t)
	s.Cert, s.Roots = cert, pool
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s.ln = ln
	s.Addr = ln.Addr().String()
	s.Host, s.Port, _ = net.SplitHostPort(s.Addr)
	t.Cleanup(func() { ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go s.serve(c)
		}
	}()
	return s
}

// PortN is the port as a number.
func (s *Server) PortN() int { n, _ := strconv.Atoi(s.Port); return n }

// Messages accepted so far.
func (s *Server) Messages() []Msg {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Msg(nil), s.msgs...)
}

// Plain: every command line read before TLS (to check no credential went in the clear).
func (s *Server) Plain() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.authedPlain...)
}

func (s *Server) serve(c net.Conn) {
	defer c.Close()
	c.SetDeadline(time.Now().Add(20 * time.Second))
	secure := false
	if s.Implicit {
		tc := tls.Server(c, &tls.Config{Certificates: []tls.Certificate{s.Cert}})
		if tc.Handshake() != nil {
			return
		}
		c, secure = tc, true
	}
	r, w := bufio.NewReader(c), bufio.NewWriter(c)
	say := func(line string) { w.WriteString(line + "\r\n"); w.Flush() }
	say("220 fake ESMTP")
	var m Msg
	user := ""
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		if !secure {
			s.mu.Lock()
			s.authedPlain = append(s.authedPlain, line)
			s.mu.Unlock()
		}
		verb := strings.ToUpper(strings.SplitN(line, " ", 2)[0])
		switch verb {
		case "EHLO", "HELO":
			w.WriteString("250-fake\r\n")
			if !secure && !s.NoStartTLS {
				w.WriteString("250-STARTTLS\r\n")
			}
			say("250 AUTH PLAIN LOGIN")
		case "STARTTLS":
			if secure || s.NoStartTLS {
				say("502 no")
				continue
			}
			say("220 go ahead")
			tc := tls.Server(c, &tls.Config{Certificates: []tls.Certificate{s.Cert}})
			if tc.Handshake() != nil {
				return
			}
			c, secure = tc, true
			r, w = bufio.NewReader(c), bufio.NewWriter(c)
		case "AUTH":
			f := strings.Fields(line)
			var u, p string
			switch {
			case len(f) == 3 && strings.EqualFold(f[1], "PLAIN"):
				b, _ := base64.StdEncoding.DecodeString(f[2])
				parts := strings.Split(string(b), "\x00")
				if len(parts) == 3 {
					u, p = parts[1], parts[2]
				}
			case len(f) == 2 && strings.EqualFold(f[1], "LOGIN"):
				say("334 " + base64.StdEncoding.EncodeToString([]byte("Username:")))
				l1, _ := r.ReadString('\n')
				say("334 " + base64.StdEncoding.EncodeToString([]byte("Password:")))
				l2, _ := r.ReadString('\n')
				bu, _ := base64.StdEncoding.DecodeString(strings.TrimSpace(l1))
				bp, _ := base64.StdEncoding.DecodeString(strings.TrimSpace(l2))
				u, p = string(bu), string(bp)
			}
			if s.User != "" && (u != s.User || p != s.Pass) {
				say("535 no")
				continue
			}
			user = u
			say("235 ok")
		case "MAIL":
			if s.RefuseMail != 0 {
				say(strconv.Itoa(s.RefuseMail) + " no")
				continue
			}
			m = Msg{From: addr(line), TLS: secure, User: user}
			say("250 ok")
		case "RCPT":
			if s.RefuseRcpt != 0 {
				say(strconv.Itoa(s.RefuseRcpt) + " no")
				continue
			}
			m.To = addr(line)
			say("250 ok")
		case "DATA":
			say("354 go")
			var b strings.Builder
			for {
				l, err := r.ReadString('\n')
				if err != nil {
					return
				}
				if l == ".\r\n" {
					break
				}
				b.WriteString(strings.TrimPrefix(l, "."))
			}
			m.Data = b.String()
			s.mu.Lock()
			s.msgs = append(s.msgs, m)
			s.mu.Unlock()
			say("250 queued")
		case "RSET", "NOOP":
			say("250 ok")
		case "QUIT":
			say("221 bye")
			return
		default:
			say("500 what")
		}
	}
}

func addr(line string) string {
	if i := strings.IndexByte(line, '<'); i >= 0 {
		if j := strings.IndexByte(line[i:], '>'); j > 0 {
			return line[i+1 : i+j]
		}
	}
	return ""
}

func selfSigned(t testing.TB) (tls.Certificate, *x509.CertPool) {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "localhost"},
		DNSNames: []string{"localhost"}, IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), KeyUsage: x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}, BasicConstraintsValid: true, IsCA: true}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	c, _ := x509.ParseCertificate(der)
	pool := x509.NewCertPool()
	pool.AddCert(c)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, pool
}
