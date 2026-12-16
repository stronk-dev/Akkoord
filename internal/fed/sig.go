package fed

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// HTTP Message Signatures (RFC 9421), the subset Akkoord needs, with
// Ed25519 only. Every federation request covers
//
//	"@method" "@target-uri" "content-digest" "date" "host"
//
// with the parameters created, expires (at most 5 minutes later), nonce,
// keyid ("<sender host>#<key id>"), alg="ed25519" and tag="akkoord-v1".
// The signature label is "akkoord".

const (
	SigLabel = "akkoord"
	SigTag   = "akkoord-v1"
	// MaxSkew is how far created, expires and Date may be from our clock.
	MaxSkew = 5 * time.Minute
	// MaxSignedBody caps the body Verify reads to check its digest.
	MaxSignedBody = 4 << 20
)

// Covered is the component list of every Akkoord signature, in order.
var Covered = []string{"@method", "@target-uri", "content-digest", "date", "host"}

var (
	ErrNoSignature = errors.New("no akkoord signature")
	ErrSignature   = errors.New("bad signature")
	ErrSkew        = errors.New("signature outside the time window")
	ErrReplay      = errors.New("nonce seen before")
)

// param is one signature parameter; val is int64 or string.
type param struct {
	key string
	val any
}

// sigInput is one Signature-Input member: covered components and parameters.
type sigInput struct {
	components []string
	params     []param
}

func (in sigInput) get(key string) (any, bool) {
	for _, p := range in.params {
		if p.key == key {
			return p.val, true
		}
	}
	return nil, false
}

func (in sigInput) str(key string) string {
	v, _ := in.get(key)
	s, _ := v.(string)
	return s
}

func (in sigInput) num(key string) (int64, bool) {
	v, ok := in.get(key)
	n, isNum := v.(int64)
	return n, ok && isNum
}

// serialize is the inner list as it appears in Signature-Input and in the
// "@signature-params" line (RFC 9421 §2.3, RFC 8941 §4.1.1.1).
func (in sigInput) serialize() string {
	var b strings.Builder
	b.WriteByte('(')
	for i, c := range in.components {
		if i > 0 {
			b.WriteByte(' ')
		}
		b.WriteString(strconv.Quote(c))
	}
	b.WriteByte(')')
	for _, p := range in.params {
		b.WriteByte(';')
		b.WriteString(p.key)
		b.WriteByte('=')
		switch v := p.val.(type) {
		case int64:
			b.WriteString(strconv.FormatInt(v, 10))
		case string:
			b.WriteString(quoteSF(v))
		}
	}
	return b.String()
}

// quoteSF is an RFC 8941 sf-string: only \" and \\ are escaped.
func quoteSF(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s) + `"`
}

// msg is what a signature base is built from: the request as the sender
// sent it (client side) or as the receiver understands it (server side).
type msg struct {
	method     string
	scheme     string
	authority  string // host[:port], lowercase
	path       string // escaped path, "/" when empty
	query      string // raw query without "?"
	forceQuery bool
	header     http.Header
}

func (m msg) component(name string) (string, error) {
	switch name {
	case "@method":
		return m.method, nil
	case "@target-uri":
		u := m.scheme + "://" + m.authority + m.path
		if m.query != "" || m.forceQuery {
			u += "?" + m.query
		}
		return u, nil
	case "@authority":
		return m.authority, nil
	case "@scheme":
		return m.scheme, nil
	case "@path":
		return m.path, nil
	case "@query":
		return "?" + m.query, nil
	case "@request-target":
		if m.query != "" || m.forceQuery {
			return m.path + "?" + m.query, nil
		}
		return m.path, nil
	}
	if strings.HasPrefix(name, "@") || name != strings.ToLower(name) {
		return "", fmt.Errorf("unsupported component %q", name)
	}
	if name == "host" {
		return m.authority, nil
	}
	raw := m.header.Values(name)
	if len(raw) == 0 {
		return "", fmt.Errorf("missing field %q", name)
	}
	vs := make([]string, len(raw))
	for i := range raw {
		vs[i] = strings.TrimSpace(raw[i])
	}
	return strings.Join(vs, ", "), nil
}

