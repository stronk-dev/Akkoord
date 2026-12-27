// Package netcheck names why an outbound HTTPS request failed, in words an
// operator can act on, and probes the fixed hosts the server may contact.
// It never sends user or band data: a probe is a bare HEAD of the host root.
package netcheck

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"sync"
	"syscall"
	"time"
)

// Causes, as stored and sent to the admin UI.
const (
	OK       = "ok"       // the host answered
	DNS      = "dns"      // the name did not resolve
	Blocked  = "blocked"  // refused, unreachable or no answer: often an egress filter
	TLS      = "tls"      // the secure connection or certificate failed
	HTTP     = "http"     // the host answered with an unexpected status
	Redirect = "redirect" // the host sent us to a host outside the fixed list
	Other    = "other"
)

// StatusError is an HTTP answer the caller did not expect.
type StatusError struct {
	Host string
	Code int
}

func (e *StatusError) Error() string { return fmt.Sprintf("%s answered HTTP %d", e.Host, e.Code) }

// HostError ties a failure to the host it concerns.
type HostError struct {
	Host string
	Err  error
}

func (e *HostError) Error() string { return e.Host + ": " + e.Err.Error() }
func (e *HostError) Unwrap() error { return e.Err }

// ErrRedirect marks a redirect to a host outside the fixed list.
var ErrRedirect = errors.New("redirect to an unlisted host refused")

// Classify maps an error to a cause and, when known, the host involved.
func Classify(err error) (cause, host string) {
	if err == nil {
		return OK, ""
	}
	var he *HostError
	if errors.As(err, &he) {
		host = he.Host
	}
	var ue *url.Error
	if errors.As(err, &ue) && host == "" {
		if u, e := url.Parse(ue.URL); e == nil {
			host = u.Hostname()
		}
	}
	var se *StatusError
	var dns *net.DNSError
	var unknown x509.UnknownAuthorityError
	var hostname x509.HostnameError
	var invalid x509.CertificateInvalidError
	var verify *tls.CertificateVerificationError
	var record tls.RecordHeaderError
	var alert tls.AlertError
	var op *net.OpError
	var ne net.Error
	switch {
	case errors.As(err, &se):
		if host == "" {
			host = se.Host
		}
		return HTTP, host
	case errors.Is(err, ErrRedirect):
		return Redirect, host
	case errors.As(err, &dns):
		if host == "" {
			host = dns.Name
		}
		return DNS, host
	case errors.As(err, &unknown), errors.As(err, &hostname), errors.As(err, &invalid),
		errors.As(err, &verify), errors.As(err, &record), errors.As(err, &alert):
		return TLS, host
	case errors.Is(err, syscall.ECONNREFUSED), errors.Is(err, syscall.ENETUNREACH), errors.Is(err, syscall.EHOSTUNREACH),
		errors.Is(err, syscall.ECONNRESET), errors.Is(err, syscall.EPERM), errors.Is(err, syscall.EACCES):
		return Blocked, host
	case errors.As(err, &op) && op.Op == "dial":
		return Blocked, host
	case errors.Is(err, os.ErrDeadlineExceeded), errors.As(err, &ne) && ne.Timeout():
		return Blocked, host
	}
	return Other, host
}

// Text says a cause in Dutch for Beheer. It names the host and never
// includes the raw error, a path or a key.
func Text(cause, host string, code int) string {
	h := host
	if h == "" {
		h = "de bron"
	}
	switch cause {
	case OK:
		if code > 0 {
			return fmt.Sprintf("Bereikbaar (%s antwoordde met %d).", h, code)
		}
		return "Bereikbaar."
	case DNS:
		return "Kan " + h + " niet vinden (DNS). Controleer de DNS-instellingen van de server."
	case Blocked:
		return "Deze server kan " + h + " niet bereiken (uitgaand verkeer geblokkeerd?)."
	case TLS:
		return "Beveiligde verbinding met " + h + " mislukt (certificaat of TLS). Staat er een proxy of filter tussen?"
	case HTTP:
		if code > 0 {
			return fmt.Sprintf("%s antwoordde met foutcode %d.", h, code)
		}
		return h + " antwoordde met een foutcode."
	case Redirect:
		return h + " stuurde door naar een adres buiten de vaste lijst; dat volgt Akkoord niet."
	}
	return "Verbinding met " + h + " mislukt om een onbekende reden."
}

// Network says whether a cause is about reaching a host at all, so the
// admin should run the connection test.
func Network(cause string) bool {
	return cause == DNS || cause == Blocked || cause == TLS
}

// Host is one fixed destination with the journey it serves.
type Host struct {
	Host  string `json:"host"`
	Group string `json:"group"` // catalogue | lookup | push | updates | abuse
	Label string `json:"label"`
	// Use names the setting the host serves (a dataset, a lookup provider,
	// push, or always), so Beheer can tell whether it matters here.
	Use string `json:"use"`
}

