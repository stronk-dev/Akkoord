// Package fed holds Akkoord's federation primitives (docs/FEDERATION.md,
// docs/federation/CONTRACT.md): the server key with rotation, RFC 9421
// request signatures with RFC 9530 Content-Digest, the one guarded outgoing
// client (Node.Fetch / Node.Send), the /.well-known/akkoord document and
// global names. It depends on the standard library only.
//
// Federation is off by default. While it is off, Fetch and Send refuse
// everything, and the only thing exposed is /.well-known/akkoord with
// federation:"off".
package fed

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Version is the software version, set at build time
// (-ldflags "-X github.com/stronk-dev/akkoord/internal/fed.Version=v1.2.3";
// the Makefile uses `git describe`). Releases are tagged by the band leader.
var Version = "dev"

// Protocol versioning: the protocol this binary speaks and the oldest one
// it still talks to. A breaking change bumps ProtocolVersion; both versions
// are served for 6 months (docs/federation/02 §5) before MinPeerProtocol moves.
const (
	ProtocolVersion = 0
	MinPeerProtocol = 0
)

// Protocol is the protocol name with its version, as listed in well-known.
var Protocol = fmt.Sprintf("akkoord-fed/%d", ProtocolVersion)

// Settings are the admin's federation settings (/beheer → Federatie).
type Settings struct {
	On              bool     `json:"on"`
	RegisterURLs    []string `json:"register_urls"` // registers this server lists itself with
	RegisterMode    bool     `json:"register_mode"` // this server is a register itself (F1)
	BlockedServers  []string `json:"blocked_servers"`
	ExtraPeers      []string `json:"extra_peers"` // peers allowed by hand
	OperatorName    string   `json:"operator_name"`
	OperatorContact string   `json:"operator_contact"`
}

var (
	ErrOff        = errors.New("fed: federation is off")
	ErrNotAllowed = errors.New("fed: server not allowed")
	ErrTooLarge   = errors.New("fed: response too large")
)

// Node is this server in the federation.
type Node struct {
	Keys     *Keys
	Settings func(context.Context) Settings
	// Origin is our public origin (-public-url), e.g. https://akkoord.example.
	// Without it we cannot sign: Fetch and Send refuse.
	Origin string
	// Peers is the hook for F1 (attested peers): may we talk to host?
	Peers func(ctx context.Context, host string) bool
	// AllowHTTP permits plain http targets (tests only).
	AllowHTTP bool
	Timeout   time.Duration // default 10 s
	MaxBytes  int64         // response cap, default 1 MiB
	Transport http.RoundTripper
}

// Response is a fetched answer, already read (and capped).
type Response struct {
	Status int
	Header http.Header
	Body   []byte
}

// Host is our public host ("" without an origin).
func (n *Node) Host() string { return HostOf(n.Origin) }

// HostOf is the lowercase host[:port] of a URL or a bare host entry.
func HostOf(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	if !strings.Contains(s, "://") {
		s = "https://" + s
	}
	u, err := url.Parse(s)
	if err != nil {
		return ""
	}
	return strings.ToLower(u.Host)
}

func hostIn(host string, list []string) bool {
	for _, x := range list {
		if h := HostOf(x); h != "" && h == host {
			return true
		}
	}
	return false
}

// Allowed: may this server talk to host now? Federation must be on, the
// host not blocked, and it must be a register we list, a peer allowed by
// hand, or (F1) an attested peer.
func (n *Node) Allowed(ctx context.Context, host string) bool {
	set := n.Settings(ctx)
	host = strings.ToLower(host)
	if !set.On || host == "" || hostIn(host, set.BlockedServers) {
		return false
	}
	if hostIn(host, set.RegisterURLs) || hostIn(host, set.ExtraPeers) {
		return true
	}
	return n.Peers != nil && n.Peers(ctx, host)
}

// Fetch is a signed GET: the ONLY way to read from another server.
func (n *Node) Fetch(ctx context.Context, rawURL string) (*Response, error) {
	return n.Send(ctx, http.MethodGet, rawURL, nil, "")
}

// Send is a signed request with an optional body: the only way to write to
// another server. It refuses everything while federation is off and every
// host the peer policy does not allow; it follows no redirects, sends no
// cookies, times out and caps the answer.
func (n *Node) Send(ctx context.Context, method, rawURL string, body []byte, contentType string) (*Response, error) {
	if n == nil || n.Settings == nil || !n.Settings(ctx).On {
		return nil, ErrOff
	}
	u, err := url.Parse(rawURL)
	if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "https" && !(n.AllowHTTP && u.Scheme == "http")) {
		return nil, fmt.Errorf("%w: %q", ErrNotAllowed, rawURL)
	}
	if !n.Allowed(ctx, u.Host) {
		return nil, fmt.Errorf("%w: %s", ErrNotAllowed, u.Host)
	}
	key, err := n.Keys.Current(ctx)
	if err != nil {
		return nil, err
	}
	key.Host = n.Host()
	timeout := n.Timeout
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if body == nil {
		req.Body = http.NoBody
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "akkoord/"+Version+" ("+Protocol+")")
	if err := Sign(req, key); err != nil {
		return nil, err
	}
	req.Header.Del("Cookie")
	tr := n.Transport
	if tr == nil {
		tr = http.DefaultTransport
	}
	client := &http.Client{Transport: tr, Jar: nil, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	max := n.MaxBytes
	if max <= 0 {
		max = 1 << 20
	}
	b, err := io.ReadAll(io.LimitReader(res.Body, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > max {
		return nil, ErrTooLarge
	}
	return &Response{Status: res.StatusCode, Header: res.Header, Body: b}, nil
}

// Signer is the current key with our host, for signing documents.
func (n *Node) Signer(ctx context.Context) (*ServerKey, error) {
	key, err := n.Keys.Current(ctx)
	if err != nil {
		return nil, err
	}
	key.Host = n.Host()
	return key, nil
}

// LookupKey is a KeyLookup over the sender's /.well-known/akkoord, fetched
// through Fetch (so only allowed hosts, only with federation on). Pinning
// and caching are F1's (the peer table).
func (n *Node) LookupKey(ctx context.Context, host, keyID string) (ed25519.PublicKey, error) {
	scheme := "https://"
	if n.AllowHTTP {
		scheme = "http://"
	}
	res, err := n.Fetch(ctx, scheme+host+WellKnownPath)
	if err != nil {
		return nil, err
	}
	if res.Status != http.StatusOK {
		return nil, fmt.Errorf("fed: %s%s: %d", host, WellKnownPath, res.Status)
	}
	var d Document
	if err := json.Unmarshal(res.Body, &d); err != nil {
		return nil, err
	}
	return d.Key(keyID, time.Now())
}