// base is the signature base (RFC 9421 §2.5).
func (m msg) base(in sigInput) ([]byte, error) {
	var b bytes.Buffer
	seen := map[string]bool{}
	for _, c := range in.components {
		if seen[c] {
			return nil, fmt.Errorf("component %q twice", c)
		}
		seen[c] = true
		v, err := m.component(c)
		if err != nil {
			return nil, err
		}
		if strings.ContainsAny(v, "\r\n") {
			return nil, fmt.Errorf("component %q has a line break", c)
		}
		b.WriteString(`"` + c + `": ` + v + "\n")
	}
	fmt.Fprintf(&b, "\"@signature-params\": %s", in.serialize())
	return b.Bytes(), nil
}

// clientMsg: an outgoing request (URL carries scheme and host).
func clientMsg(req *http.Request) msg {
	host := req.Host
	if host == "" {
		host = req.URL.Host
	}
	p := req.URL.EscapedPath()
	if p == "" {
		p = "/"
	}
	return msg{method: req.Method, scheme: strings.ToLower(req.URL.Scheme), authority: strings.ToLower(host), path: p, query: req.URL.RawQuery, forceQuery: req.URL.ForceQuery, header: req.Header}
}

// serverMsg: an incoming request. origin is the receiver's public origin
// ("https://host"); "" derives the scheme from TLS or X-Forwarded-Proto.
func serverMsg(req *http.Request, origin string) msg {
	m := clientMsg(req)
	m.authority = strings.ToLower(req.Host)
	m.scheme = "http"
	if req.TLS != nil || req.Header.Get("X-Forwarded-Proto") == "https" {
		m.scheme = "https"
	}
	if scheme, host, ok := strings.Cut(origin, "://"); ok {
		m.scheme = strings.ToLower(scheme)
		if m.authority == "" {
			m.authority = strings.ToLower(host)
		}
	}
	return m
}

// readBody reads and restores a request body (nil: empty).
func readBody(req *http.Request, limit int64) ([]byte, error) {
	if req.Body == nil || req.Body == http.NoBody {
		return nil, nil
	}
	b, err := io.ReadAll(io.LimitReader(req.Body, limit+1))
	req.Body.Close()
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("body larger than %d bytes", limit)
	}
	req.Body = io.NopCloser(bytes.NewReader(b))
	req.GetBody = func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(b)), nil }
	return b, nil
}