// Hosts lists every host the server may contact (AGENTS.md rule 5). Probes
// go only here. Windows push uses per-subscription hosts and is left out.
var Hosts = []Host{
	{"ftp.musicbrainz.org", "catalogue", "MusicBrainz-export", "musicbrainz"},
	{"huggingface.co", "catalogue", "Chordonomicon", "chordonomicon"},
	{"cas-bridge.xethub.hf.co", "catalogue", "Chordonomicon (download)", "chordonomicon"},
	{"us.aws.cdn.hf.co", "catalogue", "Chordonomicon (download)", "chordonomicon"},
	{"zenodo.org", "catalogue", "ChoCo", "choco"},
	{"musicbrainz.org", "lookup", "MusicBrainz", "always"},
	{"coverartarchive.org", "lookup", "Cover Art Archive", "always"},
	// Cover Art Archive redirects a thumbnail to archive.org, which sends
	// it on to one of its file servers (*.archive.org, not probed).
	{"archive.org", "lookup", "Cover Art Archive (omleiding)", "always"},
	{"api.deezer.com", "lookup", "Deezer", "deezer"},
	{"itunes.apple.com", "lookup", "iTunes", "always"},
	{"accounts.spotify.com", "lookup", "Spotify (aanmelden)", "spotify"},
	{"api.spotify.com", "lookup", "Spotify", "spotify"},
	{"www.googleapis.com", "lookup", "YouTube Data API", "youtube"},
	{"www.youtube.com", "lookup", "YouTube (geplakte link)", "always"},
	{"fcm.googleapis.com", "push", "Chrome en Android", "push"},
	{"updates.push.services.mozilla.com", "push", "Firefox", "push"},
	{"web.push.apple.com", "push", "Safari en iOS", "push"},
	// The optional version check, off by default (server/versioncheck.go).
	{"api.github.com", "updates", "Versiecontrole", "version_check"},
	// The optional abuse lists, each off by default (server/abuse.go).
	{"raw.githubusercontent.com", "abuse", "Lijsten van wegwerpadressen", "abuse_disposable"},
	{"check.torproject.org", "abuse", "Lijst van Tor-uitgangen", "abuse_tor"},
}

// Destinations also lists subscription-specific names. Wildcards are
// documentation only and never passed to ProbeAll.
func Destinations() []Host {
	return append(append([]Host{}, Hosts...),
		Host{"*.archive.org", "lookup", "Cover Art Archive (bestandsserver)", "always"},
		Host{"push.services.mozilla.com", "push", "Firefox", "push"},
		Host{"*.push.services.mozilla.com", "push", "Firefox", "push"},
		Host{"*.push.apple.com", "push", "Safari en iOS", "push"},
		Host{"*.notify.windows.com", "push", "Windows", "push"})
}

// Result is one probe's outcome.
type Result struct {
	Host
	Cause  string `json:"cause"`
	Status int    `json:"status,omitempty"`
	Ms     int64  `json:"ms"`
	Text   string `json:"text"`
}

// Client is a probe client: short timeouts, no redirects, the
// environment's proxy like every other outbound client.
func Client(timeout time.Duration) *http.Client {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.DisableKeepAlives = true
	return &http.Client{Timeout: timeout, Transport: t,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// Probe sends one HEAD to https://host/ and classifies the result. Any HTTP
// answer below 500 counts as reachable: hosts may refuse a bare root.
func Probe(ctx context.Context, c *http.Client, h Host, base string) Result {
	start := time.Now()
	if base == "" {
		base = "https://" + h.Host + "/"
	}
	out := Result{Host: h}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, base, nil)
	if err == nil {
		req.Header.Set("User-Agent", "Akkoord/1.0 (https://github.com/stronk-dev/Akkoord)")
		var res *http.Response
		if res, err = c.Do(req); err == nil {
			res.Body.Close()
			out.Status = res.StatusCode
			if res.StatusCode >= 500 {
				err = &StatusError{Host: h.Host, Code: res.StatusCode}
			}
		}
	}
	out.Ms = time.Since(start).Milliseconds()
	out.Cause, _ = Classify(err)
	out.Text = Text(out.Cause, h.Host, out.Status)
	return out
}

// ProbeAll probes the hosts concurrently. base maps a host to a test URL.
func ProbeAll(ctx context.Context, c *http.Client, hosts []Host, base func(string) string) []Result {
	out := make([]Result, len(hosts))
	var wg sync.WaitGroup
	for i, h := range hosts {
		wg.Add(1)
		go func() {
			defer wg.Done()
			b := ""
			if base != nil {
				b = base(h.Host)
			}
			out[i] = Probe(ctx, c, h, b)
		}()
	}
	wg.Wait()
	return out
}
