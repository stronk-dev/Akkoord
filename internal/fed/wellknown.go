package fed

import (
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

// WellKnownPath serves Document.
const WellKnownPath = "/.well-known/akkoord"

// Document is GET /.well-known/akkoord (docs/federation/CONTRACT.md).
type Document struct {
	Software        string   `json:"software"`
	Version         string   `json:"version"`
	Protocols       []string `json:"protocols"`
	ProtocolVersion int      `json:"protocol_version"`
	MinPeerProtocol int      `json:"min_peer_protocol"`
	Keys            []DocKey `json:"keys"`
	Operator        Operator `json:"operator"`
	Federation      string   `json:"federation"` // "off" | "on"
	Register        bool     `json:"register"`
}

type DocKey struct {
	ID            string `json:"id"`
	Ed25519       string `json:"ed25519"` // base64 public key
	Created       string `json:"created"` // RFC 3339
	Retired       string `json:"retired,omitempty"`
	Succession    string `json:"succession,omitempty"` // JSON statement signed by the previous key
	SuccessionSig string `json:"succession_sig,omitempty"`
}

type Operator struct {
	Name    string `json:"name"`
	Contact string `json:"contact"`
}

// WellKnown builds our document.
func (n *Node) WellKnown(ctx context.Context) (Document, error) {
	set := n.Settings(ctx)
	keys, err := n.Keys.Published(ctx)
	if err != nil {
		return Document{}, err
	}
	d := Document{Software: "akkoord", Version: Version, Protocols: []string{Protocol}, ProtocolVersion: ProtocolVersion,
		MinPeerProtocol: MinPeerProtocol, Keys: []DocKey{}, Operator: Operator{Name: set.OperatorName, Contact: set.OperatorContact},
		Federation: "off", Register: set.On && set.RegisterMode}
	if set.On {
		d.Federation = "on"
	}
	for _, k := range keys {
		dk := DocKey{ID: k.ID, Ed25519: base64.StdEncoding.EncodeToString(k.Public), Created: k.Created.UTC().Format(time.RFC3339),
			Succession: k.Succession, SuccessionSig: k.SuccessionSig}
		if !k.Retired.IsZero() {
			dk.Retired = k.Retired.UTC().Format(time.RFC3339)
		}
		d.Keys = append(d.Keys, dk)
	}
	return d, nil
}

// ServeWellKnown answers GET /.well-known/akkoord. Public and cacheable for
// a few minutes; it is the only federation route while federation is off.
func (n *Node) ServeWellKnown(w http.ResponseWriter, r *http.Request) {
	d, err := n.WellKnown(r.Context())
	if err != nil {
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=300")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	json.NewEncoder(w).Encode(d)
}

// Key finds a key id in a document: the public key, if it is current or
// retired less than KeyGrace ago.
func (d Document) Key(id string, now time.Time) (ed25519.PublicKey, error) {
	for _, k := range d.Keys {
		if k.ID != id {
			continue
		}
		if k.Retired != "" {
			t, err := time.Parse(time.RFC3339, k.Retired)
			if err != nil || now.Sub(t) > KeyGrace {
				return nil, errors.New("fed: key retired")
			}
		}
		pub, err := base64.StdEncoding.DecodeString(k.Ed25519)
		if err != nil || len(pub) != ed25519.PublicKeySize || KeyID(pub) != id {
			return nil, errors.New("fed: bad key")
		}
		return pub, nil
	}
	return nil, errors.New("fed: unknown key")
}

// ---------- global names ----------

// BandHandle is a band's global name: slug@host (host from the public
// origin, with a port when it has one).
func BandHandle(slug, origin string) string {
	h := HostOf(origin)
	if slug == "" || h == "" {
		return ""
	}
	return slug + "@" + h
}

// ParseHandle splits "local@host".
func ParseHandle(h string) (local, host string, ok bool) {
	i := strings.LastIndexByte(h, '@')
	if i <= 0 || i == len(h)-1 {
		return "", "", false
	}
	return h[:i], strings.ToLower(h[i+1:]), true
}

var refEnc = base32.NewEncoding("abcdefghijklmnopqrstuvwxyz234567").WithPadding(base32.NoPadding)

// PersonRef is a pairwise, opaque reference for one account towards one
// other server: p_<random>@ourhost. Two servers get different refs for the
// same person, so they cannot correlate them; the account id never leaves
// (docs/federation/02 §2.2). There are no global person handles.
func PersonRef(secret []byte, account int64, peerHost, ourHost string) string {
	m := hmac.New(sha256.New, secret)
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], uint64(account))
	m.Write(b[:])
	m.Write([]byte{0})
	m.Write([]byte(strings.ToLower(peerHost)))
	return "p_" + refEnc.EncodeToString(m.Sum(nil))[:20] + "@" + strings.ToLower(ourHost)
}

// PersonRef for this server (its secret and host).
func (n *Node) PersonRef(ctx context.Context, account int64, peerHost string) (string, error) {
	secret, err := n.Keys.RefSecret(ctx)
	if err != nil {
		return "", err
	}
	if n.Host() == "" {
		return "", errors.New("fed: no public origin")
	}
	return PersonRef(secret, account, peerHost, n.Host()), nil
}