func randomNonce() string {
	b := make([]byte, 16)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// Sign adds Date (when missing), Content-Digest, Signature-Input and
// Signature to an outgoing request. key.Host must be our public host: the
// keyid tells the receiver where to find our key ("host#id").
func Sign(req *http.Request, key *ServerKey) error {
	return signAt(req, key, time.Now())
}

func signAt(req *http.Request, key *ServerKey, now time.Time) error {
	if key == nil || len(key.Private) != ed25519.PrivateKeySize || key.Host == "" || key.Host != HostOf(key.Host) || key.ID != KeyID(key.Private.Public().(ed25519.PublicKey)) {
		return errors.New("fed: no signing key (federation needs -public-url)")
	}
	body, err := readBody(req, MaxSignedBody)
	if err != nil {
		return err
	}
	if req.Header == nil {
		req.Header = http.Header{}
	}
	if req.Header.Get("Date") == "" {
		req.Header.Set("Date", now.UTC().Format(http.TimeFormat))
	}
	req.Header.Set("Content-Digest", ContentDigest(body))
	created := now.Unix()
	in := sigInput{components: Covered, params: []param{
		{"created", created}, {"expires", created + int64(MaxSkew/time.Second)}, {"nonce", randomNonce()},
		{"keyid", key.Host + "#" + key.ID}, {"alg", "ed25519"}, {"tag", SigTag},
	}}
	b, err := clientMsg(req).base(in)
	if err != nil {
		return err
	}
	sig := ed25519.Sign(key.Private, b)
	req.Header.Set("Signature-Input", SigLabel+"="+in.serialize())
	req.Header.Set("Signature", SigLabel+"=:"+base64.StdEncoding.EncodeToString(sig)+":")
	return nil
}

// KeyLookup finds the public key a sender host published under keyID.
type KeyLookup func(ctx context.Context, host, keyID string) (ed25519.PublicKey, error)

// Verifier checks incoming signed requests.
type Verifier struct {
	Keys   KeyLookup
	Origin string           // our public origin (for @target-uri); "" derives it
	Now    func() time.Time // nil: time.Now
	Nonces *NonceCache      // nil: automatic per verifier
	local  NonceCache
}

// Verify checks the "akkoord" signature of req: the covered components, the
// tag, the time window (created, expires, Date), the body digest and the
// Ed25519 signature with the sender's key. It returns the sender's host and
// key id. Mutating methods must carry a nonce. Reuse the verifier or share a
// NonceCache to enforce one-time use across handlers. The body is read (up to MaxSignedBody) and restored.
func (v *Verifier) Verify(req *http.Request) (host, keyID string, err error) {
	now := time.Now()
	if v.Now != nil {
		now = v.Now()
	}
	inputs, err := parseInputs(req.Header.Values("Signature-Input"))
	if err != nil {
		return "", "", err
	}
	in, ok := inputs[SigLabel]
	if !ok {
		return "", "", ErrNoSignature
	}
	sigs, err := parseSignatures(req.Header.Values("Signature"))
	if err != nil {
		return "", "", err
	}
	sig, ok := sigs[SigLabel]
	if !ok || len(sig) != ed25519.SignatureSize {
		return "", "", ErrNoSignature
	}
	covered := map[string]bool{}
	for _, c := range in.components {
		if covered[c] {
			return "", "", ErrSignature
		}
		covered[c] = true
	}
	for _, c := range Covered {
		if !covered[c] {
			return "", "", fmt.Errorf("%w: %q not covered", ErrSignature, c)
		}
	}
	if in.str("tag") != SigTag {
		return "", "", fmt.Errorf("%w: tag", ErrSignature)
	}
	if in.str("alg") != "ed25519" {
		return "", "", fmt.Errorf("%w: alg", ErrSignature)
	}
	created, ok := in.num("created")
	if !ok || abs(now.Unix()-created) > int64(MaxSkew/time.Second) {
		return "", "", ErrSkew
	}
	if exp, ok := in.num("expires"); !ok || exp < created || exp < now.Unix() || exp-created > int64(MaxSkew/time.Second) {
		return "", "", ErrSkew
	}
	date, err := http.ParseTime(req.Header.Get("Date"))
	if err != nil || abs(now.Unix()-date.Unix()) > int64(MaxSkew/time.Second) {
		return "", "", ErrSkew
	}
	nonce := in.str("nonce")
	if nonce == "" && req.Method != http.MethodGet && req.Method != http.MethodHead {
		return "", "", fmt.Errorf("%w: nonce required", ErrSignature)
	}
	host, keyID, ok = strings.Cut(in.str("keyid"), "#")
	if !ok || host == "" || keyID == "" {
		return "", "", fmt.Errorf("%w: keyid", ErrSignature)
	}
	host = strings.ToLower(host)
	if host != HostOf(host) {
		return "", "", ErrSignature
	}
	body, err := readBody(req, MaxSignedBody)
	if err != nil {
		return "", "", err
	}
	if err := CheckDigest(req.Header.Get("Content-Digest"), body); err != nil {
		return "", "", err
	}
	if v.Keys == nil {
		return "", "", errors.New("fed: no key lookup")
	}
	pub, err := v.Keys(req.Context(), host, keyID)
	if err != nil {
		return "", "", err
	}
	b, err := serverMsg(req, v.Origin).base(in)
	if err != nil {
		return "", "", fmt.Errorf("%w: %v", ErrSignature, err)
	}
	if len(pub) != ed25519.PublicKeySize || KeyID(pub) != keyID || !ed25519.Verify(pub, b, sig) {
		return "", "", ErrSignature
	}
	nonces := v.Nonces
	if nonces == nil {
		nonces = &v.local
	}
	if nonce != "" && !nonces.Admit(host+"#"+nonce, now) {
		return "", "", ErrReplay
	}
	return host, keyID, nil
}

func abs(n int64) int64 {
	if n < 0 {
		return -n
	}
	return n
}

// parseInputs reads Signature-Input dictionary members:
// label=("c1" "c2");key=val;…
func parseInputs(fields []string) (map[string]sigInput, error) {
	out := map[string]sigInput{}
	for _, f := range fields {
		for _, member := range splitTop(f, ',') {
			label, rest, ok := strings.Cut(strings.TrimSpace(member), "=")
			if _, exists := out[label]; !ok || exists || !isToken(label) {
				return nil, fmt.Errorf("%w: Signature-Input", ErrSignature)
			}
			in, err := parseInner(rest)
			if err != nil {
				return nil, err
			}
			out[label] = in
		}
	}
	return out, nil
}

func parseInner(s string) (sigInput, error) {
	bad := fmt.Errorf("%w: Signature-Input", ErrSignature)
	var in sigInput
	if !strings.HasPrefix(s, "(") {
		return in, bad
	}
	i := 1
	for {
		for i < len(s) && s[i] == ' ' {
			i++
		}
		if i >= len(s) {
			return in, bad
		}
		if s[i] == ')' {
			i++
			break
		}
		str, n, err := readSFString(s[i:])
		if err != nil {
			return in, bad
		}
		in.components = append(in.components, str)
		i += n
		if i < len(s) && s[i] != ' ' && s[i] != ')' {
			return in, bad
		}
	}
	for i < len(s) {
		if s[i] != ';' {
			return in, bad
		}
		i++
		j := i
		for j < len(s) && s[j] != '=' && s[j] != ';' {
			j++
		}
		key := s[i:j]
		if len(in.params) >= 32 {
			return in, bad
		}
		if _, exists := in.get(key); exists || !isToken(key) || j >= len(s) || s[j] != '=' {
			return in, bad
		}
		i = j + 1
		if i < len(s) && s[i] == '"' {
			str, n, err := readSFString(s[i:])
			if err != nil {
				return in, bad
			}
			in.params = append(in.params, param{key, str})
			i += n
			continue
		}
		j = i
		for j < len(s) && (s[j] == '-' || s[j] >= '0' && s[j] <= '9') {
			j++
		}
		if len(strings.TrimPrefix(s[i:j], "-")) > 15 {
			return in, bad
		}
		n, err := strconv.ParseInt(s[i:j], 10, 64)
		if err != nil {
			return in, bad
		}
		in.params = append(in.params, param{key, n})
		i = j
	}
	return in, nil
}

// readSFString reads a quoted sf-string at the start of s; n is its length.
func readSFString(s string) (string, int, error) {
	if len(s) == 0 || s[0] != '"' {
		return "", 0, ErrSignature
	}
	var b strings.Builder
	for i := 1; i < len(s); i++ {
		switch c := s[i]; {
		case c == '\\':
			if i+1 >= len(s) || (s[i+1] != '"' && s[i+1] != '\\') {
				return "", 0, ErrSignature
			}
			b.WriteByte(s[i+1])
			i++
		case c == '"':
			return b.String(), i + 1, nil
		case c < 0x20 || c > 0x7e:
			return "", 0, ErrSignature
		default:
			b.WriteByte(c)
		}
	}
	return "", 0, ErrSignature
}

func isToken(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.' || c == '*') {
			return false
		}
	}
	return true
}

// parseSignatures reads Signature dictionary members: label=:base64:
func parseSignatures(fields []string) (map[string][]byte, error) {
	out := map[string][]byte{}
	for _, f := range fields {
		for _, member := range splitTop(f, ',') {
			label, v, ok := strings.Cut(strings.TrimSpace(member), "=")
			if _, exists := out[label]; !ok || exists || !isToken(label) || len(v) < 2 || v[0] != ':' || v[len(v)-1] != ':' {
				return nil, fmt.Errorf("%w: Signature", ErrSignature)
			}
			b, err := base64.StdEncoding.DecodeString(v[1 : len(v)-1])
			if err != nil {
				return nil, fmt.Errorf("%w: Signature", ErrSignature)
			}
			out[label] = b
		}
	}
	return out, nil
}

// NonceCache remembers nonces for twice the skew window, so a captured
// request cannot be replayed while its signature is still valid.
type NonceCache struct {
	mu   sync.Mutex
	seen map[string]time.Time
}

func NewNonceCache() *NonceCache { return &NonceCache{seen: map[string]time.Time{}} }

// Admit reports whether key is new, and remembers it.
func (c *NonceCache) Admit(key string, now time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.seen == nil {
		c.seen = make(map[string]time.Time)
	}
	if len(c.seen) > 1000 {
		for k, t := range c.seen {
			if now.Sub(t) > 2*MaxSkew {
				delete(c.seen, k)
			}
		}
	}
	if t, ok := c.seen[key]; ok && now.Sub(t) <= 2*MaxSkew {
		return false
	}
	c.seen[key] = now
	return true
}
